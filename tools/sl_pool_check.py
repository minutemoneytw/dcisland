#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""吃角子老虎機暗池：Python 與 Worker 同一套規則都跑過。

平常模式 27000 停點回收率仍是 93%；累積到 50 萬後吐 50%～60%、每把派彩等於 sl_score、
結束後 pool 不歸零且下次門檻＝pool+50 萬；第二輪落在大約 70～75 萬。sl_view 不帶暗池欄位。
"""
import json
import math
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dev_server as d


def rtp():
    n, total = len(d.SL_STRIPS[0]), 0
    for s0 in range(n):
        for s1 in range(n):
            for s2 in range(n):
                grid = [d.sl_window(d.SL_STRIPS[r], (s0, s1, s2)[r]) for r in range(3)]
                pay, _hits, _full = d.sl_score(grid, 8)
                total += pay
    return total


def simulate(bet=4000, seed=1):
    rng = __import__("random").Random(seed)
    pool = d.sl_pool_norm(None)
    guard = 0
    while pool["releaseLeft"] <= 0:
        stops, grid = d.sl_roll_with(rng)
        pay, hits, full = d.sl_score(grid, bet)
        again, _h, _f = d.sl_score([d.sl_window(d.SL_STRIPS[r], stops[r]) for r in range(3)], bet)
        if pay != again or (full > 0) != (len(set(s for col in grid for s in col)) == 1):
            raise SystemExit("平常模式派彩與停點不一致")
        d.sl_apply_pool(pool, bet, pay, rng)
        guard += 1
        if guard > 200000:
            raise SystemExit("平常模式沒有累到門檻")
    trig_pool, rel = pool["pool"], pool["releaseLeft"]
    spins, pays = 0, []
    while pool["releaseLeft"] > 0:
        stops, grid = d.sl_release_roll(bet, pool["releaseLeft"], rng)
        if any(not isinstance(s, int) or s < 0 or s >= len(d.SL_STRIPS[r]) for r, s in enumerate(stops)):
            raise SystemExit("吐分停點不在輪帶上")
        expect = [d.sl_window(d.SL_STRIPS[r], stops[r]) for r in range(3)]
        if grid != expect:
            raise SystemExit("吐分格子不是這個停點")
        pay, hits, full = d.sl_score(grid, bet)
        pay2, hits2, full2 = d.sl_score(expect, bet)
        if pay != pay2 or hits != hits2 or full != full2:
            raise SystemExit("吐分派彩不是 sl_score")
        pays.append(pay)
        d.sl_apply_pool(pool, bet, pay, rng)
        spins += 1
        if spins > 100000:
            raise SystemExit("吐分沒有結束")
    return {
        "triggerPool": trig_pool, "releaseLeft": rel, "releaseSpins": spins,
        "pool": pool["pool"], "nextTrigger": pool["nextTrigger"], "releaseNow": pool["releaseLeft"],
        "maxPay": max(pays) if pays else 0, "wins": sum(1 for p in pays if p > 0),
    }


def second_trigger(bet=4000, seed=1):
    rng = __import__("random").Random(seed)
    pool = d.sl_pool_norm(None)
    phase, first_next = 0, None
    for _ in range(400000):
        was = pool["releaseLeft"] > 0
        stops, _grid = (d.sl_release_roll(bet, pool["releaseLeft"], rng) if was else d.sl_roll_with(rng))
        pay, _h, _f = d.sl_score([d.sl_window(d.SL_STRIPS[r], stops[r]) for r in range(3)], bet)
        d.sl_apply_pool(pool, bet, pay, rng)
        if not was and pool["releaseLeft"] > 0:
            phase += 1
            if phase == 1:
                first_next = None
            if phase == 2:
                return pool["pool"], pool["nextTrigger"]
        if was and pool["releaseLeft"] <= 0 and phase == 1 and first_next is None:
            first_next = pool["nextTrigger"]
    raise SystemExit("沒有進入第二輪吐分")


def view_keys():
    t = {"g": {"owner": "dragon", "seq": 3, "last": {"stops": [0, 0, 0], "pay": 0}, "pool": 9, "nextTrigger": 9, "releaseLeft": 9},
         "seats": [{"cid": 1, "chips": 80}], "specs": []}
    v = {}
    d.sl_view(t, 1, v)
    bad = [k for k in v["sl"] if k in ("pool", "nextTrigger", "releaseLeft", "slpool")]
    return sorted(v["sl"]), bad


def main():
    total = rtp()
    if total != 200880:
        raise SystemExit(f"Python 回收率不對：派彩合計 {total}")
    norm = d.sl_pool_norm(None)
    if norm != {"pool": 0, "nextTrigger": 500000, "releaseLeft": 0}:
        raise SystemExit(f"預設暗池不對 {norm}")
    old = d.sl_pool_norm({"pool": 220000})
    if old["nextTrigger"] != 500000 or old["releaseLeft"] != 0 or old["pool"] != 220000:
        raise SystemExit(f"舊存檔缺欄位沒補預設 {old}")
    junk = d.sl_pool_norm({"pool": True, "nextTrigger": 0, "releaseLeft": -3, "extra": 1})
    if junk != norm:
        raise SystemExit(f"非法欄位沒退回預設 {junk}")
    keys, bad = view_keys()
    if bad:
        raise SystemExit(f"sl_view 洩漏暗池 {bad}")
    sim = simulate()
    p, left = sim["triggerPool"], sim["releaseLeft"]
    if not (0.50 - 1 / p <= left / p < 0.60):
        raise SystemExit(f"吐分比例不在 50%～60%：{left}/{p}")
    if sim["releaseSpins"] < 8:
        raise SystemExit(f"吐分只有 {sim['releaseSpins']} 把")
    if sim["pool"] <= 0 or sim["nextTrigger"] != sim["pool"] + 500000 or sim["releaseNow"] != 0:
        raise SystemExit(f"吐分結束狀態不對 {sim}")
    second_pool, _nth = second_trigger()
    # 第一輪在 50 萬剛過門檻時進入，吐完剩大約 40%～50%，再加 50 萬，第二輪大約 70～75 萬（過一點門檻）
    if not (700000 <= second_pool <= 780000):
        raise SystemExit(f"第二輪觸發暗池 {second_pool} 不在大約 70～78 萬")
    js = run_js()
    print(json.dumps({"python": {"rtpPay": total, "rtp": total / (27000 * 8), **sim, "secondPool": second_pool, "viewKeys": keys}, "js": js}, ensure_ascii=False, indent=2))


JS = r"""
const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync(process.argv[1], 'utf8');
const start = src.indexOf('const SL_CODE');
const end = src.indexOf('// ---- 輪盤');
if (start < 0 || end < 0) throw new Error('找不到拉霸程式');
const ctx = { SCR_CID: 'scr', tblFind: () => ['seat', 0], MARY_OWNERS: [{ id: 'a', name: '甲' }], tblLog() {}, tblResetSeats() {} };
vm.createContext(ctx);
vm.runInContext(src.slice(start, end) + `
this.SL_STRIPS = SL_STRIPS;
this.slWindow = slWindow;
this.slScore = slScore;
this.slPoolNorm = slPoolNorm;
this.slRollGridRng = slRollGridRng;
this.slReleaseRoll = slReleaseRoll;
this.slApplyPool = slApplyPool;
this.slView = slView;
`, ctx, { filename: 'slots.js' });
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function gridOf(stops) { return stops.map((stop, r) => ctx.slWindow(ctx.SL_STRIPS[r], stop)); }
let sum = 0;
const n = ctx.SL_STRIPS[0].length;
for (let s0 = 0; s0 < n; s0++) for (let s1 = 0; s1 < n; s1++) for (let s2 = 0; s2 < n; s2++) sum += ctx.slScore(gridOf([s0, s1, s2]), 8).pay;
if (sum !== 200880) throw new Error('JS 回收率 ' + sum);
const blank = ctx.slPoolNorm(null);
if (blank.pool !== 0 || blank.nextTrigger !== 500000 || blank.releaseLeft !== 0) throw new Error('JS 預設暗池');
const old = ctx.slPoolNorm({ pool: 220000 });
if (old.pool !== 220000 || old.nextTrigger !== 500000 || old.releaseLeft !== 0) throw new Error('JS 舊存檔');
const junk = ctx.slPoolNorm({ pool: 1.5, nextTrigger: 0, releaseLeft: -3 });
if (junk.pool !== 0 || junk.nextTrigger !== 500000 || junk.releaseLeft !== 0) throw new Error('JS 非法欄位');
const v = {};
ctx.slView({ g: { owner: 'a', seq: 1, last: null, pool: 9, nextTrigger: 9, releaseLeft: 9 }, seats: [{ chips: 1 }] }, 1, v);
for (const k of ['pool', 'nextTrigger', 'releaseLeft', 'slpool']) if (k in v.sl) throw new Error('JS slView 洩漏 ' + k);
const rng = mulberry32(1);
const pool = ctx.slPoolNorm(null);
const bet = 4000;
let guard = 0;
while (pool.releaseLeft <= 0) {
  const rolled = ctx.slRollGridRng(rng);
  const scored = ctx.slScore(rolled.grid, bet);
  const again = ctx.slScore(gridOf(rolled.stops), bet);
  if (scored.pay !== again.pay) throw new Error('JS 平常派彩不一致');
  ctx.slApplyPool(pool, bet, scored.pay, rng);
  if (++guard > 200000) throw new Error('JS 沒累到門檻');
}
const trig = pool.pool, rel = pool.releaseLeft;
if (!(rel / trig >= 0.50 - 1 / trig && rel / trig < 0.60)) throw new Error('JS 吐分比例 ' + rel + '/' + trig);
let spins = 0, wins = 0;
while (pool.releaseLeft > 0) {
  const left = pool.releaseLeft;
  const rolled = ctx.slReleaseRoll(bet, left, rng);
  if (rolled.stops.some((s, r) => s < 0 || s >= ctx.SL_STRIPS[r].length)) throw new Error('JS 停點越界');
  const scored = ctx.slScore(rolled.grid, bet);
  const again = ctx.slScore(gridOf(rolled.stops), bet);
  if (scored.pay !== again.pay || scored.full !== again.full || scored.hits.length !== again.hits.length) throw new Error('JS 吐分不是 slScore');
  if (scored.pay > 0) wins++;
  ctx.slApplyPool(pool, bet, scored.pay, rng);
  if (++spins > 100000) throw new Error('JS 吐分沒結束');
}
if (spins < 8) throw new Error('JS 吐分只有 ' + spins + ' 把');
if (pool.pool <= 0 || pool.nextTrigger !== pool.pool + 500000 || pool.releaseLeft !== 0) throw new Error('JS 結束狀態');
const rng2 = mulberry32(1);
const pool2 = ctx.slPoolNorm(null);
let phase = 0, second = 0;
for (let i = 0; i < 400000 && phase < 2; i++) {
  const was = pool2.releaseLeft > 0;
  const rolled = was ? ctx.slReleaseRoll(bet, pool2.releaseLeft, rng2) : ctx.slRollGridRng(rng2);
  const scored = ctx.slScore(rolled.grid, bet);
  ctx.slApplyPool(pool2, bet, scored.pay, rng2);
  if (!was && pool2.releaseLeft > 0) { phase++; if (phase === 2) second = pool2.pool; }
}
if (phase < 2 || second < 700000 || second > 780000) throw new Error('JS 第二輪 ' + second);
console.log(JSON.stringify({ rtpPay: sum, triggerPool: trig, releaseLeft: rel, releaseSpins: spins, wins, pool: pool.pool, nextTrigger: pool.nextTrigger, secondPool: second }));
"""


def run_js():
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    worker = os.path.join(root, "worker", "src", "index.js")
    proc = subprocess.run(["node", "-e", JS, worker], cwd=root, capture_output=True, text=True)
    if proc.returncode != 0:
        raise SystemExit(proc.stderr or proc.stdout)
    return json.loads(proc.stdout)


if __name__ == "__main__":
    main()
