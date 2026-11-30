#!/usr/bin/env python3
"""驗證全遊戲結構化日誌、200 筆環形緩衝、管理員查詢 API 與吃角子老虎機暗池隔離。

同時驗證：
1. worker/wrangler.toml 已啟用 [observability]（enabled = true, head_sampling_rate = 1）
2. tools/dev_server.py（含實體 HTTP 伺服器與 WebSocket 流程）：
   - game_log 輸出有效 JSON（含 ts/cat/ev/room/uid/name 與事件欄位）
   - 200 筆環形緩衝上限（超過 200 筆自動淘汰最舊）
   - /api/admin/logs：未驗證／無效憑證／非管理員一律 403；管理員 200（支援 category、limit，回傳 logs 與 slpool，且查詢本身不洗進房間環形緩衝）
   - sl_view 絕不外洩暗池欄位（pool / nextTrigger / releaseLeft / slpool）
3. worker/src/index.js（以 Node 載入模組與模擬 DO/env）：
   - gameLog 結構化 JSON 輸出與 200 筆環形緩衝上限
   - /api/admin/logs 非管理員 403、管理員 200（logs + slpool + category/limit 過濾）
   - /api/log 前端錯誤信標輸出 cat="beacon", ev="client"
   - slView 絕不外洩暗池欄位
"""
import base64
import hashlib
import http.client
import io
import json
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
from contextlib import redirect_stderr
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import dev_server as ds

FORBIDDEN_POOL_KEYS = {"pool", "nextTrigger", "releaseLeft", "slpool", "sl_pool"}


def assert_no_pool_leak(obj, ctx):
    if isinstance(obj, dict):
        bad = FORBIDDEN_POOL_KEYS.intersection(obj.keys())
        assert not bad, f"{ctx} 外洩暗池欄位: {bad}"
        for v in obj.values():
            assert_no_pool_leak(v, ctx)
    elif isinstance(obj, list):
        for v in obj:
            assert_no_pool_leak(v, ctx)


def check_wrangler_toml():
    text = (ROOT / "worker" / "wrangler.toml").read_text(encoding="utf-8")
    m = re.search(r"\[observability\]([\s\S]*?)(?:\n\[|\Z)", text)
    assert m, "worker/wrangler.toml 缺少 [observability] 區塊"
    block = m.group(1)
    assert re.search(r"^\s*enabled\s*=\s*true\b", block, re.M), "wrangler.toml [observability] 未設 enabled = true"
    assert re.search(r"^\s*head_sampling_rate\s*=\s*1(\.0+)?\b", block, re.M), "wrangler.toml [observability] 未設 head_sampling_rate = 1"


class MiniWS:
    def __init__(self, port, path):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=5)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: 127.0.0.1:{port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            assert chunk, "WebSocket handshake 中斷"
            buf += chunk
        head_b, self.buf = buf.split(b"\r\n\r\n", 1)
        head = head_b.decode()
        assert "101 Switching Protocols" in head, f"WebSocket handshake 失敗: {head}"

    def _read_exact(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(4096)
            assert chunk, "WebSocket 連線提早關閉"
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send(self, obj):
        payload = json.dumps(obj).encode()
        mask = os.urandom(4)
        head = bytearray([0x81])
        n = len(payload)
        if n < 126:
            head.append(0x80 | n)
        elif n < 65536:
            head.append(0x80 | 126)
            head.extend(struct.pack(">H", n))
        else:
            head.append(0x80 | 127)
            head.extend(struct.pack(">Q", n))
        head.extend(mask)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(head) + masked)

    def recv(self, timeout=3.0):
        self.sock.settimeout(timeout)
        h = self._read_exact(2)
        ln = h[1] & 0x7F
        if ln == 126:
            ln = struct.unpack(">H", self._read_exact(2))[0]
        elif ln == 127:
            ln = struct.unpack(">Q", self._read_exact(8))[0]
        data = self._read_exact(ln) if ln else b""
        return json.loads(data.decode())

    def close(self):
        self.sock.close()


def http_req(port, method, path, headers=None, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    conn.request(method, path, body=body, headers=headers or {})
    resp = conn.getresponse()
    raw = resp.read().decode("utf-8", errors="replace")
    conn.close()
    return resp.status, json.loads(raw) if raw else None


def check_python_dev_server():
    # 1) 結構化 JSON 輸出與 200 筆環形緩衝上限
    room = ds.Room("unit-ring")
    buf = io.StringIO()
    with redirect_stderr(buf):
        for i in range(250):
            room.log("econ", "chips", {"uid": "u1", "name": "測試員", "before": i, "delta": 1, "after": i + 1, "reason": "test", "seq": i})
    lines = [ln for ln in buf.getvalue().splitlines() if ln.strip()]
    assert len(lines) == 250, f"應輸出 250 行 JSON，實際 {len(lines)}"
    first = json.loads(lines[0])
    for k in ("ts", "cat", "ev", "room", "uid", "name", "before", "delta", "after", "reason"):
        assert k in first, f"缺少必要欄位 {k}: {first}"
    assert first["cat"] == "econ" and first["ev"] == "chips" and first["room"] == "unit-ring"
    assert len(room.logs) == 200, f"環形緩衝應鎖定 200 筆，實際 {len(room.logs)}"
    assert room.logs[0]["seq"] == 50 and room.logs[-1]["seq"] == 249, "應保留最新 200 筆（50..249）"

    # 2) 啟動實體 HTTP/WS dev_server（本機測試配置 ADMIN_IDS 與 SESSION_SECRET）
    old_secret = os.environ.get("SESSION_SECRET")
    old_admins = os.environ.get("ADMIN_IDS")
    os.environ["SESSION_SECRET"] = "test-secret-for-log-api-check"
    os.environ["ADMIN_IDS"] = "admin_001,admin_002"
    orig_cfg = ds.config
    ds.config = lambda: {"client_id": "", "client_secret": "", "session_secret": "test-secret-for-log-api-check", "admin_ids": ["admin_001"]}
    try:
        admin_tok = ds.sign_session({"id": "admin_001", "name": "管理員"})
        user_tok = ds.sign_session({"id": "user_999", "name": "一般玩家"})
        assert admin_tok and user_tok

        # 在可用 port 上啟 server（若 8787 空閒就用 8787，否則讓 OS 分配）
        try:
            httpd = ds.Server(("127.0.0.1", 8787), ds.Handler)
            port = 8787
        except OSError:
            httpd = ds.Server(("127.0.0.1", 0), ds.Handler)
            port = httpd.server_address[1]
        th = threading.Thread(target=httpd.serve_forever, daemon=True)
        th.start()
        try:
            # 測試未驗證 / 假憑證 / 非管理員皆 403
            st, body = http_req(port, "GET", "/api/admin/logs?room=e2e-room")
            assert st == 403 and body == {"error": "forbidden"}, f"無憑證應 403: {st} {body}"

            st, body = http_req(port, "GET", "/api/admin/logs?room=e2e-room", {"Authorization": "Bearer invalid.token"})
            assert st == 403 and body == {"error": "forbidden"}, f"假憑證應 403: {st} {body}"

            st, body = http_req(port, "GET", "/api/admin/logs?room=e2e-room", {"Authorization": f"Bearer {user_tok}"})
            assert st == 403 and body == {"error": "forbidden"}, f"非管理員應 403: {st} {body}"

            # 透過真實 WS 連線完成 hello -> enter peace -> 坐上 t97 老虎機 -> 拉一次霸
            ds.chips_change("user_999", add=10000)
            ws = MiniWS(port, "/ws?room=e2e-room")
            try:
                init_msg = ws.recv()
                assert init_msg["t"] == "init"
                ws.send({"t": "hello", "s": user_tok})
                # 讀到 chips init 為止
                for _ in range(10):
                    m = ws.recv()
                    if m.get("t") == "chips":
                        break
                ws.send({"t": "enter", "v": "peace"})
                for _ in range(10):
                    m = ws.recv()
                    if m.get("t") == "tblinfo":
                        break
                ws.send({"t": "tbl", "a": "join", "id": "t97"})
                sl_view_msg = None
                for _ in range(10):
                    m = ws.recv()
                    if m.get("t") == "table" and m.get("id") == "t97":
                        sl_view_msg = m
                        break
                assert sl_view_msg and sl_view_msg["v"].get("sl"), f"未收到老虎機畫面: {sl_view_msg}"
                assert_no_pool_leak(sl_view_msg, "dev_server sl_view (join)")

                time.sleep(ds.TBL_CD + 0.05)
                ws.send({"t": "tbl", "a": "sspin", "bet": 80})
                spin_view = None
                for _ in range(10):
                    m = ws.recv()
                    if m.get("t") == "table" and m.get("id") == "t97" and (m.get("v", {}).get("sl") or {}).get("seq", 0) >= 1:
                        spin_view = m
                        break
                assert spin_view, "未收到拉霸後畫面"
                assert_no_pool_leak(spin_view, "dev_server sl_view (after spin)")
            finally:
                ws.close()
            time.sleep(0.05)

            # 測試前端錯誤信標 /api/log
            st, body = http_req(port, "POST", "/api/log", {"Content-Type": "application/json"}, json.dumps({"tag": "test-beacon", "msg": "hello"}))
            assert st == 200 and body == {"ok": True}

            # 管理員查詢（Authorization: Bearer 與 X-Session 兩者皆支援）
            st, data = http_req(port, "GET", "/api/admin/logs?room=e2e-room", {"Authorization": f"Bearer {admin_tok}"})
            assert st == 200, f"管理員應 200: {st} {data}"
            assert data["room"] == "e2e-room"
            assert isinstance(data["slpool"], dict) and {"pool", "nextTrigger", "releaseLeft"}.issubset(data["slpool"].keys())
            assert data["count"] == len(data["logs"]) and data["count"] >= 4
            cats_evs = {(e["cat"], e["ev"]) for e in data["logs"]}
            assert ("conn", "connect") in cats_evs
            assert ("conn", "hello") in cats_evs
            assert ("conn", "join") in cats_evs
            assert ("game", "join") in cats_evs
            assert ("slots", "spin") in cats_evs
            assert ("econ", "chips") in cats_evs
            assert all(e["cat"] != "admin" for e in data["logs"]), "管理員查詢本身不應寫進房間環形緩衝"

            # category + limit 過濾（用 X-Session）
            st2, data2 = http_req(port, "GET", "/api/admin/logs?room=e2e-room&category=slots&limit=1", {"X-Session": admin_tok})
            assert st2 == 200 and data2["category"] == "slots" and data2["limit"] == 1 and data2["count"] == 1
            assert data2["logs"][0]["cat"] == "slots" and data2["logs"][0]["ev"] == "spin"
            for fk in ("bet", "win", "lines", "full", "poolBefore", "poolAfter", "releaseBefore", "releaseAfter", "nextTrigger"):
                assert fk in data2["logs"][0], f"slots/spin 缺少 {fk}: {data2['logs'][0]}"

            return {
                "port": port,
                "ringCap": len(room.logs),
                "e2eTotal": data["total"],
                "e2eCategories": sorted({e["cat"] for e in data["logs"]}),
                "slpool": data["slpool"],
            }
        finally:
            httpd.shutdown()
            httpd.server_close()
    finally:
        ds.config = orig_cfg
        if old_secret is None:
            os.environ.pop("SESSION_SECRET", None)
        else:
            os.environ["SESSION_SECRET"] = old_secret
        if old_admins is None:
            os.environ.pop("ADMIN_IDS", None)
        else:
            os.environ["ADMIN_IDS"] = old_admins


def check_worker_js():
    js_script = r"""
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

class MemStorage {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? structuredClone(this.m.get(k)) : undefined; }
  async put(k, v) { this.m.set(k, structuredClone(v)); }
  async delete(k) { this.m.delete(k); }
  async setAlarm() {}
}

class MockState {
  constructor() {
    this.storage = new MemStorage();
    this.waitUntil = () => {};
    this._ws = [];
    this._ready = Promise.resolve();
  }
  blockConcurrencyWhile(fn) {
    this._ready = this._ready.then(fn);
    return this._ready;
  }
  getWebSockets() { return this._ws; }
  acceptWebSocket(ws) { this._ws.push(ws); }
}

(async () => {
  const modPath = path.resolve("worker/src/index.js");
  // 以動態 import 載入 ES module，並補上最小化 cloudflare:workers stub 無法直接解析問題：
  // worker/src/index.js 沒有外部 import，純 ES module，可直接 import()
  const captured = [];
  const origLog = console.log;
  console.log = (...args) => {
    for (const a of args) {
      if (typeof a === "string" && a.startsWith("{")) {
        try { captured.push(JSON.parse(a)); } catch {}
      }
    }
  };
  try {
    const mod = await import(pathToFileURL(modPath).href);
    const worker = mod.default;
    const { Island } = mod;

    const SECRET = "worker-test-secret";
    const islands = new Map();
    const env = {
      SESSION_SECRET: SECRET,
      ADMIN_IDS: "admin_w1,admin_w2",
      ASSETS: { fetch: async () => new Response("asset-not-found", { status: 404 }) },
      ISLANDS: {
        idFromName: (name) => name,
        get: (id) => {
          if (!islands.has(id)) islands.set(id, new Island(new MockState(), env));
          const inst = islands.get(id);
          return { fetch: (req) => inst.fetch(req) };
        },
      },
      REGISTRY: {
        idFromName: () => "global",
        get: () => ({ fetch: async () => new Response("{}", { status: 200 }) }),
      },
    };

    // 用與 Worker 相同的 HMAC-SHA256 格式簽一組 admin、user 與過期 session（exp 為毫秒）
    const b64u = (bytes) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    async function sign(user, expMs = Date.now() + 3600_000) {
      const payload = b64u(Buffer.from(JSON.stringify({ id: user.id, name: user.name, exp: expMs })));
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const sig = b64u(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))));
      return `${payload}.${sig}`;
    }

    const adminTok = await sign({ id: "admin_w1", name: "雲端管理員" });
    const expiredAdminTok = await sign({ id: "admin_w1", name: "雲端管理員" }, Date.now() - 1000);
    const userTok = await sign({ id: "user_w9", name: "雲端玩家" });

    // 1) 未驗證 / 假憑證 / 過期憑證 / 非管理員皆回 403
    for (const hdrs of [{}, { Authorization: "Bearer bad.tok" }, { Authorization: `Bearer ${expiredAdminTok}` }, { Authorization: `Bearer ${userTok}` }]) {
      const r = await worker.fetch(new Request("https://test.local/api/admin/logs?room=wk-room", { headers: hdrs }), env);
      if (r.status !== 403) throw new Error(`non-admin expected 403 got ${r.status}`);
    }

    // 2) 測試 /api/log beacon 寫入 cat="beacon", ev="client"
    const rb = await worker.fetch(new Request("https://test.local/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag: "wk-beacon", err: "sample" }),
    }), env);
    if (rb.status !== 200) throw new Error("beacon status " + rb.status);
    if (!captured.some((e) => e.cat === "beacon" && e.ev === "client" && e.tag === "wk-beacon")) {
      throw new Error("missing beacon structured log");
    }

    // 3) 觸發 DO 實例建立（模擬從 storage 載入已存的暗池）、測試 200 筆環形緩衝上限與暗池回傳
    const wkState = new MockState();
    await wkState.storage.put("slpool", { pool: 123456, nextTrigger: 600000, releaseLeft: 4200 });
    const inst = new Island(wkState, env);
    await inst.state._ready;
    islands.set("wk-room", inst);
    inst.roomName = "wk-room";
    for (let i = 0; i < 245; i++) {
      inst.log(i % 2 === 0 ? "slots" : "econ", i % 2 === 0 ? "spin" : "chips", { uid: "user_w9", name: "雲端玩家", seq: i });
    }
    if (inst.logs.length !== 200) throw new Error(`worker ring cap expected 200 got ${inst.logs.length}`);
    if (inst.logs[0].seq !== 45 || inst.logs[199].seq !== 244) throw new Error("worker ring ordering mismatch");

    // 4) 管理員查詢（200 + logs + slpool + category/limit + 不污染環形緩衝）
    const rOk = await worker.fetch(new Request("https://test.local/api/admin/logs?room=wk-room&category=slots&limit=10", {
      headers: { Authorization: `Bearer ${adminTok}` },
    }), env);
    if (rOk.status !== 200) throw new Error(`admin expected 200 got ${rOk.status}`);
    const body = await rOk.json();
    if (body.room !== "wk-room" || body.total !== 200 || body.count !== 10 || body.logs.length !== 10) {
      throw new Error("admin response shape mismatch: " + JSON.stringify(body));
    }
    if (!body.logs.every((e) => e.cat === "slots" && e.ev === "spin" && e.room === "wk-room" && typeof e.ts === "string")) {
      throw new Error("filtered worker logs mismatch");
    }
    if (body.slpool.pool !== 123456 || body.slpool.nextTrigger !== 600000 || body.slpool.releaseLeft !== 4200) {
      throw new Error("slpool mismatch: " + JSON.stringify(body.slpool));
    }
    if (inst.logs.length !== 200 || inst.logs.some((e) => e.cat === "admin")) {
      throw new Error("admin query polluted ring buffer");
    }

    // 5) 測試 X-Session header 也可用
    const rOk2 = await worker.fetch(new Request("https://test.local/api/admin/logs?room=wk-room&limit=5", {
      headers: { "X-Session": adminTok },
    }), env);
    if (rOk2.status !== 200) throw new Error("X-Session admin expected 200");

    // 6) 實際執行 slView 驗證回傳物件絕不含暗池欄位
    const vm = require("vm");
    const src = fs.readFileSync(modPath, "utf8");
    const slSlice = src.slice(src.indexOf("const SL_CODE"), src.indexOf("// ---- 輪盤"));
    const slCtx = vm.createContext({ Math, Object, Array, Set, Number, String, console });
    vm.runInContext(
      `const SCR_CID = -1; function tblFind(t, cid) { const i = t.seats.findIndex(s => s.cid === cid); return i >= 0 ? ["seat", i] : ["spec", -1]; } ${slSlice}`,
      slCtx
    );
    const sampleView = slCtx.slView({
      seats: [{ cid: 1, chips: 9999 }],
      specs: [],
      g: { owner: "gold_dragon", seq: 2, last: { stops: [0, 0, 0], bet: 80, pay: 10, hits: [], full: 0 }, pool: 999999, nextTrigger: 500000, releaseLeft: 1234 },
    }, 1, {});
    const slKeys = Object.keys(sampleView.sl || {});
    for (const forbidden of ["pool", "nextTrigger", "releaseLeft", "slpool", "slPool"]) {
      if (slKeys.includes(forbidden)) throw new Error(`slView leaked forbidden key: ${forbidden}`);
    }

    origLog(JSON.stringify({
      ok: true,
      ringCap: inst.logs.length,
      filteredCount: body.count,
      slpool: body.slpool,
      slViewKeys: slKeys.sort(),
      capturedTotal: captured.length,
    }));
  } finally {
    console.log = origLog;
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
"""
    res = subprocess.run(["node", "-e", js_script], cwd=ROOT, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Worker JS check failed:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}")
    return json.loads(res.stdout.strip())


def main():
    check_wrangler_toml()
    py_res = check_python_dev_server()
    js_res = check_worker_js()
    print(json.dumps({"ok": True, "wrangler": "ok", "dev_server": py_res, "worker": js_res}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
