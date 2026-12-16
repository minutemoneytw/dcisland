// DC島 — Cloudflare Worker 版伺服器
//   /api/config      給前端讀 client_id
//   /api/token       用 code 向 Discord 兌換 access_token，並順手回傳使用者名稱
//   /api/log         開發期信標（前端錯誤/步驟）→ 進 Worker 結構化日誌
//   /api/admin/logs  管理員查詢單一島的最近日誌（環形緩衝 200 筆）與吃角子老虎機暗池狀態
//   /ws              WebSocket → Durable Object（一座島＝一個實例，鍵：guild:channel）
//   其他              前端靜態檔（由 [assets] 直接服務）

import {
  MJ_MSGS, mjAct, mjTick, mjView, mjLeaveReplace, mjEnsureOpts, mjHostIdx, mjAttachLook,
} from './mahjong_table.js';
import {
  JY_BETS, JY_BUY_MULT, JY_MSGS, JY_PAY, JY_STATIONS, JY_TEST_CHIPS,
  jyStart, jyViewPatch, jyEvalSpin, jyApplySpinResult, jySimFsRemain, jyResolveQuiz, jyApplyDemo,
} from './journeyslots.js';
const json = (obj, status = 200, extraHeaders = null) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(extraHeaders || {}) },
  });

// ---- 開發者結構化 JSON 日誌（Workers Logs / wrangler tail / 管理員查詢 API 共用）----
const LOG_RING_MAX = 200;

function gameLog(category, event, data = {}, ring = null) {
  const src = data && typeof data === "object" ? data : {};
  const { room = null, uid = null, name = null, ...rest } = src;
  const entry = {
    ts: new Date().toISOString(),
    cat: String(category),
    ev: String(event),
    room: room == null ? null : String(room),
    uid: uid == null ? null : String(uid),
    name: name == null ? null : String(name),
    ...rest,
  };
  if (Array.isArray(ring)) {
    ring.push(entry);
    if (ring.length > LOG_RING_MAX) ring.splice(0, ring.length - LOG_RING_MAX);
  }
  console.log(JSON.stringify(entry));
  return entry;
}

function extractSessionToken(request) {
  const auth = request.headers.get("Authorization") || "";
  if (/^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, "").trim();
  const xs = request.headers.get("X-Session") || "";
  return xs.trim();
}

const attActor = att => ({
  uid: att && att.user ? att.user.id : null,
  name: (att && ((att.state && att.state.name) || att.nick || (att.user && att.user.name))) || null,
});

const seatActor = s => ({
  uid: (s && s.uid) || null,
  name: (s && s.name) || null,
});

function outfitChanges(prev, cur) {
  if (!prev || !cur) return null;
  const ch = {};
  if (prev.job !== cur.job) ch.job = cur.job;
  if (prev.weapon !== cur.weapon) ch.weapon = cur.weapon;
  if (prev.title !== cur.title) ch.title = cur.title;
  if (JSON.stringify(prev.pets || []) !== JSON.stringify(cur.pets || [])) ch.pets = cur.pets || [];
  const pl = prev.look || {}, cl = cur.look || {};
  for (const k of Object.keys(cl)) {
    if (pl[k] !== cl[k]) ch[k] = cl[k];
  }
  return Object.keys(ch).length ? ch : null;
}

// 與 client/js/main.js 的島尺寸一致（改一邊要改另一邊）
const COLS = 108, ROWS = 72;   // 前七座島半徑 ×1.5（2026-11-09）；要與 client/js/main.js、tools/dev_server.py 一致
const MAX_FURN = 500;        // 每個地形的擺設上限
const SIGN_MAX = 100;        // 看板文字上限（字）
const MAX_MSG = 16384;       // 單則訊息長度上限（字元）；裝飾模式的 commit 會一次帶多個操作
const MAX_OPS = 100;         // 一次 commit 最多處理幾個操作（超過的忽略，客戶端會分批送）
const MAX_PLAYERS = 64;      // 一座島同時在線上限
const RATE_MAX = 40;         // 每條連線每秒最多處理幾則訊息（state 約 12 則/秒）
const TERRAIN_RE = /^[a-z0-9_-]{1,24}$/;
const CELL = 32;             // 與 client/js/main.js 一致
const HIT_RANGE = 140;       // 打可破壞物件時，玩家離目標最遠幾 px（客戶端範圍 72，留給延遲）
const HIT_CD_MS = 300;       // 同一條連線兩次打擊最短間隔
const SIGN_CD_MS = 1000;     // 同一條連線兩次改看板的最短間隔（每次都寫 storage＋廣播整份擺設）
const FURN_OPEN_CD_MS = 300;   // 同一條連線兩次開關衣櫃／櫃子的最短間隔（每次都寫 storage＋廣播整份擺設）
// 保存擺設的令牌桶：每次 commit 都寫 storage＋廣播整份清單。客戶端一次保存最多分成約 19 批（草稿上限 1500 項／每批 80），
// 所以容許一次連發 COMMIT_BURST 批，之後每 COMMIT_REFILL_MS 回一批。dev_server.py 有同款（改一邊要改另一邊）
const COMMIT_BURST = 20;
const COMMIT_REFILL_MS = 500;

// ---- 島主（伺服器端同步）----
// 野外動物維持刻意不同步；島主會打死人，流程必須全島一致，由伺服器權威模擬：
// 被打 → 說台詞 → 反擊（樣式照 OWNER_TERRAINS：dash＝瞬移島緣＋龍衝；gaze＝原地開眼＋石化；beam＝原地讀條＋波動砲直線）→ 仇恨追殺 → 冷靜回閒晃。
// 客戶端只負責演出（移動插值、預警虛線）和自己有沒有被打到的判定（受害者自己死／自己石化，走既有 state.dead 同步）。
// 伺服器本來不知道島的形狀（世界由前端種子生成），由玩家上傳陸地位圖（RLE）；各客戶端的島相同，誰上傳都一樣。
// 每座地形各自的島主（地形 → 攻擊樣式；要與 client assets 的 terrain.json owner／mobs.json atk 一致）：
const OWNER_TERRAINS = { grass: "dash", night: "gaze", volcano: "beam", machine: "command" };
const D_CAST_MS = 2000;      // 龍衝的島緣鎖定（預警）持續時間（頭上有讀條，跟石化之瞳一樣 2 秒；與 client 的 OWNER_CAST 一致）
const D_GAZE_CAST_MS = 2000; // 石化之瞳的開眼預警持續時間（與 client 的 OWNER_GAZE_CAST 一致）
const D_BEAM_CAST_MS = 2000; // 波動砲的讀條持續時間（與 client 的 OWNER_BEAM_CAST 一致）
const D_COMMAND_CAST_MS = 2000; // 命令（行動／靜止命令）的讀條持續時間（與 client 的 OWNER_COMMAND_CAST 一致；檢定在各客戶端本地）
const D_DASH = 560;          // 龍衝速度 px/s（比仇恨追殺的 180 更快：高速掠過才有威嚇感）
const D_REST_MS = 700;       // 衝到底落地的停留時間
const D_WALK = 34;           // 閒晃散步速度 px/s（與 client 的 OWNER_WALK_SPEED 一致）
const D_WANDER_PAUSE = [1500, 4000];   // 每個路點之間站著休息的時間範圍 ms
const D_RAGE_MS = 12000;     // 龍衝冷卻：到點才能再觸發龍衝；冷卻期間被打進入仇恨追殺
const D_SAY_MS = 3000;       // 被打後先在原地說台詞的時間（說完才瞬移反擊）
// 台詞招式（黃金肥龍：skills.json 的 quoteChance＋mobs.json 的 lineSkills）：說完台詞後每 Q_GAP_MS 放一招（第一招在說完後 Q_GAP_MS）。
// 放招期間島主原地不動；範圍與傷害由各客戶端自判（main.js 的 QUOTE_*），伺服器只決定時間點與目標
const Q_GAP_MS = 3000;
const D_RESPAWN_MS = 30000;  // 島主被打倒後的重生秒數
const D_HP = 200;
const D_REGEN = 18;      // 島主每秒回血（用牆鐘 lazy 計算，DO 休眠也照補；約 7 人打不贏、8 人圍毆約 70 秒擊殺，client 的 OWNER_REGEN 與本機 dev_server 的 D_REGEN 要同值）
const D_CHASE = 180;         // 仇恨追殺速度 px/s（玩家走路 120／跑步 200：走路逃不掉，跑步才能拉開）
const D_CLAW_RANGE = 36;     // 爪擊範圍（前方扇形；約黃金肥龍大圖的 1/4）
const D_CLAW_MS = 1000;      // 爪擊間隔（每秒一下）
const D_CLAW_DMG = 2;        // 爪擊傷害（扣玩家 HP；被打倒由各客戶端自判，伺服器只廣播爪擊事件）
const D_AGGRO_MS = 5000;     // 仇恨換人週期：打牠的人有複數時，隨機換下一個攻擊者
const D_DROPOUT = 30000;     // 超過這時間沒有人攻擊島主：脫離仇恨回閒晃
const D_RANGE = 100;         // 玩家打島主的攻擊距離（客戶端以武器尖端為準：判定圈 58 + 武器伸出 30 = 88，留延遲）
const D_DRIFT_TOLER = 600;   // 客戶端宣稱的龍位置與伺服器的最大容差（漏接一個路點事件的落後量）
const D_STAFF_RANGE = 440;   // 法杖（遠距詠唱）打島主的最大距離：客戶端射程 320 + 判定圈 58 + 緩衝；只有 state.weapon＝staff 的連線才適用
const D_CD_MS = 300;         // 同一條連線兩次打島主的最短間隔
const skillLvMul = lv => 1 + Math.floor((Math.max(1, Math.floor(lv)) - 1) / 3) / 2;   // 職業技能的等級倍率（2026-11-15 使用者要求：技能也要吃等級加成）：每 3 級 +50%，與 client 的 skillMul、dev_server 的 skill_lv_mul 同式
const D_HIT_SANITY = 1e6;   // 一般攻擊打島主／深海魚人的傷害：2026-11-14 使用者要求取消攻擊上限（信任客戶端，等級／職業／武器加成怎麼算都收），這個只擋 Infinity／亂填的天文數字，不是玩法上限
const D_PROVOKE_CD_MS = 15000;   // 挑釁冷卻（每條連線；與 dev_server.py 的 D_PROVOKE_CD 一致）
const D_DEBUFF_MS = 10000;        // 破綻／降傷的持續時間（與 client 的 ROLE_DEBUFF.dur 一致）
const D_DEBUFF_CD_MS = 30000;     // 破綻／降傷冷卻（每條連線、每種各算）
// 職業技能打島主／深海魚人：技能標記 sk＋職業驗證＋每條連線的冷卻（略短於客戶端，吸收延遲）；不受一般攻擊的 D_CD_MS 限制
// range＝玩家到島主（或我們看到的島主位置）的最大距離。與 client 的 JOB_SKILLS 數值一致
const SKILL_HITS = {
  ninjutsu: { job: "ninja", dmg: 6, cdMs: 19000, range: 170 },       // 忍術：身邊 80px＋判定圈 58＋緩衝
  jump: { job: "dragoon", dmg: 5, cdMs: 14000, range: 170 },        // 龍騎士高跳：落在敵人身上
  poison: { job: "bard", dmg: 1, cdMs: 2700, range: 2000 },          // 吟遊詩人上毒：每 3 秒跳一次（每跳都送一次；持續傷害不看距離）
};
const D_PROVOKE_RANGE = 240;     // 挑釁距離（比攻擊距離寬：把島主拉過來的是「聲東擊西」，不需要貼臉）
const D_SAVE_MS = 2000;      // 熱路徑（被打／爪擊／追腿／回血）寫 storage 的最短間隔；其餘變動標 dirty，由鬧鐘補寫
const SEQ_BLOCK = 50;        // 連線編號一次預留幾個再寫 storage（不必每次連線都寫）
const D_CENTER = [(COLS / 2 - .5) * CELL, (ROWS / 2 - .5) * CELL];

// ---- 釣上來的敵對怪物（lurker；fish.json 的 lurker／lurkerChance 決定是誰、多常出現）----
// 拉竿成功時極低機率釣到牠：落在浮標旁最近的陸地，直接追殺釣到牠的人（仇恨換人、爪擊與島主同一套規則），
// L_DROPOUT 內沒人打牠就原地消失；被打倒也消失，不重生。每個地形同時最多一隻；沒有人在該地形時直接消失。
// 只放記憶體不存 storage：牠存在時一定在追殺（鬧鐘每 1 秒內就醒一次），DO 不會休眠；部署重啟弄丟了，客戶端幾秒沒收到事件也會自己移除。
// 常數與 dev_server.py 的 L_* 一致（改一邊要改另一邊）；client/js/main.js 的 LURK_* 也要一起看
// 強度以「一個人也打得倒」為準（釣魚通常是單人）：一般揮擊約 8 秒打死；貼身時每 1.5 秒抓一下、每下只扣 1（client 的 LURK_CLAW_DMG）
const L_HP = 20;              // 血量（與 mobs.json 的 hp 一致；以伺服器為準，spawn 事件會帶 max）
const L_CHASE = 150;          // 追殺速度 px/s（玩家走路 120 逃不掉、跑步 200 甩得掉；比島主慢一點）
const L_CLAW_RANGE = 30;      // 爪擊範圍
const L_CLAW_MS = 1500;       // 爪擊間隔（比島主的 1 秒慢）
const L_DROPOUT = 30000;      // 多久沒人打牠就原地消失（從最後一次被打起算；剛釣上來也算一次）
const L_RANGE = 90;           // 玩家打牠的最大距離（判定圈 40 + 武器伸出 30，留延遲）
const L_STAFF_RANGE = 400;    // 法杖打牠的最大距離（射程 320 + 判定圈 40 + 緩衝）
const jsRound = v => Math.floor(v + .5);   // 與前端 Math.round 同義（明寫以防其他語言實作四捨五入規則不同）

function dragonLand(v) {   // RLE 位圖 → Uint8Array（1＝陸地）；回 null 表示格式錯
  if (typeof v !== "string" || v.length > 20000) return null;
  const p = v.split(":");
  const land = new Uint8Array(COLS * ROWS);
  let val = p[0] === "1" ? 1 : 0, i = 0;
  for (let k = 1; k < p.length; k++) {
    const n = Number(p[k]);
    if (!(n > 0) || i + n > COLS * ROWS) return null;
    land.fill(val, i, i + n); i += n; val ^= 1;
  }
  return i === COLS * ROWS ? land : null;
}
// 島心沿角度找最後一格陸地（島緣）；演算法與 client/js/main.js 相同，兩邊結果一致
function dragonEdge(map, angle) {
  const cx = COLS / 2 - .5, cy = ROWS / 2 - .5;
  const ux = Math.cos(angle), uy = Math.sin(angle);
  let last = [cx, cy];
  for (let r = 1; r <= 44; r++) {
    const x = jsRound(cx + ux * r), y = jsRound(cy + uy * r);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
    if (!map[y * COLS + x]) break;
    last = [x, y];
  }
  return [last[0] * CELL + CELL / 2, last[1] * CELL + CELL / 2];
}
// 龍衝終點：沿方向找最後一格陸地（島邊緣對岸）
function dragonDashDest(map, fx, fy, ux, uy) {
  const gx = Math.floor(fx / CELL), gy = Math.floor(fy / CELL);
  let last = [gx, gy];
  for (let r = 1; r <= 50; r++) {
    const x = jsRound(gx + ux * r), y = jsRound(gy + uy * r);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
    if (!map[y * COLS + x]) break;
    last = [x, y];
  }
  return [last[0] * CELL + CELL / 2, last[1] * CELL + CELL / 2];
}

// 追殺腿的終點（釣上來的怪物用）：在陸地上時，直線前方連續 3 格是水就截在海邊（下一腿重新瞄準會繼續沿岸繞）。
// 規則與島主 aggroTick 裡的追腿相同（島主那段沒抽出來，避免動到現有島主流程）
function chaseDest(map, pos, tx, ty) {
  if (!map) return [tx, ty];
  const gx0 = Math.floor(pos[0] / CELL), gy0 = Math.floor(pos[1] / CELL);
  const onLand = gx0 >= 0 && gy0 >= 0 && gx0 < COLS && gy0 < ROWS && !!map[gy0 * COLS + gx0];
  if (!onLand) return [tx, ty];
  const steps = Math.max(1, Math.ceil(Math.hypot(tx - pos[0], ty - pos[1]) / CELL));
  let water = 0;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const gx = Math.floor((pos[0] + (tx - pos[0]) * t) / CELL), gy = Math.floor((pos[1] + (ty - pos[1]) * t) / CELL);
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS || !map[gy * COLS + gx]) {
      if (++water >= 3) { const tt = Math.max(0, (s - water) / steps); return [pos[0] + (tx - pos[0]) * tt, pos[1] + (ty - pos[1]) * tt]; }
    } else water = 0;
  }
  return [tx, ty];
}

// 管理員：Worker 環境變數 ADMIN_IDS（逗號分隔的 Discord 使用者 ID）。沒設就沒有管理員
function isAdminId(env, id) {
  return !!id && String(env.ADMIN_IDS || "").split(",").map(s => s.trim()).filter(Boolean).includes(String(id));
}

// 家具佔的格數（w×h）；rotSwap 的家具（床）朝左／右（dir 1／3）時寬高互換（2026-11-25；與 main.js 的 furnDimsOf、dev_server.py 的 furn_dims 一致）
function furnDim(d, dir) {
  return d && d.rot && (dir === 1 || dir === 3) ? { w: d.h, h: d.w } : d;
}
// 小物品（furniture.json 標 small；2026-12-07）：可以疊在一般家具上。重疊只在「同類之間」不允許（一格最多一件家具＋一件小物品）
const isSmall = (defs, type) => !!defs.get(type)?.small;
// 地毯（furniture.json 標 rug；2026-12-08）：放置條件同家具（陸地或水上有地板）；不佔位置（彼此、與家具都可重疊）、不能旋轉，撤除要帶 rug:true
const isRug = (defs, type) => !!defs.get(type)?.rug;
// 該格最上面那件的索引（小物品優先），沒有回 -1；旋轉用。與 main.js 的 furnTopIndex、dev_server.py 的 furn_top 一致
function furnTopIndex(items, defs, cell) {
  const covers = it => {
    const d = furnDim(defs.get(it.type) || { w: 1, h: 1 }, it.dir || 0);
    return cell[0] >= it.cell[0] && cell[0] < it.cell[0] + d.w && cell[1] >= it.cell[1] && cell[1] < it.cell[1] + d.h;
  };
  const i = items.findIndex(it => isSmall(defs, it.type) && covers(it));
  return i >= 0 ? i : items.findIndex(it => !isRug(defs, it.type) && covers(it));
}
// 家具座標以「格」為單位、可以是半格（2026-12-08）；佔地 w／h 也可能是 .5。地板仍是整格
const isHalfCell = c => Array.isArray(c) && c.length === 2 && Number.isInteger(c[0] * 2) && Number.isInteger(c[1] * 2) && typeof c[0] === "number" && typeof c[1] === "number";
// 對一份擺設清單套用單一操作（place / remove / clear），成功回 true。清空的權限在呼叫端檢查。
// ground(x,y)＝那格能不能放東西（陸地，或水上鋪了地板）；規則與 client/js/main.js 的 canPlaceIn、dev_server.py 的 edit_furn／commit_furn 一致
function applyFurnOp(items, defs, op, ground, wall) {   // wall(x,y)＝室內北牆正面（只有小物品能擺）
  const cell = op.cell;
  const validCell = isHalfCell(cell);
  // 佔地碰到的整格都要能放（陸地或水上有地板；小物品另外可以放在牆上）
  const grounded = (x, y, w, h, small) => {
    for (let gy = Math.floor(y); gy < y + h; gy++) for (let gx = Math.floor(x); gx < x + w; gx++) if (!ground(gx, gy) && !(small && wall && wall(gx, gy))) return false;
    return true;
  };
  if (op.t === "place") {
    const def = defs.get(String(op.type));
    if (!def || !validCell || items.length >= MAX_FURN) return false;
    const [x, y] = cell;
    const pd = Number.isInteger(op.dir) && op.dir >= 1 && op.dir <= 3 ? op.dir : 0;
    const fd = furnDim(def, pd);
    if (x < 0 || y < 0 || x + fd.w > COLS || y + fd.h > ROWS) return false;
    if (ground && !grounded(x, y, fd.w, fd.h, !!def.small)) return false;   // 水上要有地板
    for (const it of def.rug ? [] : items) {
      const d = furnDim(defs.get(it.type), it.dir || 0);
      if (!d || isRug(defs, it.type) || isSmall(defs, it.type) !== !!def.small) continue;
      if (x < it.cell[0] + d.w && it.cell[0] < x + fd.w && y < it.cell[1] + d.h && it.cell[1] < y + fd.h) return false;
    }
    const it = { type: String(op.type), cell: [x, y] };
    if (pd) it.dir = pd;   // 朝向 1 左／2 背／3 右（沒有＝0 正面；2026-11-15）
    items.push(it);
    return true;
  }
  if (op.t === "rotate") {   // 旋轉已擺好的家具：dir 0～3（0＝正面，存成沒有 dir 欄位）；點到家具任一格都算
    if (!validCell || !Number.isInteger(op.dir) || op.dir < 0 || op.dir > 3) return false;
    const it = items[furnTopIndex(items, defs, cell)];
    if (!it || (it.dir || 0) === op.dir) return false;
    const od = furnDim(defs.get(it.type) || { w: 1, h: 1 }, it.dir || 0), nd = furnDim(defs.get(it.type) || { w: 1, h: 1 }, op.dir);
    if (od.w !== nd.w || od.h !== nd.h) {   // 寬高互換（床）：新佔到的格子要在範圍內、水上有地板、沒被別的家具佔住（左上角不動）
      const [x, y] = it.cell;
      if (x + nd.w > COLS || y + nd.h > ROWS) return false;
      if (ground && !grounded(x, y, nd.w, nd.h, isSmall(defs, it.type))) return false;
      for (const o of items) {
        if (o === it || isRug(defs, o.type) || isSmall(defs, o.type) !== isSmall(defs, it.type)) continue;
        const d = furnDim(defs.get(o.type) || { w: 1, h: 1 }, o.dir || 0);
        if (x < o.cell[0] + d.w && o.cell[0] < x + nd.w && y < o.cell[1] + d.h && o.cell[1] < y + nd.h) return false;
      }
    }
    if (op.dir) it.dir = op.dir; else delete it.dir;
    return true;
  }
  if (op.t === "remove") {
    if (!validCell) return false;
    // op.small＝只收該格的小物品；否則收該格的家具，連同放在它上面的小物品（該格沒有家具就收小物品）。與 main.js、dev_server.py 一致
    const covers = (o, c) => {
      const d = furnDim(defs.get(o.type) || { w: 1, h: 1 }, o.dir || 0);
      return c[0] >= o.cell[0] && c[0] < o.cell[0] + d.w && c[1] >= o.cell[1] && c[1] < o.cell[1] + d.h;
    };
    if (op.rug === true) {   // 只收該格最上面（最後放）的地毯
      for (let k = items.length - 1; k >= 0; k--) if (isRug(defs, items[k].type) && covers(items[k], cell)) { items.splice(k, 1); return true; }
      return false;
    }
    const host = op.small === true ? null : items.find(o => !isSmall(defs, o.type) && !isRug(defs, o.type) && covers(o, cell));
    const center = o => { const d = furnDim(defs.get(o.type) || { w: 1, h: 1 }, o.dir || 0); return [o.cell[0] + d.w / 2, o.cell[1] + d.h / 2]; };   // 小物品中心點落在家具佔地上＝放在它上面
    if (host) {
      for (let k = items.length - 1; k >= 0; k--) if (items[k] === host || (isSmall(defs, items[k].type) && covers(host, center(items[k])))) items.splice(k, 1);
      return true;
    }
    const i = items.findIndex(o => isSmall(defs, o.type) && covers(o, cell));
    if (i < 0) return false;
    items.splice(i, 1);
    return true;
  }
  if (op.t === "clear") { items.length = 0; return true; }
  return false;
}

// 地板層：每格一種地板（鍵＝y*COLS+x，值＝地板 id）。op＝{t:"floor", cell:[x,y], type:"wood"|null}（null＝拆除）
// 多格地板（floors.json 標 w/h，例如地毯 2×2）只在錨點格（左上）存一筆，其餘格子視為被它蓋住：
// 多格地板彼此不重疊、單格地板不能鋪在多格地板上；鋪多格地板會取代範圍內的單格地板；拆除點到任一格就整塊拆。
// 地板可以鋪在水上；水上那格有家具時不能拆（要先拿走家具），陸地上的地板不受限制。
// 規則與 client/js/main.js 的 applyFloorOp、dev_server.py 的 edit_floor 一致（改一邊要改另一邊）
const FLOOR_MAX = 4;   // 多格地板的最大邊長
function floorAt(floor, sizes, x, y) {   // 蓋住 (x,y) 的地板錨點 key，沒有回 -1
  for (let dy = 0; dy < FLOOR_MAX; dy++) for (let dx = 0; dx < FLOOR_MAX; dx++) {
    const ax = x - dx, ay = y - dy;
    if (ax < 0 || ay < 0) continue;
    const id = floor.get(ay * COLS + ax);
    if (id === undefined) continue;
    const s = sizes.get(id) || { w: 1, h: 1 };
    if (dx < s.w && dy < s.h) return ay * COLS + ax;
  }
  return -1;
}
function applyFloorOp(floor, sizes, op, items, defs, land) {   // land＝島形位圖（1＝陸地），沒有就不檢查水上家具
  const cell = op.cell;
  if (!Array.isArray(cell) || cell.length !== 2 || !Number.isInteger(cell[0]) || !Number.isInteger(cell[1])) return false;
  const [x, y] = cell;
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
  if (op.type === null) {
    const k = floorAt(floor, sizes, x, y);
    if (k < 0) return false;
    if (land && items) {   // 拆掉後水上那格會沒有地板：上面有家具就不能拆
      const ax = k % COLS, ay = Math.floor(k / COLS), s = sizes.get(floor.get(k)) || { w: 1, h: 1 };
      for (let dy = 0; dy < s.h; dy++) for (let dx = 0; dx < s.w; dx++) {
        const cx = ax + dx, cy = ay + dy;
        if (cx < COLS && cy < ROWS && !land[cy * COLS + cx] && cellHasFurn(items, defs, [cx, cy])) return false;
      }
    }
    return floor.delete(k);
  }
  const s = typeof op.type === "string" && sizes.get(op.type);
  if (!s || x + s.w > COLS || y + s.h > ROWS) return false;
  const cov = [];
  for (let dy = 0; dy < s.h; dy++) for (let dx = 0; dx < s.w; dx++) {
    const k = floorAt(floor, sizes, x + dx, y + dy);
    if (k < 0) continue;
    const t = sizes.get(floor.get(k)) || { w: 1, h: 1 };
    if (t.w * t.h > 1) return false;   // 壓到多格地板（地毯）：不重疊
    cov.push(k);
  }
  if (s.w * s.h === 1 && cov.length === 1 && floor.get(cov[0]) === op.type) return false;   // 同一種，沒變
  for (const k of cov) floor.delete(k);
  floor.set(y * COLS + x, op.type);
  return true;
}
const floorToList = floor => [...floor].map(([k, id]) => [k % COLS, Math.floor(k / COLS), id]);

// 該整格有沒有被家具佔到（家具座標與佔地可能是半格）
function cellHasFurn(items, defs, cell) {
  return items.some(it => {
    const d = furnDim(defs.get(it.type) || { w: 1, h: 1 }, it.dir || 0);
    return cell[0] + 1 > it.cell[0] && cell[0] < it.cell[0] + d.w && cell[1] + 1 > it.cell[1] && cell[1] < it.cell[1] + d.h;
  });
}
// ---- 玩家 state 封包白名單：伺服器原樣轉發前先過濾（欄位、型別、範圍、長度）----
// 防灌流量（單則上限 16KB 會被廣播給全島）、防 NaN 座標，也避免超過 DO attachment 的 2KB 上限（寫入會丟例外）。
// 欄位要與 client/js/net.js 的 myState() 一致（改一邊要改另一邊）；dev_server.py 有同款 sanitize_state
const ID_RE = /^[a-z0-9_-]{1,24}$/;
const NAME_MAX = 24;
// 暱稱（2026-11-13，使用者要求）：跟著 Discord 帳號（Registry 的 nick:<uid>），只改「顯示名稱」——state.name 對登入者＝暱稱，沒設就是 Discord 名稱；
// 身分仍是 uid（管理員、XP、圖鑑、排行榜去重都看 uid，與名稱無關）。不擋撞名。與 tools/dev_server.py 的 nick_clean 同一套
const NICK_MAX = 12, NICK_CD_MS = 2000;
// 冒險者酒吧：島主討伐委託（2026-12-04，docs/todo-bounty.md 階段 3）。降 n 級（從 Lv L）的賞金＝250·n·(2L−n+1)（m＝0.5）；最多降到 Lv5；時限 7 天；撤銷付 5 成違約金
const OB_MAX_MS = 14 * 86400000, OB_HERO_WAIT_MS = 3 * 86400000, OB_HERO_RETRY_MS = 86400000;   // 階段 4：總期限上限 14 天（從最初提出起算）、沒人接 3 天後勇者出動、放棄／失敗後 1 天再出動
const obEnd = (at, last) => Math.min(last + OB_MS, at + OB_MAX_MS);   // 到期＝min(最後一次疊加＋7 天, 最初提出＋14 天)
const HERO_JOBS = ["騎士", "戰士", "白魔法師", "賢者", "忍者", "龍騎士", "吟遊詩人", "黑魔法師"], HERO_RACES = ["人類", "妖精", "貓族", "矮人", "巨人"];   // 勇者的職業／種族（接下當下隨機抽；固定穿職業裝備）
const HERO_WIN = ["小事一樁，島主已經回去反省了。", "這位島主比傳說中好打。", "順手解決了，賞金我就心領了（其實是被櫃檯收走）。", "打完收工，請不用找我。",
  "島主被我打得連聲求饒，賞金當作保護費收下了。", "輕輕鬆鬆，連劍都沒拔完。", "島主說下次會乖，我選擇相信。", "收工！今晚酒館的第一杯算委託人請客。", "打到一半島主就開始求饒，我也不好意思繼續。", "就這點程度也敢叫島主？回去練練再來。", "整場戰鬥只花了一杯茶的時間。", "島主倒下前問我是誰，我說我只是路過的。", "島主認輸時還遞了杯茶給我，我婉拒了。", "沒什麼，只是剛好有空。", "島主的招式我早就看膩了，輕鬆閃過。", "打完才想起來忘了報名字，那就當我是路過的勇者吧。", "委託人，你的願望我收到了。", "島主癱坐在地上，說他要去重新鍛鍊。", "勝利的滋味，比酒吧的啤酒還痛快。", "賞金被櫃檯收走也沒關係，名聲才是無價的。"];
const HERO_FAIL = ["被島主打得落荒而逃，改天再來。", "裝備忘在旅店了，明天再戰。", "島主比想像中強，下一位勇者會接手。", "迷路迷到天黑，沒找到島主。",
  "剛踏進島主的地盤就被一巴掌拍飛，今天先到這。", "武器忘了磨，砍起來像在拍灰塵。", "走到半路肚子餓，吃完飯就睡著了。", "島主的台詞太長，我聽到睡著了。", "被島主瞪了一眼，腿軟走不動。", "傳送卷軸用完了，只好走路回去。", "發現自己等級不夠，先回去練功。", "在島上被小動物追著跑，沒能見到島主。", "被島主的氣勢嚇到，轉身就跑，這不丟臉。", "路上遇到暴風雨，行程延後。", "藥水喝光了，改天補貨再來。", "看錯地圖，爬到別座島去了。", "戰到一半抽筋，需要休息一天。", "島主說今天心情不好，勸我改天再來。", "假裝肚子痛成功撤退，下一位請加油。", "帶的乾糧被烏鴉叼走了，沒力氣打。"];
const OB_MS = 7 * 86400000, OB_MIN_LV = 5, OB_PENALTY = 0.5, OB_MSG_MAX = 60, OB_CD_MS = 400, OB_INBOX_MAX = 20;
const OB_URGENT = 0.2;   // 急件（2026-12-08）：委託人加價＝目前賞金總額的 2 成（成功才收走，勇者失敗就退回），不知名的勇者立刻出動；每份委託限一次
const obNoteText = it => ({
  taken: `${it.by} 接下了你的「${it.name}」討伐委託`, released: `承接者放棄了你的「${it.name}」討伐委託，它回到了布告欄`,
  done: `「${it.name}」討伐成功！${it.by} 領走了賞金${it.msg ? `，留言：${it.msg}` : ""}`, expired: `你的「${it.name}」討伐委託到期了，${it.amt} 籌碼已全額退回`,
  expired_taker: `你承接的「${it.name}」討伐委託到期了`, cancelled: `「${it.name}」討伐委託被委託人撤銷了，你獲得違約金 ${it.pen} 籌碼`,
  stacked: `${it.by} 疊加了你的「${it.name}」討伐委託，總降級數變成 ${it.n} 級`, hero_done: `「${it.name}」被${it.by}討伐了（降 ${it.n} 級）：${it.msg}`, cancelled_stack: `你疊加的「${it.name}」討伐委託被撤銷了，${it.amt} 籌碼已全額退回`,
})[it.k] || "委託通知";
const BAR_MENU = { atk: 400, def: 400, luck: 400 };   // 冒險者酒吧餐飲價目（籌碼；2026-12-04 階段 5）：id → 價格。效果（傷害／防禦／幸運，約 60 秒）在客戶端，伺服器只負責收錢
const obCost = (L, n) => 250 * n * (2 * L - n + 1);
const obXpAtLv = lv => 5 * (lv - 1) * (lv + 2);   // Lv 起點的累積 XP（dlXpNeed 的前綴和）
const BTY_WEEK_MS = 7 * 86400000, BTY_N_FIXED = 20, BTY_N_SCALED = 5, BTY_KILL_CD_MS = 150;   // 怪物委託（2026-12-04）：一週一份、固定素質的怪 20 隻／隨島主等級的怪 5 隻；擊倒回報每連線最短間隔
const nickClean = v => (typeof v === "string" ? v.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, NICK_MAX) : "");
const D8 = ["down", "down_right", "right", "up_right", "up", "up_left", "left", "down_left"];   // 與 client 的 CHAR_DIR8 一致
const num = (v, lo, hi, fb) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb);
const idOr = (v, fb) => (typeof v === "string" && ID_RE.test(v) ? v : fb);
const HEX_RE = /^#[0-9a-f]{6}$/i;
const hexOr = v => (typeof v === "string" && HEX_RE.test(v) ? v.toLowerCase() : null);
// 職業 → 職能（與 client/assets/jobs/jobs.json 一致；新增職業要在這裡與 dev_server.py 的 JOB_ROLE 一起加，否則會被當成預設職業）
const JOB_ROLE = { knight: "tank", warrior: "tank", whitemage: "healer", sage: "healer", ninja: "melee", dragoon: "melee", bard: "ranged", blackmage: "ranged" };
const JOB_LEGACY = { tank: "knight", healer: "whitemage", dps: "ninja" };   // 舊客戶端的職業 id
const JOB_DEFAULT = "ninja";
const jobOr = v => (JOB_ROLE[v] ? v : JOB_LEGACY[v] || JOB_DEFAULT);
const roleOf = st => JOB_ROLE[st && st.job] || null;
const RANGED_WEAPONS = ["staff", "scepter", "tome", "harpbow"];   // 遠距攻擊的武器（法杖、咒杖、魔導書、豎琴弓）：放寬打島主／深海魚人的距離
const PETS_MAX = 5;   // state.pets：跟隨寵物的 id 清單（扭蛋寵物，只轉發給同地形的人各自畫；上限與 client/assets/pets/pets.json 的 max 一致）
const FX_MAX = 8;   // state.fx：持續型技能效果的 id 清單（只轉發給同地形的人畫特效）
function sanitizeState(s, prev) {
  prev = prev || {};
  const look = s.look && typeof s.look === "object" ? s.look : {};
  const pl = prev.look || {};
  return {
    x: num(s.x, 0, COLS * CELL, prev.x ?? D_CENTER[0]),
    y: num(s.y, 0, ROWS * CELL, prev.y ?? D_CENTER[1]),
    dir: s.dir === -1 ? -1 : 1,
    moving: !!s.moving,
    z: num(s.z, 0, 200, 0),
    name: typeof s.name === "string" ? s.name.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, NAME_MAX) : (prev.name || ""),
    look: {
      skin: idOr(look.skin, pl.skin || "light"),
      gender: look.gender === "female" ? "female" : "male",   // 性別（素體男女）
      race: ["human", "elf", "cat", "lalafell", "giant", "human2", "elf2", "cat2", "dwarf2", "giant2"].includes(look.race) ? look.race : "human",   // 種族（人類/精靈/貓族/拉拉肥/巨人/新人類/新妖精/新貓族/新矮人/新巨人）
      hair: idOr(look.hair, pl.hair || "hair1"),
      shirt: Math.round(num(look.shirt, 0, 99, pl.shirt ?? 0)),
      pants: Math.round(num(look.pants, 0, 99, pl.pants ?? 0)),
      hat: idOr(look.hat, null),          // 顯示中的帽子 id（裝備或外觀，客戶端已決定好；null＝沒戴）
      top: idOr(look.top, null),          // 顯示中的上衣 id（null＝預設款）
      bottom: idOr(look.bottom, null),    // 顯示中的褲子 id（null＝預設款）
      shoe: idOr(look.shoe, null),        // 顯示中的鞋子 id（null＝預設款）
      face: idOr(look.face, "normal"),    // 臉型（頭型）id
      eyes: idOr(look.eyes, "default_brown"),   // 眼睛（表情_顏色）id
      hatC: hexOr(look.hatC),             // 換色色碼（null＝原色）
      topC: hexOr(look.topC),
      botC: hexOr(look.botC),
      shoeC: hexOr(look.shoeC),
      hatC2: hexOr(look.hatC2),           // 第二個換色色碼（雙換色，2026-11-30；null＝原色；舊客戶端沒帶就是 null）
      topC2: hexOr(look.topC2),
      botC2: hexOr(look.botC2),
      shoeC2: hexOr(look.shoeC2),
      wlook: idOr(look.wlook, null),      // 武器外觀 id（同類型才會畫，由客戶端判斷）
      hairC: hexOr(look.hairC),           // 調色盤自訂的髮色（null＝用選的那一色）
      eyeC: hexOr(look.eyeC),             // 調色盤自訂的眼睛顏色
    },
    d8: D8.includes(s.d8) ? s.d8 : null,  // 畫面用的 8 方向朝向（只轉發；玩法看 face）
    weapon: idOr(s.weapon, "hands"),
    pose: s.pose === "sit" || s.pose === "sleep" ? s.pose : null,
    face: s.face === "up" || s.face === "side" ? s.face : "down",
    seat: idOr(s.seat, null),
    job: jobOr(s.job),                     // 職業：白名單（JOB_ROLE），舊客戶端的 tank/healer/dps 轉成騎士/白魔法師/忍者，不合法＝忍者（挑釁等職能驗證靠這欄）
    pets: Array.isArray(s.pets) ? s.pets.filter(v => typeof v === "string" && ID_RE.test(v)).slice(0, PETS_MAX) : [],   // 跟隨寵物 id 清單：只轉發（別人的畫面各自模擬跟隨，不傳座標）
    emote: s.emote && typeof s.emote === "object" && typeof s.emote.id === "string" && ID_RE.test(s.emote.id)   // 頭上的表情符號 {id, n}：只轉發（n＝第幾次發，對方靠它分辨又發了一次）
      ? { id: s.emote.id, n: Math.round(num(s.emote.n, 0, 1e9, 0)) } : null,
    fx: Array.isArray(s.fx) ? s.fx.filter(v => typeof v === "string" && ID_RE.test(v)).slice(0, FX_MAX) : [],   // 持續型技能效果（翅膀、護盾…）：只轉發
    circle: s.circle && typeof s.circle === "object"   // 黑魔法師的魔法陣位置（只轉發）
      ? { x: num(s.circle.x, 0, COLS * CELL, 0), y: num(s.circle.y, 0, ROWS * CELL, 0) } : null,
    title: idOr(s.title, null),            // 稱號 id（null＝不顯示；只轉發 id，文字由各客戶端查 titles.json，解鎖與否不驗證）
    hp: Math.round(num(s.hp, 0, 20, 10)),
    dead: s.dead ? 1 : 0,
    // 釣魚：浮標位置與階段（只轉發給同地形的人畫圖；釣到什麼由伺服器的 fish 訊息決定）
    fish: s.fish && typeof s.fish === "object" && FISH_PHASES.includes(s.fish.ph)
      ? { x: num(s.fish.x, 0, COLS * CELL, 0), y: num(s.fish.y, 0, ROWS * CELL, 0), ph: s.fish.ph, ...(FISH_TUG.includes(s.fish.r) ? { r: s.fish.r } : {}) } : null,   // r＝上鉤那條魚的稀有度（只有罕見／稀有才帶；別人頭上畫「!!」「!!!」用，只轉發）
    // 等級（名牌顯示用）：登入者由伺服器以存檔的 XP 覆寫；訪客照客戶端報的（只影響顯示）
    lvl: Math.max(1, Math.round(num(s.lvl, 1, 2000, prev.lvl ?? 1))),
  };
}

// ---- 等級與 XP（2026-11-06 規劃；第 2 步：登入者的 XP 由伺服器權威記帳，動值都經 Registry）----
// 非主動怪是「刻意不同步」的本機動物，伺服器驗證不到擊倒屬實：信任事件＋夾頻（XP_MOB_CD_MS，2026-11-07 使用者同意）
const CRAFT_KINDS = ["mat", "furn", "rec"];   // 合成解鎖紀錄的三類：素材／家具／配方（素材圖鑑＋配方筆記；2026-11-07）
const CRAFT_MAX = 300;                    // 每類最多存幾筆（存檔安全閥；客戶端信任事件，不驗證 id 是否真的存在）
const CRAFT_SYNC_MAX = 100;               // craftsync 每類一次最多收幾筆
// 擊倒島主紀錄（2026-11-09，使用者要求跟其他成就一樣跟著帳號）：Registry 的 kills:<uid> = {地形: 時間}（有島主的地形，見 OWNER_TERRAINS）。
// 只有伺服器親眼看到的擊倒才算：島主倒下時 30 秒內的參與者由伺服器記帳（本機舊紀錄不上傳，使用者定：重打就重打）。客戶端用 terrain.json 的 owner 換成島主 id
const isOwnerTerrain = t => Object.prototype.hasOwnProperty.call(OWNER_TERRAINS, String(t));
const XP_MAX = 200000;                  // XP 總量上限（防灌分的保險；等級無上限是設計，這裡只是存檔安全閥）
// 籌碼經濟（2026-11-16，使用者定）：從事所有有經驗值的事情都會送籌碼，籌碼＝經驗值×100；賭博系列遊戲（小瑪莉…）拿它下注。
// 存 Registry 的 chips:<uid>；負 XP 不追溯扣籌碼（已送的不收回）。
const CHIPS_PER_XP = 100;
const CHIPS_MAX = XP_MAX * CHIPS_PER_XP;   // 籌碼上限（跟著 XP 上限走，防灌分的保險）
const XP_MOB_CD_MS = 1000;              // 擊倒非主動怪的 XP 冷卻（每條連線；每來源每秒最多 1 次）
const XP_XPE_MAX = 25;                  // 擊倒非主動怪單次事件的 XP 上限（防亂報；2026-11-09 事件帶 n：會反擊的野怪＝島主經驗 1/10，使用者同意延伸）
const DEATH_CREDIT_MIN_MS = 25000;      // 同一條連線的「倒地記帳」（餵島主 XP／魚人升級）最短間隔：復活要 30 秒，正常玩法不會更密；擋住反覆切 state.dead 灌島主等級
const XP_NEED = lv => 10 + 5 * (lv - 1);   // 每級需求 XP；與 client/js/main.js、dev_server.py 相同（改記得三邊都改）
function xpInfo(xp) {                   // XP 換等級：與 client 的 lvInfo 同演算法
  let lv = 1, rest = Math.max(0, Math.floor(xp ?? 0));
  while (lv < 2000 && rest >= XP_NEED(lv)) { rest -= XP_NEED(lv); lv++; }
  return { lv, cur: rest, need: XP_NEED(lv) };
}
// 死亡扣款（與 client 的 loseExp 同值）：扣「升這級還需要的 XP」5%，整數、至少 1、最低扣到 0 不掉級
const xpDeathLoss = xp => { const i = xpInfo(xp); return Math.min(i.cur, Math.max(1, Math.ceil(i.need * .05))); };

// ---- 島主與深海魚人的等級（第 3 步；與 tools/dev_server.py、client/js/main.js 同式，三邊一起改）----
// 島主：等級跟島主狀態存一起（dragon:<地形> 加 xp 欄位），永不重置、無上限；擊倒玩家得 XP＝10＋2×受害者等級。
// 每級需求 20＋10×(Lv−1)；每級血量上限 +25（基礎 D_HP）；爪擊與台詞招式每 2 級 +1（命令檢定不隨等級變強：倒地不看血量）
const DL_HP_UP = 25;
const dlXpNeed = lv => 20 + 10 * (lv - 1);
function dlLv(xp) {   // XP 無上限直算：XP_MAX 200000 也只到約 200 級，迴圈安全
  let lv = 1, rest = Math.max(0, Math.floor(xp ?? 0));
  while (rest >= dlXpNeed(lv)) { rest -= dlXpNeed(lv); lv++; }
  return lv;
}
const dragonMaxHp = d => D_HP + DL_HP_UP * (dlLv(d.xp) - 1);   // 目前等級的血量上限（回血夾這裡）
const dlDmgBonus = lv => Math.floor((Math.max(1, Math.floor(lv)) - 1) / 2);   // 島主爪擊／台詞招式的等級傷害加成
// 深海魚人：session 制——等級只在「這一隻」存活期成長（每殺 1 人 +1 級），消失／被打倒就重來（只放記憶體，天然重置）。
// 每級血量上限 +5（基礎 L_HP）；爪擊每 3 級 +1
const L_HP_UP = 5;
const lurkDmgBonus = lv => Math.floor((Math.max(1, Math.floor(lv)) - 1) / 3);
const lurkerMaxHp = L => L_HP + L_HP_UP * ((L.lvl || 1) - 1);
// 擊倒獎勵：玩家擊倒島主／魚人由伺服器發 XP 給「30 秒內打過牠、還在線沒死」的所有參與者（與擊倒稱號的參與擊倒同一批；
// 訪客不進 Registry，grantXp 自然跳過，客戶端會在 dead 事件本機補發）
const ownerKillXp = lv => 20 + 5 * lv;
const lurkKillXp = lv => 4 + 2 * lv;
// 一般攻擊打島主／魚人的夾值隨攻擊者等級放寬：每 3 級 +1（與 client 的 lvAtkBonus 同式）
const dlHitMax = lvl => D_HIT_SANITY;   // 不再隨等級夾值（保留函式名讓兩處呼叫不用動）
// 島主 hp 廣播：把等級與血量上限一起帶出（升級時客戶端靠這則跟上）
const dragonHpMsg = d => ({ t: "dragon", ev: "hp", hp: d.hp, lvl: dlLv(d.xp), max: dragonMaxHp(d) });

// ---- 釣魚（魚類圖鑑）----
// 釣到什麼由伺服器抽（client/assets/fish/fish.json）；登入（hello 驗證過）的人記進全域 Registry（依 Discord 帳號），訪客只回結果。
// 演算法與 client/js/main.js 的 rollFish、dev_server.py 的 roll_fish 一致（改一邊要改另一邊）
const FISH_PHASES = ["wait", "bite", "reel"];
const FISH_CD_MS = 2500;     // 同一條連線兩次釣魚結果的最短間隔（拋竿到上鉤最快 3 秒）
// 有拉扯小遊戲的稀有度（客戶端 main.js 的 TUG.tier、dev_server.py 的 FISH_TUG 要一致）：這些稀有度的魚不算脫鉤（escape）
const FISH_TUG = ["uncommon", "rare"];
function rollFish(db, terrain) {
  const fc = (db.foreignChance || {})[terrain];   // 和平島等：極低機率改釣別座島的魚（圖鑑記在那座島，不擴充自己的）
  if (fc && Math.random() < fc) { const others = Object.keys(db.terrains || {}).filter(k => k !== terrain && (db.terrains[k] || []).length); if (others.length) terrain = others[Math.floor(Math.random() * others.length)]; }
  const list = (db.terrains || {})[terrain] || [];
  if (!list.length) return { terrain, escaped: true };
  const rars = Object.entries(db.rarity || {}).filter(([k]) => list.some(f => f.rarity === k));
  let r = Math.random() * rars.reduce((s, [, v]) => s + v.weight, 0), rar = rars[rars.length - 1][0];
  for (const [k, v] of rars) { if ((r -= v.weight) < 0) { rar = k; break; } }
  if (!FISH_TUG.includes(rar) && Math.random() < (db.escape || 0)) return { terrain, escaped: true };   // 脫鉤：有拉扯小遊戲的稀有度不算（2026-11-17 使用者定），所以稀有度抽完才判
  const cands = list.filter(f => f.rarity === rar), f = cands[Math.floor(Math.random() * cands.length)];
  const size = Math.round((f.size[0] + (f.size[1] - f.size[0]) * Math.random() ** 1.6) * 10) / 10;
  return { terrain, id: f.id, size, rarity: rar };
}
const SESSION_TTL_MS = 12 * 3600 * 1000;   // 簽章憑證有效期

// ---- 身分憑證：/api/token 兌換成功後簽發，/ws 的 hello 訊息驗證 ----
// 格式：base64url(JSON{id,name,exp}) + "." + base64url(HMAC-SHA256)；密鑰為 env.SESSION_SECRET
// 沒設密鑰時不簽發（維持訪客模式），不影響既有功能。
const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = str => Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const hmacKey = secret => crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

async function signSession(env, user) {
  if (!env.SESSION_SECRET || !user) return null;
  const body = b64u(new TextEncoder().encode(JSON.stringify({ id: String(user.id), name: String(user.name), exp: Date.now() + SESSION_TTL_MS })));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env.SESSION_SECRET), new TextEncoder().encode(body));
  return body + "." + b64u(sig);
}

// 驗證成功回 {id,name}，否則 null
async function verifySession(env, token) {
  if (!env.SESSION_SECRET || typeof token !== "string" || token.length > 1024) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(env.SESSION_SECRET), unb64u(sig), new TextEncoder().encode(body));
    if (!ok) return null;
    const u = JSON.parse(new TextDecoder().decode(unb64u(body)));
    if (!u.id || !u.name || !(u.exp > Date.now())) return null;
    return { id: u.id, name: u.name };
  } catch { return null; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/config") {
      return json({ client_id: env.DISCORD_CLIENT_ID || "" });
    }

    if (url.pathname === "/api/log") {
      const body = await request.text();
      let parsed = null;
      try { const p = JSON.parse(body); if (p && typeof p === "object" && !Array.isArray(p)) parsed = p; } catch { /* 純文字信標 */ }
      if (parsed) {
        const { room = null, uid = null, name = null, ...rest } = parsed;
        gameLog("beacon", "client", {
          room: room || url.searchParams.get("room") || null,
          uid,
          name,
          ...rest,
          raw: body.length > 500 ? body.slice(0, 500) : undefined,
        });
      } else {
        gameLog("beacon", "client", {
          room: url.searchParams.get("room") || null,
          msg: body.slice(0, 500),
        });
      }
      return json({ ok: true });
    }

    if (url.pathname === "/api/admin/logs") {
      const cors = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, X-Session, Content-Type",
      };
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (request.method !== "GET") return json({ error: "method not allowed" }, 405, cors);
      const room = (url.searchParams.get("room") || "local").slice(0, 120);
      const user = await verifySession(env, extractSessionToken(request));
      if (!user || !isAdminId(env, user.id)) {
        gameLog("admin", "denied", {
          room,
          uid: user ? user.id : null,
          name: user ? user.name : null,
          path: url.pathname,
        });
        return json({ error: "forbidden" }, 403, cors);
      }
      const stub = env.ISLANDS.get(env.ISLANDS.idFromName(room));
      const doUrl = new URL(request.url);
      doUrl.pathname = "/admin/logs";
      doUrl.searchParams.set("room", room);
      const doReq = new Request(doUrl.toString(), {
        method: "GET",
        headers: {
          "X-Admin-Uid": String(user.id),
          "X-Admin-Name": encodeURIComponent(String(user.name || "")),
        },
      });
      return stub.fetch(doReq);
    }

    if (url.pathname === "/api/token" && request.method === "POST") {
      return exchangeToken(request, env);
    }

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("expected websocket", { status: 426 });
      }
      const room = (url.searchParams.get("room") || "local").slice(0, 120);
      const stub = env.ISLANDS.get(env.ISLANDS.idFromName(room));
      return stub.fetch(request);
    }

    // 靜態檔（多半不會走到這裡；[assets] 會先處理）
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response("not found", { status: 404 });
  },
};

async function exchangeToken(request, env) {
  let code = "";
  try { code = (await request.json()).code || ""; } catch { /* 空 body */ }
  if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) {
    gameLog("err", "oauth_config_missing", {});
    return json({ error: "尚未設定 DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET" }, 500);
  }

  const res = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
    }),
  });
  const tok = await res.json();
  if (!res.ok) {
    gameLog("err", "oauth_error", { status: res.status });
    return json({ error: "discord", status: res.status, detail: tok }, 400);
  }

  // 順手問「這是誰」，前端就不必再對外連線（也免 URL Mapping）
  let user = null;
  if (tok.access_token) {
    try {
      const r = await fetch("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: "Bearer " + tok.access_token },
      });
      if (r.ok) {
        const me = await r.json();
        user = { id: me.id, name: me.global_name || me.username };
      }
    } catch { /* 名字拿不到不影響上島 */ }
  }
  return json({ access_token: tok.access_token, scope: tok.scope, user, session: await signSession(env, user) });
}

// ============ 和平島：遊戲桌（第一桌：抽鬼牌；2026-11-08，使用者要求）============
// 牌局由伺服器權威：洗牌、發牌、抽牌、判定都在這裡，手牌只送給本人（別人只看得到張數）。
// 與 tools/dev_server.py 的 TABLE_DEFS／om_* 同一套邏輯，改規則兩邊一起改。桌子的位置與外觀在客戶端 terrain.json 的 tables。
// 牌桌狀態存 storage（key `table:<桌 id>`）：DO 會休眠，玩家想牌超過幾秒記憶體就沒了，不存的話牌局會憑空消失。
const TABLE_DEFS = { peace: { t1: "oldmaid", t2: "gomoku", t5: "dodge", t6: "uno", t7: "typing", t8: "intel", t9: "zhtyping", t10: "mage", t11: "blokus", t12: "trigon", t13: "arcade", t14: "maze", t15: "hockey", t16: "hockey", t17: "kingdom", t18: "bigtwo", t19: "pinball", t20: "breakout", t21: "purify", t22: "bubble", t23: "g2048", t24: "planet", t25: "crowd", t26: "mahjong", t27: "zuma", t28: "claw", t29: "claw", t30: "claw", t31: "pusher", t32: "barber", t92: "journeyslots", t93: "sicbo", t94: "sethslots", t95: "fishslots", t96: "roulette", t97: "slots", t98: "blackjack", t99: "mary" } };   // 地形 → 桌 id → 遊戲 id（客戶端 terrain.json 的 tables 要一致）；小瑪莉用 t99：t21/t22/t23 連續兩輪被遠端的新機台撞號（2026-11-18 使用者定，低號留給遠端）；t26＝麻將；t92＝西遊取經；t93＝骰寶
const GAME_LIMITS = { oldmaid: [2, 4], gomoku: [2, 2], dodge: [1, 8], uno: [2, 6], typing: [1, 8], zhtyping: [1, 8], intel: [3, 8], mage: [1, 4], blokus: [2, 4], trigon: [2, 4], arcade: [1, 4], maze: [1, 5], hockey: [2, 4], kingdom: [2, 4], bigtwo: [2, 4], pinball: [1, 1], breakout: [1, 1], bubble: [1, 1], g2048: [1, 1], crowd: [1, 1], planet: [1, 2], purify: [2, 4], mary: [1, 1], blackjack: [1, 8], slots: [1, 1], fishslots: [1, 1], sethslots: [1, 1], journeyslots: [1, 1], roulette: [1, 8], sicbo: [1, 8], mahjong: [1, 8], zuma: [1, 1], claw: [1, 1], pusher: [1, 1], barber: [1, 1] };           // 遊戲 → [開局最少人數, 入座上限]（麻將標準 4 人、激鬥模式 4～8 人）
const TBL_TYP_CD_MS = 200;                       // 英文打字競賽的打字進度回報（typ）：每條連線最短間隔（客戶端約每 250ms 一次）
const TBL_POS_CD_MS = 60;                          // 躲彈幕的位置回報、英文打字競賽的分數回報：每條連線最短間隔（客戶端實際約 8 次／秒）
const TBL_CD_MS = 100;                             // 每條連線兩次牌桌操作的最短間隔
// 玩小遊戲得 XP（2026-11-08，使用者要求；數值是助手先訂的）：對局正常結束（沒人中途離開）時，每位入座者各得一份，寫在 result.xp（依座位順序）
// 輸贏經驗一樣（使用者定）：抽鬼牌每位 +4；五子棋勝／負／平手都 +5（下不到 10 手就結束的不給，擋刷分）。
// 登入者由伺服器記帳（同一帳號兩次得分最短間隔 GAME_XP_CD_MS）；訪客由客戶端看 result.xp 本機補發
const GAME_XP_CD_MS = 30000;
const OM_XP = 4;      // 抽鬼牌：每位入座者（過關者與輸家一樣）
const GM_XP = 5;      // 五子棋：勝／負／平手都一樣
const GM_XP_MIN_MOVES = 10;
// 遊戲戰績（2026-11-13，使用者要求「幫小遊戲設計稱號」）：跟著 Discord 帳號存在 Registry 的 gstats:<uid> = {遊戲 id: {鍵: 數字}}；各遊戲結算時在 result.gs
// （依「結算後留下的座位」順序，與 result.xp 同；null＝這一局不記）帶每位入座者的戰績增量 {add: 累加, max: 取較大, min: 取較小}，伺服器（tableStats）照著寫進 Registry，
// 再把整份 gstats 送給本人；result.gs 不含 uid，訪客由客戶端本機套用。每局都有 p（局數）；其餘鍵見 docs/notes.md「小遊戲戰績與稱號」。與 tools/dev_server.py 的 gs_mk 同一套
const GS_GAMES = new Set(["slots", "fishslots", "sethslots", "journeyslots", "roulette", "sicbo", "blackjack", "ph", "oldmaid", "gomoku", "dodge", "uno", "typing", "zhtyping", "intel", "mage", "blokus", "trigon", "arcade", "maze", "hockey", "kingdom", "bigtwo", "pinball", "breakout", "bubble", "g2048", "crowd", "planet", "purify", "mary", "mahjong", "zuma", "claw", "barber", "pusher"]), GS_KEY_RE = /^[a-z0-9_]{1,12}$/, GS_CAP = 1000000, GS_KEYS_MAX = 24;
const gsMk = (add, mx, mn) => ({ add: { p: 1, ...(add || {}) }, max: mx || {}, min: mn || {} });
const OM_SYM = { S: "♠", H: "♥", D: "♦", C: "♣" };
const omRank = c => (c === "JK" ? null : Number(c.slice(1)));
const omLabel = c => {
  const r = omRank(c);
  return r === null ? "鬼牌" : OM_SYM[c[0]] + ({ 1: "A", 11: "J", 12: "Q", 13: "K" }[r] || String(r));
};
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// 丟掉成對的牌（同點數兩張一對；鬼牌不成對）。回 [剩下的牌（已洗亂）, 丟掉的牌]
function omDropPairs(hand) {
  const by = new Map(), keep = [], gone = [];
  for (const c of hand) { const r = omRank(c); if (!by.has(r)) by.set(r, []); by.get(r).push(c); }
  for (const [r, cs] of by) {
    if (r === null) { keep.push(...cs); continue; }
    const n = Math.floor(cs.length / 2) * 2;
    gone.push(...cs.slice(0, n)); keep.push(...cs.slice(n));
  }
  return [shuffle(keep), gone];
}
const tblNew = (id, game) => ({ id, game, phase: "lobby", seats: [], specs: [], turn: -1, result: null, log: [], g: null });   // g：遊戲自己的狀態（五子棋的棋盤；抽鬼牌用不到）
function tblFind(t, cid) {
  let i = t.seats.findIndex(s => s.cid === cid);
  if (i >= 0) return ["seat", i];
  i = t.specs.findIndex(s => s.cid === cid);
  return i >= 0 ? ["spec", i] : [null, -1];
}
function tblLog(t, text) { t.log.push(text); if (t.log.length > 8) t.log.splice(0, t.log.length - 8); }
function tblNextActive(t, i) {   // 座位 i 之後（順時針）第一個還沒出局的座位；沒有回 -1
  const n = t.seats.length;
  for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (!t.seats[j].out) return j; }
  return -1;
}
function tblResetSeats(t) {
  for (const s of t.seats) { s.ready = false; s.hand = []; s.out = false; }
  t.phase = "lobby"; t.turn = -1; t.g = null;
}
// want＝"seat"（有空位且還沒開局才會入座，否則自動觀戰）或 "spec"（使用者自己選觀戰：沒滿人也可以）
// ---- 斷線保留座位（2026-11-16，使用者要求：玩到一半有人推新版本，自動部署讓島的伺服器重啟、全員瞬間斷線，一瞬間就連回來了卻被當成全員離開而結束）----
// 座位原本綁「連線編號」，重連就是另一個人。現在入座時客戶端帶一組回座代碼 rk（每個分頁隨機產生，只有本人和伺服器知道），記在座位上；
// **牌局進行中**的入座者斷線（或伺服器重啟後連線不在了）不馬上離桌：座位標 gone＝斷線時間、保留 TBL_HOLD_MS，期間同一個 rk 送 tbl {a:'rejoin'} 就接回原座位；
// 過期才照原本的規則離桌（結束這一局，或那個遊戲自己的離開規則）。主動按離開、換地形仍然立刻離桌。觀戰者、還沒開局的座位、俄羅斯方塊機台不保留。
// 與 tools/dev_server.py 的同名邏輯同一套，改規則兩邊一起改。
const TBL_HOLD_MS = 20000, TBL_RK_RE = /^[A-Za-z0-9_-]{16,48}$/;
const tblRk = v => (typeof v === "string" && TBL_RK_RE.test(v) ? v : null);
const tblCanHold = (t, s) => (t.game === "planet" ? s.st === "solo" : t.phase === "playing" && !CAB_GAMES[t.game] && t.game !== "mary" && !CASINO_GAMES.has(t.game) && t.game !== "slots" && t.game !== "fishslots" && t.game !== "sethslots" && t.game !== "journeyslots" && t.game !== "mahjong" && t.game !== "claw" && t.game !== "pusher" && t.game !== "barber") && !!s.rk && !s.left && s.cid != null && t.seats.includes(s);   // 街機機台與小瑪莉不保留：斷線就照離開處理（小瑪莉的獎池會自動領回）；麻將斷線立刻改電腦接手；例外：星球合成的單人局（盤面在客戶端，重連就接著打；t.phase 對機台一直是 lobby，改看座位的 st）。對戰邀請／對戰中仍不保留
function tblJoin(t, cid, name, want, uid, rk) {
  if (tblFind(t, cid)[0]) return;
  const mx = GAME_LIMITS[t.game][1];
  if (want !== "spec" && (t.phase === "lobby" || CASINO_GAMES.has(t.game)) && t.seats.length < mx) {   // 21 點／輪盤是賭桌：隨時可以入座
    t.seats.push({ cid, name, uid: uid || null, rk: rk || null, ready: false, hand: [], out: false }); tblLog(t, `${name} 入座了`); }
  else { t.specs.push({ cid, name, uid: uid || null, rk: rk || null }); tblLog(t, `${name} 來觀戰`); }
}
function tblLeave(t, cid) {
  const [role, i] = tblFind(t, cid);
  if (role === "spec") t.specs.splice(i, 1);
  else if (role === "seat") {
    const name = t.seats[i].name;
    if (t.game === "claw" || t.game === "barber") { t.seats.splice(i, 1); tblResetSeats(t); tblLog(t, `${name} 離開了座位`); return; }   // 夾娃娃機、バーバーカット沒有「一局」可中斷
    if (t.game === "pusher") { const x = t.seats[i]; t.seats.splice(i, 1); tblResetSeats(t); tblLog(t, `${name} 離開了座位`); return { psNet: { uid: x.uid, name, spent: x.spent || 0, paid: x.paid || 0, gift: x.gift || 0 } }; }   // 推幣機：籌碼當場就結清了，這裡只回總帳給呼叫端記錄
    if (t.game === "planet") { plLeave(t, i); return; }   // 星球合成：單人局作廢、對戰中離開＝對手獲勝
    if (t.game === "arcade") { arLeave(t, i); return; }   // 俄羅斯方塊：單人局作廢、聯機照當時分數排名，不中斷其他人
    if (t.game === "mary") return maLeave(t, i);
    if (t.game === "slots") return slLeave(t, i);   // 吃角子老虎機：虧損換島主經驗值，最後一人離開就回大廳
    if (t.game === "fishslots") return fslLeave(t, i);   // 大漁滿載・豐收祭：免費遊戲自動跑完結算並計虧損換島主經驗值
    if (t.game === "sethslots") return stLeave(t, i);   // 戰神賽特・沙漠秘境：免費遊戲自動跑完結算並計虧損換島主經驗值
    if (t.game === "journeyslots") return jyLeave(t, i);
    if (RO_GAMES.has(t.game)) return roLeave(t, i);   // 輪盤／骰寶：同 21 點（下注階段退注、開球後離座放棄）
    if (t.game === "blackjack") return bjLeave(t, i);   // 21 點：下注階段退注、發牌後離座＝放棄（算虧損）；回傳值由呼叫端入帳，最後一人離開就回大廳   // 小瑪莉：獎池自動領回（回傳值由呼叫端入帳），最後一人離開就回大廳
    if (t.phase === "playing" && t.game === "trigon") { tgLeave(t, i, Date.now()); return; }   // Blokus Trigon：離開不中斷，棋子留在棋盤上、之後跳過
    if (t.phase === "playing" && t.game === "purify") { pgLeave(t, i, Date.now()); return; }   // 淨土守護戰：離開者手牌收回、人偶移出，其餘人繼續（沒人了就清桌）
    if (t.phase === "playing" && t.game === "mahjong") {   // 麻將：離開改電腦接手；沒有真人就關桌
      const r = mjLeaveReplace(t, i, null, tblLog);
      if (r === "close") { t.seats = []; tblResetSeats(t); }
      return;
    }
    if (t.phase === "playing" && t.game === "bigtwo") { btLeave(t, i, Date.now()); return; }   // 大老二：離開者手牌作廢，其餘人繼續（剩不到 2 人就結束）
    if (t.phase === "playing" && t.game === "kingdom") { kgLeave(t, i, Date.now()); return; }   // 列島建國：離開者視同棄權，其餘人繼續（剩不到 2 人就結束）
    if (t.phase === "playing" && t.game === "blokus") { bkLeave(t, i, Date.now()); return; }   // Blokus：離開不中斷，棋子留在棋盤上、之後跳過
    if (t.phase === "playing" && t.game === "mage") { mgLeave(t, i, Date.now()); return; }   // 見習驅魔師：離開不中斷，視同倒下，到場上沒有活人為止
    if (t.phase === "playing" && t.game === "maze") { mzLeave(t, i); return; }   // 豆豆迷宮：幽靈離開改由電腦控制、豆豆離開＝幽靈方贏
    if (t.phase === "playing" && t.game === "dodge") { dgLeave(t, i, Date.now()); return; }   // 躲彈幕：離開不中斷，視同淘汰，到場上沒有活人為止
    if (t.phase === "playing" && t.game === "uno") { unLeave(t, i, Date.now()); return; }   // UNO：離開不中斷，手牌收回牌堆，只剩 1 人時那人獲勝
    if (t.phase === "playing" && isTy(t)) { tyLeave(t, i, Date.now()); return; }   // 英文打字競賽：離開不中斷，照當時分數排名
    if (t.phase === "playing" && t.game === "intel") { itLeave(t, i, Date.now()); return; }   // 秘藥情報戰：離開不中斷，翻開身分，場上只剩一個陣營時結束   // 英文打字競賽：離開不中斷，照當時分數排名
    if (t.phase === "playing") {   // 使用者定：有人離開（含斷線）直接結束這一局
      t.result = { aborted: true, text: `${name} 離開了，這一局結束` };
      tblResetSeats(t);
      tblLog(t, t.result.text);
    } else tblLog(t, `${name} 離開了座位`);
    t.seats.splice(i, 1);
  }
}
function tblSit(t, cid) {
  const [role, i] = tblFind(t, cid);
  if (role !== "spec" || (t.phase !== "lobby" && !CASINO_GAMES.has(t.game)) || t.seats.length >= GAME_LIMITS[t.game][1] || CAB_GAMES[t.game]) return;   // 俄羅斯方塊：要入座就走到空機台
  const s = t.specs.splice(i, 1)[0];
  t.seats.push({ cid, name: s.name, uid: s.uid || null, rk: s.rk || null, ready: false, hand: [], out: false });
  tblLog(t, `${s.name} 入座了`);
}
function tblReady(t, cid, v) {
  const [role, i] = tblFind(t, cid);
  if (role !== "seat" || t.phase !== "lobby" || CAB_GAMES[t.game] || CASINO_GAMES.has(t.game)) return;
  if (t.game === "mahjong") return;   // 麻將由桌長 mjstart 開局，不用全員準備
  t.seats[i].ready = !!v;
  tblCheckStart(t);
}
function tblCheckStart(t) {
  if (t.phase === "lobby" && t.seats.length >= GAME_LIMITS[t.game][0] && t.seats.every(s => s.ready)) GAME_START[t.game](t);   // 使用者定：全員按「準備」才開始
}
// 入座的人改成觀戰（只有還沒開局時；進行中要離開就是 leave，會結束這一局）。剩下的人若都已準備就開局
function tblStand(t, cid) {
  const [role, i] = tblFind(t, cid);
  if (role !== "seat" || t.phase !== "lobby" || CAB_GAMES[t.game] || CASINO_GAMES.has(t.game)) return;
  const s = t.seats.splice(i, 1)[0];
  t.specs.push({ cid, name: s.name, uid: s.uid || null });
  tblLog(t, `${s.name} 改為觀戰`);
  tblCheckStart(t);
}
function omStart(t) {
  const deck = [];
  for (const s of "SHDC") for (let r = 1; r <= 13; r++) deck.push(`${s}${r}`);
  deck.push("JK"); shuffle(deck);
  const n = t.seats.length;
  t.seats.forEach((s, k) => { s.hand = deck.filter((_, j) => j % n === k); s.out = false; s.ready = false; });
  t.result = null; t.phase = "playing";
  tblLog(t, "牌局開始，發牌！");
  for (const s of t.seats) {
    const [keep, gone] = omDropPairs(s.hand);
    s.hand = keep;
    if (gone.length) tblLog(t, `${s.name} 先丟掉了 ${gone.length / 2} 對牌`);
    s.out = !s.hand.length;
  }
  const alive = t.seats.map((s, i) => (s.out ? -1 : i)).filter(i => i >= 0);
  if (alive.length <= 1) { omFinish(t, alive[0]); return; }
  t.turn = alive[Math.floor(Math.random() * alive.length)];
  tblLog(t, `由 ${t.seats[t.turn].name} 先抽牌`);
}
function omFinish(t, loser) {
  const name = t.seats[loser].name;
  t.result = { loser, name, text: `${name} 抽到鬼牌，輸了！`, rid: Math.floor(Math.random() * 4294967296), xp: t.seats.map(() => OM_XP), gs: t.seats.map((s, k) => gsMk(k === loser ? { l: 1 } : { s: 1 })) };
  tblLog(t, t.result.text);
  tblResetSeats(t);
}
function omDraw(t, cid, idx) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "oldmaid" || role !== "seat" || t.phase !== "playing" || i !== t.turn) return;
  const tgt = tblNextActive(t, i);
  if (tgt < 0 || tgt === i) return;
  const me = t.seats[i], th = t.seats[tgt];
  if (!Number.isInteger(idx) || idx < 0 || idx >= th.hand.length) return;
  const card = th.hand.splice(idx, 1)[0];
  me.hand.splice(Math.floor(Math.random() * (me.hand.length + 1)), 0, card);   // 抽到的牌插在隨機位置（不是固定最右邊，否則對方避開最右邊就不會抽到剛換手的鬼牌）
  tblLog(t, `${me.name} 從 ${th.name} 手上抽了一張牌`);
  if (card !== "JK") {
    const mate = me.hand.find(c => c !== card && omRank(c) === omRank(card));
    if (mate) {
      me.hand.splice(me.hand.indexOf(card), 1);
      me.hand.splice(me.hand.indexOf(mate), 1);
      tblLog(t, `${me.name} 湊成一對（${omLabel(card)}、${omLabel(mate)}）丟掉`);
    }
  }
  // 不自動洗牌：對方點的是「第幾張牌背」，要和這個人畫面上手牌的順序一致，洗牌是玩家自己的心理戰（omShuffle）
  for (const s of [me, th]) if (!s.hand.length && !s.out) { s.out = true; tblLog(t, `${s.name} 的牌出完了，安全過關！`); }
  const alive = t.seats.map((s, k) => (s.out ? -1 : k)).filter(k => k >= 0);
  if (alive.length <= 1) { omFinish(t, alive[0]); return; }
  t.turn = tblNextActive(t, i);
}
// 玩家自己洗牌（心理戰：讓對方猜不到鬼牌在哪）；手牌順序就是對方看到的牌背順序
function omShuffle(t, cid) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "oldmaid" || role !== "seat" || t.phase !== "playing" || t.seats[i].hand.length < 2) return;
  shuffle(t.seats[i].hand);
  tblLog(t, `${t.seats[i].name} 洗了牌`);
}
// ---- 五子棋（第二桌；2026-11-08，使用者要求）：15×15、兩人、黑棋先下（開局隨機決定誰執黑）、橫直斜連成五子（含以上）就贏、棋盤滿了平手 ----
const GM_N = 15;
function gmStart(t) {
  const black = Math.floor(Math.random() * 2);   // 座位 0／1 誰執黑
  t.g = { board: new Array(GM_N * GM_N).fill(0), black, last: null, line: null, moves: [] };   // board：0 空、1 黑、2 白
  t.result = null; t.phase = "playing"; t.turn = black;   // 黑先
  for (const s of t.seats) s.ready = false;
  tblLog(t, `對局開始，${t.seats[black].name} 執黑先下`);
}
// 剛下在 (x, y) 的棋是否連成五子（含以上）：回連成的那一排（座標清單），沒有回 null
function gmLine(board, x, y, color) {
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const cells = [[x, y]];
    for (const sgn of [1, -1]) {
      let cx = x + dx * sgn, cy = y + dy * sgn;
      while (cx >= 0 && cx < GM_N && cy >= 0 && cy < GM_N && board[cy * GM_N + cx] === color) { cells.push([cx, cy]); cx += dx * sgn; cy += dy * sgn; }
    }
    if (cells.length >= 5) return cells.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }
  return null;
}
// 對局結束：winner＝座位編號，null＝平手。棋盤留著給大家看（到下一局開始才清掉）
function gmFinish(t, winner) {
  const g = t.g, nm = (g.moves || []).length, enough = nm >= GM_XP_MIN_MOVES, rid = Math.floor(Math.random() * 4294967296);
  const gs = [0, 1].map(k => (enough ? gsMk(winner === k ? { w: 1 } : {}, {}, winner === k ? { fm: nm } : {}) : null));   // 下不到 10 手的不記（同 XP，擋互刷）；fm＝獲勝時的總手數（取最小）
  if (winner === null) t.result = { draw: true, text: "棋盤下滿了，平手！", rid, xp: [enough ? GM_XP : 0, enough ? GM_XP : 0], gs };
  else { const name = t.seats[winner].name; t.result = { winner, name, text: `${name} 五子連線，獲勝！`, rid, xp: [enough ? GM_XP : 0, enough ? GM_XP : 0], gs }; }
  tblLog(t, t.result.text);
  tblResetSeats(t);
  t.g = g;
}
function gmMove(t, cid, x, y) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "gomoku" || role !== "seat" || t.phase !== "playing" || i !== t.turn || !g) return;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= GM_N || y < 0 || y >= GM_N) return;
  if (g.board[y * GM_N + x]) return;
  const color = i === g.black ? 1 : 2;
  g.board[y * GM_N + x] = color;
  g.last = [x, y];
  (g.moves || (g.moves = [])).push([x, y]);   // （舊存檔的對局沒有 moves：補上）每一手的座標（第 0 手是黑棋；結束後給客戶端復盤）
  const line = gmLine(g.board, x, y, color);
  if (line) { g.line = line; gmFinish(t, i); }
  else if (g.board.every(c => c)) gmFinish(t, null);
  else t.turn = 1 - i;
}
// ---- Blokus（第十一桌 t11；2026-11-13，使用者要求）：2～4 人、20×20、每人 21 塊（1～5 格，共 89 格）、標準規則 ----
// 第一塊要蓋住自己的角落；之後每塊都要「角對角」接到自己的舊方塊，且不能「邊對邊」；碰到別人的不限。放不下的人自動跳過（之後一直跳過），全員放不下就結束。
// 計分＝−剩下的格數；全部放完 +15、最後一塊是單格再 +5。每手限時 BK_TURN_MS（客戶端到時送 timeout，伺服器核對時鐘；連續超時 BK_IDLE_MAX 次視為棄權）。
// 排行榜沒有（使用者定）。與 tools/dev_server.py 的 bk_* 同一套。
const BK_N = 20, BK_TURN_MS = 45000, BK_IDLE_MAX = 2, BK_XP = 6, BK_TOTAL = 89;
const BK_SHAPES = [["#"], ["##"], ["###"], ["##", "#."], ["####"], ["##", "##"], ["###", ".#."], ["###", "#.."], [".##", "##."],
  [".##", "##.", ".#."], ["#####"], ["####", "#..."], ["##..", ".###"], ["##", "##", "#."], ["###", ".#.", ".#."], ["#.#", "###"],
  ["#..", "#..", "###"], ["#..", "##.", ".##"], [".#.", "###", ".#."], ["####", ".#.."], ["##.", ".#.", ".##"]];   // 21 塊：1／2／3×2／4×5／5×12
const BK_PIECES = BK_SHAPES.map(rows => { const c = []; rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === "#") c.push([x, y]); })); return c; });
const BK_CORNERS = [[0, 0], [BK_N - 1, 0], [BK_N - 1, BK_N - 1], [0, BK_N - 1]];
// 2 人局用 Blokus Duo 規則（2026-11-13，使用者要求）：14×14 的棋盤，兩人的起始格是 (4, 4) 與 (9, 9)（不是角落）；3～4 人仍是 20×20、四個角落。
// 開局時把棋盤大小 g.size 與各座位的起始格 g.start 記進狀態（舊存檔沒有這兩個欄位：當作 20×20、角落）
const BK_DUO_N = 14, BK_DUO_START = { 0: [4, 4], 2: [9, 9] };   // 顏色 → 起始格（Duo；2 人用顏色 0 與 2）
const bkSize = g => g.size || BK_N, bkStartOf = (g, k) => (g.start ? g.start[k] : BK_CORNERS[g.col[k]]);   // 顏色 0～3 的起始角落（藍左上、黃右上、紅右下、綠左下）
function bkNorm(cells) {
  const mx = Math.min(...cells.map(c => c[0])), my = Math.min(...cells.map(c => c[1]));
  return cells.map(c => [c[0] - mx, c[1] - my]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}
const bkKey = cells => bkNorm(cells).map(c => c.join(",")).join(";");
const BK_ORI = BK_PIECES.map(cells => {   // 每塊的所有不重複方向（旋轉 4 × 翻面 2）
  const seen = new Map(); let c = cells;
  for (let f = 0; f < 2; f++) { for (let r = 0; r < 4; r++) { const n = bkNorm(c); seen.set(bkKey(n), n); c = c.map(([x, y]) => [-y, x]); } c = c.map(([x, y]) => [-x, y]); }
  return [...seen.values()];
});
const BK_ORI_KEYS = BK_ORI.map(os => new Set(os.map(bkKey)));
const BK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]], BK_DIAGS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
// 座標 cells（絕對座標）放給座位 k 合不合法
function bkLegal(g, k, cells) {
  const N = bkSize(g), col = g.col[k] + 1, [sx, sy] = bkStartOf(g, k), first = g.sd[k].placed === 0;
  let corner = false, start = false;
  for (const [x, y] of cells) {
    if (x < 0 || y < 0 || x >= N || y >= N || g.board[y * N + x]) return false;
    if (x === sx && y === sy) start = true;
    for (const [dx, dy] of BK_DIRS) { const a = x + dx, b = y + dy; if (a >= 0 && b >= 0 && a < N && b < N && g.board[b * N + a] === col) return false; }
    for (const [dx, dy] of BK_DIAGS) { const a = x + dx, b = y + dy; if (a >= 0 && b >= 0 && a < N && b < N && g.board[b * N + a] === col) corner = true; }
  }
  return first ? start : corner;
}
// 座位 k 所有合法放法 [{p, key, cells}]（依 key 排序，測試用）；one＝true 時找到一個就回（判斷有沒有地方放）
function bkMoves(g, k, one) {
  const N = bkSize(g), col = g.col[k] + 1, sd = g.sd[k], out = [], seen = new Set(), anchors = [];
  if (sd.placed === 0) anchors.push(bkStartOf(g, k));
  else {
    const mark = new Set();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (g.board[y * N + x] !== col) continue;
      for (const [dx, dy] of BK_DIAGS) {
        const a = x + dx, b = y + dy;
        if (a < 0 || b < 0 || a >= N || b >= N || g.board[b * N + a] || mark.has(b * N + a)) continue;
        if (BK_DIRS.some(([ex, ey]) => { const c = a + ex, d = b + ey; return c >= 0 && d >= 0 && c < N && d < N && g.board[d * N + c] === col; })) continue;
        mark.add(b * N + a); anchors.push([a, b]);
      }
    }
  }
  for (let p = 0; p < BK_PIECES.length; p++) {
    if (sd.used.includes(p)) continue;
    for (const o of BK_ORI[p]) for (const [cx, cy] of o) for (const [ax, ay] of anchors) {
      const cells = o.map(([x, y]) => [x - cx + ax, y - cy + ay]);
      if (!bkLegal(g, k, cells)) continue;
      const key = p + ":" + cells.map(c => c[1] * N + c[0]).sort((a, b) => a - b).join(",");
      if (seen.has(key)) continue;
      seen.add(key); out.push({ p, key, cells });
      if (one) return out;
    }
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
const bkRem = (g, k) => BK_TOTAL - g.sd[k].used.reduce((a, p) => a + BK_PIECES[p].length, 0);
const bkScore = (g, k) => { const r = bkRem(g, k); return -r + (r === 0 ? 15 + (g.sd[k].mono ? 5 : 0) : 0); };
function bkStart(t) {
  const n = t.seats.length, now = Date.now(), cols = shuffle(n === 2 ? [0, 2] : [0, 1, 2, 3].slice(0, n));   // 2 人坐對角；顏色隨機分配
  const size = n === 2 ? BK_DUO_N : BK_N;   // 2 人＝Blokus Duo（14×14、起始格 (4, 4)／(9, 9)）
  t.g = { size, start: cols.map(c => (n === 2 ? BK_DUO_START[c] : BK_CORNERS[c])), board: new Array(size * size).fill(0), col: cols, sd: cols.map(() => ({ used: [], placed: 0, done: false, idle: 0, forfeit: false, mono: false })), last: null, moves: 0, deadline: now + BK_TURN_MS };
  t.result = null; t.phase = "playing"; t.turn = cols.indexOf(0);   // 藍色先下
  for (const s of t.seats) { s.ready = false; s.left = false; }
  tblLog(t, `Blokus 開始！${n} 人參加，${t.seats[t.turn].name}（藍）先下`);
}
// 輪到 from 之後的下一位還能下的人；放不下的人標成 done（之後一直跳過）；沒有人能下就結束
function bkAdvance(t, from, now) {
  const g = t.g, n = t.seats.length;
  for (let k = 1; k <= n; k++) {
    const j = (from + k) % n, sd = g.sd[j];
    if (sd.done) continue;
    if (!bkMoves(g, j, true).length) { sd.done = true; tblLog(t, `${t.seats[j].name} 沒有地方可以放了，之後跳過`); continue; }
    t.turn = j; g.deadline = now + BK_TURN_MS; return;
  }
  bkFinish(t);
}
function bkFinish(t) {
  const g = t.g;
  const players = t.seats.map((s, k) => ({ name: s.name, col: g.col[k], rem: bkRem(g, k), score: bkScore(g, k), left: !!s.left, forfeit: !!g.sd[k].forfeit }));
  const best = Math.max(...players.map(p => p.score)), winners = players.map((p, k) => (p.score === best ? k : -1)).filter(k => k >= 0);
  const stay = t.seats.filter(s => !s.left), active = t.seats.filter((s, k) => !s.left && !g.sd[k].forfeit).length;
  const xp = stay.map(s => (active >= 2 && !g.sd[t.seats.indexOf(s)].forfeit ? BK_XP : 0));
  const names = winners.map(k => players[k].name).join("、");
  const text = winners.length > 1 ? `${names} 同分平手（${best} 分）` : `${names} 獲勝！（${best} 分）`;
  const gs = stay.map(s => { const k = t.seats.indexOf(s), p = players[k]; return active >= 2 && !p.forfeit ? gsMk({ ...(winners.includes(k) ? { w: 1 } : {}), ...(p.rem === 0 ? { all: 1 } : {}), ...(p.rem === 0 && g.sd[k].mono ? { mono: 1 } : {}), ...(winners.includes(k) && bkSize(g) === 14 ? { duo: 1 } : {}) }) : null; });   // all＝21 塊全放完、mono＝最後一塊是單格、duo＝2 人局（Duo）獲勝
  t.seats = stay;
  t.result = { text, rid: Math.floor(Math.random() * 4294967296), xp, players, winners, draw: winners.length > 1, gs };
  tblLog(t, text);
  tblResetSeats(t);
  t.g = g;   // 最後的棋盤留著給大家看，到下一局開始才清掉
}
function bkPlace(t, cid, p, cs, now) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "blokus" || role !== "seat" || t.phase !== "playing" || i !== t.turn || !g || now < 0) return;
  if (!Number.isInteger(p) || p < 0 || p >= BK_PIECES.length || g.sd[i].used.includes(p) || !Array.isArray(cs) || cs.length !== BK_PIECES[p].length) return;
  const cells = [];
  for (const c of cs) { if (!Array.isArray(c) || c.length !== 2 || !Number.isInteger(c[0]) || !Number.isInteger(c[1])) return; cells.push([c[0], c[1]]); }
  if (!BK_ORI_KEYS[p].has(bkKey(cells)) || !bkLegal(g, i, cells)) return;
  const sd = g.sd[i];
  for (const [x, y] of cells) g.board[y * bkSize(g) + x] = g.col[i] + 1;
  sd.used.push(p); sd.placed++; sd.idle = 0; sd.mono = p === 0;
  g.last = { seat: i, cells }; g.moves++;
  bkAdvance(t, i, now);
}
// 回合限時到了：跳過；連續超時 BK_IDLE_MAX 次視為棄權（不然一個人掛機整桌會一直等）
function bkTimeout(t, now) {
  const g = t.g;
  if (t.game !== "blokus" || t.phase !== "playing" || !g || now < g.deadline - 300) return;
  const i = t.turn, sd = g.sd[i];
  sd.idle++;
  if (sd.idle >= BK_IDLE_MAX) { sd.done = true; sd.forfeit = true; tblLog(t, `${t.seats[i].name} 連續超時，視為棄權`); }
  else tblLog(t, `${t.seats[i].name} 超時，跳過這一手`);
  bkAdvance(t, i, now);
}
function bkLeave(t, i, now) {   // 遊戲進行中有人離開：棋子留在棋盤上、之後跳過；沒人能下就結束
  const s = t.seats[i], g = t.g;
  if (s.left) return;
  s.left = true; s.cid = null; g.sd[i].done = true;
  tblLog(t, `${s.name} 離開了`);
  if (i === t.turn) bkAdvance(t, i, now);
  else if (g.sd.every(d => d.done)) bkFinish(t);
}
// ---- 列島建國（第十七桌 t17；2026-11-14，使用者要求）：2～4 人（2026-11-15 開放 2 人）、引擎構築＋共同目標＋事件牌；規格見 docs/kingdom-spec.md ----
// 規則與 tools/dev_server.py 的 kg_* 是同一套（逐行對照）；牌庫資料在 client/assets/kingdom/cards.json（tools/kingdom_cards.py 產生），由 Island.kgLoad 從 assets 讀進 KG。
// 每回合做一件「主要動作」（拿資源 kt／保留 kr／建造 kb／跳過 kp），另有不佔回合的「交易 kx」「封鎖 kk」。伺服器權威：其他人手上保留的牌只告訴張數。
const KG_TURN_MS = 90000, KG_IDLE_MAX = 2, KG_XP = 10, KG_WIN_VP = 25, KG_RES = "WSFI", KG_RNAME = { W: "木", S: "石", F: "魚", I: "鐵" };   // KG_RNAME：紀錄裡的資源名稱（不要顯示成 W／S／F／I）
const KG_SUP = { 2: 4, 3: 5, 4: 7 };   // 每種資源的庫存（依人數）
const KG_MSGS = new Set(["kt", "kr", "kb", "kx", "kk", "kp"]);
let KG = null;   // { cards: id → 牌, raw: cards.json }；Island.kgLoad 載入（沒載入時 kg* 不能用）
function kgSetData(raw) {
  const cards = {};
  for (const key of ["buildings", "people", "wonders"]) for (const c of raw[key]) cards[c.id] = c;
  KG = { cards, raw };
}
const kgCard = cid => KG.cards[cid];
const kgNewSd = () => ({ res: { W: 0, S: 0, F: 0, I: 0 }, gold: 0, bld: [], ppl: [], won: [], hand: [], block: null, traded: false, blkUsed: false, idle: 0, done: false, forfeit: false, bonus: 0, firstbld: false });
function kgProd(sd) {
  const c = { W: 0, S: 0, F: 0, I: 0 };
  for (const cid of sd.bld) c[kgCard(cid).gives]++;
  return c;
}
const kgHas = (sd, ab) => sd.ppl.some(p => kgCard(p).ab === ab);
const kgEvent = (g, off = 0) => { const r = g.round - 1 + off; return r < g.evdeck.length ? g.evdeck[r] : "calm"; };
const kgTotal = sd => KG_RES.split("").reduce((a, r) => a + sd.res[r], 0) + sd.gold;
const kgLimit = sd => 10 + (kgHas(sd, "limit") ? 2 : 0);
const kgHandLimit = sd => 3 + (kgHas(sd, "limit") ? 1 : 0);
function kgVp(g, k) {
  const sd = g.sd[k];
  let v = sd.bonus;
  for (const c of [...sd.bld, ...sd.ppl, ...sd.won]) v += kgCard(c).vp;
  for (const cid of sd.bld) {
    const fx = kgCard(cid).fx;
    if (fx && fx.k === "vp_per") {
      const cnt = fx.of === "people" ? sd.ppl.length : fx.of === "wonder" ? sd.won.length : sd.bld.filter(b => kgCard(b).tier === 1).length;
      v += fx.vp * Math.floor(cnt / fx.per);
    }
  }
  return v;
}
// 成本少 1 個資源：扣在剩餘缺口最大的那一種（同量取先出現的）
function kgShave(need) {
  const keys = Object.keys(need);
  if (!keys.length) return;
  let r = keys[0];
  for (const x of keys) if (need[x] > need[r]) r = x;
  if (need[r] > 0) need[r]--;
}
// 扣掉折扣與事件後還要付的資源（kind：b 建築／p 人物／w 奇觀）。人物沒有折扣
function kgCost(g, k, card, kind) {
  const sd = g.sd[k], need = { ...card.cost };
  if (kind === "b" || kind === "w") {
    const prod = kgProd(sd);
    for (const r of Object.keys(need)) need[r] = Math.max(0, need[r] - prod[r]);
  }
  if (kind === "b" && card.tier === 1 && kgHas(sd, "t1disc")) kgShave(need);
  if (kgEvent(g) === "rush") kgShave(need);
  return need;
}
// 能付得起就回 { paid, deficit }（缺的用金幣補），否則 null
function kgPay(sd, need) {
  const paid = {};
  let deficit = 0;
  for (const [r, n] of Object.entries(need)) {
    const have = sd.res[r];
    paid[r] = Math.min(n, have);
    deficit += n - paid[r];
  }
  return deficit <= sd.gold ? { paid, deficit } : null;
}
const kgBlocked = (g, cid) => g.sd.some(s => s.block === cid);
function kgRefill(g) {
  for (const tier of [1, 2, 3]) for (let k = 0; k < 4; k++) if (g.mkt[tier][k] === null && g.decks[tier].length) g.mkt[tier][k] = g.decks[tier].pop();
  for (let k = 0; k < 3; k++) if (g.pmkt[k] === null && g.ppl.length) g.pmkt[k] = g.ppl.pop();
}
// 動作做完後的資源（res／gold）超過上限時，要由 drop 指定丟掉哪些（剛好丟到上限）；通過就寫回座位並把丟掉的還給庫存。不通過什麼都不改
function kgSettle(g, sd, res, gold, drop) {
  const over = KG_RES.split("").reduce((a, r) => a + res[r], 0) + gold - kgLimit(sd), dr = {};
  if (over > 0) {
    if (!drop || typeof drop !== "object" || Array.isArray(drop)) return false;
    let tot = 0;
    for (const [key, n] of Object.entries(drop)) {
      if (!Number.isInteger(n) || n < 0) return false;
      if (key === "G") { if (n > gold) return false; }
      else if (KG_RES.includes(key) && key.length === 1) { if (n > res[key]) return false; }
      else return false;
      tot += n; dr[key] = n;
    }
    if (tot !== over) return false;
  }
  for (const [key, n] of Object.entries(dr)) {
    if (key === "G") { gold -= n; g.gold += n; }
    else { res[key] -= n; g.sup[key] += n; }
  }
  sd.res = res; sd.gold = gold;
  return true;
}
const kgIsRes = x => typeof x === "string" && x.length === 1 && KG_RES.includes(x);
function kgTake(t, i, msg) {
  const g = t.g, sd = g.sd[i], ev = kgEvent(g), rs = msg.r;
  if (!Array.isArray(rs) || rs.length < 1 || rs.length > 3 || !rs.every(kgIsRes)) return false;
  const avail = KG_RES.split("").filter(r => g.sup[r] > 0), gain = {};
  if (rs.length === 2 && rs[0] === rs[1]) {   // 同種：庫存要 ≥4；豐收／人物各多拿 1；乾旱不能拿
    const x = rs[0];
    if (ev === "drought" || g.sup[x] < 4) return false;
    gain[x] = Math.min(2 + (ev === "harvest" ? 1 : 0) + (kgHas(sd, "pair") ? 1 : 0), g.sup[x]);
  } else {   // 不同種：拿 min(3, 庫存還有的種類數) 種
    if (new Set(rs).size !== rs.length || rs.length !== Math.min(3, avail.length) || rs.some(x => g.sup[x] <= 0)) return false;
    for (const x of rs) gain[x] = 1;
  }
  const res = { ...sd.res };
  for (const [x, n] of Object.entries(gain)) res[x] += n;
  if (!kgSettle(g, sd, res, sd.gold, msg.drop)) return false;
  for (const [x, n] of Object.entries(gain)) g.sup[x] -= n;
  tblLog(t, `${t.seats[i].name} 拿了 ` + Object.entries(gain).map(([x, n]) => (n > 1 ? `${KG_RNAME[x]}×${n}` : KG_RNAME[x])).join("、"));
  return true;
}
function kgReserve(t, i, msg) {
  const g = t.g, sd = g.sd[i], tier = msg.tier, idx = msg.i;   // 欄位不能叫 t：net.tbl 送出時是 { t: "tbl", ...m }，會把訊息類型蓋掉
  if (![1, 2, 3].includes(tier) || !Number.isInteger(idx) || idx < -1 || idx > 3 || sd.hand.length >= kgHandLimit(sd)) return false;
  let cid;
  if (idx === -1) {   // 從牌堆頂保留（別人看不到是什麼）
    if (!g.decks[tier].length) return false;
    cid = g.decks[tier][g.decks[tier].length - 1];
  } else {
    cid = g.mkt[tier][idx];
    if (cid === null || kgBlocked(g, cid)) return false;
  }
  const n = Math.min(1 + (kgEvent(g) === "muse" ? 1 : 0) + (kgHas(sd, "gold2") ? 1 : 0), g.gold);
  if (!kgSettle(g, sd, { ...sd.res }, sd.gold + n, msg.drop)) return false;
  g.gold -= n;
  if (idx === -1) g.decks[tier].pop(); else g.mkt[tier][idx] = null;
  sd.hand.push(cid);
  kgRefill(g);
  tblLog(t, `${t.seats[i].name} 保留了一張${idx === -1 ? "牌堆頂的" : ""}${tier} 階牌`);
  return true;
}
function kgBuild(t, i, msg) {
  const g = t.g, sd = g.sd[i], ev = kgEvent(g), s = msg.s, idx = msg.i, tier = msg.tier;
  if (!Number.isInteger(idx) || !["m", "h", "p", "w"].includes(s)) return false;
  let cid;
  if (s === "m") {
    if (![1, 2, 3].includes(tier) || idx < 0 || idx > 3 || g.mkt[tier][idx] === null) return false;
    cid = g.mkt[tier][idx];
    if (kgBlocked(g, cid) && !kgHas(sd, "unblock")) return false;
  } else if (s === "h") {
    if (idx < 0 || idx >= sd.hand.length) return false;
    cid = sd.hand[idx];
  } else if (s === "p") {
    if (idx < 0 || idx >= 3 || g.pmkt[idx] === null) return false;
    cid = g.pmkt[idx];
  } else {
    if (idx < 0 || idx >= g.wond.length || g.wond[idx] === null) return false;
    cid = g.wond[idx];
  }
  const card = kgCard(cid), kind = cid[0];   // b／p／w
  if (kind === "b" && ev === "storm" && "F" in card.cost) return false;
  if (kind === "p" && sd.bld.length < card.need) return false;
  if (kind === "w") {
    const prod = kgProd(sd);
    if (Object.entries(card.req).some(([r, n]) => prod[r] < n)) return false;
  }
  const plan = kgPay(sd, kgCost(g, i, card, kind));
  if (!plan) return false;
  const { paid, deficit } = plan, res = { ...sd.res };
  for (const [r, n] of Object.entries(paid)) res[r] -= n;
  let gold = sd.gold - deficit, extra = 0;
  const fx = kind === "b" ? card.fx : null, gain = {};
  if (fx && fx.k === "gain") {
    gain[fx.res] = Math.min(fx.n, g.sup[fx.res] + (paid[fx.res] || 0));
    res[fx.res] += gain[fx.res];
  }
  if (kind === "p" && ev === "festival" && g.gold + deficit > 0) { extra = 1; gold += 1; }
  if (!kgSettle(g, sd, res, gold, msg.drop)) return false;
  for (const [r, n] of Object.entries(paid)) g.sup[r] += n;
  g.gold += deficit - extra;
  for (const [r, n] of Object.entries(gain)) g.sup[r] -= n;
  // 取走牌
  if (s === "m") {
    g.mkt[tier][idx] = null;
    for (const o of g.sd) if (o.block === cid) o.block = null;
  } else if (s === "h") sd.hand.splice(idx, 1);
  else if (s === "p") g.pmkt[idx] = null;
  else g.wond[idx] = null;
  kgRefill(g);
  sd[{ b: "bld", p: "ppl", w: "won" }[kind]].push(cid);
  if (kind === "b" && ev === "bounty" && !sd.firstbld) { sd.firstbld = true; sd.bonus++; }
  tblLog(t, `${t.seats[i].name} ${kind === "p" ? "招募了" : "建成了"}${card.name}`);
  kgCheckObj(t, i);
  return true;
}
function kgObjOk(g, k, key) {
  const sd = g.sd[k], prod = kgProd(sd), tiers = sd.bld.map(c => kgCard(c).tier), cnt = n => tiers.filter(x => x === n).length;
  switch (key) {
    case "types3x2": return KG_RES.split("").filter(r => prod[r] >= 2).length >= 3;
    case "build9": return sd.bld.length >= 9;
    case "people3": return sd.ppl.length >= 3;
    case "wonder1": return sd.won.length >= 1;
    case "t3x2": return cnt(3) >= 2;
    case "t1x6": return cnt(1) >= 6;
    case "prod5": return Math.max(...Object.values(prod)) >= 5;
    case "all4x7": return KG_RES.split("").every(r => prod[r] >= 1) && sd.bld.length >= 7;
    case "t2t3x2": return cnt(2) >= 2 && cnt(3) >= 2;
    case "p2w1": return sd.ppl.length >= 2 && sd.won.length >= 1;
    default: return false;
  }
}
function kgCheckObj(t, i) {
  const g = t.g;
  for (const o of g.obj) {
    if (o.by === null && kgObjOk(g, i, o.k)) {
      o.by = i; g.sd[i].bonus += 3;
      tblLog(t, `${t.seats[i].name} 達成共同目標「${o.name}」+3 分`);
    }
  }
}
function kgTrade(t, i, msg) {
  const g = t.g, sd = g.sd[i], ev = kgEvent(g), give = msg.give, get = msg.get;
  if (!kgIsRes(give) || !kgIsRes(get) || give === get || sd.traded || ev === "notrade") return false;
  const rate = ev === "tradewind" || kgHas(sd, "trade") ? 2 : 3;
  if (sd.res[give] < rate || g.sup[get] < 1) return false;
  sd.res[give] -= rate; sd.res[get] += 1; g.sup[give] += rate; g.sup[get] -= 1;
  sd.traded = true;
  tblLog(t, `${t.seats[i].name} 用 ${KG_RNAME[give]}×${rate} 換了 1 個 ${KG_RNAME[get]}`);
  return true;
}
function kgBlock(t, i, msg) {
  const g = t.g, sd = g.sd[i], tier = msg.tier, idx = msg.i, pay = msg.pay;
  if (![1, 2, 3].includes(tier) || !Number.isInteger(idx) || idx < 0 || idx > 3 || sd.blkUsed) return false;
  const cid = g.mkt[tier][idx];
  if (cid === null || kgBlocked(g, cid)) return false;
  if (kgEvent(g) !== "marketday") {
    if (!kgIsRes(pay) || sd.res[pay] < 1) return false;
    sd.res[pay]--; g.sup[pay]++;
  }
  sd.block = cid; sd.blkUsed = true;
  tblLog(t, `${t.seats[i].name} 封鎖了一張 ${tier} 階牌`);
  return true;
}
function kgStart(t) {
  const n = t.seats.length, now = Date.now(), raw = KG.raw;
  const decks = {};
  for (const tier of [1, 2, 3]) decks[tier] = shuffle(raw.buildings.filter(c => c.tier === tier).map(c => c.id));
  const people = shuffle(raw.people.map(c => c.id)), wonders = shuffle(raw.wonders.map(c => c.id)), evdeck = shuffle([...raw.eventDeck]);
  const objs = shuffle([...raw.objectives]).slice(0, 3), start = Math.floor(Math.random() * n);
  const g = { sup: { W: KG_SUP[n], S: KG_SUP[n], F: KG_SUP[n], I: KG_SUP[n] }, gold: 5, decks, mkt: { 1: [null, null, null, null], 2: [null, null, null, null], 3: [null, null, null, null] }, ppl: people, pmkt: [null, null, null],
    wond: wonders.slice(0, 4), evdeck, round: 1, endr: null, passes: 0, start, deadline: now + KG_TURN_MS,
    obj: objs.map(o => ({ id: o.id, name: o.name, text: o.text, k: o.k, by: null })), sd: t.seats.map(() => kgNewSd()) };
  kgRefill(g);
  t.g = g; t.result = null; t.phase = "playing"; t.turn = start;
  for (const s of t.seats) { s.ready = false; s.left = false; }
  tblLog(t, `列島建國開始！${n} 人參加，${t.seats[start].name} 先手`);
}
// 一輪結束（輪回先手）：結算事件的輪末效果；有人到 25 分的那一輪結束就結束遊戲
const KG_PEOPLE_REFRESH = 5;   // 每幾輪換一次人物市場（2026-11-16 使用者要求；與 dev_server.py 的 KG_PEOPLE_REFRESH 同值）
function kgRoundEnd(t) {
  const g = t.g, ev = kgEvent(g), live = g.sd.map((s, k) => (s.done ? -1 : k)).filter(k => k >= 0);
  const dropOne = sd => {
    let r = KG_RES[0];
    for (const x of KG_RES) if (sd.res[x] > sd.res[r]) r = x;
    if (sd.res[r] > 0) { sd.res[r]--; g.sup[r]++; }
    else if (sd.gold > 0) { sd.gold--; g.gold++; }
  };
  if (ev === "tax") {
    for (const k of live) while (kgTotal(g.sd[k]) > 7) dropOne(g.sd[k]);
    tblLog(t, "稅收：資源超過 7 張的人丟到 7 張");
  } else if (ev === "pirates" && live.length) {
    const top = Math.max(...live.map(k => kgTotal(g.sd[k])));
    if (top > 0) {
      for (const k of live) if (kgTotal(g.sd[k]) === top) { dropOne(g.sd[k]); dropOne(g.sd[k]); }
      tblLog(t, "海盜來襲：資源最多的人丟了 2 張");
    }
  }
  for (const s of g.sd) s.firstbld = false;
  if (g.endr !== null) { kgFinish(t); return; }
  if (g.round % KG_PEOPLE_REFRESH === 0) {   // 每 5 輪結束：人物市場整排換新（沒人要的人物不會卡一輩子；牌堆不夠就換得動的）
    let n = 0;
    for (let k = 0; k < g.pmkt.length; k++) if (g.pmkt[k] !== null && g.ppl.length) { g.pmkt[k] = g.ppl.pop(); n++; }
    if (n) tblLog(t, `第 ${g.round} 輪結束：人物市場換新了 ${n} 張`);
  }
  g.round++;
}
function kgAdvance(t, from, now) {
  const g = t.g, n = t.seats.length, active = g.sd.filter(s => !s.done).length;
  if (active < 2 || g.passes >= active) { kgFinish(t); return; }
  for (let k = 1; k <= n; k++) {
    const j = (from + k) % n, sd = g.sd[j];
    if (sd.done) continue;
    if (((j - g.start) % n + n) % n <= ((from - g.start) % n + n) % n) {   // 輪回先手＝一輪結束
      kgRoundEnd(t);
      if (t.phase !== "playing") return;
    }
    t.turn = j; g.deadline = now + KG_TURN_MS;
    sd.block = null; sd.traded = false; sd.blkUsed = false;
    return;
  }
  kgFinish(t);
}
function kgEndTurn(t, i, now) {
  const g = t.g;
  g.sd[i].idle = 0;
  if (kgVp(g, i) >= KG_WIN_VP && g.endr === null) { g.endr = g.round; tblLog(t, `${t.seats[i].name} 達到 ${KG_WIN_VP} 分！這一輪結束後比分`); }
  kgAdvance(t, i, now);
}
// 回 true＝動作成立（狀態有變）。主要動作（拿／保留／建造／跳過）做完換下一位；交易與封鎖不換人
function kgAct(t, cid, msg, now) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "kingdom" || role !== "seat" || t.phase !== "playing" || i !== t.turn || !g || g.sd[i].done) return false;
  const a = msg.a;
  if (a === "kx") return kgTrade(t, i, msg);
  if (a === "kk") return kgBlock(t, i, msg);
  if (a === "kp") { g.passes++; tblLog(t, `${t.seats[i].name} 跳過`); }
  else if ((a === "kt" && kgTake(t, i, msg)) || (a === "kr" && kgReserve(t, i, msg)) || (a === "kb" && kgBuild(t, i, msg))) g.passes = 0;
  else return false;
  kgEndTurn(t, i, now);
  return true;
}
// 回合限時到了：自動拿資源（拿不了就跳過）；連續超時 KG_IDLE_MAX 次視為棄權
function kgTimeout(t, now) {
  const g = t.g;
  if (t.game !== "kingdom" || t.phase !== "playing" || !g || now < g.deadline - 300) return;
  const i = t.turn, sd = g.sd[i];
  sd.idle++;
  if (sd.idle >= KG_IDLE_MAX) { sd.done = true; sd.forfeit = true; tblLog(t, `${t.seats[i].name} 連續超時，視為棄權`); kgAdvance(t, i, now); return; }
  tblLog(t, `${t.seats[i].name} 超時`);
  const avail = shuffle(KG_RES.split("").filter(r => g.sup[r] > 0)), idle = sd.idle;
  if (!kgTake(t, i, { a: "kt", r: avail.slice(0, Math.min(3, avail.length)) })) g.passes++; else g.passes = 0;
  kgEndTurn(t, i, now);
  g.sd[i].idle = idle;   // 超時自動動作不重置連續超時計數
}
// 進行中有人離開：離開者視同棄權，其餘人繼續；剩不到 2 人就結束
function kgLeave(t, i, now) {
  const s = t.seats[i], g = t.g;
  if (s.left) return;
  s.left = true; s.cid = null; g.sd[i].done = true;
  tblLog(t, `${s.name} 離開了`);
  if (g.sd.filter(d => !d.done).length < 2) kgFinish(t);
  else if (i === t.turn) kgAdvance(t, i, now);
}
function kgFinish(t) {
  const g = t.g, n = t.seats.length;
  const players = t.seats.map((s, k) => ({ name: s.name, vp: kgVp(g, k), bld: g.sd[k].bld.length, ppl: g.sd[k].ppl.length, won: g.sd[k].won.length, res: kgTotal(g.sd[k]), left: !!s.left, forfeit: !!g.sd[k].forfeit }));
  const elig = []; for (let k = 0; k < n; k++) if (!players[k].left && !players[k].forfeit) elig.push(k);
  const key = k => [players[k].vp, -players[k].bld, players[k].res], cmp = (a, b) => { const x = key(a), y = key(b); for (let q = 0; q < 3; q++) if (x[q] !== y[q]) return x[q] - y[q]; return 0; };
  let winners = [];
  if (elig.length) { let best = elig[0]; for (const k of elig) if (cmp(k, best) > 0) best = k; winners = elig.filter(k => cmp(k, best) === 0); }
  const stay = []; t.seats.forEach((s, k) => { if (!s.left) stay.push([k, s]); });
  const xp = stay.map(([k]) => (elig.length >= 2 && !players[k].forfeit ? KG_XP : 0));
  const gs = stay.map(([k]) => (elig.length >= 2 && !players[k].forfeit ? gsMk({ ...(winners.includes(k) ? { w: 1 } : {}), ...(players[k].won ? { wond: 1 } : {}) }, { vp: players[k].vp }) : null));
  const names = winners.map(k => players[k].name).join("、");
  const text = winners.length ? (winners.length > 1 ? `${names} 同分平手（${players[winners[0]].vp} 分）` : `${names} 獲勝！（${players[winners[0]].vp} 分）`) : "沒有人達成勝利條件";
  t.seats = stay.map(([, s]) => s);
  t.result = { text, rid: Math.floor(Math.random() * 4294967296), xp, players, winners, draw: winners.length > 1, gs };
  tblLog(t, text);
  tblResetSeats(t);
  t.g = g;   // 最後的盤面留著給大家看，到下一局開始才清掉
}
function kgView(t, cid, v) {
  const g = t.g, [role, i] = tblFind(t, cid), playing = t.phase === "playing";
  const sd = g.sd.map((s, k) => ({ res: { ...s.res }, gold: s.gold, bld: [...s.bld], ppl: [...s.ppl], won: [...s.won], nhand: s.hand.length, block: s.block, traded: s.traded, blk: s.blkUsed, bonus: s.bonus, vp: kgVp(g, k), done: s.done, forfeit: s.forfeit, idle: s.idle }));
  const mkt = {}, deck = {};
  for (const k of [1, 2, 3]) { mkt[k] = [...g.mkt[k]]; deck[k] = g.decks[k].length; }
  v.kg = { sup: { ...g.sup }, gold: g.gold, mkt, deck, pmkt: [...g.pmkt], pdeck: g.ppl.length, wond: [...g.wond], ev: kgEvent(g), next: kgEvent(g, 1), round: g.round, endr: g.endr, start: g.start,
    obj: g.obj.map(o => ({ id: o.id, name: o.name, text: o.text, by: o.by })), sd, hand: role === "seat" && i < g.sd.length ? [...g.sd[i].hand] : [], deadline: playing ? g.deadline : 0, sn: Date.now() };
  if (role !== "seat") v.kg.hands = g.sd.map(s => [...s.hand]);   // 觀戰者（含大螢幕）看得到每個人保留的牌（使用者要求，2026-11-15）
  if (playing) t.seats.forEach((s, k) => { v.seats[k].left = !!s.left; });
}
// ---- 大老二（第十八桌 t18；2026-11-14，使用者要求）：2～4 人、單局、先出完手牌者獲勝（規則與 tools/dev_server.py 的 bt_* 是同一套，逐行對照）----
// 牌：花色 S♠ H♥ D♦ C♣（大小 ♠ > ♥ > ♦ > ♣），點數 3 最小…K、A，2 最大（'S1'＝A、'S2'＝2，同 UNO／抽鬼牌的牌面編碼）。
// 牌型只有 單張／對子／五張（順子 < 同花 < 葫蘆 < 鐵支帶一張 < 同花順）；順子只能 3～A 之間連續（2 不能入順，不繞圈）。
// 同一輪要出同樣張數的牌且比上一手大；可以隨時 pass（不鎖定自己），其他人都 pass 後最後出牌的人重新領出。
// 開局：持有最小牌的人先出且這一手必須含那張（4 人＝梅花 3）；3 人每人 17 張，2／4 人每人 13 張。
const BT_TURN_MS = 45000, BT_IDLE_MAX = 2, BT_XP = 5;
const BT_SUIT = { C: 0, D: 1, H: 2, S: 3 }, BT_SYM = { S: "♠", H: "♥", D: "♦", C: "♣" }, BT_RK = { 1: "A", 11: "J", 12: "Q", 13: "K" };
const btVal = c => { const r = Number(c.slice(1)); return r === 1 ? 14 : r === 2 ? 15 : r; };
const btKey = c => [btVal(c), BT_SUIT[c[0]]];
const btCmpKey = (a, b) => a[0] - b[0] || a[1] - b[1];
const btCmpCard = (a, b) => btCmpKey(btKey(a), btKey(b));
function btCombo(cs) {   // 牌型 → [張數, 五張牌型階級 0～5, [點數, 花色]]；不成牌型回 null
  const n = cs.length;
  if (![1, 2, 5].includes(n) || new Set(cs).size !== n) return null;
  const ks = cs.map(btKey).sort(btCmpKey);
  if (n === 1) return [1, 0, ks[0]];
  if (n === 2) return ks[0][0] === ks[1][0] ? [2, 0, ks[1]] : null;
  const vals = ks.map(k => k[0]), cnt = {};
  for (const v of vals) cnt[v] = (cnt[v] || 0) + 1;
  const flush = new Set(ks.map(k => k[1])).size === 1;
  const straight = Object.keys(cnt).length === 5 && vals[4] - vals[0] === 4 && vals[4] <= 14;
  const shape = Object.values(cnt).sort((a, b) => a - b).join(",");
  const of = c => Number(Object.keys(cnt).find(v => cnt[v] === c));
  if (straight && flush) return [5, 5, ks[4]];
  if (shape === "1,4") return [5, 4, [of(4), 0]];
  if (shape === "2,3") return [5, 3, [of(3), 0]];
  if (flush) return [5, 2, ks[4]];
  if (straight) return [5, 1, ks[4]];
  return null;
}
const btBeats = (nw, last) => nw[0] === last[0] && (nw[1] - last[1] || btCmpKey(nw[2], last[2])) > 0;
const btActive = t => { const out = []; t.seats.forEach((s, k) => { if (!s.left && !s.forfeit) out.push(k); }); return out; };
function btSetTurn(t, i, now) { t.turn = i; t.g.deadline = now + BT_TURN_MS; }
function btStart(t) {
  const now = Date.now(), n = t.seats.length;
  const deck = [];
  for (const s of "SHDC") for (let r = 1; r <= 13; r++) deck.push(`${s}${r}`);
  shuffle(deck);
  const per = n === 3 ? 17 : 13;
  t.seats.forEach((s, k) => { s.hand = deck.slice(k * per, (k + 1) * per).sort(btCmpCard); s.out = false; s.ready = false; s.left = false; s.forfeit = false; s.idle = 0; });
  let start = null, first = 0;
  t.seats.forEach((s, k) => { for (const c of s.hand) if (start === null || btCmpCard(c, start) < 0) { start = c; first = k; } });
  t.g = { last: null, passes: 0, first: true, start, deadline: 0 };
  t.result = null; t.phase = "playing";
  btSetTurn(t, first, now);
  tblLog(t, `牌局開始！每人 ${per} 張，由 ${t.seats[first].name} 先出（要含最小的牌）`);
}
const btLabel = cs => [...cs].sort(btCmpCard).map(c => BT_SYM[c[0]] + (BT_RK[Number(c.slice(1))] || Number(c.slice(1)))).join(" ");
function btSettle(t) {   // 其他人都 pass 了：這一手結束（最後出牌的人還在場就是他重新領出；不在了就由下一位活著的人領出）
  const g = t.g;
  if (!g.last) return;
  const act = btActive(t), need = act.length - (act.includes(g.last.seat) ? 1 : 0);
  if (g.passes >= need) { g.last = null; g.passes = 0; }
}
function btAdvance(t, i, now) {
  btSettle(t);
  const n = t.seats.length, act = btActive(t);
  for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (act.includes(j)) { btSetTurn(t, j, now); return; } }
}
function btFinish(t, winner, xp) {
  const stay = t.seats.filter(s => !s.left), win = t.seats[winner];
  const players = t.seats.map(s => ({ name: s.name, n: s.hand.length, left: !!s.left, forfeit: !!s.forfeit }));
  t.result = { winner, name: win.name, text: `${win.name} 出完手牌，獲勝！`, rid: Math.floor(Math.random() * 4294967296),
               xp: stay.map(s => (xp && !s.forfeit ? BT_XP : 0)), players, gs: stay.map(s => (xp && !s.forfeit ? gsMk(s === win ? { w: 1 } : {}) : null)) };
  tblLog(t, t.result.text);
  t.seats = stay;
  tblResetSeats(t);
  t.g = null;
}
function btCheckLast(t) {   // 剩不到 2 位玩家：剩的那位獲勝（無 XP）；一個人都不剩就清桌
  const act = btActive(t);
  if (t.phase !== "playing" || act.length > 1) return false;
  if (act.length) btFinish(t, act[0], false);
  else { t.seats = []; tblResetSeats(t); t.g = null; }
  return true;
}
function btPlay(t, cid, cs, now, keepIdle) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "bigtwo" || role !== "seat" || t.phase !== "playing" || !g || i !== t.turn) return false;
  return btDoPlay(t, i, cs, now, keepIdle);
}
function btDoPlay(t, i, cs, now, keepIdle) {
  const g = t.g, s = t.seats[i];
  if (!Array.isArray(cs) || cs.length < 1 || cs.length > 5 || !cs.every(c => typeof c === "string" && s.hand.includes(c))) return false;
  const cb = btCombo(cs);
  if (!cb || (g.last && !btBeats(cb, g.last.cb)) || (g.first && !cs.includes(g.start))) return false;
  for (const c of cs) s.hand.splice(s.hand.indexOf(c), 1);
  g.last = { seat: i, cs: [...cs].sort(btCmpCard), cb }; g.passes = 0; g.first = false;
  if (!keepIdle) s.idle = 0;
  tblLog(t, `${s.name} 出 ${btLabel(cs)}`);
  if (!s.hand.length) { btFinish(t, i, true); return true; }
  btAdvance(t, i, now);
  return true;
}
function btPass(t, cid, now, keepIdle) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "bigtwo" || role !== "seat" || t.phase !== "playing" || !g || i !== t.turn || !g.last) return false;
  g.passes++;
  if (!keepIdle) t.seats[i].idle = 0;
  tblLog(t, `${t.seats[i].name} pass`);
  btAdvance(t, i, now);
  return true;
}
function btTimeout(t, now) {   // 回合限時到了：能 pass 就 pass，要領出就出最小的一張（開局那手就出開局牌）；連續超時 BT_IDLE_MAX 次視為棄權
  const g = t.g;
  if (t.game !== "bigtwo" || t.phase !== "playing" || !g || now < g.deadline - 300) return;
  const i = t.turn, s = t.seats[i];
  s.idle++;
  if (s.idle >= BT_IDLE_MAX) {
    s.forfeit = true; s.hand = [];
    tblLog(t, `${s.name} 連續超時，視為棄權`);
    if (!btCheckLast(t)) btAdvance(t, i, now);
    return;
  }
  tblLog(t, `${s.name} 超時`);
  if (g.last) btPass(t, s.cid, now, true);
  else btDoPlay(t, i, [g.first ? g.start : s.hand[0]], now, true);
}
function btLeave(t, i, now) {   // 遊戲進行中有人離開：手牌作廢、其餘人繼續；剩不到 2 人時那位獲勝（無 XP）
  const s = t.seats[i];
  s.left = true; s.cid = null; s.hand = [];
  tblLog(t, `${s.name} 離開了`);
  if (btCheckLast(t)) return;
  if (i === t.turn) btAdvance(t, i, now);
}
function btView(t, cid, v) {
  const g = t.g, playing = t.phase === "playing", [role, i] = tblFind(t, cid);
  if (!(g && playing)) return;
  v.bt = { last: g.last ? { seat: g.last.seat, cs: [...g.last.cs] } : null, passes: g.passes, first: g.first, start: g.start, deadline: g.deadline, sn: Date.now() };
  t.seats.forEach((s, k) => { v.seats[k].left = !!s.left; v.seats[k].fo = !!s.forfeit; });
  v.canPass = role === "seat" && i === t.turn && !!g.last;
}
const BT_MSGS = new Set(["bplay", "bpass"]);
// ---- 淨土守護戰（第二十一桌 t21；2026-11-17，使用者要求）：2～4 人合作，5×5 的島、鄰國從外圍一格格投放污染；規則與 tools/dev_server.py 的 pg_* 是同一套，逐行對照 ----
// 目標：四個區域（草原 g／森林 f／礦區 m／濕地 w，各 6 格，隨機排在外圈 24 格）各取得一種解藥素材，全員回到正中央的研究院（編號 12）後「合成」＝全員獲勝。
// 土地三種狀態 s：0 乾淨／1 污染／2 荒廢（永久失效）。回合：3 點行動（移動／清潔／給牌／取素材）→ 抽 2 張補給牌 → 依污染等級翻擴散牌。
// 擴散牌 "N2"＝北邊第 2 條直線（N／S 配欄 0～4，W／E 配列 0～4）：從那一側往內找「最外面還沒荒廢的格子」，乾淨→污染、污染→荒廢，所以污染是從外圍往內縮。
// 補給牌：S+區域＝採樣牌、Ispray＝淨化噴霧、Itele＝傳送器（道具不佔行動、隨時能用）、X＝污染爆發、Nb／Nk＝鄰國行動（立刻生效：多翻 1 張擴散牌／封鎖一格 1 輪不能清潔）。
// 輸：研究院荒廢、某區域素材還沒取得而該區 6 格全荒廢、有人所在的格子荒廢又無處可逃、污染等級到頂。手牌公開（和原版桌遊一樣）。
const PG_TURN_MS = 120000, PG_IDLE_MAX = 2, PG_HAND_MAX = 5, PG_ACTS = 3, PG_LV_LOSE = 8, PG_LV_DRAWS = [0, 2, 2, 3, 3, 4, 4, 5], PG_XP_WIN = 8, PG_XP_LOSE = 4, PG_LAB = 12;
const PG_REGIONS = ["g", "f", "m", "w"], PG_RNAME = { g: "草原", f: "森林", m: "礦區", w: "濕地", L: "研究院" };
const PG_ROLES = ["medic", "chemist", "courier", "sampler", "scout", "weather"], PG_ROLE_NAME = { medic: "防疫員", chemist: "化學師", courier: "通訊員", sampler: "採樣員", scout: "偵察兵", weather: "氣象員" };
const PG_D4 = [[0, -1], [1, 0], [0, 1], [-1, 0]], PG_D8 = [...PG_D4, [1, -1], [1, 1], [-1, 1], [-1, -1]];
const pgActive = t => { const out = []; t.seats.forEach((s, k) => { if (!s.left && !s.forfeit) out.push(k); }); return out; };
const pgTn = (g, i) => `${PG_RNAME[g.tiles[i].r]}(${(i % 5) + 1},${Math.floor(i / 5) + 1})`;
const pgDist = i => Math.abs((i % 5) - 2) + Math.abs(Math.floor(i / 5) - 2);
function pgHit(g, card) {   // 擴散牌打到哪一格（-1＝那一條已經沒有格子了）
  const d = card[0], l = Number(card[1]);
  for (let k = 0; k < 5; k++) {
    const i = d === "N" ? k * 5 + l : d === "S" ? (4 - k) * 5 + l : d === "W" ? l * 5 + k : l * 5 + (4 - k);
    if (g.tiles[i].s !== 2) return i;
  }
  return -1;
}
function pgNbrs(g, i, from, through) {   // 玩家 i 從 from 一步能到的格子（不含荒廢格）；防疫員 through＝可以穿過荒廢格；偵察兵可以斜走
  const role = g.role[i], dirs = role === "scout" ? PG_D8 : PG_D4, out = new Set(), seen = new Set([from]), q = [from];
  while (q.length) {
    const c = q.shift(), cx = c % 5, cy = (c - cx) / 5;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx > 4 || ny > 4) continue;
      const n = ny * 5 + nx;
      if (g.tiles[n].s !== 2) out.add(n);
      else if (through && role === "medic" && !seen.has(n)) { seen.add(n); q.push(n); }
    }
  }
  out.delete(from);
  return [...out];
}
// 補給牌庫分堆洗牌（2026-11-18 使用者要求，仿《瘟疫危機》）：有幾張污染爆發就分幾堆，每堆放 1 張爆發再各自洗牌、疊起來——爆發的間隔平均，不會連著兩張；
// 牌庫翻完把棄牌洗回去時也用同一套。與 tools/dev_server.py 的 pg_stack 一致。
function pgStack(cards) {
  const xs = cards.filter(c => c === "X"), rest = shuffle(cards.filter(c => c !== "X"));
  if (!xs.length) return rest;
  const piles = xs.map(() => ["X"]);
  rest.forEach((c, k) => piles[k % xs.length].push(c));
  let out = [];
  for (let tries = 0; tries < 50; tries++) {   // 堆與堆交界處可能兩張爆發貼在一起：間隔不到 3 張（一回合最多抽 3 張）就重洗，最多 50 次
    out = piles.flatMap(p => shuffle(p));
    const pos = out.flatMap((c, i) => (c === "X" ? [i] : []));
    if (pos.every((p, k) => k === 0 || p - pos[k - 1] >= 3)) break;
  }
  return out;
}
function pgStart(t) {
  const now = Date.now(), n = t.seats.length;
  const regs = shuffle(PG_REGIONS.flatMap(r => Array(6).fill(r)));
  let q = 0;
  const tiles = Array.from({ length: 25 }, (_, i) => (i === PG_LAB ? { r: "L", s: 0 } : { r: regs[q++], s: 0 }));
  const supply = [];
  for (const r of PG_REGIONS) for (let k = 0; k < 5; k++) supply.push("S" + r);
  for (let k = 0; k < 3; k++) supply.push("Ispray", "Itele");
  shuffle(supply);
  const sd = [];
  for (const d of "NSWE") for (let l = 0; l < 5; l++) sd.push(d + l);
  shuffle(sd);
  const roles = shuffle([...PG_ROLES]);
  t.seats.forEach((s, k) => { s.hand = [supply.pop(), supply.pop()].sort(); s.out = false; s.ready = false; s.left = false; s.forfeit = false; s.idle = 0; });
  const stacked = pgStack([...supply, "X", "X", "X", "X", "Nb", "Nk"]);
  const g = { tiles, pawn: t.seats.map(() => PG_LAB), role: roles.slice(0, n), got: [0, 0, 0, 0], lvl: 1, sup: stacked, sdis: [], sd, sdd: [], sdraw: n === 2 ? 3 : 2, acts: PG_ACTS, step: "act", block: null, deadline: 0 };
  t.g = g; t.result = null; t.phase = "playing";
  for (let hit = 0; hit < 6 && g.sd.length;) {   // 開局先污染 6 格（打到已污染的格子就換一張，不會一開局就荒廢）
    const c = g.sd.pop(), i = pgHit(g, c);
    g.sdd.push(c);
    if (i >= 0 && g.tiles[i].s === 0) { g.tiles[i].s = 1; hit++; }
  }
  const first = Math.floor(Math.random() * n);
  pgSetTurn(t, first, now);
  tblLog(t, `任務開始！先污染了 6 格，由 ${t.seats[first].name} 先行動`);
}
function pgSetTurn(t, i, now) { t.turn = i; t.g.acts = PG_ACTS; t.g.step = "act"; t.g.deadline = now + PG_TURN_MS; }
function pgFinish(t, win, why) {
  const stay = t.seats.filter(s => !s.left), clean = t.seats.every(s => !s.left && !s.forfeit);
  const players = t.seats.map(s => ({ name: s.name, left: !!s.left, forfeit: !!s.forfeit }));
  t.result = { win, text: win ? "合成成功！解藥淨化了全島，任務完成！" : `任務失敗：${why}`, rid: Math.floor(Math.random() * 4294967296),
               xp: stay.map(s => (clean && !s.forfeit ? (win ? PG_XP_WIN : PG_XP_LOSE) : 0)), players, gs: stay.map(s => (clean && !s.forfeit ? gsMk(win ? { w: 1 } : { l: 1 }) : null)) };
  tblLog(t, t.result.text);
  t.seats = stay;
  tblResetSeats(t);
  t.g = null;
}
function pgLoseWhy(g) {
  if (g.tiles[PG_LAB].s === 2) return "研究院荒廢了";
  for (let r = 0; r < 4; r++) if (!g.got[r] && g.tiles.every(x => x.r !== PG_REGIONS[r] || x.s === 2)) return `${PG_RNAME[PG_REGIONS[r]]}整區荒廢，拿不到那種素材了`;
  if (g.lvl >= PG_LV_LOSE) return "污染等級到頂";
  return null;
}
function pgSettle(t) {   // 所在格子荒廢的玩家被迫撤到最近研究院的鄰格（沒路就輸）；再檢查輸的條件。結束了回 true
  const g = t.g;
  for (const k of pgActive(t)) {
    if (g.tiles[g.pawn[k]].s !== 2) continue;
    let best = -1, bd = 99;
    for (const c of pgNbrs(g, k, g.pawn[k], true)) if (pgDist(c) < bd) { bd = pgDist(c); best = c; }
    if (best < 0) { pgFinish(t, false, `${t.seats[k].name} 被困在荒廢的土地上，無處可逃`); return true; }
    g.pawn[k] = best;
    tblLog(t, `${t.seats[k].name} 所在的土地荒廢了，被迫撤到${pgTn(g, best)}`);
  }
  const why = pgLoseWhy(g);
  if (why) { pgFinish(t, false, why); return true; }
  return false;
}
function pgSpread(t, n) {   // 翻 n 張擴散牌
  const g = t.g;
  for (let k = 0; k < n; k++) {
    if (!g.sd.length) { g.sd = shuffle(g.sdd); g.sdd = []; }
    if (!g.sd.length) break;
    const c = g.sd.pop(), i = pgHit(g, c);
    g.sdd.push(c);
    g.rc = [...(g.rc || []), [c, i]].slice(-5);   // 最近翻出的擴散牌（介面右上「上一次翻出的牌」用）
    if (i < 0) continue;
    const x = g.tiles[i];
    x.s++;
    tblLog(t, x.s === 2 ? `${pgTn(g, i)} 荒廢了！` : `${pgTn(g, i)} 被污染了`);
  }
  return pgSettle(t);
}
function pgOutbreak(t) {
  const g = t.g;
  g.lvl++;
  tblLog(t, `污染爆發！污染等級升到 ${g.lvl}`);
  if (g.lvl < PG_LV_LOSE) {
    if (!g.sd.length) { g.sd = shuffle(g.sdd); g.sdd = []; }
    const c = g.sd.shift(), i = pgHit(g, c);   // 牌庫最底下那張立刻打下去，再把擴散棄牌洗回牌庫頂（剛打過的地方會再被打一次）
    g.sdd.push(c);
    g.rc = [...(g.rc || []), [c, i]].slice(-5);
    if (i >= 0) { const x = g.tiles[i]; x.s++; tblLog(t, x.s === 2 ? `${pgTn(g, i)} 荒廢了！` : `${pgTn(g, i)} 被污染了`); }
    g.sd.push(...shuffle(g.sdd)); g.sdd = [];
  }
  return pgSettle(t);
}
function pgBlock(t) {
  const g = t.g, pol = [], any = [];
  g.tiles.forEach((x, i) => { if (x.s === 1) pol.push(i); if (x.s !== 2) any.push(i); });
  const pick = pol.length ? pol : any;
  const i = pick[Math.floor(Math.random() * pick.length)];
  g.block = { tile: i, left: pgActive(t).length };
  tblLog(t, `鄰國封鎖了${pgTn(g, i)}，一輪內不能清潔那一格`);
}
function pgDrawPhase(t, now) {   // 結束行動：抽 2 張補給牌
  const g = t.g, s = t.seats[t.turn];
  g.step = "draw";
  for (let k = 0; k < (g.sdraw ?? 2); k++) {   // 補給牌每回合抽幾張：2 人局 3 張（2026-11-17 使用者說兩人局抽牌太少、湊不滿素材），其他人數 2 張；舊的進行中牌局沒有 sdraw 退回 2
    if (!g.sup.length) { g.sup = pgStack(g.sdis); g.sdis = []; }
    if (!g.sup.length) break;
    const c = g.sup.pop();
    let over = false;
    if (c === "X") { g.sdis.push(c); over = pgOutbreak(t); }
    else if (c === "Nb") { g.sdis.push(c); tblLog(t, "鄰國行動：污染源增強，多翻 1 張擴散牌"); over = pgSpread(t, 1); }
    else if (c === "Nk") { g.sdis.push(c); pgBlock(t); }
    else s.hand.push(c);
    if (over) return;
  }
  s.hand.sort();
  if (s.hand.length > PG_HAND_MAX) { g.step = "discard"; g.deadline = now + PG_TURN_MS; tblLog(t, `${s.name} 手牌超過 ${PG_HAND_MAX} 張，要丟掉 ${s.hand.length - PG_HAND_MAX} 張`); return; }
  pgSpreadPhase(t, now);
}
function pgSpreadPhase(t, now) {   // 依污染等級翻擴散牌，然後換下一位
  const g = t.g, i = t.turn;
  if (pgSpread(t, PG_LV_DRAWS[g.lvl])) return;
  if (g.block && --g.block.left <= 0) g.block = null;
  pgNext(t, i, now);
}
function pgNext(t, i, now) {
  const n = t.seats.length, act = pgActive(t);
  for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (act.includes(j)) { pgSetTurn(t, j, now); return; } }
}
function pgCheckEmpty(t) {   // 一個人都不剩就清桌
  if (t.phase !== "playing" || pgActive(t).length) return false;
  t.seats = []; tblResetSeats(t); t.g = null;
  return true;
}
function pgAct(t, cid, msg, now, keepIdle) {
  const [role, i] = tblFind(t, cid), g = t.g, a = msg.a;
  if (t.game !== "purify" || role !== "seat" || t.phase !== "playing" || !g || t.seats[i].left || t.seats[i].forfeit) return false;
  const s = t.seats[i], mine = i === t.turn, ok = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const done = () => { if (!keepIdle) s.idle = 0; return true; };
  if (a === "psynth") {   // 合成：四種素材齊全、全員（還在場的）都在研究院；隨時能做
    if (g.got.some(x => !x) || pgActive(t).some(k => g.pawn[k] !== PG_LAB)) return false;
    pgFinish(t, true, "");
    return true;
  }
  if (a === "puse") {   // 道具（不佔行動、不限回合）：Ispray 清掉任一格的污染 {tile}；Itele 把某格的所有人傳到另一格 {from, to}
    const c = msg.c;
    if (c !== "Ispray" && c !== "Itele") return false;
    if (!s.hand.includes(c)) return false;
    if (c === "Ispray") {
      if (!ok(msg.tile, 0, 24) || g.tiles[msg.tile].s !== 1 || g.block?.tile === msg.tile) return false;
      g.tiles[msg.tile].s = 0;
      tblLog(t, `${s.name} 用淨化噴霧清潔了${pgTn(g, msg.tile)}`);
    } else {
      if (!ok(msg.from, 0, 24) || !ok(msg.to, 0, 24) || msg.from === msg.to || g.tiles[msg.to].s === 2) return false;
      const who = pgActive(t).filter(k => g.pawn[k] === msg.from);
      if (!who.length) return false;
      for (const k of who) g.pawn[k] = msg.to;
      tblLog(t, `${s.name} 用傳送器把 ${who.map(k => t.seats[k].name).join("、")} 送到${pgTn(g, msg.to)}`);
    }
    s.hand.splice(s.hand.indexOf(c), 1); g.sdis.push(c);
    if (g.step === "discard" && mine && s.hand.length <= PG_HAND_MAX) { done(); pgSpreadPhase(t, now); return true; }
    return true;
  }
  if (a === "pdiscard" && !mine) {   // 被給牌而超過上限的人：立刻丟一張（禁忌之島規則，2026-11-17 使用者要求；原本給牌會被「對方手牌已滿」擋掉，全隊滿手牌就卡死）
    if (g.step !== "act" || s.hand.length <= PG_HAND_MAX || typeof msg.c !== "string" || !s.hand.includes(msg.c)) return false;
    s.hand.splice(s.hand.indexOf(msg.c), 1); g.sdis.push(msg.c);
    tblLog(t, `${s.name} 手牌超過 ${PG_HAND_MAX} 張，丟掉了一張`);
    return true;
  }
  if (!mine) return false;
  if (a === "pdiscard") {
    if (g.step !== "discard" || typeof msg.c !== "string" || !s.hand.includes(msg.c)) return false;
    s.hand.splice(s.hand.indexOf(msg.c), 1); g.sdis.push(msg.c);
    done();
    if (s.hand.length <= PG_HAND_MAX) pgSpreadPhase(t, now);
    return true;
  }
  if (g.step !== "act") return false;
  if (t.seats.some(x => x.hand.length > PG_HAND_MAX)) return false;   // 有人被給牌而超過上限：要先丟牌才能繼續行動（合成、道具、丟牌不受影響）
  if (a === "pend") { done(); pgDrawPhase(t, now); return true; }
  if (g.acts <= 0) return false;
  const from = g.pawn[i];
  if (a === "pmove") {
    if (!ok(msg.to, 0, 24) || !pgNbrs(g, i, from, true).includes(msg.to)) return false;
    g.pawn[i] = msg.to;
    tblLog(t, `${s.name} 移動到${pgTn(g, msg.to)}`);
  } else if (a === "pclean") {
    const ts = msg.tiles;
    if (!Array.isArray(ts) || ts.length < 1 || ts.length > (g.role[i] === "chemist" ? 2 : 1) || new Set(ts).size !== ts.length) return false;
    const near = pgNbrs(g, i, from, false);
    for (const x of ts) if (!ok(x, 0, 24) || g.tiles[x].s !== 1 || g.block?.tile === x || (x !== from && !near.includes(x))) return false;
    for (const x of ts) g.tiles[x].s = 0;
    tblLog(t, `${s.name} 清潔了${ts.map(x => pgTn(g, x)).join("、")}`);
  } else if (a === "pgive") {
    const to = msg.to, c = msg.c;
    if (!ok(to, 0, 3) || to === i || !t.seats[to] || t.seats[to].left || t.seats[to].forfeit || typeof c !== "string" || !s.hand.includes(c)) return false;
    if (g.role[i] !== "courier" && g.pawn[to] !== from) return false;
    s.hand.splice(s.hand.indexOf(c), 1); t.seats[to].hand.push(c); t.seats[to].hand.sort();
    tblLog(t, `${s.name} 把一張牌交給 ${t.seats[to].name}`);
    if (t.seats[to].hand.length > PG_HAND_MAX) tblLog(t, `${t.seats[to].name} 手牌超過 ${PG_HAND_MAX} 張，要先丟一張`);
  } else if (a === "pcollect") {
    const r = PG_REGIONS.indexOf(g.tiles[from].r), need = g.role[i] === "sampler" ? 3 : 4;
    if (r < 0 || g.got[r] || s.hand.filter(c => c === "S" + PG_REGIONS[r]).length < need) return false;
    for (let k = 0; k < need; k++) { s.hand.splice(s.hand.indexOf("S" + PG_REGIONS[r]), 1); g.sdis.push("S" + PG_REGIONS[r]); }
    g.got[r] = 1;
    tblLog(t, `${s.name} 取得了${PG_RNAME[PG_REGIONS[r]]}的解藥素材！（${g.got.filter(Boolean).length}/4）`);
  } else return false;
  g.acts--;
  return done();
}
function pgTimeout(t, now) {   // 回合限時到了：直接結束行動（要丟牌就丟第一張）；連續超時 PG_IDLE_MAX 次視為棄權
  const g = t.g;
  if (t.game !== "purify" || t.phase !== "playing" || !g || now < g.deadline - 300) return;
  if (g.step === "act" && t.seats.some(x => x.hand.length > PG_HAND_MAX)) {   // 卡在「有人被給牌要先丟牌」：幫沒丟的人丟一張（優先丟數量最少的採樣牌），回合時間延長 15 秒，不算回合玩家超時
    for (const x of t.seats) while (x.hand.length > PG_HAND_MAX) {
      const pool = x.hand.filter(c => c[0] === "S"), cs = pool.length ? pool : x.hand;
      const c = cs.reduce((b, k) => (x.hand.filter(h => h === k).length < x.hand.filter(h => h === b).length ? k : b), cs[0]);
      x.hand.splice(x.hand.indexOf(c), 1); g.sdis.push(c);
      tblLog(t, `${x.name} 手牌超過 ${PG_HAND_MAX} 張，自動丟掉了一張`);
    }
    g.deadline = now + 15000;
    return;
  }
  const i = t.turn, s = t.seats[i];
  s.idle++;
  if (s.idle >= PG_IDLE_MAX) {
    s.forfeit = true; g.sdis.push(...s.hand); s.hand = [];
    tblLog(t, `${s.name} 連續超時，視為棄權`);
    if (!pgCheckEmpty(t)) pgNext(t, i, now);
    return;
  }
  tblLog(t, `${s.name} 超時`);
  if (g.step === "discard") pgAct(t, s.cid, { a: "pdiscard", c: s.hand[0] }, now, true);
  else pgAct(t, s.cid, { a: "pend" }, now, true);
}
function pgLeave(t, i, now) {   // 遊戲進行中有人離開：手牌收回、那位的人偶移出，其餘人繼續（一個人都不剩就清桌）
  const s = t.seats[i];
  s.left = true; s.cid = null; t.g.sdis.push(...s.hand); s.hand = [];
  tblLog(t, `${s.name} 離開了`);
  if (pgCheckEmpty(t)) return;
  if (i === t.turn) pgNext(t, i, now);
}
function pgView(t, cid, v) {
  const g = t.g, playing = t.phase === "playing", [role, i] = tblFind(t, cid);
  if (!(g && playing)) return;
  v.pg = { tiles: g.tiles.map(x => x.r + x.s), pawn: [...g.pawn], role: [...g.role], got: [...g.got], lvl: g.lvl, draws: PG_LV_DRAWS[g.lvl] || 0, lose: PG_LV_LOSE,
           sdraw: g.sdraw ?? 2, rc: g.rc || [], sup: g.sup.length, sd: g.sd.length, sdd: [...g.sdd], acts: g.acts, step: g.step, block: g.block ? g.block.tile : -1, hands: t.seats.map(s => [...s.hand]),
           peek: role === "seat" && g.role[i] === "weather" && g.sd.length ? g.sd[g.sd.length - 1] : null, deadline: g.deadline, sn: Date.now() };
  t.seats.forEach((s, k) => { v.seats[k].left = !!s.left; v.seats[k].fo = !!s.forfeit; });
}
const PG_MSGS = new Set(["pmove", "pclean", "pgive", "pcollect", "psynth", "puse", "pdiscard", "pend"]);
// ---- Blokus Trigon（第十二桌 t12；2026-11-13，使用者要求）：2～4 人、正六邊形的三角格棋盤（邊長 9，共 486 格）、每人 22 塊（1～6 個三角形，共 110 格）----
// 規則同Blokus：第一塊要蓋住自己的角落（這裡是「棋盤六個頂點之一」：塊上有一格以那個頂點為角）；之後每塊要「點對點」接到自己的舊方塊（共用至少一個頂點），且不能「邊對邊」（共用一條邊）；
// 放不下的人自動跳過、全員放不下就結束；計分＝−剩下的格數，全部放完 +15、最後一塊是單格再 +5；每手限時 TG_TURN_MS，連續超時 TG_IDLE_MAX 次視為棄權；沒有排行榜。與 tools/dev_server.py 的 tg_* 同一套。
// 座標：三角形 (x, y)（y＝第幾列，由上往下；x＝水平位置，每個三角形寬 2 個單位）；(x + y) 為偶數＝尖端朝上、奇數＝尖端朝下。頂點是格點 (i, j)（i + j 為偶數）：
// 朝上 (x, y) 的頂點＝(x, y)、(x−1, y+1)、(x+1, y+1)；朝下 (x, y) 的頂點＝(x−1, y)、(x+1, y)、(x, y+1)。邊鄰居＝(x±1, y)，再加朝上的 (x, y+1)／朝下的 (x, y−1)。
// 方向轉換用軸座標 (a, b) ＝ ((i − j) / 2, j)：轉 60 度 (a, b) → (−b, a + b)，左右翻面 (a, b) → (−a − b, b)。
const TG_N = 9, TG_CX = 19, TG_W = 39, TG_ROWS = 18, TG_VW = 41, TG_TURN_MS = 45000, TG_IDLE_MAX = 2, TG_XP = 6, TG_TOTAL = 110;
const TG_PIECES = [[[0,0]],[[0,0],[0,1]],[[0,0],[-1,1],[0,1]],[[0,0],[-1,1],[0,1],[-1,2]],[[0,0],[-1,1],[0,1],[1,1]],[[0,0],[-2,1],[-1,1],[0,1]],[[0,0],[-1,1],[0,1],[-1,2],[0,2]],[[0,0],[-1,1],[0,1],[-2,2],[-1,2]],[[0,0],[-1,1],[0,1],[1,1],[-1,2]],[[0,0],[1,0],[0,1],[1,1],[2,1]],[[0,0],[-1,1],[0,1],[-1,2],[0,2],[0,3]],[[0,0],[-1,1],[0,1],[-1,2],[0,2],[1,2]],[[0,0],[-1,1],[0,1],[-2,2],[-1,2],[-2,3]],[[0,0],[-1,1],[0,1],[-2,2],[-1,2],[0,2]],[[0,0],[-1,1],[0,1],[-3,2],[-2,2],[-1,2]],[[0,0],[-1,1],[0,1],[1,1],[-1,2],[0,2]],[[0,0],[-1,1],[0,1],[1,1],[-1,2],[1,2]],[[0,0],[-1,1],[0,1],[1,1],[2,1],[-1,2]],[[0,0],[-1,1],[0,1],[1,1],[2,1],[1,2]],[[0,0],[-2,1],[-1,1],[0,1],[-2,2],[-1,2]],[[0,0],[-3,1],[-2,1],[-1,1],[0,1],[-3,2]],[[0,0],[1,0],[2,0],[0,1],[1,1],[2,1]]];   // 22 塊 polyiamond（1／1／1／3／4／12 種，三角形的 [x, y]，已正規化；與客戶端、dev_server 同一份）
function tgVerts(x, y) { return ((x + y) & 1) === 0 ? [[x, y], [x - 1, y + 1], [x + 1, y + 1]] : [[x - 1, y], [x + 1, y], [x, y + 1]]; }
function tgFromVerts(vs) {
  const jm = Math.min(...vs.map(v => v[1])), top = vs.filter(v => v[1] === jm);
  return top.length === 2 ? [vs.find(v => v[1] !== jm)[0], jm] : [top[0][0], jm];
}
function tgXform(c, rot, flip) {
  return tgFromVerts(tgVerts(c[0], c[1]).map(([i, j]) => {
    let a = (i - j) / 2, b = j;
    for (let r = 0; r < rot; r++) [a, b] = [-b, a + b];
    if (flip) [a, b] = [-a - b, b];
    return [2 * a + b, b];
  }));
}
function tgNorm(cells) {   // 平移到最上一列最左的格在 (p, 0)（p＝它的方向：0 朝上、1 朝下；平移必須保持方向，所以 dx + dy 要是偶數）
  const y0 = Math.min(...cells.map(c => c[1])), x0 = Math.min(...cells.filter(c => c[1] === y0).map(c => c[0]));
  const p = (((x0 + y0) % 2) + 2) % 2, dx = -x0 + p, dy = -y0;
  return cells.map(c => [c[0] + dx, c[1] + dy]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}
const tgKey = cells => tgNorm(cells).map(c => c.join(",")).join(";");
const TG_ORI = TG_PIECES.map(cells => {   // 每塊的所有不重複方向（轉 6 × 翻面 2）
  const seen = new Map();
  for (let f = 0; f < 2; f++) for (let r = 0; r < 6; r++) { const n = tgNorm(cells.map(c => tgXform(c, r, f))); seen.set(tgKey(n), n); }
  return [...seen.values()];
});
const TG_ORI_KEYS = TG_ORI.map(os => new Set(os.map(tgKey)));
// 棋盤：正六邊形（邊長 N），頂點 (i, j)：0 ≤ j ≤ 2N，左右邊界如下；三角形的三個頂點都在內才算格子
const tgLeft = j => (j <= TG_N ? TG_CX - TG_N - j : TG_CX - 3 * TG_N + j), tgRight = j => (j <= TG_N ? TG_CX + TG_N + j : TG_CX + 3 * TG_N - j);
const tgInV = (i, j) => j >= 0 && j <= 2 * TG_N && i >= tgLeft(j) && i <= tgRight(j);
const TG_CORNERS = [[TG_CX - TG_N, 0], [TG_CX + TG_N, 0], [TG_CX + 2 * TG_N, TG_N], [TG_CX + TG_N, 2 * TG_N], [TG_CX - TG_N, 2 * TG_N], [TG_CX - 2 * TG_N, TG_N]];   // 六個頂點（左上起順時針）
const TG_SLOTS = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4] };   // 各人數用哪幾個頂點（2 人對角、3 人隔一個、4 人兩兩對稱）
const TG_VALID = new Uint8Array(TG_W * TG_ROWS), TG_EDGE = [], TG_CELLV = [], TG_AROUND = new Map();
for (let y = 0; y < TG_ROWS; y++) for (let x = 0; x < TG_W; x++) if (tgVerts(x, y).every(([i, j]) => tgInV(i, j))) TG_VALID[y * TG_W + x] = 1;
for (let y = 0; y < TG_ROWS; y++) for (let x = 0; x < TG_W; x++) {
  const c = y * TG_W + x;
  if (!TG_VALID[c]) continue;
  TG_EDGE[c] = [[x - 1, y], [x + 1, y], [x, ((x + y) & 1) === 0 ? y + 1 : y - 1]].filter(([a, b]) => a >= 0 && a < TG_W && b >= 0 && b < TG_ROWS && TG_VALID[b * TG_W + a]).map(([a, b]) => b * TG_W + a);
  TG_CELLV[c] = tgVerts(x, y).map(([i, j]) => j * TG_VW + i);
  for (const v of TG_CELLV[c]) { if (!TG_AROUND.has(v)) TG_AROUND.set(v, []); TG_AROUND.get(v).push(c); }
}
const tgVid = ([i, j]) => j * TG_VW + i;
// 座位 k 放這些格子（格子編號 y * TG_W + x）合不合法
function tgLegal(g, k, cells) {
  const col = g.col[k] + 1, corner = tgVid(TG_CORNERS[g.corner[k]]), first = g.sd[k].placed === 0, b = g.board;
  let touch = false, start = false;
  for (const c of cells) {
    if (!TG_VALID[c] || b[c]) return false;
    for (const e of TG_EDGE[c]) if (b[e] === col) return false;
    for (const v of TG_CELLV[c]) {
      if (v === corner) start = true;
      if (!touch) for (const t of TG_AROUND.get(v)) if (t !== c && b[t] === col) { touch = true; break; }
    }
  }
  return first ? start : touch;
}
// 座位 k 所有合法放法 [{p, key, cells}]（依 key 排序，測試用）；one＝true 時找到一個就回
function tgMoves(g, k, one) {
  const col = g.col[k] + 1, sd = g.sd[k], b = g.board, out = [], seen = new Set(), anchors = [], mark = new Set();
  if (sd.placed === 0) for (const t of TG_AROUND.get(tgVid(TG_CORNERS[g.corner[k]]))) { if (!b[t]) anchors.push(t); }
  else for (let c = 0; c < b.length; c++) {
    if (b[c] !== col) continue;
    for (const v of TG_CELLV[c]) for (const t of TG_AROUND.get(v)) {
      if (b[t] || mark.has(t) || TG_EDGE[t].some(e => b[e] === col)) continue;
      mark.add(t); anchors.push(t);
    }
  }
  anchors.sort((a, c) => a - c);
  for (let p = 0; p < TG_PIECES.length; p++) {
    if (sd.used.includes(p)) continue;
    for (const o of TG_ORI[p]) for (const [ox, oy] of o) for (const a of anchors) {
      const ax = a % TG_W, ay = Math.floor(a / TG_W);
      if ((((ox + oy) ^ (ax + ay)) & 1) !== 0) continue;   // 方向（朝上／朝下）要一樣，平移才合法
      const dx = ax - ox, dy = ay - oy, cells = [];
      let okb = true;
      for (const [x, y] of o) { const X = x + dx, Y = y + dy; if (X < 0 || X >= TG_W || Y < 0 || Y >= TG_ROWS) { okb = false; break; } cells.push(Y * TG_W + X); }
      if (!okb || !tgLegal(g, k, cells)) continue;
      cells.sort((q, r) => q - r);
      const key = p + ":" + cells.join(",");
      if (seen.has(key)) continue;
      seen.add(key); out.push({ p, key, cells });
      if (one) return out;
    }
  }
  return out.sort((a, c) => (a.key < c.key ? -1 : a.key > c.key ? 1 : 0));
}
const tgRem = (g, k) => TG_TOTAL - g.sd[k].used.reduce((a, p) => a + TG_PIECES[p].length, 0);
const tgScore = (g, k) => { const r = tgRem(g, k); return -r + (r === 0 ? 15 + (g.sd[k].mono ? 5 : 0) : 0); };
function tgStart(t) {
  const n = t.seats.length, now = Date.now(), cols = shuffle([0, 1, 2, 3].slice(0, n));   // 顏色隨機分配；顏色 c 固定用第 c 個頂點（TG_SLOTS）
  t.g = { board: new Array(TG_W * TG_ROWS).fill(0), col: cols, corner: cols.map(c => TG_SLOTS[n][c]), sd: cols.map(() => ({ used: [], placed: 0, done: false, idle: 0, forfeit: false, mono: false })), last: null, moves: 0, deadline: now + TG_TURN_MS };
  t.result = null; t.phase = "playing"; t.turn = cols.indexOf(0);   // 藍色先下
  for (const s of t.seats) { s.ready = false; s.left = false; }
  tblLog(t, `Blokus Trigon 開始！${n} 人參加，${t.seats[t.turn].name}（藍）先下`);
}
function tgAdvance(t, from, now) {
  const g = t.g, n = t.seats.length;
  for (let k = 1; k <= n; k++) {
    const j = (from + k) % n, sd = g.sd[j];
    if (sd.done) continue;
    if (!tgMoves(g, j, true).length) { sd.done = true; tblLog(t, `${t.seats[j].name} 沒有地方可以放了，之後跳過`); continue; }
    t.turn = j; g.deadline = now + TG_TURN_MS; return;
  }
  tgFinish(t);
}
function tgFinish(t) {
  const g = t.g;
  const players = t.seats.map((s, k) => ({ name: s.name, col: g.col[k], rem: tgRem(g, k), score: tgScore(g, k), left: !!s.left, forfeit: !!g.sd[k].forfeit }));
  const best = Math.max(...players.map(p => p.score)), winners = players.map((p, k) => (p.score === best ? k : -1)).filter(k => k >= 0);
  const stay = t.seats.filter(s => !s.left), active = t.seats.filter((s, k) => !s.left && !g.sd[k].forfeit).length;
  const xp = stay.map(s => (active >= 2 && !g.sd[t.seats.indexOf(s)].forfeit ? TG_XP : 0));
  const names = winners.map(k => players[k].name).join("、");
  const text = winners.length > 1 ? `${names} 同分平手（${best} 分）` : `${names} 獲勝！（${best} 分）`;
  const gs = stay.map(s => { const k = t.seats.indexOf(s), p = players[k]; return active >= 2 && !p.forfeit ? gsMk({ ...(winners.includes(k) ? { w: 1 } : {}), ...(p.rem === 0 ? { all: 1 } : {}) }) : null; });
  t.seats = stay;
  t.result = { text, rid: Math.floor(Math.random() * 4294967296), xp, players, winners, draw: winners.length > 1, gs };
  tblLog(t, text);
  tblResetSeats(t);
  t.g = g;   // 最後的棋盤留著給大家看，到下一局開始才清掉
}
function tgPlace(t, cid, p, cs, now) {   // cs：這塊佔用的格子的絕對座標 [[x, y], …]
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "trigon" || role !== "seat" || t.phase !== "playing" || i !== t.turn || !g) return;
  if (!Number.isInteger(p) || p < 0 || p >= TG_PIECES.length || g.sd[i].used.includes(p) || !Array.isArray(cs) || cs.length !== TG_PIECES[p].length) return;
  const cells = [], idx = [];
  for (const c of cs) {
    if (!Array.isArray(c) || c.length !== 2 || !Number.isInteger(c[0]) || !Number.isInteger(c[1]) || c[0] < 0 || c[0] >= TG_W || c[1] < 0 || c[1] >= TG_ROWS) return;
    cells.push([c[0], c[1]]); idx.push(c[1] * TG_W + c[0]);
  }
  if (!TG_ORI_KEYS[p].has(tgKey(cells)) || !tgLegal(g, i, idx)) return;
  const sd = g.sd[i];
  for (const c of idx) g.board[c] = g.col[i] + 1;
  sd.used.push(p); sd.placed++; sd.idle = 0; sd.mono = p === 0;
  g.last = { seat: i, cells }; g.moves++;
  tgAdvance(t, i, now);
}
function tgTimeout(t, now) {
  const g = t.g;
  if (t.game !== "trigon" || t.phase !== "playing" || !g || now < g.deadline - 300) return;
  const i = t.turn, sd = g.sd[i];
  sd.idle++;
  if (sd.idle >= TG_IDLE_MAX) { sd.done = true; sd.forfeit = true; tblLog(t, `${t.seats[i].name} 連續超時，視為棄權`); }
  else tblLog(t, `${t.seats[i].name} 超時，跳過這一手`);
  tgAdvance(t, i, now);
}
function tgLeave(t, i, now) {   // 遊戲進行中有人離開：棋子留在棋盤上、之後跳過；沒人能下就結束
  const s = t.seats[i], g = t.g;
  if (s.left) return;
  s.left = true; s.cid = null; g.sd[i].done = true;
  tblLog(t, `${s.name} 離開了`);
  if (i === t.turn) tgAdvance(t, i, now);
  else if (g.sd.every(d => d.done)) tgFinish(t);
}
// ---- 躲彈幕（第五桌 t5；2026-11-08，使用者要求）：1～8 人、每人 3 條命、只能躲不能攻擊，依存活秒數評分 ----
// 彈幕由客戶端用伺服器給的 seed 與開始時間 t0 決定性地各自產生（每個畫面看到的彈幕一樣）；被打到由各客戶端自判並回報 hit（和島主的招式同一原則，信任客戶端），
// 伺服器管命數（被打後 DG_INV_MS 內不重複扣）、淘汰、評分與結束：入座的人全部淘汰、或滿 DG_DUR 秒（客戶端時間到時送 finish，伺服器核對時鐘）就結束；
// 中途離開的人視同在離開那一刻淘汰（照該刻的存活秒數計分），遊戲繼續到場上沒有活人為止。與 tools/dev_server.py 的 dg_* 同一套。
const DG_DUR = 300;          // 最長秒數（使用者定，「暫時」；到了強制結束）
const DG_LIVES = 3;
const DG_INV_MS = 1500;      // 被打到後的無敵時間（與客戶端一致）
const DG_COUNTDOWN_MS = 3000;
const DG_W = 640, DG_H = 400;   // 場地大小（客戶端畫面用；伺服器只用來夾位置）
// 道具（2026-11-12，使用者要求）：分數＝存活秒數×1＋道具分。道具的位置、出現時間、種類由 seed 與編號 n 決定性地算出（客戶端畫面用同一個函式，
// 與 dev_server 的 dg_item／client 的 dodgeItem 同一套）：伺服器只在收到 pick {n} 時驗證（時間、距離、沒被別人先吃）並結算。
// 金幣 +10 分／愛心 +1 命（滿命改 +5 分）／骷髏 領先的對手 −10 分／蝸牛 其他人減速 5 秒／準星 6 秒內場上多出「只會打到別人」的子彈；單人局只有金幣與愛心
const DG_ITEM_LIFE = 9, DG_ITEM_GAP = 4, DG_COIN = 10, DG_SKULL_PTS = 10, DG_HEART_FULL_PTS = 5, DG_SLOW_SEC = 5, DG_BUL_SEC = 6;
function dgHash(a, b) {
  let x = (Math.imul((a >>> 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(((b >>> 0) + 0x7f4a7c15) >>> 0, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d) >>> 0; x ^= x >>> 12; x = Math.imul(x, 0x297a2d39) >>> 0; x ^= x >>> 15;
  return x >>> 0;
}
function dgItem(seed, n, players) {   // 第 n 個道具：{ts 出現秒數, x, y, kind}；kind：coin／heart／skull／slow／bul
  const h = k => dgHash(seed, n * 8 + k), r = h(3) % 100;
  const kind = players <= 1 ? (r < 70 ? "coin" : "heart") : r < 38 ? "coin" : r < 55 ? "heart" : r < 70 ? "skull" : r < 85 ? "slow" : "bul";
  return { ts: 3 + DG_ITEM_GAP * n + (h(0) % 2000) / 1000, x: 30 + h(1) % (DG_W - 60), y: 30 + h(2) % (DG_H - 60), kind };
}
const dgScore = s => Math.max(0, Math.floor(s.died ?? 0) + (s.bonus || 0));   // 分數＝存活秒數（取整）＋道具分，最低 0
function dgPick(t, cid, n, now, x, y) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "dodge" || role !== "seat" || t.phase !== "playing" || !g || !Number.isInteger(n) || n < 0 || n > 10000) return;
  const s = t.seats[i];
  if (s.out) return;
  const e = (now - g.t0) / 1000, it = dgItem(g.seed, n, g.n);
  if (e < it.ts - 0.3 || e > it.ts + DG_ITEM_LIFE + 0.6 || g.taken.some(x => x.n === n)) return;
  // 位置驗證：客戶端回報撿到時的座標要在道具旁（半徑 22），且離伺服器最後知道的位置不能太遠（pos 約 8 次／秒，留延遲餘裕 120）
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y) || (x - it.x) ** 2 + (y - it.y) ** 2 > 22 * 22) return;
  if (s.px != null && (s.px - x) ** 2 + (s.py - y) ** 2 > 120 * 120) return;
  const k = it.kind, nm = s.name;
  g.taken.push({ n, by: i, k });
  if (k === "coin") { s.coins = (s.coins || 0) + 1; s.bonus += DG_COIN; tblLog(t, `${nm} 吃到金幣 +${DG_COIN} 分`); }
  else if (k === "heart") {
    if (s.lives < DG_LIVES) { s.lives += 1; tblLog(t, `${nm} 吃到愛心，回復 1 條命`); }
    else { s.bonus += DG_HEART_FULL_PTS; tblLog(t, `${nm} 吃到愛心（命已滿）+${DG_HEART_FULL_PTS} 分`); }
  } else if (k === "skull") {
    const others = t.seats.filter((x, j) => j !== i && !x.out);
    if (others.length) {
      const lead = others.reduce((a, b) => (Math.floor(e) + b.bonus > Math.floor(e) + a.bonus ? b : a));
      lead.bonus -= DG_SKULL_PTS; tblLog(t, `${nm} 吃到骷髏：領先的 ${lead.name} −${DG_SKULL_PTS} 分`);
    } else tblLog(t, `${nm} 吃到骷髏，但沒有對手`);
  } else if (k === "slow") { g.fx.push({ k: "slow", by: i, from: Math.round(e * 100) / 100, until: Math.round((e + DG_SLOW_SEC) * 100) / 100, n }); tblLog(t, `${nm} 吃到蝸牛：其他人減速 ${DG_SLOW_SEC} 秒`); }
  else { g.fx.push({ k: "bul", by: i, from: Math.round(e * 100) / 100, until: Math.round((e + DG_BUL_SEC) * 100) / 100, n }); tblLog(t, `${nm} 吃到準星：${DG_BUL_SEC} 秒內場上多出只會打到別人的子彈`); }
}
// 存活秒數 → XP：不到 10 秒不給（擋刷分）；之後每 30 秒 +1，起跳 1、上限 10
const dgXp = sec => (sec < 10 ? 0 : Math.min(10, 1 + Math.floor(sec / 30)));
const dgElapsed = (t, now) => Math.max(0, Math.min(DG_DUR, (now - t.g.t0) / 1000));
const round1 = x => Math.round(x * 10) / 10;
function dgStart(t) {
  const now = Date.now();
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: now + DG_COUNTDOWN_MS, n: t.seats.length, taken: [], fx: [] };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.lives = DG_LIVES; s.out = false; s.died = null; s.lastHit = 0; s.left = false; s.ready = false; s.bonus = 0; s.coins = 0; s.px = null; s.py = null; }
  tblLog(t, `挑戰開始！${t.seats.length} 人參加，每人 ${DG_LIVES} 條命`);
}
function dgOut(t, s, now, why) {
  s.out = true; s.died = round1(dgElapsed(t, now));
  tblLog(t, `${s.name} ${why}，存活 ${s.died} 秒`);
}
function dgFinish(t, now) {
  for (const s of t.seats) if (!s.out) { s.out = true; s.died = round1(dgElapsed(t, now)); }   // 時間到還活著的：存活到最後
  const ranking = t.seats.map(s => ({ name: s.name, uid: s.uid || null, sec: s.died, bonus: s.bonus, score: dgScore(s), left: !!s.left })).sort((a, b) => b.score - a.score || b.sec - a.sec);
  const stay = t.seats.filter(s => !s.left);
  const xp = stay.map(s => dgXp(s.died));   // 中途離開的人不給 XP；result.xp 依「留下來的座位」順序
  const top = ranking[0], text = top ? `挑戰結束！第一名 ${top.name}，${top.score} 分` : "挑戰結束";
  const gs = stay.map(s => gsMk({}, { best: Math.max(0, dgScore(s)), bsec: Math.floor(s.died || 0), coin: s.coins || 0 }));   // best＝分數、bsec＝存活秒數、coin＝這局吃到的金幣數（都取最大）
  t.seats = stay;
  t.result = { text, rid: Math.floor(Math.random() * 4294967296), ranking, xp, gs };
  tblLog(t, text);
  tblResetSeats(t);
  t.g = null;
}
// 場上沒有活人，或時間到了：結束
function dgCheckEnd(t, now) {
  if (t.game !== "dodge" || t.phase !== "playing" || !t.g) return;
  if (now >= t.g.t0 + DG_DUR * 1000 || t.seats.every(s => s.out)) dgFinish(t, now);
}
function dgHit(t, cid, now) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "dodge" || role !== "seat" || t.phase !== "playing" || !t.g) return;
  const s = t.seats[i];
  if (s.out || now < t.g.t0 || now - (s.lastHit || 0) < DG_INV_MS - 400) return;   // 還沒開始、已出局、無敵時間內（留 400ms 的網路抖動餘裕）
  s.lastHit = now; s.lives -= 1;
  if (s.lives <= 0) dgOut(t, s, now, "出局");
  dgCheckEnd(t, now);
}
// 遊戲進行中有人離開：視同淘汰（照這一刻的存活秒數計分），遊戲繼續到場上沒有活人為止（使用者定）
function dgLeave(t, i, now) {
  const s = t.seats[i];
  if (!s.out) dgOut(t, s, now, "離開了"); else tblLog(t, `${s.name} 離開了`);
  s.left = true; s.cid = null;
  dgCheckEnd(t, now);
}
// ---- 見習驅魔師（第十桌 t10；2026-11-12，使用者要求）：1～4 人合作，玩家在場地正中央，幽靈從四面八方飄向中央，用滑鼠畫出幽靈身上的符號消除它 ----
// 3 波小怪＋1 隻 Boss；沒被消除的幽靈碰到中央就扣某位玩家 1 滴血，全員死亡失敗、打贏 Boss 勝利。幽靈由 seed 決定性地產生（與 dev_server 的 mg_gen、client 的
// mgGenC 同一套，隨機只用 dgHash，不用 sin/cos，兩邊結果完全一致）；符號辨識在客戶端，伺服器權威管血量、擊殺（先到先得）、Boss 血量與勝負；
// 沒被消除的幽靈扣血由伺服器在收到任何訊息時按時間懶惰結算（mgTick，客戶端每秒送 sync）。只有單人勝利進排行榜。與 dev_server 的 mg_* 同一套。
const MG_HP = 5, MG_WAVE_START = 3, MG_WAVE_LEN = 28, MG_WAVE_GAP = 4;   // 第 k 波＝[3+32k, 3+32k+28)
const MG_BOSS_START = MG_WAVE_START + 3 * (MG_WAVE_LEN + MG_WAVE_GAP), MG_BOSS_LIMIT = 180;   // Boss 出場時間（99 秒）；出場後 1.5 秒才能開始打；打不贏的上限
const MG_R0 = 390, MG_R_HIT = 28, MG_GRACE = 0.8;   // 幽靈出現半徑（場外）、碰到中央的半徑、抵達後多久才結算扣血（容許延遲）
const MG_N_SYMS = 10;   // 符號種類（不分難度、波數，一開始就有全部 10 種；2026-11-13 加了 M）
const MG_SYMS = [[1, 2, 3], [2, 3, 4], [3, 4, 5], [4, 5, 6]];   // 各難度（簡易／中等／困難／超難）每波「一隻幽靈身上的符號個數」；Boss 戰時的小鬼用第 1 波的個數
const MG_SYM_PTS = 5;   // 計分：每畫對一個符號（小怪身上的、Boss 的都算）+5 分
const MG_INTERVAL = [2.6, 2.6, 2.6, 2.6], MG_SPEED = [38, 46, 55, 66];   // 各難度小怪生成間隔（秒，1 人；2026-11-13 起各難度一樣）、幽靈速度（px/s；難度越高越快，2026-11-13 使用者要求）、幽靈速度（px/s）
const MG_WAVE_MULT = [1.0, 0.85, 0.7, 1.8];   // 各波間隔倍率（第 4 項＝Boss 戰時的小鬼騷擾，比較稀）
const MG_BOSS_HP = [12, 18, 26, 38], MG_MULT = [1.0, 1.5, 2.2, 3.2], MG_XP = [4, 6, 8, 10], MG_DIFF_NAMES = ["簡易", "中等", "困難", "超難"];   // Boss 血量（1 人，每多 1 人 +60%）、分數難度倍率、勝利 XP（失敗 1）
const mgBossHp = (diff, n) => Math.ceil(MG_BOSS_HP[diff] * (1 + 0.6 * (n - 1)) - 1e-9);
const mgElapsed = (t, now) => (now - t.g.t0) / 1000;
const mgAlive = t => t.seats.map((s, i) => (s.dead ? -1 : i)).filter(i => i >= 0);
function mgGen(g, upto) {   // 產生 ts <= upto 的幽靈，附加到 g.gh；每隻 {i, ts, syms（要依序畫的符號）, arr, tgt, w}；g.cur 是下一隻的出現時間。符號個數愈多的幽靈飄得愈慢、出現間隔愈長
  const d = g.diff, n = g.n, seed = g.seed;
  for (;;) {
    let t = g.cur;
    if (t < MG_BOSS_START) {
      const k = Math.floor((t - MG_WAVE_START) / (MG_WAVE_LEN + MG_WAVE_GAP));
      if ((t - MG_WAVE_START) - k * (MG_WAVE_LEN + MG_WAVE_GAP) >= MG_WAVE_LEN) t = MG_WAVE_START + (k + 1) * (MG_WAVE_LEN + MG_WAVE_GAP);   // 波與波之間的空檔：跳到下一波開頭
    }
    if (t >= MG_BOSS_START && t < MG_BOSS_START + 2) t = MG_BOSS_START + 2;
    g.cur = t;
    if (t > upto) return;
    const i = g.gh.length, w = t >= MG_BOSS_START ? 3 : Math.floor((t - MG_WAVE_START) / (MG_WAVE_LEN + MG_WAVE_GAP));
    const m = w === 3 ? MG_SYMS[d][0] : MG_SYMS[d][w];
    const h = j => dgHash(seed, 10000 + i * 16 + j), u = j => h(j) / 4294967296;
    const sp = MG_SPEED[d] * (0.85 + 0.3 * u(2)) * (w === 3 ? 0.9 : 1.0) / (1 + 0.3 * (m - 1));
    g.gh.push({ i, ts: t, syms: Array.from({ length: m }, (_, j) => h(8 + j) % MG_N_SYMS), arr: t + (MG_R0 - MG_R_HIT) / sp, tgt: h(3), w });
    g.cur = t + MG_INTERVAL[d] * MG_WAVE_MULT[w] / (1 + 0.5 * (n - 1)) * (0.7 + 0.6 * u(4)) * (1 + 0.3 * (m - 1));
  }
}
function mgStart(t) {
  const now = Date.now(), diff = [0, 1, 2, 3].includes(t.diff) ? t.diff : 0, n = t.seats.length;
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: now + DG_COUNTDOWN_MS, diff, n, cur: MG_WAVE_START, gh: [], killed: {}, prog: {}, last: {}, rp: {}, boss: mgBossHp(diff, n), dmg: 0, hits: 0, lastBossAt: 0, credit: [], kills: 0 };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.hp = MG_HP; s.dead = false; s.syms = 0; s.left = false; s.ready = false; }
  tblLog(t, `見習驅魔師（${MG_DIFF_NAMES[diff]}）開始！${n} 人參加，每人 ${MG_HP} 滴血`);
}
function mgFinish(t, now, win) {
  const g = t.g, e = Math.max(0, mgElapsed(t, now));
  const hpLeft = t.seats.reduce((a, s) => a + (s.dead ? 0 : s.hp), 0), syms = t.seats.reduce((a, s) => a + (s.syms || 0), 0);
  const score = win ? Math.floor(1000 * MG_MULT[g.diff] + syms * MG_SYM_PTS + hpLeft * 50 + Math.max(0, 240 - e) * 5) : 0;
  const ranking = t.seats.map(s => ({ name: s.name, uid: s.uid || null, syms: s.syms || 0, hp: Math.max(0, s.hp), dead: !!s.dead, left: !!s.left }));
  const stay = t.seats.filter(s => !s.left), solo = g.n === 1;
  const xp = stay.map(() => (win ? MG_XP[g.diff] : 1));
  let text = win ? `驅魔師們打倒了 Boss！${MG_DIFF_NAMES[g.diff]}模式通關，${score} 分` : `驅魔師們全軍覆沒…（${MG_DIFF_NAMES[g.diff]}模式）`;
  if (!win && e >= MG_BOSS_START && mgAlive(t).length) text = `Boss 太強了，撐不住…（${MG_DIFF_NAMES[g.diff]}模式）`;
  const gs = stay.map(s => gsMk({ syms: s.syms || 0, ...(win ? { ["c" + g.diff]: 1, ...(solo ? { solo: 1 } : {}), ...(!s.dead && s.hp >= MG_HP ? { nd: 1 } : {}) } : {}) }));   // syms＝畫對的符號數；c0～c3＝各難度通關；solo＝單人通關；nd＝通關且自己沒掉血
  t.seats = stay;
  t.result = { text, rid: Math.floor(Math.random() * 4294967296), ranking, xp, win, score, diff: g.diff, solo, syms, gs };
  tblLog(t, text);
  tblResetSeats(t);
  t.g = null;
}
function mgTick(t, now) {   // 依時間結算：抵達中央卻沒被消除的幽靈扣血、全員死亡或 Boss 戰超時就失敗；回傳這次有沒有改變狀態
  if (t.game !== "mage" || t.phase !== "playing" || !t.g) return false;
  const g = t.g, e = mgElapsed(t, now);
  if (e < 0) return false;
  let changed = false;
  mgGen(g, e + 0.001);
  for (const gh of g.gh) {
    if (g.rp[gh.i] || gh.arr + MG_GRACE > e) continue;
    g.rp[gh.i] = 1;
    delete g.prog[gh.i];
    if (g.killed[gh.i] !== undefined) continue;
    const al = mgAlive(t);
    if (!al.length) continue;
    const s = t.seats[al[gh.tgt % al.length]];
    s.hp -= 1; changed = true;
    if (s.hp <= 0) { s.dead = true; tblLog(t, `${s.name} 倒下了`); }
  }
  if (g.dmg >= g.boss) { mgFinish(t, now, true); return true; }   // Boss 倒下優先於全員倒下（打倒的瞬間就算贏）
  if (!mgAlive(t).length) { mgFinish(t, now, false); return true; }
  if (e >= MG_BOSS_START + MG_BOSS_LIMIT) { mgFinish(t, now, false); return true; }
  return changed;
}
function mgKill(t, cid, i, p, now) {   // 畫對幽靈 i 的第 p 個符號（p＝這隻已完成的符號數）；全部畫完才算消除；同一個符號幾乎同時（700ms 內）畫對的隊友也行（不重複計）
  const [role, k] = tblFind(t, cid), g = t.g;
  if (t.game !== "mage" || role !== "seat" || t.phase !== "playing" || !g || !Number.isInteger(i) || i < 0 || !Number.isInteger(p) || p < 0) return;
  const s = t.seats[k];
  if (s.dead) return;
  const e = mgElapsed(t, now);
  mgGen(g, e + 0.001);
  if (i >= g.gh.length || g.killed[i] !== undefined) return;
  const gh = g.gh[i];
  if (gh.ts > e + 0.3 || e > gh.arr + MG_GRACE) return;
  const cur = g.prog[i] || 0, last = g.last[i];
  if (p === cur) { g.prog[i] = cur + 1; g.last[i] = { at: now, by: [k] }; s.syms += 1; }   // 每畫對一個符號就算一個（計分用）
  else if (p === cur - 1 && last && now - last.at <= 700 && !last.by.includes(k)) { last.by.push(k); s.syms += 1; return; }   // 同一個符號幾乎同時畫對的隊友：接受（不重複前進）
  else return;
  if (g.prog[i] >= gh.syms.length) { g.killed[i] = k; delete g.prog[i]; }   // 最後一個符號畫完：消除
}
function mgBossHit(t, cid, kk, now) {
  const [role, k] = tblFind(t, cid), g = t.g;
  if (t.game !== "mage" || role !== "seat" || t.phase !== "playing" || !g || !Number.isInteger(kk) || t.seats[k].dead) return;
  const e = mgElapsed(t, now);
  if (e < MG_BOSS_START + 1.5 || g.dmg >= g.boss) return;
  if (kk === g.hits) { g.dmg += 1; g.hits += 1; g.lastBossAt = now; g.credit = [k]; }   // 這個符號第一個畫對的人：Boss 換下一個符號
  else if (kk === g.hits - 1 && now - g.lastBossAt <= 700 && !g.credit.includes(k)) { g.dmg += 1; g.credit.push(k); }   // 同一個符號幾乎同時畫對的隊友：也算一次傷害（合作）
  else return;
  t.seats[k].syms += 1;
}
function mgLeave(t, i, now) {   // 遊戲進行中有人離開：視同倒下，遊戲繼續到場上沒有活人為止
  const s = t.seats[i];
  s.dead = true; s.left = true; s.cid = null;
  tblLog(t, `${s.name} 離開了`);
  mgTick(t, now);
  if (t.phase === "playing" && !mgAlive(t).length) mgFinish(t, now, false);
}
function mgSetDiff(t, cid, v) {   // 桌主（第一位入座的人）在開局前選難度；改了大家要重新準備
  const [role, i] = tblFind(t, cid);
  if (t.game !== "mage" || role !== "seat" || i !== 0 || t.phase !== "lobby" || !Number.isInteger(v) || v < 0 || v > 3 || (t.diff || 0) === v) return;
  t.diff = v;
  for (const s of t.seats) s.ready = false;
  tblLog(t, `${t.seats[0].name} 把難度改成${MG_DIFF_NAMES[v]}`);
}
// ---- 英文打字競賽（第七桌 t7；2026-11-10，使用者要求）：1～8 人、倒數 3 秒後 30 秒內比誰打完的英文單字多 ----
// 題目由客戶端用伺服器給的 seed 決定性地產生（大家同一串單字，單字表在 games.json 的 typing.words）；打字與錯字鎖定都在客戶端，
// 每打完一個字回報 word {n}（n＝目前總分，信任客戶端；伺服器只收「比上次多 1～3」的值），伺服器記分、轉發 tsc {i, n} 給同桌其他人。
// 時間到後留 TY_SETTLE_MS 收最後的分數，客戶端再送 finish，伺服器核對時鐘才結算。中途離開不中斷（座位留空殼、照當時分數排名、不給 XP）。
// 與 tools/dev_server.py 的 ty_* 同一套。
// 中文打字競賽（第九桌 t9，2026-11-11，使用者要求）：規則與英打完全一樣（同一套 ty*），只是題目換成 games.json 的 zhtyping.words、
// 客戶端用輸入法「送出選字」後的文字比對（伺服器不管輸入內容，只收分數）；game id＝zhtyping
const isTy = t => t.game === "typing" || t.game === "zhtyping";
const tyUnit = t => (t.game === "zhtyping" ? "詞" : "單字");
// 排行榜（2026-11-12，使用者要求）：英文打字競賽、中文打字競賽、躲彈幕各記前三名（打字＝分數、躲彈幕＝存活秒數）；同一個人只留最好的一筆；
// 記在這座島的 storage（"boards"），每次結算後更新，table 畫面帶 board 給客戶端顯示。與 tools/dev_server.py 的 BOARDS 同一套
const BOARD_GAMES = new Set(["typing", "zhtyping", "dodge", "mage", "arcade", "maze", "pinball", "breakout", "bubble", "g2048", "crowd", "planet", "zuma"]), BOARD_N = 3;   // 俄羅斯方塊／豆豆迷宮：只記單人模式（使用者定）
// 躲彈幕 2026-11-12 起改記「分數」（存活秒數＋道具分），舊的秒數紀錄放在 "dodge" 不再使用，分數另記在 "dodge2"，避免單位混在一起
const boardKey = game => (game === "dodge" ? "dodge2" : game);
function boardMerge(list, entries) {
  const best = new Map();
  for (const e of [...(list || []), ...entries]) { const k = e.uid ? "u:" + e.uid : "n:" + e.name, o = best.get(k); if (!o || e.score > o.score) best.set(k, e); }   // 同一個人只留最好的一筆：登入者用 uid（改名也算同一人），訪客用名字
  return [...best.values()].sort((a, b) => b.score - a.score || a.ts - b.ts).slice(0, BOARD_N);
}
const TY_DUR = 30;              // 比賽秒數（使用者定）
const TY_COUNTDOWN_MS = 3000;   // 開局倒數（使用者定）
const TY_SETTLE_MS = 1000;      // 時間到後再收分數的寬限（最後一個字的回報可能晚到）
const TY_STEP_MAX = 3;          // 一次回報最多比上次多幾分（漏掉的回報由下一次補上）
const TY_XP = 3, TY_XP_MIN = 5; // 正常打完、至少 TY_XP_MIN 個字的入座者 +TY_XP（助手先訂的數值）
const TY_SAVE_MS = 2000;        // 進行中分數寫 storage 的最短間隔（每個字都寫太頻繁）
function tyStart(t) {
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: Date.now() + TY_COUNTDOWN_MS };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.score = 0; s.out = false; s.left = false; s.ready = false; }
  tblLog(t, `比賽開始！${t.seats.length} 人參加，限時 ${TY_DUR} 秒`);
}
function tyFinish(t) {
  const ranking = t.seats.map(s => ({ name: s.name, uid: s.uid || null, score: s.score || 0, left: !!s.left })).sort((a, b) => b.score - a.score);
  const stay = t.seats.filter(s => !s.left);
  const xp = stay.map(s => ((s.score || 0) >= TY_XP_MIN ? TY_XP : 0));   // 中途離開的人不給 XP；result.xp 依「留下來的座位」順序
  const top = ranking[0], text = top ? `比賽結束！第一名 ${top.name}，打了 ${top.score} 個${tyUnit(t)}` : "比賽結束";
  const gs = stay.map(s => gsMk({}, { best: s.score || 0 }));   // best＝單局最高分（取最大）
  t.seats = stay;
  t.result = { text, rid: Math.floor(Math.random() * 4294967296), ranking, xp, gs };
  tblLog(t, text);
  tblResetSeats(t);
}
// 時間到（含寬限），或入座的人全部離開：結算
function tyCheckEnd(t, now) {
  if (!isTy(t) || t.phase !== "playing" || !t.g) return;
  if (now >= t.g.t0 + TY_DUR * 1000 + TY_SETTLE_MS || t.seats.every(s => s.left)) tyFinish(t);
}
// 回報分數：有更新回 true（呼叫端轉發給同桌）
function tyWord(t, cid, n, now) {
  const [role, i] = tblFind(t, cid);
  if (!isTy(t) || role !== "seat" || t.phase !== "playing" || !t.g) return false;
  if (now < t.g.t0 || now > t.g.t0 + TY_DUR * 1000 + TY_SETTLE_MS) return false;
  const s = t.seats[i];
  if (!Number.isInteger(n) || n <= (s.score || 0) || n > (s.score || 0) + TY_STEP_MAX) return false;
  s.score = n;
  return true;
}
function tyLeave(t, i, now) {
  const s = t.seats[i];
  tblLog(t, `${s.name} 離開了（${s.score || 0} 個${tyUnit(t)}）`);
  s.left = true; s.cid = null;
  tyCheckEnd(t, now);
}
// ---- 秘藥情報戰（第八桌 t8；2026-11-10，使用者要求，原創規則）：3～8 人、隱藏身分（沙都／水都／第三方咒術師）、蓋著投遞密函 ----
// 規則（使用者定的部分見 notes「和平島與遊戲桌」）：輪到的人抽 2 張，可以先用行動牌，再把一張手牌蓋著交給任一位玩家；
// 拿到的人選「收下」（翻開放進自己的情報區，公開）或「轉手」給還沒碰過這封的人，所有人都碰過就必須收下。
// 密函＝印記顏色（黃＝沙都、藍＝水都、黑＝咒函、灰＝廢紙，有雙色牌）＋行動效果。勝負：沙都／水都任一人情報區有 3 張自己顏色 → 該國全員獲勝；
// 咒術師情報區有 3 張黑 → 他獲勝；其他人有 3 張黑 → 出局。場上只剩一個陣營 → 該陣營獲勝。牌堆抽完把棄牌堆（沒被收下的牌）洗回去（使用者定）。
// 行動打出後有 IT_PEND_MS 的識破時間，別人可以用「識破」取消；時間到才生效（客戶端送 timeout，伺服器核對時鐘，不用鬧鐘）。與 tools/dev_server.py 的 it_* 同一套。
const IT_TURN_MS = 30000;   // 投遞回合限時（不限時模式沒有任何計時，見 t.untimed）
const IT_HOLD_MS = 15000;   // 收／轉限時
// 加時（2026-11-11，使用者要求；只有限時模式）：倒數中任何活著的入座玩家可以按「加時」，這段倒數變成「該段上限秒數 ×5」（從按下時起算），
// 同一段倒數最多 2 個人加時（後按的人一樣重設成上限 ×5），所有加時的人都按「跳過」才縮回剩 3 秒（原本剩的比 3 秒短就不變）；
// 每人每局 3 次。「一段倒數」＝識破時間（每張出的牌／識破各自一段）、投遞回合、每次有人拿到情報的收／轉；換下一段就重新算
const IT_EXT_MUL = 5, IT_EXT_MAX = 2, IT_EXT_PER = 3, IT_EXT_SKIP_MS = 3000;
const IT_PEND_MS = 5000;    // 行動（含識破）打出後的識破時間（使用者定 5 秒；識破本身也能被識破，每次重新計時）
const IT_WIN = 3, IT_DEATH = 3;
const IT_XP = 6;            // 正常結束：每位入座者 +6（輸贏一樣，同其他桌；助手先訂的數值）
const IT_HAND0 = 4;
const IT_MSGS = new Set(["isend", "itake", "ifwd", "iact", "timeout", "imode", "iok", "iext", "iskip", "ians", "ichars", "ipick", "iskill", "iprompt"]);         // 開局手牌
const IT_ACT = { P: "截閱", S: "調包", F: "鎖定", X: "焚信", H: "搜身", W: "洗白", C: "識破", I: "攔截", T: "轉移", B: "阻擋", N: "無人倖免", V: "查驗", D: "補給", R: "竊取" };
const IT_KIND = { seal: "密函", pub: "公開情報", direct: "直達情報" };   // 投遞方式（由卡面決定，不是玩家選）：蓋著照座位傳／翻開照座位傳／直接指定一人（對方必須收下）
const IT_KIND_CODE = { s: "seal", p: "pub", d: "direct" };
const IT_KIND_CYCLE = "sspsd";   // 牌組依序循環分配投遞方式：密函 60%、公開 20%、直達 20%
const IT_CNAME = { Y: "黃", B: "藍", K: "黑" };   // 2026-11-11 使用者要求移除灰（廢紙）
const IT_ROLE = { sand: "沙都", water: "水都", mage: "咒術師" };
// 牌組 75 張：印記 → 各行動的張數（雙色牌同時算兩種顏色；沒有灰）。2026-11-11 使用者要求重配：黃藍雙色減少、黃黑／藍黑增加；
// 焚信 −4、洗白 +2、搜身 −2、攔截 +2、阻擋 +2，新增補給 D 4 張、竊取 R 3 張（顏色由助手分配）。含黃 35、含藍 35、含黑 33
// （2026-11-11 再改：洗白 +2，加在純黃、純藍各 1 張，共 77 張；含黃 36、含藍 36、含黑 33）
// （2026-11-13 使用者要求：取消黃藍雙色牌，那 6 張平均分給黃黑與藍黑各 3 張——黃黑加 P／S／I、藍黑加 B／V／D，各行動的總張數不變；現在含黃 33、含藍 33、含黑 39）
// 各行動：截閱 8、調包 8、鎖定（原押送）9、焚信 2、搜身 4、洗白 6、識破 11、攔截 6、轉移 4、阻擋 6、無人倖免 2、查驗 4、補給 4、竊取 3
const IT_DECK = { Y: "P2S2F2X1H1W2C3I1T1B1N1V1D1", B: "P2S2F2X1H1W2C3I1T1B1N1V1D1", K: "P1S1F1H1W1C1I1B1V1D1R1", YK: "P2S2F2H1C2I2T1B1R1", BK: "P1S1F2W1C2I1T1B2R1V1D1" };
const IT_PICK_MS = 30000;   // 選角時限（限時模式；逾時沒選的自動選第一張；不限時模式等大家選完）
// 角色卡（2026-11-11 使用者提供規格，完整文字見 docs/intel-characters.md）：桌主在開局前開「角色卡」才會用。每人開局拿 1 張身分＋2 張角色、選 1 張。
// type：public 選完就翻開／hidden 選完仍覆蓋（只有本人與觀戰者看得到）。第 0 階段只做「選角＋咒術師身分的勝利條件＋宣告勝利結算」，技能第 1 階段起才實作
const IT_CHARS = {
  poisoner: ["毒藥師", "public"], healer: ["解藥師", "hidden"], doubleagent: ["雙面間諜", "public"], cautious: ["謹慎者", "public"],
  judge: ["審判者", "public"], fisher: ["漁翁", "hidden"], desperate: ["絕望者", "public"], harmonizer: ["調和者", "public"],
  killer: ["殺手", "public"], collector: ["收藏家", "public"], fencesitter: ["牆頭草", "public"], usurper: ["篡奪者", "public"],
  broker: ["情報商", "public"], assassin: ["暗殺者", "public"], helper: ["助人者", "public"], sniper: ["狙擊手", "public"],
  outsider: ["局外人", "public"], blackcollector: ["咒函蒐集者", "public"],
};
const IT_MAGES = { 3: 1, 4: 0, 5: 1, 6: 2, 7: 1, 8: 2 };   // 人數 → 咒術師人數（使用者定：4 人局 2 對 2）；其餘沙都、水都平分
function itDeck() {   // 牌＝「印記.行動.投遞方式」（例 YB.F.p）；投遞方式 s 密函／p 公開情報／d 直達情報，由卡面決定
  const d = [];
  for (const [col, spec] of Object.entries(IT_DECK)) for (const m of spec.matchAll(/([A-Z])(\d+)/g)) for (let k = 0; k < Number(m[2]); k++) d.push(`${col}.${m[1]}`);
  return d.map((c, k) => `${c}.${IT_KIND_CYCLE[k % IT_KIND_CYCLE.length]}`);
}
const itCols = c => c.split(".")[0];
const itAct = c => c.split(".")[1];
const itKindOf = c => IT_KIND_CODE[c.split(".")[2]] || "seal";
const itCount = (intel, col) => intel.filter(c => itCols(c).includes(col)).length;
const itLabel = c => [...itCols(c)].map(x => IT_CNAME[x]).join("") + "·" + IT_ACT[itAct(c)];
const itAlive = t => t.seats.map((s, i) => (s.out || s.left ? -1 : i)).filter(i => i >= 0);
const itOk = (t, i) => Number.isInteger(i) && i >= 0 && i < t.seats.length && !t.seats[i].out && !t.seats[i].left;
function itNext(t, i) {
  const n = t.seats.length;
  for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (itOk(t, j)) return j; }
  return -1;
}
// 照座位順序，從 i 往後第一個還沒碰過這封情報（seen）的活人；沒有＝-1
function itNextUntouched(t, i, seen) {
  const n = t.seats.length;
  for (let k = 1; k < n; k++) { const j = (i + k) % n; if (itOk(t, j) && !seen.includes(j)) return j; }
  return -1;
}
// 拿著情報的人能轉給誰（-1＝只能收下）：蓋著／公開＝座位順序的下一個沒碰過的人；直達＝拿著的人（目標本人或攔截者）可以不收、退回給發信者，發信者必須收下
function itFwdTarget(t, L) {
  if (itLocked(t.g, L.at)) return -1;   // 被鎖定的人：情報到他手上就只能收下（不能傳走、不能退回）
  const nx = L.kind === "direct" ? -1 : itNextUntouched(t, L.at, L.seen);   // 直達不照座位傳，不收就直接退回發信者
  if (nx >= 0) return nx;
  return L.at !== L.from && itOk(t, L.from) ? L.from : -1;   // 大家都不收：退回給發信者，發信者必須收下
}
const itDl = (g, now, ms) => { g.ext = null; return g.untimed ? 0 : now + ms; };   // 開始新的一段倒數（清掉上一段的加時）；不限時模式：期限＝0（沒有倒數）
// 牌堆頂一張（牌堆空了就把棄牌堆洗回去）；都沒有＝undefined
function itTop(t) {
  const g = t.g;
  if (!g.deck.length && g.discard.length) { g.deck = shuffle(g.discard); g.discard = []; tblLog(t, "牌堆抽完了，把丟出的密函洗回牌堆"); }
  return g.deck.pop();
}
function itDraw(t, i, n) {
  const hand = t.seats[i].hand;
  for (let k = 0; k < n; k++) { const c = itTop(t); if (c === undefined) break; hand.push(c); }
}
// 阻擋：本回不能「收下」情報的人（g.blocked，換回合就清空）；沒有可轉的人時（只能收下）阻擋不生效，避免卡死；押送優先於阻擋
const itBlocked = (g, i) => (g.blocked || []).includes(i);
// 鎖定（F，原押送；2026-11-11 使用者改）：輪到的人在自己的回合（投遞前或傳遞中）指定一人，本回情報到他手上就必須收下（g.locked，換回合清空）；
// 鎖定的人沒有可轉的對象（itFwdTarget＝-1），所以阻擋對他不生效（鎖定優先於阻擋），也不能用轉移把情報丟給別人
const itLocked = (g, i) => (g.locked || []).includes(i);
const itCanTake = (t, L, i) => !itBlocked(t.g, i) || itFwdTarget(t, L) < 0;
// 鎖定生效（鎖定牌、殺手的標記目標／死亡預告、漁翁的灑網）：他正拿著情報就立刻收下；還沒拿到就標記，本回情報到他手上時只能收下
function itLockApply(t, by, tgt, now) {
  const g = t.g;
  if (!itLocked(g, tgt)) (g.locked || (g.locked = [])).push(tgt);
  if (g.letter && g.step === "pass" && g.letter.at === tgt) { tblLog(t, `${t.seats[tgt].name} 被鎖定，必須收下情報`); g.letter.cause = by; itReceive(t, now); }
  else tblLog(t, `${t.seats[by].name} 鎖定了 ${t.seats[tgt].name}：本回情報到他手上就必須收下`);
}
// 局外人「冷眼旁觀」：情報區 ≤1 張時（角色卡已翻開），不能被搜身、竊取、查驗指定
const itColdEye = (t, i) => !!t.g.chars && itSkillReady(t, i, "outsider") && t.seats[i].intel.length <= 1;
// 篡奪者「死裡逃生」（一局一次）：用的那個回合收到咒函不會出局，回合結束時洗白自己該回合收到的咒函
function itImmuneEnd(t) {
  const g = t.g;
  for (const s of t.seats) {
    if (!s.immuneTurn || s.immuneTurn !== g.turnNo) continue;
    for (const c of s.immuneCards || []) { const k = s.intel.indexOf(c); if (k >= 0) { s.intel.splice(k, 1); g.discard.push(c); } }
    if ((s.immuneCards || []).length) tblLog(t, `${s.name}【篡奪者】死裡逃生：回合結束，洗白了這回合收到的 ${s.immuneCards.length} 封咒函`);
    s.immuneTurn = 0; s.immuneCards = [];
  }
}
// 翻開角色卡（隱藏型用「公開角色牌」的技能時）
function itFlip(t, i) {
  const s = t.seats[i];
  if (s.faceUp) return;
  s.faceUp = true;
  tblLog(t, `${s.name} 翻開了角色卡：【${IT_CHARS[s.char][0]}】`);
}
// ---- 角色卡的勝利條件與「宣告勝利」結算（2026-11-11）：死亡＝出局（只會因收到第 3 張咒函）；咒函＝含黑的情報；純黑＝只有黑色一種印記 ----
// 角色卡模式下：咒術師不再靠集滿 3 張咒函獲勝，也會因收到第 3 張咒函出局；咒術師身分的人用角色卡的勝利條件。沙都／水都不變（集滿 3 張自己顏色）
const itHasK = c => itCols(c).includes("K");
const itBlack = intel => intel.filter(itHasK).length;
const itPureBlack = c => itCols(c) === "K";
// 搜身／竊取能選到的手牌：咒函蒐集者「藏鋒」（角色卡已翻開）不會被選到純黑牌
const itHideBlack = (t, i) => { const h = t.seats[i].hand; return t.g.chars && itSkillReady(t, i, "blackcollector") ? h.filter(c => !itPureBlack(c)) : [...h]; };
// 因咒函出局：記錄出局者、「親手殺掉」的人（killer）、第幾位出局、他出局時是不是手牌最多（或之一）的人（狙擊手用）
function itKill(t, i, cause) {
  const g = t.g, s = t.seats[i], alive = itAlive(t), most = Math.max(...alive.map(j => t.seats[j].hand.length));
  g.deaths.push({ seat: i, killer: cause !== undefined && cause !== i && cause >= 0 ? cause : -1, order: g.deaths.length, maxHand: s.hand.length === most });
  s.out = true;
  if (g.chars && s.faceUp && !s.left) {   // 出局時觸發、要做決定的技能：遺言（絕望者，一局一次）、殉道（助人者）
    if (s.char === "desperate" && !s.onceUsed) (g.dieQ || (g.dieQ = [])).push({ kind: "will", seat: i });
    if (s.char === "helper") (g.dieQ || (g.dieQ = [])).push({ kind: "martyr", seat: i });
  }
  if (g.chars) t.seats.forEach((x, k) => { if (k !== i && itSkillReady(t, k, "fisher")) (g.dieQ || (g.dieQ = [])).push({ kind: "profit", seat: k, victim: i }); });   // 漁翁「得利」：有人出局時，可在另一位玩家面前放最多 2 張咒函
  if (g.chars && t.seats.some((x, k) => k !== i && itSkillReady(t, k, "collector"))) g.lootQ.push(i);   // 收藏家可以搜刮：死者的手牌先留著，等 itLootRun 處理
  else { g.discard.push(...s.hand); s.hand = []; }
  tblLog(t, `${s.name} 收到 ${IT_DEATH} 封咒函，暴露出局！身分是${IT_ROLE[s.role]}`);
}
// 咒術師身分的角色卡勝利條件（自己達成就宣告）。牆頭草／篡奪者／助人者／局外人是「別人宣告時」才生效，見 itDeclare
function itCharWin(t, i) {
  const g = t.g, s = t.seats[i], id = s.char;
  if (!id) return false;
  const intel = s.intel, alive = !s.out && !s.left, cnt = col => itCount(intel, col);
  const diedRole = role => g.deaths.some(d => t.seats[d.seat].role === role);
  const teamOut = role => { const m = t.seats.filter(x => x.role === role); return m.length > 0 && m.every(x => x.out); };
  switch (id) {
    case "poisoner": return alive && cnt("Y") >= 3;
    case "healer": return alive && cnt("B") >= 3;
    case "doubleagent": return alive && intel.filter(c => itCols(c).length === 2).length >= 3;
    case "cautious": return alive && intel.length >= 4 && itBlack(intel) === 0;
    case "judge": case "fisher": return alive && diedRole("sand") && diedRole("water");
    case "desperate": return (g.deaths.length > 0 && g.deaths[0].seat === i) || teamOut("sand") || teamOut("water");
    case "harmonizer": return alive && cnt("Y") >= 2 && cnt("B") >= 2 && cnt("K") >= 2;
    case "killer": return g.deaths.slice(1).some(d => d.killer === i);
    case "collector": return alive && intel.length >= 6;
    case "broker": return alive && s.hand.length >= 10;
    case "assassin": return alive && g.deaths.some(d => d.killer === i) && itBlack(intel) === 0;
    case "sniper": return g.deaths.some(d => d.killer === i && d.maxHand);
    case "blackcollector": return alive && s.hand.filter(itPureBlack).length >= 5;
    default: return false;
  }
}
// 檢查所有咒術師身分的角色卡勝利條件。咒術師各自計算勝利：同一瞬間有多位達成就一起獲勝（除非像篡奪者那樣讓別人落敗，見 itDeclare）。回傳 true＝遊戲結束
function itCharMages(t) { return t.seats.filter((s, i) => s.role === "mage" && !s.left && s.char && itCharWin(t, i)); }
function itCharCheck(t, from = 0) {
  const g = t.g;
  if (!g || !g.chars) return false;
  const n = t.seats.length, ok = itCharMages(t);
  if (!ok.length) return false;
  const first = t.seats.indexOf(ok.sort((a, b) => ((t.seats.indexOf(a) - from + n) % n) - ((t.seats.indexOf(b) - from + n) % n))[0]);
  const text = ok.length === 1 ? `${ok[0].name} 是咒術師，達成了【${IT_CHARS[ok[0].char][0]}】的勝利條件！` : `${ok.map(s => `${s.name}【${IT_CHARS[s.char][0]}】`).join("、")} 同時達成各自的勝利條件，一起獲勝！`;
  return itDeclare(t, first, ok, text);
}
// 宣告勝利（結算勝利的瞬間）：角色卡模式下先看篡奪者（場上無人出局時，別人宣告的瞬間奪走勝利、原宣告者落敗），再加上「一起獲勝」的咒術師身分角色卡
// （局外人：活著且情報區 ≤1；牆頭草：沙都或水都獲勝時活著且情報區有 2 張以上咒函；助人者：已出局且曾洗白獲勝者的咒函）。沒開角色卡就直接結束
function itDeclare(t, i, winners, text) {
  const g = t.g;
  if (!g.chars) return itFinish(t, text, winners, true);
  const n = t.seats.length, first = t.seats[i];
  for (const s of itCharMages(t)) if (!winners.includes(s)) winners = [...winners, s];   // 同一瞬間也達成自己條件的咒術師一起獲勝（各自計算、共同勝利）
  if (g.deaths.length === 0) {
    for (let k = 1; k < n; k++) {
      const j = (i + k) % n, u = t.seats[j];
      if (u.role === "mage" && u.char === "usurper" && !u.out && !u.left) { winners = [u]; text = `${u.name} 是咒術師【篡奪者】，在 ${first.name} 宣告勝利的瞬間奪走了勝利！`; i = j; break; }
    }
  }
  const decl = t.seats[i], win = new Set(winners), joined = [];
  t.seats.forEach(s => {
    if (s.role !== "mage" || s.left || win.has(s) || !s.char) return;
    const alive = !s.out;
    const ok = (s.char === "outsider" && alive && s.intel.length <= 1)
      || (s.char === "fencesitter" && alive && (decl.role === "sand" || decl.role === "water") && itBlack(s.intel) >= 2)
      || (s.char === "helper" && !alive && [...win].some(w => (s.washedFor || []).includes(t.seats.indexOf(w))));
    if (ok) { win.add(s); joined.push(`${s.name}【${IT_CHARS[s.char][0]}】`); }
  });
  const fin = text + (joined.length ? `　${joined.join("、")} 一起獲勝` : "");
  const hz = [...win].find(w => w.char === "harmonizer" && w.faceUp && !w.left);   // 調和者「救助」：獲勝時可以指定一位玩家一同勝利（先暫停問他，回答完才結束）
  if (hz && t.seats.some(x => !win.has(x) && !x.left)) { itPrompt(t, Date.now(), { kind: "rescue", seat: t.seats.indexOf(hz), win: [...win].map(w => t.seats.indexOf(w)), text: fin, cont: null }); return true; }
  return itFinish(t, fin, [...win], true);
}
// 選角：每人 2 張選 1 張，其餘棄掉；全員選完（或逾時自動選第一張）後，公開型的翻開，開始第一個回合
function itPickDone(t, now) {
  const g = t.g;
  for (const s of t.seats) {
    if (s.left || s.char) continue;
    s.char = s.choices[0];
  }
  for (const s of t.seats) {
    if (!s.char) continue;
    s.choices = null; s.faceUp = IT_CHARS[s.char][1] === "public";
    if (s.faceUp) tblLog(t, `${s.name} 的角色卡：【${IT_CHARS[s.char][0]}】`);
  }
  tblLog(t, "選角完成，隱藏型的角色卡維持覆蓋");
  itBeginTurn(t, g.first, now);
}
function itPickCheck(t, now) {
  const g = t.g;
  if (!g || g.step !== "pick") return;
  if (t.seats.every(s => s.left || s.char)) itPickDone(t, now);
}
function itStart(t) {
  const n = t.seats.length, m = IT_MAGES[n] ?? 1, half = (n - m) / 2;
  const roles = shuffle([...Array(half).fill("sand"), ...Array(half).fill("water"), ...Array(m).fill("mage")]), deck = shuffle(itDeck());
  t.seats.forEach((s, k) => { s.hand = deck.splice(deck.length - IT_HAND0, IT_HAND0); s.intel = []; s.role = roles[k]; s.out = false; s.left = false; s.ready = false; s.note = null; s.extLeft = IT_EXT_PER; s.char = null; s.choices = null; s.faceUp = false; s.washedFor = []; s.onceUsed = false; });
  t.g = { deck, discard: [], step: "turn", letter: null, pend: null, arrive: null, blocked: [], deadline: 0, untimed: !!t.untimed, chars: !!t.chars, deaths: [], lootQ: [], prompt: null, first: Math.floor(Math.random() * n) };
  t.result = null; t.phase = "playing";
  tblLog(t, `牌局開始！沙都 ${half} 人、水都 ${half} 人${m ? `、咒術師 ${m} 人` : ""}，每人 ${IT_HAND0} 張${t.untimed ? "（不限時）" : ""}${t.chars ? "（角色卡）" : ""}`);
  if (t.chars) {   // 角色卡：每人 2 張不重複的角色卡，先選角再開始
    const ids = shuffle(Object.keys(IT_CHARS));
    t.seats.forEach((s, k) => { s.choices = [ids[2 * k], ids[2 * k + 1]]; });
    t.g.step = "pick"; t.g.deadline = itDl(t.g, Date.now(), IT_PICK_MS);
    tblLog(t, "請從兩張角色卡中選一張");
    return;
  }
  itBeginTurn(t, t.g.first, Date.now());
}
// 輪到座位 i：抽 2 張；手上沒牌（牌堆也空）就跳過，所有人都沒牌就平手
const itClearStolen = t => { for (const s of t.seats) s.stolen = null; };   // 被竊取的提示：到下一階段（投遞出情報、換下一位）就清掉
function itBeginTurn(t, i, now) {
  const g = t.g;
  for (let k = 0; k < t.seats.length && i >= 0; k++) {
    itImmuneEnd(t);   // 上一個回合結束：死裡逃生的洗白
    t.turn = i; g.step = "turn"; g.letter = null; g.pend = null; g.arrive = null; g.ask = null; g.blocked = []; g.locked = []; itClearStolen(t); g.deadline = itDl(g, now, IT_TURN_MS);
    g.turnNo = (g.turnNo || 0) + 1;   // 第幾個回合（狙擊手「瞄準」每回合一次用）
    t.seats[i].note = null;   // 上一輪偷看到的東西：輪到自己時清掉
    if (g.chars && itDrawChoice(t, i, now)) return;   // 抽牌階段可以改做別的（暗計、採集）：先暫停問他，回答後走 itTurnResume
    if (itTurnDraw(t, i, true)) return;
    tblLog(t, `${t.seats[i].name} 沒有牌可以投遞，跳過`);
    i = itNext(t, i);
  }
  itFinish(t, "沒有人有牌可以投遞了，平手", [], true);
}
// 抽牌階段：draw＝照常抽牌（2 張；囤貨、背水一戰多抽）。回傳 true＝回合繼續（有牌可以投遞，或遊戲已經結束）
function itTurnDraw(t, i, draw) {
  const g = t.g, s = t.seats[i];
  if (draw) {
    let n = 2;
    if (g.chars && itSkillReady(t, i, "broker") && s.hand.length < 5) n += 1;   // 情報商「囤貨」：手牌少於 5 張時多抽 1 張
    if (g.chars && itSkillReady(t, i, "desperate") && itBlack(s.intel) > 0) { n += 1; tblLog(t, `${s.name}【絕望者】背水一戰：情報區有咒函，多抽 1 張`); }
    itDraw(t, i, n);
  }
  if (g.chars && itCharCheck(t, i)) return true;   // 手牌累積型的勝利條件（情報商、咒函蒐集者）
  return s.hand.length > 0;
}
// 抽牌階段的選擇回答完：重新給完整的投遞時間；沒牌可以投遞就換下一位
function itTurnResume(t, now, i, alt) {
  const g = t.g;
  if (!g) return;
  g.deadline = itDl(g, now, IT_TURN_MS);
  if (itTurnDraw(t, i, !alt)) return;
  tblLog(t, `${t.seats[i].name} 沒有牌可以投遞，跳過`);
  itEndLetter(t, now);
}
// 抽牌階段可以改做別的技能：暗殺者「暗計」（場上有咒函時）、咒函蒐集者「採集」。開了暫停就回 true
function itDrawChoice(t, i, now) {
  if (itSkillReady(t, i, "assassin") && t.seats.some((x, k) => itOk(t, k) && itBlack(x.intel) > 0)) { itPrompt(t, now, { kind: "scheme", seat: i, cont: { kind: "draw", seat: i, alt: false } }); return true; }
  if (itSkillReady(t, i, "blackcollector")) { itPrompt(t, now, { kind: "gather", seat: i, cont: { kind: "draw", seat: i, alt: false } }); return true; }
  return false;
}
function itFinish(t, text, winners, xp) {
  const reveal = t.seats.map(s => ({ name: s.name, role: s.role, char: s.char || null, intel: [...(s.intel || [])], win: winners.includes(s), left: !!s.left, out: !!s.out }));
  const stay = t.seats.filter(s => !s.left);
  const gs = xp ? stay.map(s => (winners.includes(s) ? gsMk({ w: 1, ...({ sand: { ws: 1 }, water: { wb: 1 }, mage: { wm: 1 } }[s.role] || {}) }) : gsMk({}))) : null;   // ws／wb／wm＝以沙都／水都／咒術師獲勝；有人中途離開（xp＝false）的局不記
  t.result = { text, rid: Math.floor(Math.random() * 4294967296), xp: stay.map(() => (xp ? IT_XP : 0)), reveal, gs };
  tblLog(t, text);
  t.seats = stay;
  tblResetSeats(t);
  t.g = null;
  return true;
}
// 場上只剩一個陣營（或沒人）：結束。byLeave＝因為有人離開才結束（不給 XP，擋刷分，同 UNO）
function itCheckFaction(t, byLeave) {
  const alive = itAlive(t);
  if (!alive.length) return itFinish(t, "所有人都出局了，平手", [], !byLeave);
  const roles = new Set(alive.map(i => t.seats[i].role));
  if (roles.size > 1) return false;
  const r = [...roles][0];
  if (r === "mage") {   // 咒術師各自計算勝利（使用者 2026-11-11）：場上只剩咒術師不算陣營獲勝，繼續玩到有人達成自己的條件（或沒牌平手）；只剩 1 個人時沒人能傳情報，最後的倖存者獲勝
    if (alive.length > 1) return false;
    const s = t.seats[alive[0]];
    return itFinish(t, `${s.name} 是最後的倖存者，咒術師獲勝！`, [s], !byLeave);
  }
  const winners = t.seats.filter(s => s.role === r);
  return itFinish(t, `場上只剩${IT_ROLE[r]}，${IT_ROLE[r]}陣營獲勝！`, winners, !byLeave);
}
// 座位 i 的情報區變多了：先看有沒有人獲勝，再看有沒有人出局
function itCheckIntel(t, i, cause = -1) {   // cause＝「親手」使他獲得這封情報的人（傳遞者、轉移者、鎖定者、無人倖免的使用者），殺手／暗殺者／狙擊手用
  const s = t.seats[i], chars = !!t.g.chars;
  if (!chars && s.role === "mage" && itCount(s.intel, "K") >= IT_WIN) return itFinish(t, `${s.name} 是咒術師！集滿 ${IT_WIN} 封咒函，獲勝！`, [s], true);
  if (s.role === "sand" && itCount(s.intel, "Y") >= IT_WIN) return itDeclare(t, i, t.seats.filter(x => x.role === "sand"), `${s.name} 集滿 ${IT_WIN} 封黃色密函，沙都陣營獲勝！`);
  if (s.role === "water" && itCount(s.intel, "B") >= IT_WIN) return itDeclare(t, i, t.seats.filter(x => x.role === "water"), `${s.name} 集滿 ${IT_WIN} 封藍色密函，水都陣營獲勝！`);
  if ((chars || s.role !== "mage") && itCount(s.intel, "K") >= IT_DEATH && !s.out) {
    if (chars && s.immuneTurn && s.immuneTurn === t.g.turnNo) { tblLog(t, `${s.name}【篡奪者】死裡逃生：這回合收到咒函不會出局`); return itCharCheck(t, i); }
    itKill(t, i, cause);
    if (itCharCheck(t, i)) return true;   // 先結算勝利（含絕望者「第一個死亡」）再看場上陣營
    return itCheckFaction(t, false);
  }
  return chars ? itCharCheck(t, i) : false;
}
function itEndLetter(t, now) {   // 這次投遞結束：換下一位
  const nx = itNext(t, t.turn);
  if (nx < 0) { itCheckFaction(t, false); return; }
  itBeginTurn(t, nx, now);
}
// ---- 角色技能（第 1 階段，2026-11-11）：謹慎者、雙面間諜、牆頭草、收藏家、情報商（規格見 docs/intel-characters.md）----
// 角色技能預設不能被識破（只有「把 XX 卡當成 OO 卡使用」的偷天換日走行動牌、可被識破）。技能需要角色卡已翻開（s.faceUp）；公開型選完就翻開。
// 自動觸發（抽牌）直接生效；需要玩家決定的觸發用 g.prompt 暫停遊戲（itPrompt／itPromptDone），限時模式 15 秒逾時當作不用，不限時等玩家。
const itCharIs = (t, i, id) => !!(t.g && t.g.chars) && t.seats[i].char === id && !t.seats[i].left;
const itSkillReady = (t, i, id) => itCharIs(t, i, id) && !t.seats[i].out && !!t.seats[i].faceUp;
function itPrompt(t, now, p) { t.g.prompt = { ...p, until: t.g.untimed ? 0 : now + IT_HOLD_MS }; }
// 暫停結束後接著做原本的流程
function itCont(t, now, c) {
  if (!t.g || !c) return;
  if (c.kind === "recv") itRecv(t, now, c);
  else if (c.kind === "recvEnd") itRecvEnd(t, now, c.ack, c.at);
  else if (c.kind === "resolveEnd") itResolveEnd(t, now, c.by);
  else if (c.kind === "draw") itTurnResume(t, now, c.seat, c.alt);
}
// 收下情報的流程（可被暫停）：0 牆頭草「保命」→ 1 放進情報區＋自動技能（雙面、兩邊倒）→ 2 情報商「順水推舟」→ 3 結算勝利／出局 → 4 收藏家「搜刮／偽造遺囑」→ 收尾
function itReceive(t, now, ack = false) {
  const L = t.g.letter;
  itRecv(t, now, { kind: "recv", at: L.at, card: L.card, cause: L.cause ?? L.from, from: L.from, ack, stage: 0 });
}
function itRecv(t, now, r) {
  const g = t.g, s = t.seats[r.at], card = r.card, hasK = itHasK(card);
  if (r.stage === 0 && !r.layoutAsked) {   // 暗殺者「布局」：即將收下情報時，可以直接放進別人的情報區（親手＝暗殺者）
    r.layoutAsked = true;
    if (itSkillReady(t, r.at, "assassin") && itAlive(t).some(k => k !== r.at)) { itPrompt(t, now, { kind: "layout", seat: r.at, card, cont: r }); return; }
  }
  if (r.stage === 0 && !r.burnAsked) {   // 局外人「無關緊要」（一局一次）：一封情報將被你收下時（含鎖定、轉移、布局），改為燒掉
    r.burnAsked = true;
    if (itSkillReady(t, r.at, "outsider") && !s.onceUsed) { itPrompt(t, now, { kind: "burn", seat: r.at, card, cont: r }); return; }
  }
  if (r.stage === 0) {
    r.stage = 1;
    if (hasK && itSkillReady(t, r.at, "fencesitter") && !s.onceUsed && s.hand.length >= 2 && itBlack(s.intel) === 2) { itPrompt(t, now, { kind: "savelife", seat: r.at, cont: r }); return; }
  }
  if (r.stage === 1 && !r.subAsked) {   // 助人者「替死」（一局一次）：一位玩家將因這張咒函出局時，可改放進助人者的情報區
    r.subAsked = true;
    const h = hasK && itBlack(s.intel) >= IT_DEATH - 1 ? t.seats.findIndex((x, k) => k !== r.at && itSkillReady(t, k, "helper") && !x.onceUsed) : -1;
    if (h >= 0) { itPrompt(t, now, { kind: "sub", seat: h, victim: r.at, card, cont: r }); return; }
  }
  if (r.stage === 1) {
    r.stage = 2;
    s.intel.push(card); g.letter = null; g.arrive = null;
    if (hasK && s.immuneTurn && s.immuneTurn === g.turnNo) (s.immuneCards || (s.immuneCards = [])).push(card);   // 篡奪者「死裡逃生」：記下這回合收到的咒函
    tblLog(t, `${s.name} 收下了密函：${itLabel(card)}`);
    if (itSkillReady(t, r.at, "doubleagent") && itCols(card).length === 2) { itDraw(t, r.at, 1); tblLog(t, `${s.name}【雙面間諜】收下雙色情報，抽 1 張`); }
    if (itSkillReady(t, r.at, "fencesitter") && hasK) { itDraw(t, r.at, 1); tblLog(t, `${s.name}【牆頭草】收下含咒函的情報，抽 1 張`); }
    if (itSkillReady(t, r.at, "healer")) { itDraw(t, r.at, 1); tblLog(t, `${s.name}【解藥師】製藥：獲得情報，多抽 1 張`); }
    if (itSkillReady(t, r.at, "judge") && hasK) {   // 審判者「審判」：抽 2 張，等一下可以放 1 張咒函；將因此出局時「最終審判」（一局一次）再多一次
      r.judgeN = 1;
      if (itBlack(s.intel) >= IT_DEATH && !s.onceUsed) { r.judgeN = 2; s.onceUsed = true; tblLog(t, `${s.name}【審判者】最終審判：死前再審判一次`); }
      itDraw(t, r.at, 2 * r.judgeN); tblLog(t, `${s.name}【審判者】審判：獲得咒函，抽 ${2 * r.judgeN} 張`);
    }
    if (itSkillReady(t, r.at, "poisoner") && hasK) {   // 毒藥師「試毒」：抽 3 張，等一下選 1 張放回牌庫頂
      const got = [];
      for (let k = 0; k < 3; k++) { const c = itTop(t); if (c === undefined) break; s.hand.push(c); got.push(c); }
      if (got.length) { r.taste = got; tblLog(t, `${s.name}【毒藥師】試毒：獲得咒函，抽 ${got.length} 張`); }
    }
  }
  if (r.stage === 2) {
    if (r.taste) { const cards = r.taste; r.taste = null; itPrompt(t, now, { kind: "taste", seat: r.at, cards, cont: r }); return; }
    while (r.judgeN > 0) { r.judgeN -= 1; if (s.hand.some(itHasK)) { itPrompt(t, now, { kind: "judge", seat: r.at, cont: r }); return; } }
    const fr = r.from ?? -1;
    if (!r.markAsked) {   // 毒藥師「製毒」：一位玩家獲得毒藥師傳出的黃藍情報（含黃或含藍，使用者 2026-11-12 說明）時，毒藥師可在他面前再放 1 張咒函（從手牌）
      r.markAsked = true;
      if (/[YB]/.test(itCols(card)) && fr >= 0 && fr !== r.at && itSkillReady(t, fr, "poisoner") && t.seats[fr].hand.some(itHasK)) { itPrompt(t, now, { kind: "mark", seat: fr, tgt: r.at, cont: r }); return; }
    }
    if (!r.chaseAsked) {   // 殺手「追殺」：一位玩家獲得殺手傳出的咒函時，殺手抽 2 張，並可在他面前再放 1 張咒函（從手牌）
      r.chaseAsked = true;
      if (hasK && fr >= 0 && fr !== r.at && itSkillReady(t, fr, "killer")) {
        itDraw(t, fr, 2); tblLog(t, `${t.seats[fr].name}【殺手】追殺：${s.name} 獲得了他傳出的咒函，抽 2 張`);
        if (t.seats[fr].hand.some(itHasK)) { itPrompt(t, now, { kind: "chase", seat: fr, tgt: r.at, cont: r }); return; }
      }
    }
    r.stage = 3;
    if (hasK && itSkillReady(t, r.at, "broker") && t.seats.some((x, k) => k !== r.at && x.hand.length)) { itPrompt(t, now, { kind: "dig", seat: r.at, cont: r }); return; }
  }
  if (r.stage === 3) {
    r.stage = 4;
    if (itCheckIntel(t, r.at, r.cause)) return;   // 遊戲結束
  }
  if (r.stage === 4) {
    r.stage = 5;
    if ((g.lootQ.length || (g.dieQ || []).length) && itLootRun(t, now, { kind: "recvEnd", ack: r.ack, at: r.at })) return;
  }
  itRecvEnd(t, now, r.ack, r.at);
}
function itRecvEnd(t, now, ack, at) {
  const g = t.g;
  if (!g) return;
  if (ack && g.untimed) { g.step = "ack"; g.ack = { by: at, ok: [] }; itAckCheck(t, now); return; }   // 不限時模式：收下後要所有活人按「準備繼續」才換下一位
  itEndLetter(t, now);
}
// 行動生效後的收尾：角色卡勝利條件、收藏家搜刮、輪到的人沒牌
function itResolveEnd(t, now, by) {
  const g = t.g;
  if (!g) return;
  if (g.chars && itCharCheck(t, by)) return;
  if ((g.lootQ.length || (g.dieQ || []).length) && itLootRun(t, now, { kind: "resolveEnd", by })) return;
  itNoHand(t, now);
}
// 有人出局後：場上有收藏家就讓他選要不要搜刮（死者的手牌先留著）；沒有就把手牌丟進棄牌堆。回傳 true＝開了暫停
function itLootRun(t, now, cont) {
  const g = t.g;
  while (g.lootQ.length) {
    const vi = g.lootQ.shift(), v = t.seats[vi], ci = t.seats.findIndex((x, k) => k !== vi && itSkillReady(t, k, "collector"));
    if (ci < 0 || (!v.hand.length && !v.intel.length)) { g.discard.push(...v.hand); v.hand = []; continue; }
    itPrompt(t, now, { kind: "loot", seat: ci, victim: vi, cont });
    return true;
  }
  while ((g.dieQ || []).length) {   // 出局者自己的技能：遺言（看一人的手牌拿走 2 張丟棄）、殉道（洗白任一玩家的一張咒函）
    const q = g.dieQ.shift(), v = t.seats[q.seat];
    if (v.left) continue;
    if (q.kind === "will" && t.seats.some((x, k) => k !== q.seat && itOk(t, k) && x.hand.length)) { itPrompt(t, now, { kind: "will", seat: q.seat, cont }); return true; }
    if (q.kind === "martyr" && t.seats.some((x, k) => itOk(t, k) && itBlack(x.intel) > 0)) { itPrompt(t, now, { kind: "martyr", seat: q.seat, cont }); return true; }
    if (q.kind === "profit" && itSkillReady(t, q.seat, "fisher") && v.hand.some(itHasK) && itAlive(t).some(k => k !== q.victim)) { itPrompt(t, now, { kind: "profit", seat: q.seat, victim: q.victim, cont }); return true; }
  }
  return false;
}
// 從自己手牌放一張咒函到某人的情報區（審判、製毒、追殺、劇毒）：放完照常結算勝利／出局（親手＝放的人）。回傳 true＝遊戲結束
function itPlaceBlack(t, from, to, card, label) {
  const s = t.seats[from], o = t.seats[to], k = s.hand.indexOf(card);
  if (k < 0) return false;
  s.hand.splice(k, 1); o.intel.push(card);
  tblLog(t, `${s.name}【${IT_CHARS[s.char][0]}】${label}：在 ${o.name} 的情報區放了一張咒函（${itLabel(card)}）`);
  return !!itCheckIntel(t, to, from);
}
// 暫停中給這位玩家看的資料（只給 p.seat）
function itPromptData(t, p) {
  if (p.kind === "savelife") return { card: p.cont.card };
  if (p.kind === "dig") return { hands: t.seats.map((x, k) => (k === p.seat ? [] : [...x.hand])) };
  if (p.kind === "merge") return { tgt: p.tgt, hand: [...t.seats[p.tgt].hand] };
  if (p.kind === "loot") return { victim: p.victim, hand: [...t.seats[p.victim].hand], intel: [...t.seats[p.victim].intel], will: !t.seats[p.seat].onceUsed };
  if (p.kind === "taste") return { cards: [...p.cards] };
  if (p.kind === "mark" || p.kind === "chase" || p.kind === "venom") return { tgt: p.tgt };
  if (p.kind === "layout" || p.kind === "burn") return { card: p.card };
  if (p.kind === "rescue") return { cands: t.seats.map((x, k) => k).filter(k => !p.win.includes(k) && !t.seats[k].left) };
  if (p.kind === "profit") return { victim: p.victim };
  if (p.kind === "sub") return { victim: p.victim, card: p.card };
  if (p.kind === "will2") return { tgt: p.tgt, hand: [...t.seats[p.tgt].hand] };
  if (p.kind === "martyr") return { intels: t.seats.map((x, k) => (itOk(t, k) ? x.intel.map((c, j) => (itHasK(c) ? j : -1)).filter(j => j >= 0) : [])) };
  if (p.kind === "scheme") return { intels: t.seats.map((x, k) => (itOk(t, k) ? x.intel.map((c, j) => (itHasK(c) ? j : -1)).filter(j => j >= 0) : [])) };
  return {};
}
// 玩家回答（ans＝null：不用／逾時）。答案不合法就回 false、暫停繼續；成功回 true
function itPromptDone(t, ans, now) {
  const g = t.g, p = g.prompt;
  if (!p) return false;
  const s = t.seats[p.seat], okIdx = (k, arr) => Number.isInteger(k) && k >= 0 && k < arr.length;
  if (p.kind === "savelife") {   // 牆頭草「保命」：將收下第 3 張咒函時，棄 2 張手牌，改為燒掉該情報
    if (ans && ans.yes) {
      const hi = Array.isArray(ans.idx) ? [...new Set(ans.idx)] : [];
      if (hi.length !== 2 || !hi.every(k => okIdx(k, s.hand))) return false;
      g.prompt = null;
      hi.sort((a, b) => b - a).forEach(k => g.discard.push(s.hand.splice(k, 1)[0]));
      s.onceUsed = true; g.discard.push(p.cont.card); g.letter = null; g.arrive = null;
      tblLog(t, `${s.name}【牆頭草】發動保命：棄 2 張手牌，把第 3 張咒函燒掉了（${itLabel(p.cont.card)}）`);
      itEndLetter(t, now);
      return true;
    }
    g.prompt = null; itCont(t, now, p.cont); return true;
  }
  if (p.kind === "dig") {   // 情報商「順水推舟」：檢視任一玩家的手牌，選 1 張當自己的手牌
    if (ans && ans.tgt !== undefined) {
      const o = t.seats[ans.tgt];
      if (!o || ans.tgt === p.seat || !okIdx(ans.idx, o.hand)) return false;
      g.prompt = null;
      s.hand.push(o.hand.splice(ans.idx, 1)[0]);
      tblLog(t, `${s.name}【情報商】順水推舟：從 ${o.name} 手上拿了一張牌`);
      itCont(t, now, p.cont); return true;
    }
    g.prompt = null; itCont(t, now, p.cont); return true;
  }
  if (p.kind === "merge") {   // 情報商「併購」：看他的全部手牌，拿走 1 張，再給他自己的 1 張
    if (ans && ans.take !== undefined) {
      const o = t.seats[p.tgt];
      if (!itOk(t, p.tgt) || !okIdx(ans.take, o.hand) || !okIdx(ans.give, s.hand)) return false;
      g.prompt = null;
      const a = o.hand.splice(ans.take, 1)[0], b = s.hand.splice(ans.give, 1)[0];
      s.hand.push(a); o.hand.push(b); s.onceUsed = true;
      tblLog(t, `${s.name}【情報商】併購了 ${o.name}：拿走他的一張牌，再給他一張`);
      if (itCharCheck(t, p.seat)) return true;
      itNoHand(t, now); return true;
    }
    g.prompt = null; return true;
  }
  if (p.kind === "loot") {   // 收藏家：搜刮（選死者 1 張手牌當自己的手牌或放進自己的情報區）／偽造遺囑（一局一次：死者的情報全部納為手牌）
    const v = t.seats[p.victim];
    let take = -1, dest = "hand", will = false;
    if (ans) {
      take = ans.take === undefined || ans.take === null ? -1 : ans.take; dest = ans.dest === "intel" ? "intel" : "hand"; will = !!ans.will;
      if ((take !== -1 && !okIdx(take, v.hand)) || (will && s.onceUsed)) return false;
    }
    g.prompt = null;
    if (will) { s.hand.push(...v.intel); tblLog(t, `${s.name}【收藏家】偽造遺囑：把 ${v.name} 情報區的 ${v.intel.length} 張情報納為手牌`); v.intel = []; s.onceUsed = true; }
    let ended = false;
    if (take !== -1) {
      const c = v.hand.splice(take, 1)[0];
      if (dest === "intel") { s.intel.push(c); tblLog(t, `${s.name}【收藏家】搜刮：把 ${v.name} 的一張牌放進自己的情報區（${itLabel(c)}）`); ended = !!itCheckIntel(t, p.seat, -1); }
      else { s.hand.push(c); tblLog(t, `${s.name}【收藏家】搜刮：拿走 ${v.name} 的一張手牌`); }
    }
    if (!t.g || ended) return true;
    g.discard.push(...v.hand); v.hand = [];   // 死者剩下的手牌丟掉
    if (!itLootRun(t, now, p.cont)) itCont(t, now, p.cont);
    return true;
  }
  if (p.kind === "layout") {   // 暗殺者「布局」：把這封情報直接放進別人的情報區（不用＝自己照常收下）
    if (ans && ans.tgt !== undefined) {
      if (!itOk(t, ans.tgt) || ans.tgt === p.seat) return false;
      g.prompt = null;
      tblLog(t, `${s.name}【暗殺者】布局：把情報直接放進 ${t.seats[ans.tgt].name} 的情報區`);
      const r = p.cont; r.at = ans.tgt; r.cause = p.seat; r.stage = 0;   // 換成對方收下（照常走他的保命／替死／自動技能、結算），親手＝暗殺者
      itCont(t, now, r); return true;
    }
    g.prompt = null; itCont(t, now, p.cont); return true;
  }
  if (p.kind === "profit") {   // 漁翁「得利」：在另一位玩家（不是出局的那位）面前放最多 2 張咒函（從手牌）
    if (ans && ans.tgt !== undefined && Array.isArray(ans.idx) && ans.idx.length) {
      const hi = [...new Set(ans.idx)];
      if (ans.tgt === p.victim || !itOk(t, ans.tgt) || hi.length > 2 || !hi.every(k => okIdx(k, s.hand) && itHasK(s.hand[k]))) return false;
      g.prompt = null;
      for (const c of hi.map(k => s.hand[k])) { if (itPlaceBlack(t, p.seat, ans.tgt, c, "得利")) return true; if (!itOk(t, ans.tgt)) break; }
      if (!t.g) return true;
    } else g.prompt = null;
    if (!itLootRun(t, now, p.cont)) itCont(t, now, p.cont);
    return true;
  }
  if (p.kind === "judge" || p.kind === "mark" || p.kind === "chase") {   // 放 1 張咒函（審判：任一活人；製毒／追殺：獲得情報的那位）。不用＝不放
    if (ans && ans.idx !== undefined) {
      const tg = p.kind === "judge" ? ans.tgt : p.tgt;
      if (!okIdx(ans.idx, s.hand) || !itHasK(s.hand[ans.idx]) || !itOk(t, tg)) return false;
      g.prompt = null;
      if (itPlaceBlack(t, p.seat, tg, s.hand[ans.idx], { judge: "審判", mark: "製毒", chase: "追殺" }[p.kind])) return true;
      if (!t.g) return true;
    } else g.prompt = null;
    itCont(t, now, p.cont); return true;
  }
  if (p.kind === "venom") {   // 毒藥師「劇毒」（一局一次）：識破了你的查驗的人，在他面前放最多 2 張咒函（從手牌）
    if (ans && Array.isArray(ans.idx) && ans.idx.length) {
      const hi = [...new Set(ans.idx)];
      if (hi.length > 2 || !hi.every(k => okIdx(k, s.hand) && itHasK(s.hand[k])) || !itOk(t, p.tgt)) return false;
      g.prompt = null; s.onceUsed = true;
      const cards = hi.map(k => s.hand[k]);
      for (const c of cards) { if (itPlaceBlack(t, p.seat, p.tgt, c, "劇毒")) return true; if (!itOk(t, p.tgt)) break; }
      if (!t.g) return true;
    } else g.prompt = null;
    itCont(t, now, p.cont); return true;
  }
  if (p.kind === "burn") {   // 局外人「無關緊要」（一局一次）：改為燒掉這封情報
    g.prompt = null;
    if (ans && ans.yes) {
      s.onceUsed = true; g.discard.push(p.cont.card); g.letter = null; g.arrive = null;
      tblLog(t, `${s.name}【局外人】無關緊要：把要收下的情報燒掉了（${itLabel(p.cont.card)}）`);
      itEndLetter(t, now); return true;
    }
    itCont(t, now, p.cont); return true;
  }
  if (p.kind === "rescue") {   // 調和者「救助」：獲勝時，指定一位玩家一同勝利
    let extra = -1;
    if (ans && ans.tgt !== undefined) { if (!Number.isInteger(ans.tgt) || p.win.includes(ans.tgt) || !t.seats[ans.tgt] || t.seats[ans.tgt].left) return false; extra = ans.tgt; }
    g.prompt = null;
    const ws = p.win.map(k => t.seats[k]);
    if (extra >= 0) ws.push(t.seats[extra]);
    itFinish(t, p.text + (extra >= 0 ? `　${s.name}【調和者】救助：${t.seats[extra].name} 一起獲勝` : ""), ws, true);
    return true;
  }
  if (p.kind === "sub") {   // 助人者「替死」（一局一次）：改把這張咒函放進自己的情報區
    g.prompt = null;
    if (ans && ans.yes) { s.onceUsed = true; tblLog(t, `${s.name}【助人者】替死：把要讓 ${t.seats[p.victim].name} 出局的咒函收進自己的情報區`); p.cont.at = p.seat; }
    itCont(t, now, p.cont); return true;
  }
  if (p.kind === "will") {   // 絕望者「遺言」（一局一次，出局時）：先指定一位玩家
    if (ans && ans.tgt !== undefined) {
      if (ans.tgt === p.seat || !itOk(t, ans.tgt) || !t.seats[ans.tgt].hand.length) return false;
      s.onceUsed = true;
      g.prompt = null; itPrompt(t, now, { kind: "will2", seat: p.seat, tgt: ans.tgt, cont: p.cont });
      tblLog(t, `${s.name}【絕望者】遺言：檢視 ${t.seats[ans.tgt].name} 的手牌`);
      return true;
    }
    g.prompt = null;
    if (!itLootRun(t, now, p.cont)) itCont(t, now, p.cont);
    return true;
  }
  if (p.kind === "will2") {   // 遺言：拿走他 2 張手牌，丟進棄牌堆（不選／逾時＝拿走前 2 張）
    const o = t.seats[p.tgt], need = Math.min(2, o.hand.length);
    let hi = ans && Array.isArray(ans.idx) ? [...new Set(ans.idx)] : [...Array(need).keys()];
    if (hi.length !== need || !hi.every(k => okIdx(k, o.hand))) return false;
    g.prompt = null;
    hi.sort((a, b) => b - a).forEach(k => g.discard.push(o.hand.splice(k, 1)[0]));
    tblLog(t, `${s.name}【絕望者】遺言：拿走 ${o.name} 的 ${need} 張手牌丟進棄牌堆`);
    if (!itLootRun(t, now, p.cont)) itCont(t, now, p.cont);
    return true;
  }
  if (p.kind === "martyr") {   // 助人者「殉道」（出局時）：洗白任一活人情報區的一張咒函（不需要洗白牌）
    if (ans && ans.tgt !== undefined) {
      const o = t.seats[ans.tgt];
      if (!itOk(t, ans.tgt) || !okIdx(ans.idx, o.intel) || !itHasK(o.intel[ans.idx])) return false;
      g.prompt = null;
      const c = o.intel.splice(ans.idx, 1)[0]; g.discard.push(c);
      if (!s.washedFor.includes(ans.tgt)) s.washedFor.push(ans.tgt);
      tblLog(t, `${s.name}【助人者】殉道：洗白了 ${o.name} 情報區的一封咒函（${itLabel(c)}）`);
      if (itCharCheck(t, ans.tgt)) return true;
    } else g.prompt = null;
    if (!itLootRun(t, now, p.cont)) itCont(t, now, p.cont);
    return true;
  }
  if (p.kind === "taste") {   // 毒藥師「試毒」：剛抽的 3 張選 1 張放回牌庫頂（不選／逾時＝放回第一張）
    const k = ans && Number.isInteger(ans.idx) ? ans.idx : 0;
    if (k < 0 || k >= p.cards.length) return false;
    g.prompt = null;
    const at = s.hand.lastIndexOf(p.cards[k]);
    if (at >= 0) { g.deck.push(s.hand.splice(at, 1)[0]); tblLog(t, `${s.name}【毒藥師】試毒：選了 1 張放回牌庫頂`); }
    itCont(t, now, p.cont); return true;
  }
  if (p.kind === "scheme") {   // 暗殺者「暗計」：放棄抽牌，把任一玩家情報區的一張咒函加入自己的手牌（不用／逾時＝照常抽牌）
    if (ans && ans.tgt !== undefined) {
      const o = t.seats[ans.tgt];
      if (!itOk(t, ans.tgt) || !okIdx(ans.idx, o.intel) || !itHasK(o.intel[ans.idx])) return false;
      g.prompt = null;
      const c = o.intel.splice(ans.idx, 1)[0]; s.hand.push(c);
      tblLog(t, `${s.name}【暗殺者】暗計：放棄抽牌，把 ${o.name} 情報區的一封咒函（${itLabel(c)}）拿進手牌`);
      itTurnResume(t, now, p.seat, true); return true;
    }
    g.prompt = null; itCont(t, now, p.cont); return true;
  }
  if (p.kind === "gather") {   // 咒函蒐集者「採集」：改為翻開牌堆頂 3 張，純黑的全拿，其餘放到牌堆底（不用／逾時＝照常抽牌）
    if (ans && ans.yes) {
      g.prompt = null;
      const got = [], rest = [];
      for (let k = 0; k < 3; k++) { const c = itTop(t); if (c === undefined) break; (itPureBlack(c) ? got : rest).push(c); }
      s.hand.push(...got); g.deck.unshift(...rest);
      tblLog(t, `${s.name}【咒函蒐集者】採集：翻開牌堆頂 ${got.length + rest.length} 張（${[...got, ...rest].map(itLabel).join("、") || "沒有牌"}），拿走 ${got.length} 張純黑，其餘放到牌堆底`);
      itTurnResume(t, now, p.seat, true); return true;
    }
    g.prompt = null; itCont(t, now, p.cont); return true;
  }
  g.prompt = null;
  return true;
}
// 避險／調節：棄 2 張手牌，洗白自己情報區的一張咒函
function itWashOwn(t, i, msg, now, label) {
  const g = t.g, s = t.seats[i], hi = Array.isArray(msg.hand) ? [...new Set(msg.hand)] : [], k = msg.intel;
  if (hi.length !== 2 || !hi.every(x => Number.isInteger(x) && x >= 0 && x < s.hand.length) || !Number.isInteger(k) || k < 0 || k >= s.intel.length || !itHasK(s.intel[k])) return;
  const c = s.intel.splice(k, 1)[0];
  hi.sort((a, b) => b - a).forEach(x => g.discard.push(s.hand.splice(x, 1)[0])); g.discard.push(c);
  if (!s.washedFor.includes(i)) s.washedFor.push(i);
  tblLog(t, `${s.name}【${IT_CHARS[s.char][0]}】${label}：棄 2 張手牌，洗白了自己情報區的一封咒函（${itLabel(c)}）`);
  if (itCharCheck(t, i)) return;
  itNoHand(t, now);
}
// 主動技能：k＝技能編號（0／1 不限次數，2 一局一次）
function itSkill(t, i, msg, now) {
  const g = t.g, s = t.seats[i], k = msg.k, L = g.letter;
  const flipK = ((s.char === "healer" || s.char === "fisher") && k === 0) || (s.char === "usurper" && k === 1);   // 求知慾、埋伏、轉機   // 求知慾、埋伏：「公開角色牌」的技能＝只有覆蓋中能用（用了就翻開；使用者 2026-11-12 定）
  if (flipK && s.faceUp) return;
  if (!g.chars || !s.char || s.out || s.left || (!s.faceUp && !flipK) || g.ask || g.prompt || g.step === "pick") return;
  const idle = !g.pend, mine = g.step === "turn" && t.turn === i && !L;
  if (s.char === "cautious") {
    if (k === 0) {   // 審慎：蓋著的密函傳到你手上時，可偷看內容（不算使用行動牌）
      if (!idle || g.step !== "pass" || !L || L.at !== i || L.kind === "pub" || L.open) return;
      s.note = { k: "peek", card: L.card };
      tblLog(t, `${s.name}【謹慎者】審慎：偷看了手上的密函`);
    } else if (k === 1) { if (idle) itWashOwn(t, i, msg, now, "避險"); }   // 避險：棄 2 張手牌，洗白自己情報區的一張咒函
    else if (k === 2) {   // 絕對謹慎（一局一次）：被鎖定或被轉移選為對象時，取消該效果，情報照一般流程處理（在識破時間內使用）
      if (!g.pend || s.onceUsed) return;
      let r = g.pend; while (r.under) r = r.under;
      if ((r.a !== "F" && r.a !== "T") || r.tgt !== i) return;
      r.void = true; s.onceUsed = true;
      tblLog(t, `${s.name}【謹慎者】絕對謹慎：取消了對自己的${IT_ACT[r.a]}`);
    }
  } else if (s.char === "doubleagent") {
    if (k === 2 && idle && !s.onceUsed) {   // 雙面人生（一局一次）：從牌堆中找一張雙色牌加入手牌，然後洗牌
      const at = g.deck.indexOf(msg.c);
      if (at < 0 || itCols(msg.c).length !== 2) return;
      s.hand.push(g.deck.splice(at, 1)[0]); g.deck = shuffle(g.deck); s.onceUsed = true;
      tblLog(t, `${s.name}【雙面間諜】雙面人生：從牌堆找了一張雙色牌加入手牌，牌堆重洗`);
    }
  } else if (s.char === "fencesitter") {
    if (k === 1 && idle && mine) itWashOwn(t, i, msg, now, "調節");   // 調節：自己回合、投遞前，棄 2 張手牌，洗白自己情報區的一張咒函
  } else if (s.char === "healer") {
    if (k === 0) {   // 求知慾：他人回合的情報傳遞階段，公開角色牌並視為使用了攔截（技能，不能被識破）
      if (!idle || g.step !== "pass" || !L || t.turn === i || L.at === i || L.from === i) return;
      itFlip(t, i);
      tblLog(t, `${s.name}【解藥師】求知慾：視為使用了攔截`);
      itApply(t, { a: "I", by: i }, now);
    } else if (k === 2 && idle && !s.onceUsed && Number.isInteger(msg.tgt) && msg.tgt !== i && itOk(t, msg.tgt)) {   // 公開（一局一次）：暴露自己的陣營，並指定一人也暴露陣營
      const o = t.seats[msg.tgt];
      s.exposed = true; o.exposed = true; s.onceUsed = true;
      tblLog(t, `${s.name}【解藥師】公開：${s.name} 是${IT_ROLE[s.role]}，${o.name} 是${IT_ROLE[o.role]}`);
    }
  } else if (s.char === "fisher") {
    if (k === 0) {   // 埋伏：情報傳遞階段，公開角色牌，把一位其他玩家情報區的 1 張情報放回牌庫頂
      const o = t.seats[msg.tgt];
      if (!idle || g.step !== "pass" || !L || !Number.isInteger(msg.tgt) || msg.tgt === i || !itOk(t, msg.tgt) || !Number.isInteger(msg.intel) || msg.intel < 0 || msg.intel >= o.intel.length) return;
      itFlip(t, i);
      const c = o.intel.splice(msg.intel, 1)[0]; g.deck.push(c);
      tblLog(t, `${s.name}【漁翁】埋伏：把 ${o.name} 情報區的一張情報（${itLabel(c)}）放回牌庫頂`);
      itCharCheck(t, i);
    } else if (k === 2 && idle && !s.onceUsed && t.turn !== i && (g.step === "turn" || g.step === "pass") && Number.isInteger(msg.tgt) && msg.tgt !== i && itOk(t, msg.tgt) && !itLocked(g, msg.tgt)) {   // 灑網（一局一次）：在別人的回合指定一人被鎖定
      s.onceUsed = true;
      tblLog(t, `${s.name}【漁翁】灑網`);
      itLockApply(t, i, msg.tgt, now);
    }
  } else if (s.char === "assassin") {
    const tg = Array.isArray(msg.tgts) ? [...new Set(msg.tgts)] : [];
    if (k === 2 && idle && !s.onceUsed && g.step === "pass" && L && tg.length && tg.every(x => itOk(t, x))) {   // 煙霧彈（一局一次）：情報傳遞階段，指定任意數量的玩家被阻擋
      s.onceUsed = true;
      for (const x of tg) if (!itBlocked(g, x)) g.blocked.push(x);
      tblLog(t, `${s.name}【暗殺者】煙霧彈：${tg.map(x => t.seats[x].name).join("、")} 本回不能收下情報`);
    }
  } else if (s.char === "desperate") {
    const hi = Array.isArray(msg.hand) ? [...new Set(msg.hand)] : [], o = t.seats[msg.tgt];
    if (k === 1 && idle && hi.length === 4 && hi.every(x => Number.isInteger(x) && x >= 0 && x < s.hand.length) && Number.isInteger(msg.tgt) && msg.tgt !== i && itOk(t, msg.tgt) && Number.isInteger(msg.intel) && msg.intel >= 0 && msg.intel < o.intel.length) {   // 交易：4 張手牌交給他，拿走他情報區的一張情報（放進自己手牌）
      const give = hi.sort((a, b) => b - a).map(x => s.hand.splice(x, 1)[0]);
      o.hand.push(...give);
      const c = o.intel.splice(msg.intel, 1)[0]; s.hand.push(c);
      tblLog(t, `${s.name}【絕望者】交易：把 4 張手牌交給 ${o.name}，拿走他情報區的一張情報（${itLabel(c)}）`);
      if (itCharCheck(t, i)) return;
      itNoHand(t, now);
    }
  } else if (s.char === "judge") {
    if (k === 0 && idle && Number.isInteger(msg.tgt) && msg.tgt !== i && itOk(t, msg.tgt) && itBlack(t.seats[msg.tgt].intel) >= 2) {   // 旁聽：情報區有 2 張以上咒函的玩家，檢視他的手牌
      const o = t.seats[msg.tgt];
      s.note = { k: "view", tgt: o.name, cards: [...o.hand] };
      tblLog(t, `${s.name}【審判者】旁聽：檢視了 ${o.name} 的手牌`);
    }
  } else if (s.char === "sniper") {
    const tg = Array.isArray(msg.tgts) ? [...new Set(msg.tgts)] : [];
    if (k === 1 && idle && mine && s.shotTurn !== g.turnNo && tg.length && tg.every(x => x !== i && itOk(t, x))) {   // 亂槍打鳥（自己回合開始時，每回合一次）：指定任意數量的玩家被鎖定
      s.shotTurn = g.turnNo;
      for (const x of tg) if (!itLocked(g, x)) (g.locked || (g.locked = [])).push(x);
      tblLog(t, `${s.name}【狙擊手】亂槍打鳥：${tg.map(x => t.seats[x].name).join("、")} 本回情報到他手上就必須收下`);
      return;
    }
    if (k === 0 && idle && mine && s.aimTurn !== g.turnNo && Number.isInteger(msg.tgt) && msg.tgt !== i && itOk(t, msg.tgt)) {   // 瞄準（自己回合、投遞前，每回合一次）：手牌最多（或之一）的玩家，偷看他 1 張隨機手牌
      const o = t.seats[msg.tgt], most = Math.max(...itAlive(t).filter(j => j !== i).map(j => t.seats[j].hand.length));
      if (!o.hand.length || o.hand.length !== most) return;
      s.aimTurn = g.turnNo;
      s.note = { k: "aim", tgt: o.name, card: o.hand[Math.floor(Math.random() * o.hand.length)] };
      tblLog(t, `${s.name}【狙擊手】瞄準：偷看了 ${o.name} 的一張手牌`);
    }
  } else if (s.char === "blackcollector") {
    if (k === 2 && idle && !s.onceUsed && Number.isInteger(msg.tgt) && msg.tgt !== i && itOk(t, msg.tgt)) {   // 搶購（一局一次）：拿走他所有純黑手牌，再從牌堆頂給他等量的牌
      const o = t.seats[msg.tgt], got = o.hand.filter(itPureBlack);
      o.hand = o.hand.filter(c => !itPureBlack(c)); s.hand.push(...got); s.onceUsed = true;
      let n = 0; for (; n < got.length; n++) { const c = itTop(t); if (c === undefined) break; o.hand.push(c); }
      tblLog(t, `${s.name}【咒函蒐集者】搶購：拿走 ${o.name} 的 ${got.length} 張純黑手牌，再從牌堆頂補給他 ${n} 張`);
      if (itCharCheck(t, i)) return;
      itNoHand(t, now);
    }
  } else if (s.char === "outsider") {
    if (k === 1 && idle && mine) {   // 撇清：自己回合、投遞前，棄 2 張手牌，丟棄自己情報區的一張非咒函
      const hi = Array.isArray(msg.hand) ? [...new Set(msg.hand)] : [], q = msg.intel;
      if (hi.length !== 2 || !hi.every(x => Number.isInteger(x) && x >= 0 && x < s.hand.length) || !Number.isInteger(q) || q < 0 || q >= s.intel.length || itHasK(s.intel[q])) return;
      const c = s.intel.splice(q, 1)[0];
      hi.sort((a, b) => b - a).forEach(x => g.discard.push(s.hand.splice(x, 1)[0])); g.discard.push(c);
      tblLog(t, `${s.name}【局外人】撇清：棄 2 張手牌，丟棄了自己情報區的一張情報（${itLabel(c)}）`);
      if (itCharCheck(t, i)) return;
      itNoHand(t, now);
    }
  } else if (s.char === "usurper") {
    if (k === 0 && idle && g.step === "pass" && L && s.faceUp && Number.isInteger(msg.tgt) && itOk(t, msg.tgt) && !itBlocked(g, msg.tgt)) {   // 妨礙：情報傳遞階段，覆蓋角色卡並指定一位玩家被阻擋（可以再翻開：轉機）
      s.faceUp = false; g.blocked.push(msg.tgt);
      tblLog(t, `${s.name}【篡奪者】妨礙：覆蓋了角色卡，${t.seats[msg.tgt].name} 本回不能收下情報`);
    } else if (k === 1 && idle && !s.faceUp && !s.hand.length) {   // 轉機：沒有手牌時，翻開角色卡並抽 2 張牌
      itFlip(t, i); itDraw(t, i, 2);
      tblLog(t, `${s.name}【篡奪者】轉機：沒有手牌，翻開角色卡並抽 2 張`);
      if (itCharCheck(t, i)) return;
    } else if (k === 2 && idle && !s.onceUsed && !(s.immuneTurn && s.immuneTurn === g.turnNo)) {   // 死裡逃生（一局一次）：這回合收到咒函不會出局，回合結束時洗白這回合收到的咒函
      s.onceUsed = true; s.immuneTurn = g.turnNo; s.immuneCards = [];
      tblLog(t, `${s.name}【篡奪者】死裡逃生：這回合收到咒函不會出局，回合結束時洗白這回合收到的咒函`);
    }
  } else if (s.char === "broker") {
    if (k === 2 && idle && !s.onceUsed && Number.isInteger(msg.tgt) && msg.tgt !== i && itOk(t, msg.tgt) && t.seats[msg.tgt].hand.length && s.hand.length) {   // 併購（一局一次）：先看他的全部手牌
      itPrompt(t, now, { kind: "merge", seat: i, tgt: msg.tgt, cont: null });
    }
  }
}
// 不限時：情報每次「到達」一個人手上（投遞、傳給下一位、被攔截、退回發信者）都先確認：所有活人（持有者自動算）按「準備繼續」，
// 持有者才能決定收下／傳走；期間其他人可以出押送／攔截／焚信（出牌後確認重來），攔截或傳走後在新持有者手上再確認一次
const itArrive = g => { if (g.untimed) g.arrive = { ok: [] }; };
function itArriveCheck(t, now) {
  const g = t.g, L = g && g.letter;
  if (!g || !g.arrive || !L) return;
  if (itAlive(t).every(i => i === L.at || g.arrive.ok.includes(i))) g.arrive = null;
}
// 不限時：收下情報後的確認（所有活人，收下的人自動算）都按了才換下一位
function itAckCheck(t, now) {
  const g = t.g, a = g && g.ack;
  if (!a || g.step !== "ack") return;
  if (itAlive(t).every(i => i === a.by || a.ok.includes(i))) { g.ack = null; itEndLetter(t, now); }
}
// 行動生效：chain 由上（最後出的）往下，識破（C）會取消它底下那一張，被取消的識破就不會取消底下的（識破可以被識破）；最底下是真正的行動
function itResolve(t, now) {
  const g = t.g;
  let p = g.pend, act = true, lastC = -1;
  g.pend = null;
  if (!g.untimed) g.deadline = Math.max(g.deadline, now + 5000);   // 生效後至少留 5 秒給拿著密函／輪到的人反應
  while (p) {
    if (p.a === "C") { act = !act; lastC = p.by; p = p.under; continue; }   // lastC：最後處理到的識破＝緊貼在行動上面那張（行動被取消時，就是他識破的）
    if (act) itApply(t, p, now);
    else {
      tblLog(t, `${t.seats[p.by].name} 的${IT_ACT[p.a]}被識破，沒有生效`);
      const pz = t.seats[p.by];   // 毒藥師「劇毒」（一局一次）：查驗被識破時，可在識破的人面前放最多 2 張咒函
      if (p.a === "V" && lastC >= 0 && lastC !== p.by && itSkillReady(t, p.by, "poisoner") && !pz.onceUsed && itOk(t, lastC) && pz.hand.some(itHasK)) { itPrompt(t, now, { kind: "venom", seat: p.by, tgt: lastC, cont: { kind: "resolveEnd", by: p.by } }); return; }
    }
    itResolveEnd(t, now, p.by);   // 行動可能改變手牌／情報區（竊取、補給、洗白…）：檢查角色卡勝利條件、收藏家搜刮、沒牌跳過
    return;
  }
}
// 輪到的人把最後一張牌當行動用掉、手上沒牌可以投遞：直接換下一位（限時模式靠逾時，不限時模式沒有逾時，一定要在這裡處理）
function itNoHand(t, now) {
  const g = t.g;
  if (!g || t.phase !== "playing" || g.step !== "turn" || g.pend || g.ask || g.letter || t.seats[t.turn].hand.length) return;
  tblLog(t, `${t.seats[t.turn].name} 沒有牌可以投遞，跳過`);
  itEndLetter(t, now);
}
function itApply(t, p, now) {
  const g = t.g, by = t.seats[p.by];
  if (p.void) { tblLog(t, `${by.name} 的${IT_ACT[p.a]}被取消了，情報照一般流程處理`); return; }   // 謹慎者「絕對謹慎」
  if (p.a === "P" && g.letter && g.letter.kind !== "pub" && !g.letter.open) {
    if (p.col) {   // 宣告了顏色：一定公開；猜對（雙色只要包含）就抽 1 張，猜錯只是不能抽（2026-11-11 使用者定）
      const L = g.letter, hit = itCols(L.card).includes(p.col);
      L.open = true;
      tblLog(t, `${by.name} 宣告${IT_CNAME[p.col]}色並公開了密函：${itLabel(L.card)}，${hit ? "猜對了，抽 1 張" : "猜錯了"}`);
      if (hit) { itDraw(t, p.by, 1); if (itSkillReady(t, p.by, "collector")) { itDraw(t, p.by, 1); tblLog(t, `${by.name}【收藏家】鑑識：宣告成功，額外抽 1 張`); } }
    } else { by.note = { k: "peek", card: g.letter.card }; tblLog(t, `${by.name} 截閱了密函`); }
  }
  else if (p.a === "S" && g.letter && g.letter.kind !== "pub" && !g.letter.open) {   // 調包：換上去的牌公開（所有人看得到），被換掉的牌棄掉
    const k = by.hand.indexOf(p.sel);
    if (k < 0) return;
    by.hand.splice(k, 1); g.discard.push(g.letter.card); g.letter.card = p.sel; g.letter.open = true;
    tblLog(t, `${by.name} 調包了密函：換上 ${itLabel(p.sel)}（公開），原本的牌被丟棄`);
  } else if (p.a === "F" && itOk(t, p.tgt)) itLockApply(t, p.by, p.tgt, now);   // 鎖定：他正拿著情報就立刻收下；還沒拿到就標記，情報到他手上時只能收下
  else if (p.a === "X" && g.letter) { g.discard.push(g.letter.card); g.letter = null; tblLog(t, `${by.name} 燒掉了密函`); itEndLetter(t, now); }
  else if (p.a === "I" && g.letter && g.step === "pass" && g.letter.at !== p.by && g.letter.from !== p.by && itOk(t, p.by)) {
    const L = g.letter, was = t.seats[L.at].name;
    L.at = p.by; L.icpt = p.by; if (!L.seen.includes(p.by)) L.seen.push(p.by);
    g.deadline = itDl(g, now, IT_HOLD_MS); itArrive(g);
    tblLog(t, `${by.name} 從 ${was} 手上攔截了${IT_KIND[L.kind]}`);
  } else if (p.a === "H" && itOk(t, p.tgt) && !itColdEye(t, p.tgt)) {
    const th = t.seats[p.tgt], cards = shuffle(itHideBlack(t, p.tgt)).slice(0, 2);
    by.note = { k: "search", tgt: th.name, cards };
    tblLog(t, `${by.name} 搜了 ${th.name} 的身`);
  } else if (p.a === "D" && g.step === "turn" && t.turn === p.by && !g.letter) {   // 補給：自己的回合抽 2 張
    itDraw(t, p.by, 2);
    tblLog(t, `${by.name} 補給，抽了 2 張`);
  } else if (p.a === "R" && g.step === "turn" && t.turn === p.by && !g.letter && itOk(t, p.tgt) && !itColdEye(t, p.tgt)) {   // 竊取：從他手上隨機拿 1 張（只有雙方知道是哪張；被竊取的人到下一階段前看得到提示）
    const th = t.seats[p.tgt], pool = itHideBlack(t, p.tgt);
    if (!pool.length) { tblLog(t, `${th.name} 沒有可以拿的手牌，竊取落空`); return; }
    const card = pool[Math.floor(Math.random() * pool.length)];
    th.hand.splice(th.hand.indexOf(card), 1);
    by.hand.push(card);
    by.note = { k: "steal", tgt: th.name, card };
    th.stolen = { by: by.name, card };
    tblLog(t, `${by.name} 從 ${th.name} 手上竊取了一張牌`);
  } else if (p.a === "V" && itOk(t, p.tgt) && !itColdEye(t, p.tgt)) {   // 查驗：被查驗的人能自己決定回答（itCanLie）就等他回答；否則照實回答
    const th = t.seats[p.tgt];
    tblLog(t, `${by.name} 查驗了 ${th.name}`);
    if (itCanLie(t, p.tgt)) {
      g.ask = { by: p.by, tgt: p.tgt, dl: g.deadline, ext: g.ext || null };   // 暫停投遞回合：記下原本的期限與加時，回答後還原
      g.deadline = itDl(g, now, IT_HOLD_MS);
      tblLog(t, `等 ${th.name} 回答查驗`);
    } else by.note = { k: "verify", tgt: th.name, ans: th.role };
  } else if (p.a === "W" && itOk(t, p.tgt)) {   // 洗白：任何階段，可以對任何人情報區裡含黑的情報使用
    const th = t.seats[p.tgt], k = th.intel.indexOf(p.sel);
    if (k < 0) return;
    th.intel.splice(k, 1); g.discard.push(p.sel);
    if (!(by.washedFor || (by.washedFor = [])).includes(p.tgt)) by.washedFor.push(p.tgt);   // 助人者：曾洗白某位玩家的咒函
    tblLog(t, `${by.name} 洗白了 ${th.name} 情報區的一封情報：${itLabel(p.sel)}`);
    if (itSkillReady(t, p.by, "helper")) { itDraw(t, p.by, 1); tblLog(t, `${by.name}【助人者】援手：使用洗白，抽 1 張`); }
  } else if (p.a === "T" && g.letter && g.step === "pass" && g.letter.at === p.by && itOk(t, p.tgt) && p.tgt !== p.by) {   // 轉移：面前的情報交給另一位，對方不能拒收（被阻擋的人不能當對象）
    if (itBlocked(g, p.tgt)) { tblLog(t, `轉移失敗：${t.seats[p.tgt].name} 被阻擋，不能收下`); return; }
    const L = g.letter;
    tblLog(t, `${by.name} 把情報轉移給 ${t.seats[p.tgt].name}，他不能拒收`);
    L.at = p.tgt; L.cause = p.by; if (!L.seen.includes(p.tgt)) L.seen.push(p.tgt);
    itReceive(t, now, true);
  } else if (p.a === "B" && g.letter && g.step === "pass" && itOk(t, p.tgt)) {   // 阻擋：指定一人，本回（到換下一位投遞前）不能收下情報
    if (!itBlocked(g, p.tgt)) g.blocked.push(p.tgt);
    tblLog(t, `${by.name} 阻擋了 ${t.seats[p.tgt].name}：本回他不能收下情報`);
  } else if (p.a === "N" && g.step === "turn" && t.turn === p.by && !g.letter) {   // 無人倖免：從出牌的人開始，照座位順序從牌堆頂各拿一張直接放進情報區，有人勝利就停
    tblLog(t, `${by.name} 發動了無人倖免！`);
    const n = t.seats.length;
    for (let k = 0; k < n; k++) {
      const j = (p.by + k) % n;
      if (!itOk(t, j)) continue;
      const card = itTop(t);
      if (card === undefined) { tblLog(t, "牌堆沒有牌了，無人倖免結束"); break; }
      t.seats[j].intel.push(card);
      tblLog(t, `${t.seats[j].name} 的情報區多了：${itLabel(card)}`);
      if (itCheckIntel(t, j, p.by)) return;   // 有人勝利（或場上只剩一個陣營）：遊戲結束
    }
    if (t.g && !itOk(t, t.turn)) itEndLetter(t, now);   // 發動的人自己被黑函淘汰：直接換下一位
  }
}
// 時間檢查（每個操作進來先跑；客戶端時間到時送 timeout）：識破時間過了就生效；回合／收轉逾時就自動處理。不限時模式沒有任何計時
function itTick(t, now) {
  const g = t.g;
  if (t.game !== "intel" || t.phase !== "playing" || !g || g.untimed) return;
  if (g.prompt) { if (g.prompt.until && now >= g.prompt.until) itPromptDone(t, null, now); return; }   // 等玩家決定（技能）：逾時當作不用
  if (g.step === "pick") { if (now >= g.deadline) itPickDone(t, now); return; }   // 選角逾時：沒選的自動選第一張
  if (g.pend) { if (now >= g.pend.until) itResolve(t, now); return; }
  if (now < g.deadline) return;
  if (g.ask) { itAnswer(t, null, now); return; }   // 查驗逾時：照實回答
  if (g.step === "pass" && g.letter) {
    const L = g.letter, to = itBlocked(g, L.at) ? itFwdTarget(t, L) : -1;   // 被阻擋的持有者不能收：超時改成自動傳走
    if (to >= 0) { tblLog(t, `${t.seats[L.at].name} 超時（被阻擋），自動把情報傳給 ${t.seats[to].name}`); L.at = to; if (!L.seen.includes(to)) L.seen.push(to); g.deadline = itDl(g, now, IT_HOLD_MS); }
    else { tblLog(t, `${t.seats[L.at].name} 超時，自動收下`); itReceive(t, now); }
  }
  else if (g.step === "turn") {
    const s = t.seats[t.turn];
    if (!s.hand.length) { itEndLetter(t, now); return; }
    const k = Math.floor(Math.random() * s.hand.length), kind = itKindOf(s.hand[k]);   // 投遞方式由卡面決定；直達的目標隨機挑一位
    const others = itAlive(t).filter(j => j !== t.turn), to = kind === "direct" ? others[Math.floor(Math.random() * others.length)] : itNextUntouched(t, t.turn, [t.turn]);
    if (to === undefined || to < 0) { itEndLetter(t, now); return; }
    const card = s.hand.splice(k, 1)[0];
    g.letter = { card, orig: card, from: t.turn, cause: t.turn, at: to, seen: [t.turn, to], kind, icpt: null }; g.step = "pass"; g.deadline = itDl(g, now, IT_HOLD_MS); itClearStolen(t);
    tblLog(t, `${s.name} 超時，自動把一封${IT_KIND[kind]}交給 ${t.seats[to].name}`);
  }
}
// 不限時模式：識破時間不倒數，要所有活人（出牌的人自動算）按「準備繼續」才生效；有人出識破就重新計
function itOkCheck(t, now) {
  const g = t.g, p = g.pend;
  if (!p || !g.untimed) return;
  if (itAlive(t).every(i => i === p.by || p.ok.includes(i))) itResolve(t, now);
}
// 查驗：被查驗的人能不能自己決定回答（謊報／不透露）。目前還沒有身分牌，一律照實回答；之後「可以謊報查驗」的身分牌在這裡回 true
function itCanLie(t, i) { return false; }
const IT_ANS = ["sand", "water", "mage", "hide"];   // 回答：沙都／水都／咒術師／不透露
// 被查驗的人回答（ans＝null：照實回答，逾時或離開時用）
function itAnswer(t, ans, now) {
  const g = t.g, q = g.ask, th = t.seats[q.tgt];
  g.ask = null;
  t.seats[q.by].note = { k: "verify", tgt: th.name, ans: ans || th.role };
  tblLog(t, ans ? `${th.name} 回答了 ${t.seats[q.by].name} 的查驗` : `${th.name} 沒有回答，照實告知查驗結果`);
  g.ext = q.ext; g.deadline = g.untimed ? 0 : Math.max(q.dl, now + 5000);   // 回到投遞回合：還原原本的期限（至少留 5 秒）與加時
  itNoHand(t, now);
}
// 加時：目前這段倒數的加時紀錄（識破時間記在 pend 上、其他記在 g.ext）；make＝沒有就建立
function itExtOf(g, make) {
  const o = g.pend || g;
  if (!o.ext && make) o.ext = { by: [], skip: [] };
  return o.ext || null;
}
function itExtend(t, i, now) {
  const g = t.g, s = t.seats[i];
  if (g.untimed || (s.extLeft ?? 0) <= 0 || (g.step !== "turn" && g.step !== "pass")) return;
  const e = itExtOf(g, true);
  if (e.by.includes(i) || e.by.length >= IT_EXT_MAX) return;
  e.by.push(i); s.extLeft -= 1;
  const base = g.pend ? IT_PEND_MS : g.ask ? IT_HOLD_MS : g.step === "turn" ? IT_TURN_MS : IT_HOLD_MS, until = now + base * IT_EXT_MUL;
  if (g.pend) { g.pend.until = until; g.deadline = Math.max(g.deadline, until + 5000); } else g.deadline = until;
  tblLog(t, `${s.name} 申請加時（${base * IT_EXT_MUL / 1000} 秒，本局還剩 ${s.extLeft} 次）`);
}
function itSkip(t, i, now) {
  const g = t.g, e = itExtOf(g, false);
  if (g.untimed || !e || !e.by.includes(i) || e.skip.includes(i)) return;
  e.skip.push(i);
  tblLog(t, `${t.seats[i].name} 跳過`);
  if (!e.by.every(j => e.skip.includes(j))) return;   // 所有加時的人都跳過才縮回
  if (g.pend) g.pend.until = Math.min(g.pend.until, now + IT_EXT_SKIP_MS); else g.deadline = Math.min(g.deadline, now + IT_EXT_SKIP_MS);
}
// 識破串：由最底下的行動到最上面（最後出的）
function itChain(p) { const c = []; for (; p; p = p.under) c.unshift({ a: p.a, by: p.by, tgt: p.tgt, col: p.col || null }); return c; }
function itMsg(t, cid, msg, now) {
  const [role, i] = tblFind(t, cid), g = t.g, a = msg.a;
  if (a === "imode") {   // 桌主（第一位入座的人）在開局前選：限時／不限時
    if (t.game !== "intel" || role !== "seat" || i !== 0 || t.phase !== "lobby" || (msg.v !== "timed" && msg.v !== "untimed") || !!t.untimed === (msg.v === "untimed")) return;
    t.untimed = msg.v === "untimed";
    for (const s of t.seats) s.ready = false;
    tblLog(t, `${t.seats[0].name} 把模式改成${t.untimed ? "不限時" : "限時"}`);
    return;
  }
  if (a === "ichars") {   // 桌主在開局前開關「角色卡」模式
    if (t.game !== "intel" || role !== "seat" || i !== 0 || t.phase !== "lobby" || typeof msg.v !== "boolean" || !!t.chars === msg.v) return;
    t.chars = msg.v;
    for (const s of t.seats) s.ready = false;
    tblLog(t, `${t.seats[0].name} ${t.chars ? "開啟" : "關閉"}了角色卡`);
    return;
  }
  if (a === "timeout") { itTick(t, now + 300); return; }
  if (t.game !== "intel" || role !== "seat" || t.phase !== "playing" || !g) return;
  if (!itOk(t, i) && !(a === "iprompt" && g.prompt && g.prompt.seat === i && !t.seats[i].left)) return;   // 出局的人只能回答自己的技能選擇（遺言、殉道）
  const s = t.seats[i], L = g.letter;
  if (a === "ipick") {   // 選角：c＝兩張候選之一
    if (g.step !== "pick" || s.char || !s.choices || !s.choices.includes(msg.c)) return;
    s.char = msg.c; itPickCheck(t, now); return;
  }
  if (g.step === "pick") return;   // 選角階段只能選角
  if (a === "iprompt") { if (g.prompt && g.prompt.seat === i) itPromptDone(t, msg.no ? null : msg, now); return; }   // 回答技能的選擇（no：不用）
  if (g.prompt) return;            // 等玩家決定：其他動作都暫停
  if (a === "iskill") { itSkill(t, i, msg, now); return; }   // 角色技能（k＝技能編號）
  if (a === "iext") { itExtend(t, i, now); return; }   // 加時（限時模式）
  if (a === "iskip") { itSkip(t, i, now); return; }    // 加時的人放棄行動：所有加時的人都跳過就縮回 3 秒
  if (a === "ians") { if (g.ask && g.ask.tgt === i && IT_ANS.includes(msg.v)) itAnswer(t, msg.v, now); return; }   // 回答查驗（只有能謊報的人會被問）
  if (g.ask) return;   // 等查驗回答：其他動作都暫停
  if (a === "iok") {   // 不限時：按「準備繼續」（識破時間內沒有要識破；或收下情報後的確認）
    if (g.pend) { if (!g.untimed || g.pend.by === i || g.pend.ok.includes(i)) return; g.pend.ok.push(i); itOkCheck(t, now); return; }
    if (g.arrive && g.untimed && g.letter) { const ar = g.arrive; if (g.letter.at === i || ar.ok.includes(i)) return; ar.ok.push(i); itArriveCheck(t, now); return; }
    if (g.step === "ack" && g.ack && g.untimed) { if (g.ack.by === i || g.ack.ok.includes(i)) return; g.ack.ok.push(i); itAckCheck(t, now); return; }
  } else if (a === "isend") {   // 投遞：idx＝手牌；投遞方式由卡面決定（密函／公開情報照座位順序交給下一位；直達情報要帶 to，對方可以不收、退回給發信者）
    if (g.pend || g.step !== "turn" || i !== t.turn || !Number.isInteger(msg.idx) || msg.idx < 0 || msg.idx >= s.hand.length) return;
    const intent = msg.as === "direct" && itSkillReady(t, i, "sniper") && !s.onceUsed && itHasK(s.hand[msg.idx]);   // 狙擊手「殺意」（一局一次）：一張咒函當作直達送出
    const kind = intent ? "direct" : itKindOf(s.hand[msg.idx]);
    const to = kind === "direct" ? msg.to : itNextUntouched(t, i, [i]);
    if (!itOk(t, to) || to === i) return;
    if (intent) { s.onceUsed = true; tblLog(t, `${s.name}【狙擊手】殺意：把一張咒函當作直達送出`); }
    const card = s.hand.splice(msg.idx, 1)[0];
    g.letter = { card, orig: card, from: i, cause: i, at: to, seen: [i, to], kind, icpt: null }; g.step = "pass"; g.deadline = itDl(g, now, IT_HOLD_MS); itArrive(g); itClearStolen(t);
    tblLog(t, kind === "pub" ? `${s.name} 公開了一則情報（${itLabel(card)}），交給 ${t.seats[to].name}` : kind === "direct" ? `${s.name} 把一封直達情報交給 ${t.seats[to].name}` : `${s.name} 把一封密函交給 ${t.seats[to].name}`);
  } else if (a === "itake") {   // 收下
    if (g.pend || g.arrive || g.step !== "pass" || !L || L.at !== i || !itCanTake(t, L, i)) return;
    itReceive(t, now, true);
  } else if (a === "ifwd") {   // 轉手：只能轉給座位順序的下一個沒碰過的人（直達情報：被攔截的人退回給發信者）
    if (g.pend || g.arrive || g.step !== "pass" || !L || L.at !== i) return;
    const to = itFwdTarget(t, L);
    if (to < 0) return;
    L.at = to; if (!L.seen.includes(to)) L.seen.push(to); g.deadline = itDl(g, now, IT_HOLD_MS); itArrive(g);
    tblLog(t, L.kind === "direct" ? `${s.name} 不收，把直達情報退回給 ${t.seats[to].name}` : `${s.name} 把${IT_KIND[L.kind]}轉給 ${t.seats[to].name}`);
  } else if (a === "iact") {   // 使用行動牌：idx＝手牌；搜身帶 tgt、調包帶 sel（換進去的手牌 idx）、洗白帶 sel（情報區 idx）
    if (!Number.isInteger(msg.idx) || msg.idx < 0 || msg.idx >= s.hand.length) return;
    const card = s.hand[msg.idx];
    const asF = (msg.as === "F" && itSkillReady(t, i, "killer") && itKindOf(card) === "seal") || (msg.as === "F!" && !s.onceUsed && (itSkillReady(t, i, "killer") || (itSkillReady(t, i, "harmonizer") && itKindOf(card) === "direct")));   // 殺手：標記目標（密函）／死亡預告（任一張，一局一次，不能被識破）；調和者「調和」（直達牌，一局一次，不能被識破）
    const act = asF ? "F" : msg.as === "S" && itSkillReady(t, i, "doubleagent") && itCols(card).length === 2 ? "S" : itAct(card);   // 雙面間諜「偷天換日」：雙色牌可當作調包使用（是行動牌，可被識破）
    if (g.pend) {   // 識破時間內只能出識破（不能識破自己出的那張）；識破本身也能被識破，每次重新計時
      if (act !== "C" || g.pend.by === i) return;
      s.hand.splice(msg.idx, 1); g.discard.push(card);
      tblLog(t, `${s.name} 識破了 ${t.seats[g.pend.by].name} 的${IT_ACT[g.pend.a]}！`);
      g.pend = { a: "C", by: i, tgt: -1, sel: null, until: now + IT_PEND_MS, under: g.pend, ok: [] };
      if (!g.untimed) g.deadline = Math.max(g.deadline, now + IT_PEND_MS + 5000);
      itOkCheck(t, now);
      return;
    }
    const pass = g.step === "pass" && L, mine = g.step === "turn" && i === t.turn;
    let tgt = -1, sel = null;
    if (act === "P" || act === "S") { if (!pass || L.at !== i || L.kind === "pub" || L.open) return; }   // 截閱、調包：蓋著的密函（非公開、沒被調包過）在自己手上時
    if (act === "S") { const k = msg.sel; if (!Number.isInteger(k) || k < 0 || k >= s.hand.length || k === msg.idx) return; sel = s.hand[k]; }
    const harm = itSkillReady(t, i, "harmonizer");   // 調和者「平等」：可以在他人的回合使用鎖定（投遞前或傳遞中）
    if (act === "F") { if ((i !== t.turn && !harm) || g.ask || !((g.step === "turn" && !L && (i === t.turn || harm)) || pass) || !itOk(t, msg.tgt) || msg.tgt === i || itLocked(g, msg.tgt)) return; tgt = msg.tgt; }   // 鎖定：輪到的人（或平等的調和者），投遞前或傳遞中，指定另一位玩家
    if (act === "X" && !pass) return;                   // 焚信：情報傳遞中
    if (act === "I" && (!pass || L.at === i || L.from === i)) return;   // 攔截：別人拿著情報時（不能攔自己發出去的）
    if (act === "H" || act === "V") { if (!mine || !itOk(t, msg.tgt) || msg.tgt === i || itColdEye(t, msg.tgt)) return; tgt = msg.tgt; }   // 搜身、查驗：自己的回合（局外人「冷眼旁觀」不能被指定）
    if (act === "W") {   // 洗白：任何階段，對任何活人情報區裡含黑的情報（tgt＝座位、sel＝他情報區的 idx）
      const th = t.seats[msg.tgt], k = msg.sel;
      if (!itOk(t, msg.tgt) || !Number.isInteger(k) || k < 0 || k >= th.intel.length || !itCols(th.intel[k]).includes("K")) return;
      tgt = msg.tgt; sel = th.intel[k];
    }
    if (act === "T") { if (!pass || L.at !== i || itLocked(g, i) || !itOk(t, msg.tgt) || msg.tgt === i || itBlocked(g, msg.tgt)) return; tgt = msg.tgt; }   // 轉移：情報在自己面前時，交給另一位（被阻擋的人不行）
    if (act === "B") { if (!pass || !itOk(t, msg.tgt) || itBlocked(g, msg.tgt)) return; tgt = msg.tgt; }   // 阻擋：情報傳遞中（自己或別人的），指定一人
    if (act === "N" && (!mine || L)) return;   // 無人倖免：自己的回合、發送情報之前
    if (act === "D" && (!mine || L)) return;   // 補給：自己的回合、發送情報之前
    if (act === "R") { if (!mine || L || !itOk(t, msg.tgt) || msg.tgt === i || itColdEye(t, msg.tgt)) return; tgt = msg.tgt; }   // 竊取：自己的回合，指定另一位玩家（局外人「冷眼旁觀」不能被指定）
    const col = act === "P" && ["Y", "B", "K"].includes(msg.col) ? msg.col : null;   // 截閱：可以宣告一個顏色（宣告就公開）
    if (act === "C") return;   // 識破只能在別人的行動生效前出
    if (asF && msg.as === "F!") {   // 死亡預告：不能被識破，直接生效
      s.hand.splice(msg.idx, 1); g.discard.push(card); s.onceUsed = true;
      tblLog(t, s.char === "harmonizer" ? `${s.name}【調和者】調和：把一張直達當作鎖定使用（對 ${t.seats[tgt].name}，不能被識破）` : `${s.name}【殺手】死亡預告：把一張牌當作鎖定使用（對 ${t.seats[tgt].name}，不能被識破）`);
      itLockApply(t, i, tgt, now);
      itResolveEnd(t, now, i);
      return;
    }
    s.hand.splice(msg.idx, 1); g.discard.push(card);
    g.pend = { a: act, by: i, tgt, sel, until: now + IT_PEND_MS, under: null, ok: [] };
    if (g.arrive) g.arrive.ok = [];   // 有人出牌：到達確認重來
    if (g.ack) g.ack.ok = [];         // 收下確認中出牌：確認重來
    if (col) g.pend.col = col;
    const on = act === "F" || act === "H" || act === "V" || act === "R" || act === "W" || act === "T" || act === "B" ? `（對 ${t.seats[tgt].name}）` : act === "I" ? `（對 ${t.seats[L.at].name}）` : col ? `（宣告${IT_CNAME[col]}色）` : "";
    tblLog(t, `${s.name}${asF ? "【殺手】標記目標：把密函當作鎖定" : " 使用了" + IT_ACT[act]}${on}`);
    itOkCheck(t, now);   // 不限時：只剩出牌的人自己活著的極端情況，直接生效
  }
}
// 遊戲進行中有人離開：翻開身分、手牌丟棄，遊戲繼續；場上只剩一個陣營時結束（無 XP）
function itLeave(t, i, now) {
  const g = t.g, s = t.seats[i];
  if (g.prompt && g.prompt.seat === i) { itPromptDone(t, null, now); if (!t.g) return; }   // 他正在做技能選擇：當作不用，先讓流程走完
  g.discard.push(...s.hand); s.hand = []; s.left = true; s.cid = null;
  tblLog(t, `${s.name} 離開了（身分：${IT_ROLE[s.role]}）`);
  g.pend = null;   // 進行中的行動作廢（牌已經丟了）
  if (g.ask && g.ask.tgt === i && g.ask.by !== i && itOk(t, g.ask.by)) itAnswer(t, null, now);   // 被查驗的人離開：照實告知
  else if (g.ask) g.ask = null;
  let advance = g.step === "turn" && t.turn === i;
  if (g.letter && g.letter.at === i) { g.discard.push(g.letter.card); g.letter = null; g.arrive = null; advance = true; tblLog(t, "他手上的密函作廢"); }
  if (itCheckFaction(t, true)) return;
  if (g.step === "pick") { itPickCheck(t, now); return; }   // 選角中有人離開：剩下的人選完就開始
  if (g.chars && itCharCheck(t, i)) return;
  if (g.step === "ack") { itAckCheck(t, now); return; }
  if (g.arrive) itArriveCheck(t, now);   // 不限時：到達確認中有人離開，剩下的人按完就讓持有者決定   // 不限時：有人離開，剩下的人都按了就繼續
  if (advance) itEndLetter(t, now);
}
// ---- UNO（第六桌 t6；2026-11-08，使用者要求，名稱沿用 UNO（商標風險由使用者決定）；牌面是原創繪製）：2～6 人、標準 108 張、手牌剩 1 張要喊 UNO ----
// 與 tools/dev_server.py 的 un_* 同一套（規則說明見那邊）：傳統 classic／無限制 wild（+2／+4 可無限累積傳遞、跳過可傳遞、沒牌可出時抽牌不限次數）。
// 牌的編碼：顏色字母 RYGB＋點數 0～9／s（跳過）／r（反轉）／d（+2），例如 R5、Gs；W＝變色牌、F＝變色 +4。
const UN_COLORS = "RYGB";
const UN_TURN_MS = 30000;
const UN_XP = 5;   // 輸贏一樣（使用者定）：每位入座者 +5
const UN_MODES = ["classic", "wild"];
function unDeck() {
  const d = [];
  for (const c of UN_COLORS) { d.push(c + "0"); for (const v of "123456789srd") d.push(c + v, c + v); }
  return d.concat(Array(4).fill("W"), Array(4).fill("F"));
}
const unCname = c => ({ R: "紅", Y: "黃", G: "綠", B: "藍" }[c] || "");
const unLabel = card => (card === "W" ? "變色牌" : card === "F" ? "變色 +4" : unCname(card[0]) + ({ s: "跳過", r: "反轉", d: "+2" }[card.slice(1)] || card.slice(1)));
const unIsPlus = card => card === "F" || (card !== "W" && card.slice(1) === "d");
const unIsSkip = card => card !== "W" && card !== "F" && card.slice(1) === "s";
// 目前情境下這張牌能不能出（含無限制玩法的累積加牌／跳過傳遞）
function unPlayable(g, hand, card) {
  if (g.pending > 0) return unIsPlus(card);   // 無限制：只能接著出 + 牌（不看顏色）傳下去
  if (g.skip) return unIsSkip(card);          // 無限制：被跳過時只能出跳過牌（不看顏色）傳下去
  if (card === "W") return true;
  if (card === "F") return g.mode === "wild" || !hand.some(c => c !== "W" && c !== "F" && c[0] === g.color);   // 傳統：+4 只能在手上沒有「目前顏色」的牌時出
  return card[0] === g.color || card.slice(1) === g.topval;
}
const unActive = t => t.seats.map((s, i) => (s.left ? -1 : i)).filter(i => i >= 0);
function unNext(t, i, steps = 1) {
  const n = t.seats.length; let j = i, moved = 0;
  while (moved < steps) { j = (j + t.g.dir + n) % n; if (!t.seats[j].left) moved++; }
  return j;
}
function unSetTurn(t, i, now) { t.turn = i; t.g.drawn = false; t.g.deadline = now + UN_TURN_MS; }
function unDrawCards(t, i, n) {
  const g = t.g, hand = t.seats[i].hand;
  for (let k = 0; k < n; k++) {
    if (!g.deck.length) {   // 牌堆空了：把棄牌堆（留最上面那張）洗回去
      const top = g.discard.pop();
      g.deck = shuffle(g.discard); g.discard = [top];
    }
    if (!g.deck.length) break;
    hand.push(g.deck.pop());
  }
}
const unHasPlayable = (t, i) => t.seats[i].hand.some(c => unPlayable(t.g, t.seats[i].hand, c));
function unStart(t) {
  const now = Date.now(), deck = shuffle(unDeck()), n = t.seats.length;
  for (const s of t.seats) { s.hand = deck.splice(deck.length - 7, 7); s.out = false; s.ready = false; s.left = false; s.said = false; }
  while (!("RYGB".includes(deck[deck.length - 1][0]) && "0123456789".includes(deck[deck.length - 1].slice(1)) && deck[deck.length - 1] !== "W" && deck[deck.length - 1] !== "F")) shuffle(deck);   // 起始牌一律是數字牌
  const top = deck.pop(), mode = UN_MODES.includes(t.mode) ? t.mode : "classic";
  t.g = { deck, discard: [top], color: top[0], topval: top.slice(1), dir: 1, drawn: false, pend: -1, deadline: 0, mode, pending: 0, skip: false };   // pending：無限制玩法累積的加牌張數；skip：輪到的人正被跳過、可以傳遞
  t.result = null; t.phase = "playing";
  unSetTurn(t, Math.floor(Math.random() * n), now);
  tblLog(t, `牌局開始（${mode === "wild" ? "無限制玩法" : "傳統玩法"}）！每人 7 張，起始牌 ${unLabel(top)}，由 ${t.seats[t.turn].name} 先出`);
}
function unFinish(t, winner, xp) {
  const name = t.seats[winner].name, stay = t.seats.filter(s => !s.left), win = t.seats[winner], wild = !!(t.g && t.g.mode === "wild");
  const gs = xp ? stay.map(s => gsMk(s === win ? { w: 1, ...(wild ? { ww: 1 } : {}) } : {})) : null;   // ww＝無限制玩法獲勝；有人中途離開（xp＝false）的局不記
  t.result = { winner, name, text: `${name} 出完手牌，獲勝！`, rid: Math.floor(Math.random() * 4294967296), xp: stay.map(() => (xp ? UN_XP : 0)), gs };
  tblLog(t, t.result.text);
  t.seats = stay;
  tblResetSeats(t);
  t.g = null;
}
// 只剩 1 位玩家：那位獲勝（其他人都離開了；無 XP，擋「開了就等別人離開」的刷分）；一個人都不剩就直接清桌
function unCheckLast(t) {
  const act = unActive(t);
  if (t.phase !== "playing" || act.length > 1) return false;
  if (act.length) unFinish(t, act[0], false);
  else { t.seats = []; tblResetSeats(t); t.g = null; }
  return true;
}
// 輪到 v 面對累積加牌／跳過：v 手上沒有能接的牌就直接吃下、換下一位（不用等他按）；有就把決定權交給 v
function unPassOn(t, v, now) {
  const g = t.g, hand = t.seats[v].hand;
  if (g.pending > 0) {
    if (hand.some(unIsPlus)) { unSetTurn(t, v, now); return; }
    const n = g.pending;
    unDrawCards(t, v, n); g.pending = 0;
    tblLog(t, `${t.seats[v].name} 抽 ${n} 張`);
    unSetTurn(t, unNext(t, v), now);
  } else if (g.skip) {
    if (hand.some(unIsSkip)) { unSetTurn(t, v, now); return; }
    g.skip = false;
    tblLog(t, `${t.seats[v].name} 被跳過`);
    unSetTurn(t, unNext(t, v), now);
  } else unSetTurn(t, v, now);
}
function unPlay(t, cid, idx, color, now, say = false) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "uno" || role !== "seat" || t.phase !== "playing" || !g || i !== t.turn) return;
  const s = t.seats[i];
  if (!Number.isInteger(idx) || idx < 0 || idx >= s.hand.length) return;
  if (g.drawn && idx !== s.hand.length - 1) return;   // 傳統：剛抽的牌只能出那一張（或放棄）
  const card = s.hand[idx];
  if (!unPlayable(g, s.hand, card)) return;
  if ((card === "W" || card === "F") && !(typeof color === "string" && color.length === 1 && UN_COLORS.includes(color))) return;   // 變色牌要指定四色之一
  const wild = g.mode === "wild";
  s.hand.splice(idx, 1);
  g.pend = -1;   // 輪到下一個人動作了：上一位忘記喊 UNO 的抓不到了
  g.discard.push(card);
  if (card === "W" || card === "F") { g.color = color; g.topval = card; tblLog(t, `${s.name} 出了 ${unLabel(card)}，選了${unCname(color)}色`); }
  else { g.color = card[0]; g.topval = card.slice(1); tblLog(t, `${s.name} 出了 ${unLabel(card)}`); }
  if (!s.hand.length) { unFinish(t, i, true); return; }   // 出完了：獲勝
  if (s.hand.length === 1) { if (s.said || say) { s.said = false; if (say) tblLog(t, `${s.name} 喊了 UNO！`); } else g.pend = i; }   // say＝「出牌並喊 UNO」   // 還沒喊 UNO：下一個人動作前，任何人可以抓
  g.skip = false;
  if (unIsSkip(card)) {   // 跳過
    const v = unNext(t, i);
    if (wild) { g.skip = true; unPassOn(t, v, now); }
    else { tblLog(t, `${t.seats[v].name} 被跳過`); unSetTurn(t, unNext(t, i, 2), now); }
  } else if (card !== "W" && card !== "F" && card.slice(1) === "r") {   // 反轉（兩人時也是換對方出牌，使用者定）
    g.dir = -g.dir; tblLog(t, "方向反轉");
    unSetTurn(t, unNext(t, i), now);
  } else if (unIsPlus(card)) {   // +2／+4
    const n = card === "F" ? 4 : 2, v = unNext(t, i);
    if (wild) { g.pending += n; tblLog(t, `累積 ${g.pending} 張`); unPassOn(t, v, now); }   // 累積：傳給下一位，他有 + 牌就可以接著傳
    else { unDrawCards(t, v, n); tblLog(t, `${t.seats[v].name} 抽 ${n} 張`); unSetTurn(t, unNext(t, i, 2), now); }
  } else unSetTurn(t, unNext(t, i), now);
}
function unDraw(t, cid, now) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "uno" || role !== "seat" || t.phase !== "playing" || !g || i !== t.turn) return;
  const s = t.seats[i], wild = g.mode === "wild";
  if (wild && g.pending > 0) {   // 無限制：吃下累積的加牌，被跳過這一回合
    const n = g.pending;
    g.pend = -1; unDrawCards(t, i, n); g.pending = 0;
    if (s.hand.length > 2) s.said = false;
    tblLog(t, `${s.name} 抽 ${n} 張`);
    unSetTurn(t, unNext(t, i), now);
    return;
  }
  if (wild && g.skip) return;   // 被跳過要用 pass 放棄，不能抽牌
  if (wild) {   // 無限制：手上沒有能出的牌時可以一直抽（有能出的牌就不能抽）
    if (unHasPlayable(t, i)) return;
    g.pend = -1; unDrawCards(t, i, 1);
    if (s.hand.length > 2) s.said = false;
    tblLog(t, `${s.name} 抽了一張牌`);
    return;
  }
  if (g.drawn) return;
  g.pend = -1; unDrawCards(t, i, 1);
  if (s.hand.length > 2) s.said = false;
  const card = s.hand.length ? s.hand[s.hand.length - 1] : null;
  if (card && unPlayable(g, s.hand, card)) { g.drawn = true; tblLog(t, `${s.name} 抽了一張牌`); }   // 抽到的牌能出：可以出、也可以放棄（pass）
  else { tblLog(t, `${s.name} 抽了一張牌，沒有可以出的牌`); unSetTurn(t, unNext(t, i), now); }
}
function unPass(t, cid, now) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "uno" || role !== "seat" || t.phase !== "playing" || !g || i !== t.turn) return;
  const s = t.seats[i];
  if (g.mode === "wild" && g.skip) { g.pend = -1; g.skip = false; tblLog(t, `${s.name} 被跳過`); unSetTurn(t, unNext(t, i), now); return; }   // 無限制：接受被跳過
  if (g.mode === "wild" && g.pending === 0 && !g.drawn && !unHasPlayable(t, i) && !g.deck.length && g.discard.length <= 1) {   // 牌抽光了、也沒牌可出：只能放棄
    g.pend = -1; tblLog(t, `${s.name} 沒有牌可出也沒牌可抽，放棄`); unSetTurn(t, unNext(t, i), now); return;
  }
  if (!g.drawn) return;
  g.pend = -1; tblLog(t, `${s.name} 放棄出牌`); unSetTurn(t, unNext(t, i), now);
}
// 喊 UNO：剛出到只剩 1 張時（pend）補喊；或手上只剩 1～2 張時先喊好（出到 1 張就不會被抓）
function unSay(t, cid) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "uno" || role !== "seat" || t.phase !== "playing" || !g) return;
  const s = t.seats[i];
  if (g.pend === i) { g.pend = -1; tblLog(t, `${s.name} 喊了 UNO！`); }
  else if (s.hand.length <= 2) { s.said = true; tblLog(t, `${s.name} 喊了 UNO！`); }
}
function unCatch(t, cid) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "uno" || role !== "seat" || t.phase !== "playing" || !g || g.pend < 0 || g.pend === i) return;
  const v = g.pend;
  g.pend = -1; unDrawCards(t, v, 2);
  tblLog(t, `${t.seats[i].name} 抓到 ${t.seats[v].name} 沒喊 UNO，罰抽 2 張`);
}
// 回合限時到了（客戶端送 timeout，伺服器核對時鐘）：有累積加牌就吃下、被跳過就放棄、否則抽 1 張並跳過（剛抽過就直接跳過）
function unTimeout(t, now) {
  const g = t.g;
  if (t.game !== "uno" || t.phase !== "playing" || !g || now < g.deadline - 300) return;
  const i = t.turn, s = t.seats[i];
  g.pend = -1;
  if (g.pending > 0) { const n = g.pending; unDrawCards(t, i, n); g.pending = 0; tblLog(t, `${s.name} 超時，吃下 ${n} 張`); }
  else if (g.skip) { g.skip = false; tblLog(t, `${s.name} 超時，被跳過`); }
  else { if (!g.drawn) unDrawCards(t, i, 1); tblLog(t, `${s.name} 超時，自動${g.drawn ? "" : "抽牌並"}跳過`); }
  unSetTurn(t, unNext(t, i), now);
}
// 遊戲進行中有人離開：手牌收回牌堆，遊戲繼續；只剩 1 人時那人獲勝（無 XP）
function unLeave(t, i, now) {
  const g = t.g, s = t.seats[i];
  g.deck = shuffle(g.deck.concat(s.hand));
  s.hand = []; s.left = true; s.cid = null;
  tblLog(t, `${s.name} 離開了，手牌收回牌堆`);
  if (g.pend === i) g.pend = -1;
  if (unCheckLast(t)) return;
  if (i === t.turn) { g.pending = 0; g.skip = false; unSetTurn(t, unNext(t, i), now); }   // 正在被加牌／被跳過的人離開：累積的懲罰作廢
}
// 桌主（第一位入座者）在開局前選玩法；換玩法會讓大家的「準備」重來
function unSetMode(t, cid, mode) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "uno" || role !== "seat" || i !== 0 || t.phase !== "lobby" || !UN_MODES.includes(mode) || (t.mode || "classic") === mode) return;
  t.mode = mode;
  for (const s of t.seats) s.ready = false;
  tblLog(t, `${t.seats[0].name} 把玩法改成${mode === "wild" ? "無限制" : "傳統"}`);
}
// ---- 俄羅斯方塊（第十三桌 t13，2026-11-13，使用者要求）：場地上方 4 台街機共用這一張邏輯桌 ----
// 每個座位綁一台機台（cab 0～3；同一台只能坐一個人）。每台都是單人遊玩：
//   單人模式（solo）：各自獨立的一局，結束分數進排行榜；
//   聯機模式（link）：發起的人（host）開邀請，其他機台「閒置中」的人會看到「要接受聯機邀請嗎？」，最多 4 人；
//     host 選「一般模式」（各自玩到全員出局，依分數排名）或「對戰模式」（消 2／3／4 行送每個對手 1／2／4 行垃圾，使用者定），聯機分數不進排行榜。
// 方塊遊戲本身在客戶端跑（信任客戶端，同打字競賽）：伺服器只給 seed／t0、轉發盤面快照（ttb）與垃圾行（tgb）、收結算分數。
// 與 tools/dev_server.py 的 ar_* 同一套，改規則兩邊一起改。
const AR_CABS = 4;
const CAB_GAMES = { arcade: AR_CABS, planet: 2 };   // 機台類遊戲（多台機台共用一張邏輯桌，座位綁機台 cab）：遊戲 → 機台數
const AR_COUNTDOWN_MS = 3000;        // 聯機開局倒數
const AR_SOLO_COUNTDOWN_MS = 1500;   // 單人開局倒數
const AR_GARBAGE = { 2: 1, 3: 2, 4: 4 };   // 對戰模式：一次消幾行 → 送每個對手幾行垃圾（使用者定；消 1 行本身不送）
// 連擊額外送的垃圾行（2026-11-14 使用者要求）：連擊數 1～2＝0、3～4＝1、5～6＝2、7～8＝3、9～11＝4、12 以上＝5；與 main.js 的 arComboBonus 同一張表
const arComboBonus = c => (c >= 12 ? 5 : c >= 9 ? 4 : c >= 7 ? 3 : c >= 5 ? 2 : c >= 3 ? 1 : 0);
const AR_XP = 4, AR_XP_MIN = 10;     // 一局消了至少 AR_XP_MIN 行的人 +AR_XP（助手先訂的數值）
const AR_SCORE_MAX = 99999999;
const AR_MSGS = new Set(["solo", "link", "lmode", "ljoin", "lno", "lquit", "lstart", "over"]);
const arInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
function arSeat(t, cab) { const i = t.seats.findIndex(s => s.cab === cab); return [i, i >= 0 ? t.seats[i] : null]; }
// 走到第 cab 台：那台空著且想入座就坐那台，否則觀戰；已經在這桌觀戰的人也可以藉此坐上空機台
function arJoin(t, cid, name, want, uid, cab, rk) {
  const [role, i] = tblFind(t, cid);
  if (role === "seat") return;
  const free = arInt(cab, 0, CAB_GAMES[t.game] - 1) && !arSeat(t, cab)[1];
  if (want !== "spec" && free) {
    if (role === "spec") t.specs.splice(i, 1);
    t.seats.push({ cid, name, uid: uid || null, rk: rk || null, ready: false, hand: [], out: false, cab, st: "idle", sc: 0, ln: 0, dead: false, last: null });
    tblLog(t, `${name} 坐上了 ${cab + 1} 號機`);
  } else if (!role) { t.specs.push({ cid, name, uid: uid || null }); tblLog(t, `${name} 來觀戰`); }
}
const arPlaying = (t, s) => s.st === "solo" || (s.st === "link" && !!t.g && t.g.phase === "playing");
function arLinkCancel(t, why) {
  for (const s of t.seats) if (s.st === "link") s.st = "idle";
  t.g = null; tblLog(t, why);
}
// 聯機進行中：還在場上的成員全部出局（或都離開了）就結算
// 對戰模式（2026-11-16 使用者要求）：每人 5 條命（客戶端算，頂到就扣一命、清空盤面），其中一人 5 條命用完（收到 over）就直接結束（force）；只剩 1 人（其他人都離開）也結束。
// 排名：還活著的在前（依分數），出局的在後
function arCheckEnd(t, force) {
  const g = t.g;
  if (!g || g.phase !== "playing") return;
  const mem = g.mem.map(c => arSeat(t, c)[1]), battle = g.mode === "battle";
  if (!(force || (battle && g.mem.length <= 1)) && mem.some(s => s && !s.dead)) return;
  const rows = [...mem.filter(Boolean).map(s => ({ name: s.name, uid: s.uid || null, score: s.sc, lines: s.ln, left: false, cab: s.cab, dead: battle && !!s.dead })), ...g.gone.map(x => ({ ...x, left: true }))];
  rows.sort((a, b) => (battle ? (a.dead ? 1 : 0) - (b.dead ? 1 : 0) : 0) || b.score - a.score);
  const xp = t.seats.map(s => (g.mem.includes(s.cab) && s.ln >= AR_XP_MIN ? AR_XP : 0));
  const top = rows[0], mode = g.mode === "battle" ? "對戰" : "一般";
  const deadNames = rows.filter(r => r.dead).map(r => r.name).join("、");
  const text = top ? `聯機（${mode}模式）結束！${deadNames ? `${deadNames} 的命用完了，` : ""}第一名 ${top.name}，${top.score} 分` : "聯機結束";
  const gs = t.seats.map(s => (g.mem.includes(s.cab) ? gsMk(top && !top.left && top.cab === s.cab && rows.length >= 2 ? { lw: 1 } : {}, { lines: s.ln }) : null));   // lw＝聯機獲勝（第一名且至少 2 人）、lines＝單局消行（取最大）；依 t.seats 順序（同 xp）
  t.result = { link: true, mode: g.mode, text, rid: Math.floor(Math.random() * 4294967296), ranking: rows, xp, cabs: [...g.mem], gs };
  for (const s of t.seats) if (s.st === "link") { s.st = "idle"; s.dead = false; }
  t.g = null; tblLog(t, text);
}
function arSoloOver(t, i) {
  const s = t.seats[i];
  s.st = "idle"; s.last = { sc: s.sc, ln: s.ln };
  const text = `${s.name}（${s.cab + 1} 號機）單人模式結束：${s.sc} 分、${s.ln} 行`;
  t.result = { solo: true, cab: s.cab, text, rid: Math.floor(Math.random() * 4294967296), xp: t.seats.map((_, k) => (k === i && s.ln >= AR_XP_MIN ? AR_XP : 0)),
    ranking: [{ name: s.name, uid: s.uid || null, score: s.sc, lines: s.ln, left: false }],   // 排行榜由 tableBoard 記（只記單人模式，使用者定）
    gs: t.seats.map((_, k) => (k === i ? gsMk({}, { best: s.sc, lines: s.ln }) : null)) };   // best＝單人最高分、lines＝單局消行（都取最大）
  tblLog(t, text);
}
// 離開機台（Esc、換地形、斷線）：單人局直接作廢（不進排行榜）；聯機中照離開時的分數排名、不中斷其他人
function arLeave(t, i) {
  const s = t.seats.splice(i, 1)[0], g = t.g;
  if (s.st === "link" && g) {
    if (g.phase === "invite") {
      if (g.host === s.cab) arLinkCancel(t, `${s.name} 離開了，聯機邀請取消`);
      else { g.mem.splice(g.mem.indexOf(s.cab), 1); tblLog(t, `${s.name} 離開了聯機`); }
    } else {
      g.mem.splice(g.mem.indexOf(s.cab), 1);
      g.gone.push({ name: s.name, uid: s.uid || null, score: s.sc, lines: s.ln, cab: s.cab });
      tblLog(t, `${s.name} 離開了聯機（${s.sc} 分）`);
      arCheckEnd(t);
    }
  } else {
    if (g && g.no.includes(s.cab)) g.no.splice(g.no.indexOf(s.cab), 1);
    tblLog(t, `${s.name} 離開了 ${s.cab + 1} 號機`);
  }
}
// 回 [畫面有變要通知, 額外要送的訊息 [[cid, msg]…]]
function arMsg(t, cid, msg, now) {
  const [role, i] = tblFind(t, cid), a = msg.a;
  if (t.game !== "arcade" || role !== "seat") return [false, []];
  const s = t.seats[i], g = t.g;
  if (a === "solo") {
    if (s.st !== "idle") return [false, []];
    Object.assign(s, { st: "solo", sc: 0, ln: 0, dead: false, seed: Math.floor(Math.random() * 2147483648), t0: now + AR_SOLO_COUNTDOWN_MS });
    if (g && g.no.includes(s.cab)) g.no.splice(g.no.indexOf(s.cab), 1);
    tblLog(t, `${s.name} 開始了單人模式`);
    return [true, []];
  }
  if (a === "link") {   // 發起聯機邀請（同時只能有一場聯機）
    if (s.st !== "idle" || g) return [false, []];
    t.g = { host: s.cab, mode: "normal", phase: "invite", mem: [s.cab], no: [], gone: [] };
    s.st = "link"; tblLog(t, `${s.name} 發起了聯機邀請`);
    return [true, []];
  }
  if (a === "lmode") {
    if (g && g.phase === "invite" && g.host === s.cab && (msg.v === "normal" || msg.v === "battle") && g.mode !== msg.v) {
      g.mode = msg.v; tblLog(t, `聯機改成${g.mode === "battle" ? "對戰" : "一般"}模式`);
      return [true, []];
    }
    return [false, []];
  }
  if (a === "ljoin") {
    if (g && g.phase === "invite" && s.st === "idle" && g.mem.length < AR_CABS) {
      g.mem.push(s.cab);
      if (g.no.includes(s.cab)) g.no.splice(g.no.indexOf(s.cab), 1);
      s.st = "link"; tblLog(t, `${s.name} 接受了聯機邀請`);
      return [true, []];
    }
    return [false, []];
  }
  if (a === "lno") {
    if (g && g.phase === "invite" && s.st === "idle" && !g.no.includes(s.cab)) { g.no.push(s.cab); return [true, []]; }
    return [false, []];
  }
  if (a === "lquit") {   // 聯機等待中退出（host 退出＝取消邀請）
    if (g && g.phase === "invite" && s.st === "link") {
      if (g.host === s.cab) arLinkCancel(t, `${s.name} 取消了聯機邀請`);
      else { g.mem.splice(g.mem.indexOf(s.cab), 1); s.st = "idle"; tblLog(t, `${s.name} 退出了聯機`); }
      return [true, []];
    }
    return [false, []];
  }
  if (a === "lstart") {
    if (g && g.phase === "invite" && g.host === s.cab && g.mem.length >= 2) {
      Object.assign(g, { phase: "playing", seed: Math.floor(Math.random() * 2147483648), t0: now + AR_COUNTDOWN_MS, no: [] });
      for (const c of g.mem) Object.assign(arSeat(t, c)[1], { sc: 0, ln: 0, dead: false });
      t.result = null;
      tblLog(t, `聯機開始！${g.mem.length} 人，${g.mode === "battle" ? "對戰" : "一般"}模式`);
      return [true, []];
    }
    return [false, []];
  }
  if (a === "clr") {   // 一次消了 n 行：對戰模式送其他還活著的成員垃圾行
    const n = msg.n;
    if (!(arInt(n, 1, 4) && s.st === "link" && g && g.phase === "playing" && g.mode === "battle" && !s.dead && now >= g.t0)) return [false, []];
    const combo = arInt(msg.combo, 0, 1000) ? msg.combo : 0;   // 舊版客戶端沒帶 combo＝0
    const k = (AR_GARBAGE[n] || 0) + arComboBonus(combo), out = [];
    if (k) for (const c of g.mem) { const m = arSeat(t, c)[1]; if (m && c !== s.cab && !m.dead && m.cid != null) out.push([m.cid, { t: "tgb", n: k, from: s.cab }]); }
    return [false, out];
  }
  if (a === "tb") {   // 盤面快照：轉發給觀戰者與同一場聯機的其他成員（不通知整個畫面）
    const b = msg.b, sc = msg.sc, ln = msg.ln, lv = msg.lv;   // lv＝對戰模式剩幾條命（選用，給對手與觀戰者看）
    if (!(arPlaying(t, s) && !s.dead && typeof b === "string" && b.length === 200 && /^[0-8]+$/.test(b) && arInt(sc, 0, AR_SCORE_MAX) && arInt(ln, 0, 100000) && (lv === undefined || arInt(lv, 0, 9)))) return [false, []];
    s.sc = sc; s.ln = ln;
    const data = { t: "ttb", cab: s.cab, b, sc, ln, ...(lv === undefined ? {} : { lv }) }, out = [[null, data], ...t.specs.filter(m => m.cid != null).map(m => [m.cid, data])];   // 第一筆 null＝給大螢幕（Island.arSend 展開）
    if (s.st === "link") for (const c of g.mem) { const m = arSeat(t, c)[1]; if (m && c !== s.cab && m.cid != null) out.push([m.cid, data]); }
    return [false, out];
  }
  if (a === "over") {   // 這局結束（方塊頂到最上面）：回報最後分數
    const sc = msg.sc, ln = msg.ln;
    if (!(arPlaying(t, s) && !s.dead && arInt(sc, 0, AR_SCORE_MAX) && arInt(ln, 0, 100000))) return [false, []];
    s.sc = sc; s.ln = ln;
    if (s.st === "solo") arSoloOver(t, i);
    else { s.dead = true; tblLog(t, `${s.name} 出局了（${sc} 分）`); arCheckEnd(t, !!g && g.mode === "battle"); }
    return [true, []];
  }
  return [false, []];
}
function arView(t, cid, v) {
  const [role, i] = tblFind(t, cid), g = t.g, me = role === "seat" ? t.seats[i] : null;
  v.phase = me && arPlaying(t, me) ? "playing" : "lobby";
  v.cab = me ? me.cab : -1; v.sn = Date.now();
  t.seats.forEach((s, k) => Object.assign(v.seats[k], { cab: s.cab, st: s.st, sc: s.sc, ln: s.ln, dead: s.dead, last: s.last || null, play: arPlaying(t, s) }));
  if (me && me.st === "solo") v.tt = { seed: me.seed, t0: me.t0 };
  v.link = g ? { host: g.host, mode: g.mode, phase: g.phase, mem: [...g.mem], no: [...g.no], seed: g.seed ?? null, t0: g.t0 ?? null, gone: g.gone.map(x => ({ ...x })) } : null;
  return v;
}
// tblinfo 多帶：每台機台的狀態（島上機台頭上的標籤）、是否有人在等聯機、哪些連線在遊戲中（名牌〔遊戲中〕）
function arInfo(t) {
  const g = t.g, n = CAB_GAMES[t.game], cabs = new Array(n).fill(null);
  for (const s of t.seats) cabs[s.cab] = { n: s.name, st: s.st !== "link" ? s.st : (g && g.phase === "playing" ? "link" : "inv") };
  return { cabs, inv: !!(g && g.phase === "invite" && g.mem.length < n), playing: t.seats.filter(s => arPlaying(t, s)).map(s => s.cid) };
}
// ---- 豆豆迷宮（吃豆迷宮類；第十四桌 t14，2026-11-13，使用者要求）：1～5 人，一人當豆豆、其他人當幽靈 ----
// 1 人＝單人模式：自己當豆豆、對 4 隻電腦幽靈，一關接一關到命用完，分數進排行榜（使用者定）；
// 2～5 人＝對抗：桌主（第一位入座的人）在開局前指定誰當豆豆（預設自己，使用者定），其他人依序當幽靈、空的幽靈由電腦控制；
//   豆子吃光＝豆豆方贏，3 條命用完（或時間到）＝幽靈方贏，不進排行榜。進行中有人離開不中斷：幽靈離開改由電腦控制、豆豆離開＝幽靈方贏。
// 遊戲本身在客戶端跑：豆豆那台是權威（豆子、能量、被抓、電腦幽靈都由它決定），伺服器只轉發豆豆的快照（ms → tms）與
// 幽靈玩家的位置（mp → tmp），並收結算（over）。與 tools/dev_server.py 的 mz_* 同一套，改規則兩邊一起改。
const MZ_GHOSTS = 4;
const MZ_COUNTDOWN_MS = 3000, MZ_SOLO_COUNTDOWN_MS = 1500;
const MZ_VS_MS = 240000;              // 對抗一局的時間上限（豆豆那台到時間就結算幽靈方贏；伺服器多等 20 秒還沒結算就自己結）
const MZ_XP = 4, MZ_XP_MIN = 3000;    // 單人 ≥ MZ_XP_MIN 分、對抗贏的那一方 +MZ_XP（助手先訂的數值）
const MZ_SCORE_MAX = 99999999;
const MZ_MSGS = new Set(["mpac", "over"]);
const mzInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
function mzPacIdx(t) { const i = t.seats.findIndex(s => s.cid != null && s.cid === t.pacCid); return i >= 0 ? i : 0; }
function mzSetPac(t, cid, v) {   // 桌主在開局前指定誰當豆豆；改了大家要重新準備
  const [role, i] = tblFind(t, cid);
  if (t.game !== "maze" || role !== "seat" || i !== 0 || t.phase !== "lobby" || !mzInt(v, 0, t.seats.length - 1) || mzPacIdx(t) === v) return;
  t.pacCid = t.seats[v].cid;
  for (const s of t.seats) s.ready = false;
  tblLog(t, `${t.seats[0].name} 指定 ${t.seats[v].name} 當豆豆`);
}
function mzStart(t) {
  const now = Date.now(), n = t.seats.length, pac = mzPacIdx(t);
  const gh = t.seats.map((_, k) => k).filter(k => k !== pac).slice(0, MZ_GHOSTS);
  while (gh.length < MZ_GHOSTS) gh.push(-1);
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: now + (n === 1 ? MZ_SOLO_COUNTDOWN_MS : MZ_COUNTDOWN_MS), pac, gh, solo: n === 1 };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; s.sc = 0; s.lvl = 1; }
  tblLog(t, n === 1 ? `${t.seats[0].name} 開始挑戰（單人）` : `對抗開始！${t.seats[pac].name} 當豆豆，${n - 1} 人當幽靈`);
}
// 結束：solo＝單人（分數進排行榜）；否則 win＝"pac"／"ghost"。ct＝每個幽靈位置抓到豆豆幾次
function mzFinish(t, win, why, ct) {
  const g = t.g;
  if (!g) return;
  const stay = t.seats.filter(s => !s.left), pacSeat = t.seats[g.pac];
  if (g.solo) {
    const s = t.seats[0];
    t.result = s.left ? { aborted: true, text: `${s.name} 離開了，這一局不算` }
      : { solo: true, text: `挑戰結束！${s.name} ${s.sc} 分（第 ${s.lvl} 關）`, rid: Math.floor(Math.random() * 4294967296),
          ranking: [{ name: s.name, uid: s.uid || null, score: s.sc, lvl: s.lvl, left: false }], xp: stay.map(x => (x.sc >= MZ_XP_MIN ? MZ_XP : 0)),
          gs: stay.map(x => gsMk({}, { best: x.sc, lvl: x.lvl })) };   // best＝單人最高分、lvl＝抵達的關卡（都取最大）
  } else {
    const ranking = t.seats.map((s, k) => {
      const gk = g.gh.indexOf(k);
      return { name: s.name, uid: s.uid || null, role: k === g.pac ? "pac" : "ghost", score: k === g.pac ? s.sc : (ct && gk >= 0 ? ct[gk] : 0), left: !!s.left };
    }).sort((a, b) => (a.role === b.role ? 0 : a.role === "pac" ? -1 : 1));
    const xp = stay.map(s => ((s === pacSeat) === (win === "pac") ? MZ_XP : 0));   // 中途離開的人不給 XP；result.xp 依「留下來的座位」順序
    const gs = stay.map(s => gsMk((s === pacSeat) === (win === "pac") ? { w: 1, ...(s === pacSeat ? { wp: 1 } : { wg: 1 }) } : {}));   // w＝對抗獲勝、wp／wg＝以豆豆／幽靈方獲勝
    t.result = { win, text: `${win === "pac" ? "豆豆方獲勝" : "幽靈方獲勝"}！（${why}）`, rid: Math.floor(Math.random() * 4294967296), ranking, xp, gs };
  }
  tblLog(t, t.result.text);
  t.seats = stay;
  tblResetSeats(t);
  t.g = null;
}
function mzTick(t, now) {   // 豆豆那台當掉、沒回報結算：對抗的時間上限過了 20 秒，伺服器自己結（幽靈方贏）
  if (t.game === "maze" && t.phase === "playing" && t.g && !t.g.solo && now > t.g.t0 + MZ_VS_MS + 20000) { mzFinish(t, "ghost", "時間到"); return true; }
  return false;
}
// 遊戲進行中有人離開：幽靈→改由電腦控制，遊戲繼續；豆豆→幽靈方贏（單人＝這局不算）
function mzLeave(t, i) {
  const s = t.seats[i], g = t.g;
  s.left = true; s.cid = null;
  if (i === g.pac) { mzFinish(t, "ghost", `${s.name}（豆豆）離開了`); return; }
  const k = g.gh.indexOf(i); if (k >= 0) g.gh[k] = -1;
  tblLog(t, `${s.name} 離開了，那隻幽靈改由電腦控制`);
}
// 豆豆的快照（約 10 次／秒）：p 豆豆 [x, y, 方向]（格數×10）、g 4 隻幽靈 [x, y, 方向, 狀態 0 一般／1 害怕／2 被吃掉回家中]、
// d 剩下的豆子（16 進位點陣）、pw 能量剩幾毫秒、sc 分數、lv 剩幾條命、lvl 第幾關、rs 重來次數（被抓後大家回起點）、fz 凍結毫秒、bn 獎勵果實在不在
function mzSnap(msg) {
  const p = msg.p, g = msg.g, d = msg.d;
  const pt = v => Array.isArray(v) && mzInt(v[0], -20, 400) && mzInt(v[1], -20, 400) && mzInt(v[2], -1, 3);
  if (!pt(p) || !Array.isArray(g) || g.length !== MZ_GHOSTS || !g.every(x => pt(x) && mzInt(x[3], 0, 3))) return null;
  if (typeof d !== "string" || !/^[0-9a-f]{1,120}$/.test(d)) return null;
  if (!mzInt(msg.pw, 0, 60000) || !mzInt(msg.sc, 0, MZ_SCORE_MAX) || !mzInt(msg.lv, 0, 9) || !mzInt(msg.lvl, 1, 999) || !mzInt(msg.rs, 0, 100000) || !mzInt(msg.fz, 0, 10000) || !mzInt(msg.bn, 0, 1)) return null;
  return { p: p.slice(0, 3), g: g.map(x => x.slice(0, 4)), d, pw: msg.pw, sc: msg.sc, lv: msg.lv, lvl: msg.lvl, rs: msg.rs, fz: msg.fz, bn: msg.bn };
}
// 快照／幽靈位置：回要轉發的 [[cid, msg]…]（給同桌其他人與觀戰者）
function mzRelay(t, cid, msg, scr) {   // scr 是陣列的話把這則資料也放進去（給大螢幕轉播，沒有其他人時也要）
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "maze" || role !== "seat" || t.phase !== "playing" || !g) return [];
  let data = null;
  if (msg.a === "ms" && i === g.pac) {
    const d = mzSnap(msg); if (!d) return [];
    t.seats[i].sc = d.sc; t.seats[i].lvl = d.lvl;
    data = { t: "tms", i, ...d };
  } else if (msg.a === "mp" && g.gh.includes(i)) {   // 幽靈玩家的位置（x／y＝格數×10、d＝方向、m＝0 一般／2 被吃掉正在回家）
    if (!(mzInt(msg.x, -20, 400) && mzInt(msg.y, -20, 400) && mzInt(msg.d, -1, 3) && mzInt(msg.m, 0, 3))) return [];
    data = { t: "tmp", i, k: g.gh.indexOf(i), x: msg.x, y: msg.y, d: msg.d, m: msg.m };
  }
  if (!data) return [];
  if (scr) scr.push(data);
  return [...t.seats, ...t.specs].filter(m => m.cid != null && m.cid !== cid).map(m => [m.cid, data]);
}
// ---- 彈珠台（第十九桌 t19，2026-11-15，使用者要求）：單人、3 顆球、分數進排行榜；物理全在客戶端跑（單人沒有對手要驗證），伺服器只開局、收結算分數（限幅）、
// 把進行中的快照 pbs 轉給觀戰者與大螢幕（tpb／sttm）。有人離開＝這一局不算（一般桌子的規則）。與 tools/dev_server.py 的 pb_* 同一套，改規則兩邊一起改。
const PB_COUNTDOWN_MS = 1500, PB_XP = 4, PB_XP_MIN = 5000, PB_SCORE_MAX = 99999999;
function pbStart(t) {
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: Date.now() + PB_COUNTDOWN_MS };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; s.sc = 0; }
  tblLog(t, `${t.seats[0].name} 開始彈珠台`);
}
function pbOver(t, cid, msg) {
  const [role, i] = tblFind(t, cid), sc = msg.sc;
  if (t.game !== "pinball" || role !== "seat" || t.phase !== "playing" || !t.g || !mzInt(sc, 0, PB_SCORE_MAX)) return;
  const s = t.seats[i];
  s.sc = sc;
  t.result = { solo: true, text: `遊戲結束！${s.name} ${sc} 分`, rid: Math.floor(Math.random() * 4294967296),
    ranking: [{ name: s.name, uid: s.uid || null, score: sc, left: false }], xp: [sc >= PB_XP_MIN ? PB_XP : 0], gs: [gsMk({}, { best: sc })] };   // best＝最高分（取最大）
  tblLog(t, t.result.text);
  tblResetSeats(t);
}
// 進行中的快照（球的位置、擋板、分數、剩球、狀態）：轉給觀戰者；scr 是陣列的話也放一份給大螢幕。回 [[cid, msg]…]
function pbRelay(t, cid, msg, scr) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "pinball" || role !== "seat" || t.phase !== "playing" || !t.g) return [];
  const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  if (!(num(msg.x, -200, 1200) && num(msg.y, -200, 1200) && mzInt(msg.sc, 0, PB_SCORE_MAX) && mzInt(msg.b, 0, 9) && mzInt(msg.st, 0, 3) && mzInt(msg.l, 0, 1) && mzInt(msg.r, 0, 1) && mzInt(msg.f, 0, 2 ** 46))) return [];
  const data = { t: "tpb", x: Math.round(msg.x * 10) / 10, y: Math.round(msg.y * 10) / 10, sc: msg.sc, b: msg.b, st: msg.st, l: msg.l, r: msg.r, f: msg.f };
  t.seats[i].sc = msg.sc;
  if (scr) scr.push(data);
  return t.specs.filter(m => m.cid != null).map(m => [m.cid, data]);
}
// ---- 打磚塊（第二十桌 t20，2026-11-16，使用者要求：東牆邊、餐飲區下方放一台面向左的機台）：單人、3 條命、一關接一關、分數進排行榜；
// 跟彈珠台同一套做法：物理全在客戶端跑，伺服器只開局、收結算分數（限幅）、把進行中的快照 brs 轉給觀戰者（tbr；大螢幕只顯示分數）。
// 有人離開＝這一局不算（一般桌子的規則）。與 tools/dev_server.py 的 br_* 同一套，改規則兩邊一起改。
const BR_COUNTDOWN_MS = 1500, BR_XP = 4, BR_XP_MIN = 2000, BR_SCORE_MAX = 99999999, BR_LV_MAX = 999, BR_CELLS_MAX = 120, BR_BALLS_MAX = 27;
function brStart(t) {
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: Date.now() + BR_COUNTDOWN_MS };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; s.sc = 0; }
  tblLog(t, `${t.seats[0].name} 開始打磚塊`);
}
function brOver(t, cid, msg) {   // 客戶端回報這局結束（最終分數 sc、打到第幾關 lv）
  const [role, i] = tblFind(t, cid), sc = msg.sc, lv = msg.lv;
  if (t.game !== "breakout" || role !== "seat" || t.phase !== "playing" || !t.g || !mzInt(sc, 0, BR_SCORE_MAX) || !mzInt(lv, 1, BR_LV_MAX)) return;
  const s = t.seats[i];
  s.sc = sc;
  t.result = { solo: true, text: `遊戲結束！${s.name} ${sc} 分（第 ${lv} 關）`, rid: Math.floor(Math.random() * 4294967296),
    ranking: [{ name: s.name, uid: s.uid || null, score: sc, left: false }], xp: [sc >= BR_XP_MIN ? BR_XP : 0], gs: [gsMk({}, { best: sc, lv })] };   // best＝最高分、lv＝最高關卡（都取最大）
  tblLog(t, t.result.text);
  tblResetSeats(t);
}
// 進行中的快照（球 bl＝[x, y, …] 最多 BR_BALLS_MAX 顆、板子 p／寬 pw、分數、剩幾條命、關卡、磚塊 m＝每格一個數字的字串）：只轉給觀戰者。回 [[cid, msg]…]
function brRelay(t, cid, msg) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "breakout" || role !== "seat" || t.phase !== "playing" || !t.g) return [];
  const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  const bl = msg.bl;
  if (!Array.isArray(bl) || bl.length > BR_BALLS_MAX * 2 || bl.length % 2 || !bl.every(n => num(n, -100, 1000))) return [];
  if (!(num(msg.p, -100, 1000) && num(msg.pw, 10, 400) && mzInt(msg.sc, 0, BR_SCORE_MAX) && mzInt(msg.b, 0, 9) && mzInt(msg.lv, 1, BR_LV_MAX))) return [];
  if (typeof msg.m !== "string" || msg.m.length > BR_CELLS_MAX || !/^[0-9]*$/.test(msg.m)) return [];
  const data = { t: "tbr", bl: bl.map(Math.round), p: Math.round(msg.p), pw: Math.round(msg.pw), sc: msg.sc, b: msg.b, lv: msg.lv, m: msg.m };
  t.seats[i].sc = msg.sc;
  return t.specs.filter(m => m.cid != null).map(m => [m.cid, data]);
}
// ---- 祖馬（第二十七桌 t27，2026-12-10，使用者要求：放在英打、中打底下）：單人、珠串沿螺旋軌道前進、3 條命、一關接一關、分數進排行榜；
// 同打磚塊的做法：物理全在客戶端跑，伺服器只開局、收結算分數（限幅）、把快照 zms 轉給觀戰者（tzm）。與 tools/dev_server.py 的 zm_* 同一套，改規則兩邊一起改。
const ZM_COUNTDOWN_MS = 1500, ZM_XP = 4, ZM_XP_MIN = 1000, ZM_SCORE_MAX = 99999999, ZM_LV_MAX = 999, ZM_BALLS_MAX = 200, ZM_SHOTS_MAX = 8;
function zmStart(t) {
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: Date.now() + ZM_COUNTDOWN_MS };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; s.sc = 0; }
  tblLog(t, `${t.seats[0].name} 開始玩祖馬`);
}
function zmOver(t, cid, msg) {   // 客戶端回報這局結束（最終分數 sc、打到第幾關 lv）
  const [role, i] = tblFind(t, cid), sc = msg.sc, lv = msg.lv;
  if (t.game !== "zuma" || role !== "seat" || t.phase !== "playing" || !t.g || !mzInt(sc, 0, ZM_SCORE_MAX) || !mzInt(lv, 1, ZM_LV_MAX)) return;
  const s = t.seats[i];
  s.sc = sc;
  t.result = { solo: true, text: `遊戲結束！${s.name} ${sc} 分（第 ${lv} 關）`, rid: Math.floor(Math.random() * 4294967296),
    ranking: [{ name: s.name, uid: s.uid || null, score: sc, left: false }], xp: [sc >= ZM_XP_MIN ? ZM_XP : 0], gs: [gsMk({}, { best: sc, lv })] };
  tblLog(t, t.result.text);
  tblResetSeats(t);
}
// 進行中的快照（bl＝[路徑距離, 顏色, …]、q＝飛行中的珠 [x, y, 顏色, …]、g 青蛙角度×100、c／n 手上與下一顆、分數、命、關卡）：只轉給觀戰者
function zmRelay(t, cid, msg) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "zuma" || role !== "seat" || t.phase !== "playing" || !t.g) return [];
  const ints = (a, max) => Array.isArray(a) && a.length <= max && a.every(n => mzInt(n, -2000, 9999));
  if (!ints(msg.bl, ZM_BALLS_MAX * 2) || msg.bl.length % 2 || !ints(msg.q, ZM_SHOTS_MAX * 3) || msg.q.length % 3) return [];
  if (!(mzInt(msg.g, -700, 700) && mzInt(msg.c, 0, 59) && mzInt(msg.n, 0, 59) && mzInt(msg.sc, 0, ZM_SCORE_MAX) && mzInt(msg.b, 0, 9) && mzInt(msg.lv, 1, ZM_LV_MAX))) return [];
  const data = { t: "tzm", bl: msg.bl, q: msg.q, g: msg.g, c: msg.c, n: msg.n, sc: msg.sc, b: msg.b, lv: msg.lv };
  t.seats[i].sc = msg.sc;
  return t.specs.filter(m => m.cid != null).map(m => [m.cid, data]);
}
// ---- 夾娃娃機（第二十八桌 t28，2026-12-11，使用者要求加觀戰與轉播）：娃娃的物理與夾取都在玩家那台；伺服器只管座位、把快照 cms 轉給觀戰者（tcl）與大螢幕。
// 沒有結算、經驗、排行榜。與 tools/dev_server.py 的 cm_* 同一套，改規則兩邊一起改。
// 快照：b＝每隻熊 13 個整數（圖的列號＋頭、身體、左手、右手的座標×10）、c＝爪子 [x, y, z, 張開程度]、v 視角 0～2、st 0 待機／1 瞄準／2 動作中、tm 剩幾秒、n 已夾到幾隻
const CM_BEARS_MAX = 24;
function cmStart(t) {
  t.g = { t0: Date.now() };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; }
  tblLog(t, `${t.seats[0].name} 開始夾娃娃`);
}
function cmRelay(t, cid, msg) {   // 回要轉出去的資料；不合格回 null
  const [role] = tblFind(t, cid);
  if (t.game !== "claw" || role !== "seat" || t.phase !== "playing") return null;
  const ints = a => Array.isArray(a) && a.every(n => mzInt(n, -2000, 9999));
  if (!ints(msg.b) || msg.b.length % 13 || msg.b.length > CM_BEARS_MAX * 13 || !ints(msg.c) || msg.c.length !== 4) return null;
  if (!(mzInt(msg.v, 0, 2) && mzInt(msg.st, 0, 2) && mzInt(msg.tm, 0, 60) && mzInt(msg.n, 0, 9999))) return null;
  return { t: "tcl", b: msg.b, c: msg.c, v: msg.v, st: msg.st, tm: msg.tm, n: msg.n };
}
// 夾到娃娃的戰績（稱號用）：玩家每投幣一次、夾到 n 隻（clr＝這一次把整台夾光）就回報一次 cgot；伺服器檢查範圍與間隔（每次投幣至少要 7 秒，這裡放寬成 4 秒）後記進帳號戰績。
// 鍵：caught（累計夾到幾隻）、clear（累計清台幾次）。信任客戶端（同其他機台的分數）。與 tools/dev_server.py 的 cm_got 同一套
const CM_GOT_CD_MS = 4000;
function cmGot(t, cid, msg) {   // 回戰績增量；不合格回 null
  const [role] = tblFind(t, cid);
  if (t.game !== "claw" || role !== "seat" || t.phase !== "playing" || !t.g || !mzInt(msg.n, 1, CM_BEARS_MAX) || !(msg.clr === 0 || msg.clr === 1)) return null;
  const now = Date.now();
  if (now - (t.g.gotAt || 0) < CM_GOT_CD_MS) return null;
  t.g.gotAt = now;
  if (msg.m === "bridge") return gsMk({ bridge: msg.n }, {}, mzInt(msg.c, 1, 999) ? { bcoin: msg.c } : {});   // c＝這個盒子花了幾幣（稱號「渡橋達人」），取最小值   // 機台種類（2026-12-15）：bridge＝渡橋台（推下盒子）、rod＝收竿機（掉下獎品），各自記自己的戰績；沒帶＝泰迪熊機
  if (msg.m === "rod") return gsMk({ rod: msg.n });
  return gsMk({ caught: msg.n, clear: msg.clr });
}
// ---- 推幣機（第三十一桌 t31，2026-12-15，使用者要求）：投一枚 10 籌碼，推過前緣的幣換回籌碼、掉進兩側的沒了；單人機台、可觀戰、不上大螢幕（賭博類）。
// 物理在玩家那台（client/js/pusher.js）。伺服器管三件事：①扣款與入帳；②台面上各種幣的數量 led＝[金銀, 紅, 禮物盒]（投幣時由伺服器決定紅幣與禮物盒，領走的不能超過台面上有的）；
// ③帳本 bank：開台底金 PS_SEED＋每投一枚存 95%，付出去的籌碼最多到帳本餘額（改封包謊報「全部推下來」也掏不出更多）。台面（f）與帳本存在 storage `pusher:<桌 id>`，換人、離桌、休眠都保留。
// 與 tools/dev_server.py 的 ps_* 同一套，改規則兩邊一起改。
const PS_PRICE = 10, PS_SEED = 1500, PS_VALUE = [1, 1, 5, 15], PS_CD_MS = 250, PS_RED_P = 0.03, PS_GIFT_GAP = [70, 130], PS_SAVE_MS = 2000;
const PS_GIFT_GRACE_MS = 2000;   // 剛掉出禮物盒的這段時間，台面快照可能還沒帶到它，先不對帳（見 psMsg 的 psync）
const PS_PIECES_MAX = 260, PS_LED_MAX = [230, 12, 4], PS_CLS = [0, 0, 1, 2];
const psGiftGap = () => PS_GIFT_GAP[0] + Math.floor(Math.random() * (PS_GIFT_GAP[1] - PS_GIFT_GAP[0] + 1));
function psNorm(raw) {   // 沒有存檔＝新機台（led＝null，等第一位玩家交上鋪好的台面）
  return raw && typeof raw === "object" && Number.isInteger(raw.bank) ? raw : { bank: PS_SEED, drops: 0, giftAt: psGiftGap(), led: null, f: [], tm: 0 };
}
function psFieldOk(f) {
  if (!Array.isArray(f) || f.length % 3 || f.length > PS_PIECES_MAX * 3) return false;
  for (let i = 0; i < f.length; i += 3) if (!(mzInt(f[i], 0, 15) && mzInt(f[i + 1], -900, 900) && mzInt(f[i + 2], -200, 2200))) return false;
  return true;
}
function psGiftsOn(f) { let n = 0; for (let i = 0; i < f.length; i += 3) if ((f[i] & 3) === 3) n++; return n; }   // 台面上實際有幾個禮物盒
function psCount(f) {
  const led = [0, 0, 0];
  for (let i = 0; i < f.length; i += 3) led[PS_CLS[f[i] & 3]]++;
  return led.map((n, k) => Math.min(n, PS_LED_MAX[k]));
}
function psStart(t) {
  t.g = { t0: Date.now(), dropAt: 0 };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; s.spent = 0; s.paid = 0; }
  tblLog(t, `${t.seats[0].name} 開始玩推幣機`);
}
function psDrop(m) {   // 投一枚（錢已經扣了）：帳本存 95%（9.5 籌碼，奇偶輪流 10／9），決定是不是紅幣、要不要掉禮物盒
  m.drops++;
  m.bank += 9 + (m.drops % 2);
  const red = Math.random() < PS_RED_P, kind = red ? 2 : Math.random() < 0.7 ? 0 : 1;
  m.led[PS_CLS[kind]]++;
  let gift = false;
  if (m.drops >= m.giftAt) { m.giftAt = m.drops + psGiftGap(); if (m.led[2] < PS_LED_MAX[2]) { m.led[2]++; gift = true; m.giftT = Date.now(); } }
  return { kind, gift };
}
function psClaim(m, w, l) {   // w＝推過前緣、l＝掉進兩側，各 [金, 銀, 紅, 禮物盒]；回 {pay 要付的籌碼, gifts 推過前緣的禮物盒數（戰績用）}
  const ok = a => Array.isArray(a) && a.length === 4 && a.every(n => mzInt(n, 0, PS_PIECES_MAX));
  if (!ok(w) || !ok(l)) return { pay: 0, gifts: 0 };
  let value = 0, gifts = 0;
  for (let k = 0; k < 4; k++) {
    const c = PS_CLS[k], got = Math.min(w[k], m.led[c]);
    m.led[c] -= got; value += got * PS_VALUE[k];
    if (k === 3) gifts = got;
    m.led[c] -= Math.min(l[k], m.led[c]);
  }
  const pay = Math.min(value * PS_PRICE, m.bank);
  m.bank -= pay;
  return { pay, gifts };
}
// ---- バーバーカット（第三十二桌 t32，2026-12-15，使用者要求：剪繩子、獎品是超大鯊魚的日本遊樂場機台）：同夾娃娃機的做法——玩法與剪中與否都在玩家那台，
// 伺服器只管座位、把快照 bbs 轉給觀戰者（tbb）與大螢幕。沒有結算、經驗、排行榜、戰績。與 tools/dev_server.py 的 bb_* 同一套，改規則兩邊一起改。
// 快照 d＝13 個整數：[狀態 0～5, 第幾顆鈕 0～1, 剪刀 x×10, 深度 z×10, 張開×100, 繩子 x×10, 繩子 z×10, 鯊魚 y×10, 壓扁×100, 晃動×100, 剪斷 0／1, 起毛 0／1, 剩幾秒]
const BB_RANGES = [[0, 5], [0, 1], [-2000, 9999], [-2000, 9999], [0, 100], [-2000, 9999], [-2000, 9999], [-2000, 9999], [0, 100], [0, 100], [0, 1], [0, 1], [0, 60]];
function bbStart(t) {
  t.g = { t0: Date.now() };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; }
  tblLog(t, `${t.seats[0].name} 開始剪繩子`);
}
const BB_RES_CD_MS = 2000;
function bbRes(t, cid, msg) {   // 剪刀機：每剪一次回報一次 bbres（cut＝1 剪斷／0 沒剪斷）；回戰績增量，不合格回 null。與 tools/dev_server.py 的 bb_res 同一套
  const [role] = tblFind(t, cid);
  if (t.game !== "barber" || role !== "seat" || t.phase !== "playing" || !t.g || !(msg.cut === 0 || msg.cut === 1)) return null;
  const now = Date.now();
  if (now - (t.g.resAt || 0) < BB_RES_CD_MS) return null;
  t.g.resAt = now;
  return gsMk(msg.cut ? { cut: 1 } : {});
}
function bbRelay(t, cid, msg) {   // 回要轉出去的資料；不合格回 null
  const [role] = tblFind(t, cid);
  if (t.game !== "barber" || role !== "seat" || t.phase !== "playing") return null;
  const d = msg.d;
  if (!Array.isArray(d) || d.length !== BB_RANGES.length || !d.every((n, i) => mzInt(n, BB_RANGES[i][0], BB_RANGES[i][1]))) return null;
  return { t: "tbb", d };
}
// ---- 小瑪莉（第九十九桌 t99，2026-11-16，使用者要求：北牆最左邊的經典水果盤賭博機台，籌碼經濟的第一個客人；2026-11-18 撞號改編 t99——t21／t22／t23 連續被遠端的新機台用掉，使用者定低號留給遠端）----
// 單人機台、第二人自動觀戰。押注與開獎伺服器權威（防跨裝置重複消費、防重抽）：mspin 先原子扣總注，
// 加權 RNG 開獎（機率與外圈的視覺分布脫鉤，權重表好調），贏額進獎池（不直接入帳）；mcol「領出」把獎池入帳、
// mdbl「猜大小」抽 1～13 押大（8～K）或小（1～6），猜對獎池翻倍、猜錯歸零（7＝莊家贏）。離座（含斷線）獎池自動退回籌碼。
// 不進排行榜、戰績記 p（局數）與 best（最大單次贏得）。
// 2026-11-16 使用者定：圖案改成「伺服器現有的怪物」（越稀有賠率越高，最大獎是島主），外圈 24 格只是跑馬燈顯示；
// 押注改成**一種圖案一注**（8 注，MARY_COLS 的順序），賠率看 MARY_PAY、真正的中獎機率看 MARY_WEIGHT。
// 2026-11-16 使用者再定：開局隨機抽一位島主當莊家（中間藍色區）；獎池可以「兌換」成角色經驗值（1 經驗值＝100 籌碼，
// **這筆 XP 不回饋籌碼**——真兌換，不然兌換＝領出＋免費 XP）；離座時的虧損（總注 − 領回／兌換）按同樣比值換成
// 「入座時抽到的島主」的經驗值（記到該地形島主的 dragon:<terrain> XP，島主等級跟著長）。
// 與 tools/dev_server.py 的 ma_* 同一套，改規則兩邊一起改。
// 2026-11-17 使用者定（照台灣經典機台範例圖重排，只換成自家素材）：大獎（黃金肥龍）在頂排中間、殭屍在底排中間、
// 左右兩側中間各一格 ONCE MORE——開到＝送燈：押注維持、隨機免費多開 1～5 次（本注不退，燈就是獎勵；
// 2026-11-18 使用者定，取代原本的「退回總注、免費再轉一次」）；同符號多格時隨機停在其中一格。
const MARY_COLS = ["chicken", "bunny", "frog", "slime_grass", "goblin_grass", "zombie_night", "dragon_volcano", "gold_dragon"];   // 押注列（左→右）：從最常見（低賠）到最稀有（高賠）
const MARY_RING = ["chicken", "frog", "chicken", "dragon_volcano", "gold_dragon", "chicken", "frog", "chicken", "bunny", "bunny", "slime_grass", "more", "bunny", "frog", "chicken", "bunny", "chicken", "dragon_volcano", "zombie_night", "chicken", "slime_grass", "goblin_grass", "chicken", "slime_grass", "bunny", "more", "goblin_grass", "chicken"];   // 外圈 28 格（9×7，2026-11-22 使用者定：左右各多一格、ONCE MORE 下面 3 格；k4 頂排正中央＝大獎、k18 底排正中央＝殭屍、k11／k25 左右正中間＝ONCE MORE；機率看 MARY_WEIGHT，兩者脫鉤）
const MARY_NAME = { chicken: "咕咕雞", bunny: "跳跳兔", frog: "大肚蛙", slime_grass: "史萊姆", goblin_grass: "哥布林", zombie_night: "殭屍", dragon_volcano: "飛龍", gold_dragon: "黃金肥龍", more: "ONCE MORE" };
const MARY_PAY = { chicken: 2, bunny: 2, frog: 5, slime_grass: 10, goblin_grass: 20, zombie_night: 25, dragon_volcano: 50, gold_dragon: 100 };   // 賠率（倍數；照範例圖可見的 2/5/10/50 與大獎 100，哥布林 20／殭屍 25 是內插，之後可調）
const MARY_WEIGHT = { chicken: 150, bunny: 150, frog: 60, slime_grass: 30, goblin_grass: 15, zombie_night: 12, dragon_volcano: 6, gold_dragon: 3, more: 30 };   // 開獎權重（Σ456；各圖案 賠率×權重 都＝300，回收率均一約 66%、把 ONCE MORE 的免費重轉算進去約 70%，之後依試玩調）
// 2026-11-19 使用者定：勇者挑戰島主→拉霸（三格拉霸）→累積獎池；與開到黃金肥龍的「全中獎」。數值都可調
const MARY_HERO_CHANCE = 0.1;      // 每次付費開獎：勇者現身挑戰島主的機率（中；送燈的免費開獎不出勇者）
const MARY_HERO_WIN = 0.1;         // 勇者出現時打倒島主的機率（中偏低）——打倒才啟動拉霸
const MARY_SLOT_MUL = 10;          // 拉霸三同 m 的獎金＝總注 × 賠率[m] × 10
const MARY_SLOT_ODDS = { chicken: 90, bunny: 150, frog: 250, slime_grass: 400, goblin_grass: 700, zombie_night: 1200, dragon_volcano: 2000, gold_dragon: 4000 };   // 拉霸三同的出現機率（1/N，照賠率偏低到低）；三個黃金肥龍＝獨得累積獎池全額
const MARY_JP_RATE = 0.1;          // 每次付費開獎的總注有 10% 累積進獎池（送燈的免費開獎不累積）
const MARY_JP_SEED = 10000;        // 累積獎池的種子（初次與被獨得後回補到這個值）
const MARY_ALLWIN_CHANCE = 0.1;    // 開到黃金肥龍時觸發「全中獎」（另外 7 種怪物也照賠率全中）的機率（低）
const MARY_MAX_BET = 10000;   // 每種圖案的單注上限
const MARY_OWNERS = [   // 開局隨機抽一位當莊家（中間藍色區）；虧損換成的經驗值記到牠（地形要與 OWNER_TERRAINS 的攻擊樣式對上）
  { id: "gold_dragon", terrain: "grass", name: "黃金肥龍" },
  { id: "snake_queen", terrain: "night", name: "笨蛋蛇女" },
  { id: "ultima_weapon", terrain: "volcano", name: "蓋老師" },
  { id: "alexander", terrain: "machine", name: "壓力山大" },
];
function maStart(t) {
  const o = MARY_OWNERS[Math.floor(Math.random() * MARY_OWNERS.length)];
  t.g = { pot: 0, bets: MARY_COLS.map(() => 0), last: -1, dcard: -1, seq: 0, rseq: -1, lights: 0, owner: o.id, spent: 0, paid: 0, lastWin: 0, allwin: false, show: null, jp: 0 };
  t.result = null; t.phase = "playing"; t.turn = 0;
  for (const s of t.seats) { s.ready = false; s.left = false; }
  tblLog(t, `${t.seats[0].name} 開始小瑪莉（莊家：${o.name}）`);
}
function maRoll() {   // 加權抽一個圖案（照 MARY_WEIGHT 走一遍，不是照外圈格子數；總權重動態算，改權重表不用記得改這裡）
  let r = Math.random() * Object.values(MARY_WEIGHT).reduce((a, w) => a + w, 0);
  for (const [sym, w] of Object.entries(MARY_WEIGHT)) { r -= w; if (r < 0) return sym; }
  return "chicken";
}
function maSlotRoll() {   // 拉霸三格的結果：照 MARY_SLOT_ODDS 決定三同（各怪物 1/N，照賠率偏低到低），沒中就排個近 miss（避免沒中卻排出三同）
  let r = Math.random() * Object.values(MARY_SLOT_ODDS).reduce((a, n) => a + 1 / n, 0);
  for (const [sym, n] of Object.entries(MARY_SLOT_ODDS)) { r -= 1 / n; if (r < 0) return [sym, sym, sym]; }
  const a = MARY_COLS[(Math.random() * MARY_COLS.length) | 0], b = MARY_COLS[(Math.random() * MARY_COLS.length) | 0];
  let c = MARY_COLS[(Math.random() * MARY_COLS.length) | 0];
  if (a === b && b === c) c = MARY_COLS[(MARY_COLS.indexOf(c) + 1 + ((Math.random() * (MARY_COLS.length - 1)) | 0)) % MARY_COLS.length];
  return [a, b, c];
}
function maDbl(t, i, msg) {   // 猜大小：抽 1～13，8～13 大、1～6 小，猜對獎池翻倍、猜錯歸零（7 兩邊都不算＝莊家贏）。回 [changed, err文字, 輸掉的獎池（進累積獎池用）]
  const s = t.seats[i], g = t.g;
  if (t.phase !== "playing" || !g || g.pot <= 0) return [false, "沒有可比倍的獎金", 0];
  const card = 1 + Math.floor(Math.random() * 13), big = msg.big === 1;
  const win = big ? card >= 8 : card <= 6;
  let lost = 0;
  if (win) { g.pot *= 2; tblLog(t, `${s.name} 猜${big ? "大" : "小"}（開 ${card}）猜對，獎池翻倍到 ${g.pot}`); }
  else { lost = g.pot; tblLog(t, `${s.name} 猜${big ? "大" : "小"}（開 ${card}）猜錯，獎池 ${lost} 籌碼歸零（進入累積獎池）`); g.pot = 0; }
  g.dcard = card; g.seq++;
  return [true, null, lost];
}
function maLeave(t, i) {   // 小瑪莉離座：回 {uid, pot, owner, loss} 給呼叫端入帳（登入者的獎池；虧損→島主經驗值）。最後一人離開就回大廳
  const s = t.seats[i], g = t.g, pot = g ? g.pot : 0;
  const loss = Math.max(0, (g ? (g.spent || 0) : 0) - (g ? (g.paid || 0) : 0)), owner = g ? g.owner : null;   // 先記下來：最後一人離開會把 g 清掉
  if (pot > 0) tblLog(t, `${s.name} 離座，獎池 ${pot} 籌碼自動領回`);
  t.seats.splice(i, 1);
  if (!t.seats.length) tblResetSeats(t);
  return { uid: s.uid || null, pot, owner, loss };
}
// ---- 泡泡射手（第二十二桌 t22，2026-11-17，使用者要求：東牆邊、彈珠台下方放一台面向左的機台）：單人、一條命、一關接一關、分數進排行榜；
// 跟彈珠台／打磚塊同一套做法：物理全在客戶端跑，伺服器只開局、收結算分數（限幅）、把進行中的快照 bus 轉給觀戰者與大螢幕（tbu／sttm）。
// 有人離開＝這一局不算（一般桌子的規則）。與 tools/dev_server.py 的 bu_* 同一套，改規則兩邊一起改。
const BU_COUNTDOWN_MS = 1500, BU_XP = 4, BU_XP_MIN = 1500, BU_SCORE_MAX = 99999999, BU_LV_MAX = 999, BU_CELLS_MAX = 200;
function buStart(t) {
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: Date.now() + BU_COUNTDOWN_MS };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; s.sc = 0; }
  tblLog(t, `${t.seats[0].name} 開始玩泡泡射手`);
}
function buOver(t, cid, msg) {   // 客戶端回報這局結束（最終分數 sc、打到第幾關 lv）
  const [role, i] = tblFind(t, cid), sc = msg.sc, lv = msg.lv;
  if (t.game !== "bubble" || role !== "seat" || t.phase !== "playing" || !t.g || !mzInt(sc, 0, BU_SCORE_MAX) || !mzInt(lv, 1, BU_LV_MAX)) return;
  const s = t.seats[i];
  s.sc = sc;
  t.result = { solo: true, text: `遊戲結束！${s.name} ${sc} 分（第 ${lv} 關）`, rid: Math.floor(Math.random() * 4294967296),
    ranking: [{ name: s.name, uid: s.uid || null, score: sc, left: false }], xp: [sc >= BU_XP_MIN ? BU_XP : 0], gs: [gsMk({}, { best: sc, lv })] };   // best＝最高分、lv＝最高關卡（都取最大）
  tblLog(t, t.result.text);
  tblResetSeats(t);
}
// 進行中的快照（盤面 m＝每格一個字元 0～6 的字串、排列奇偶 par、現在／下一顆的顏色 cur／nx、瞄準角度 an（十分之一度）、飛行中的泡泡 bx／by（沒有＝-1）、分數、關卡、離下一排還有幾發 f）：只轉給觀戰者與大螢幕（scrOut 傳進來的話，快照也放一份進去給大螢幕）。回 [[cid, msg]…]
function buRelay(t, cid, msg, scrOut) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "bubble" || role !== "seat" || t.phase !== "playing" || !t.g) return [];
  const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  if (typeof msg.m !== "string" || msg.m.length > BU_CELLS_MAX || !/^[0-6]*$/.test(msg.m)) return [];
  if (!(mzInt(msg.par, 0, 1) && mzInt(msg.cur, 0, 6) && mzInt(msg.nx, 0, 6) && mzInt(msg.an, -900, 900) && num(msg.bx, -100, 1000) && num(msg.by, -100, 1000)
    && mzInt(msg.sc, 0, BU_SCORE_MAX) && mzInt(msg.lv, 1, BU_LV_MAX) && mzInt(msg.f, 0, 20))) return [];
  const data = { t: "tbu", m: msg.m, par: msg.par, cur: msg.cur, nx: msg.nx, an: msg.an, bx: Math.round(msg.bx), by: Math.round(msg.by), sc: msg.sc, lv: msg.lv, f: msg.f };
  t.seats[i].sc = msg.sc;
  if (scrOut) scrOut.push(data);
  return t.specs.filter(m => m.cid != null).map(m => [m.cid, data]);
}
// ---- 人海衝鋒（第二十五桌 t25，2026-11-30，使用者要求：做一台 Count Master 類型的單人機台）：單人、一關接一關、關底人數對決、分數進排行榜；
// 跟打磚塊／泡泡射手同一套做法：玩法（跑道、閘門、陷阱、關底對決）全在客戶端用 seed 決定性產生並計算，伺服器只開局、收結算（分數 sc、打到第幾關 lv，限幅）。
// 轉播（2026-12-02 使用者要求觀戰＋大螢幕）：玩家那台每秒約 6 次送快照 cws，伺服器驗證後轉給觀戰者（tcw）與大螢幕（sttm／w:tcw）；觀戰端用同一個 seed＋關卡＋這關起始人數 n0 自己重建關卡，再套上快照（人數、位置、已打碎的東西、血量、敵人、Boss）。
// 有人離開＝這一局不算（一般桌子的規則）。與 tools/dev_server.py 的 cw_* 同一套，改規則兩邊一起改。
const CW_COUNTDOWN_MS = 1500, CW_XP = 4, CW_XP_MIN = 1000, CW_SCORE_MAX = 99999999, CW_LV_MAX = 999;
function cwStart(t) {
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: Date.now() + CW_COUNTDOWN_MS };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; s.sc = 0; }
  tblLog(t, `${t.seats[0].name} 開始玩人海衝鋒`);
}
function cwOver(t, cid, msg) {   // 客戶端回報這局結束（最終分數 sc、打到第幾關 lv）
  const [role, i] = tblFind(t, cid), sc = msg.sc, lv = msg.lv;
  if (t.game !== "crowd" || role !== "seat" || t.phase !== "playing" || !t.g || !mzInt(sc, 0, CW_SCORE_MAX) || !mzInt(lv, 1, CW_LV_MAX)) return;
  const s = t.seats[i];
  s.sc = sc;
  t.result = { solo: true, text: `遊戲結束！${s.name} ${sc} 分（第 ${lv} 關）`, rid: Math.floor(Math.random() * 4294967296),
    ranking: [{ name: s.name, uid: s.uid || null, score: sc, left: false }], xp: [sc >= CW_XP_MIN ? CW_XP : 0], gs: [gsMk({}, { best: sc, lv })] };   // best＝最高分、lv＝最高關卡（都取最大）
  tblLog(t, t.result.text);
  tblResetSeats(t);
}
// 進行中的快照：lv 關卡、n0 這關起始人數、z 位置、x 橫向、n 人數、ph 階段（0 跑／1 Boss／2 過關／3 倒數）、sc 分數、hit 已打碎的目標 key、hp 受傷目標的 [key, 剩餘血量, …]、
// en 敵人群 [key, x, z, …]、bh Boss 剩餘血量（-1＝還沒開打）、bt 距離 Boss 下一擊的毫秒、b0 Boss 戰開始時的人數。只轉給觀戰者與大螢幕。回 [[cid, msg]…]
function cwRelay(t, cid, msg, scrOut) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "crowd" || role !== "seat" || t.phase !== "playing" || !t.g) return [];
  const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  const arr = (v, max, mul, ok) => Array.isArray(v) && v.length <= max && v.length % mul === 0 && v.every((x, k) => ok(x, k % mul));
  if (!(mzInt(msg.lv, 1, CW_LV_MAX) && mzInt(msg.n0, 1, 1000000) && mzInt(msg.n, 0, 1000000) && mzInt(msg.sc, 0, CW_SCORE_MAX) && mzInt(msg.ph, 0, 3) && mzInt(msg.bt, 0, 3000) && mzInt(msg.b0, 0, 1000000) &&
        num(msg.z, 0, 300000) && num(msg.x, -100, 500) && num(msg.bh, -1, 1e9))) return [];
  if (!arr(msg.hit, 100, 1, x => mzInt(x, 0, 2000)) || !arr(msg.hp, 60, 2, (x, k) => k === 0 ? mzInt(x, 0, 2000) : num(x, -1e9, 1e9)) ||
      !arr(msg.en, 60, 3, (x, k) => k === 0 ? mzInt(x, 0, 2000) : k === 1 ? num(x, -100, 500) : num(x, -1000, 300000))) return [];
  const data = { t: "tcw", lv: msg.lv, n0: msg.n0, z: Math.round(msg.z), x: Math.round(msg.x), n: msg.n, ph: msg.ph, sc: msg.sc, hit: msg.hit, hp: msg.hp.map(Math.round), en: msg.en.map((x, k) => k % 3 ? Math.round(x) : x), bh: Math.round(msg.bh), bt: msg.bt, b0: msg.b0 };
  t.seats[i].sc = msg.sc;
  if (scrOut) scrOut.push(data);
  return t.specs.filter(m => m.cid != null).map(m => [m.cid, data]);
}
// ---- 2048（第二十三桌 t23，2026-11-17，使用者要求：泡泡射手下方再放一台）：單人、4×4 滑動合併、分數進排行榜；
// 跟泡泡射手同一套做法：玩法全在客戶端跑（新方塊用 seed 決定性產生），伺服器只開局、收結算（分數、最大方塊指數，限幅）、把每一步的盤面 tfs 轉給觀戰者與大螢幕（ttf／sttm）。
// 盤面 m＝16 個字元（每格方塊的指數 0＝空、1＝2、2＝4…，base36，最大 17＝131072）。有人離開＝這一局不算（一般桌子的規則）。與 tools/dev_server.py 的 tf_* 同一套，改規則兩邊一起改。
const TF_COUNTDOWN_MS = 1500, TF_XP = 4, TF_XP_MIN = 5000, TF_SCORE_MAX = 99999999, TF_TILE_MAX = 17;
function tfStart(t) {
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: Date.now() + TF_COUNTDOWN_MS };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) { s.ready = false; s.left = false; s.sc = 0; }
  tblLog(t, `${t.seats[0].name} 開始玩 2048`);
}
function tfOver(t, cid, msg) {   // 客戶端回報這局結束（最終分數 sc、最大方塊指數 mx）
  const [role, i] = tblFind(t, cid), sc = msg.sc, mx = msg.mx;
  if (t.game !== "g2048" || role !== "seat" || t.phase !== "playing" || !t.g || !mzInt(sc, 0, TF_SCORE_MAX) || !mzInt(mx, 1, TF_TILE_MAX)) return;
  const s = t.seats[i];
  s.sc = sc;
  t.result = { solo: true, text: `遊戲結束！${s.name} ${sc} 分（最大方塊 ${2 ** mx}）`, rid: Math.floor(Math.random() * 4294967296),
    ranking: [{ name: s.name, uid: s.uid || null, score: sc, left: false }], xp: [sc >= TF_XP_MIN ? TF_XP : 0], gs: [gsMk({}, { best: sc, tile: mx })] };   // best＝最高分、tile＝最大方塊指數（都取最大）
  tblLog(t, t.result.text);
  tblResetSeats(t);
}
// 進行中的盤面快照（m＝16 字元盤面、sc 分數、mx 最大方塊指數）：只轉給觀戰者與大螢幕（scrOut 傳進來的話，快照也放一份進去給大螢幕）。回 [[cid, msg]…]
function tfRelay(t, cid, msg, scrOut) {
  const [role, i] = tblFind(t, cid);
  if (t.game !== "g2048" || role !== "seat" || t.phase !== "playing" || !t.g) return [];
  if (typeof msg.m !== "string" || !/^[0-9a-h]{16}$/.test(msg.m) || !mzInt(msg.sc, 0, TF_SCORE_MAX) || !mzInt(msg.mx, 0, TF_TILE_MAX)) return [];
  const data = { t: "ttf", m: msg.m, sc: msg.sc, mx: msg.mx };
  t.seats[i].sc = msg.sc;
  if (scrOut) scrOut.push(data);
  return t.specs.filter(m => m.cid != null).map(m => [m.cid, data]);
}
// ---- 21 點（第 98 桌 t98，2026-11-24，使用者要求：隱藏區的賭博桌，1～8 位玩家，莊家跟小瑪莉一樣用隨機島主）----
// 賭桌型：**沒有「準備／開局」**——有人入座桌子就開著（phase 一直是 playing，沒人了才回大廳），一局一局自己輪下去，玩家隨時可以入座／離開。
// 一局四個階段（g.stage）：bet 下注（BJ_BET_MS，全員確定就提早發牌）→ play 玩家輪流（座位順序，每人 BJ_TURN_MS，逾時自動停牌）
// → result 莊家補牌與結算（BJ_RESULT_MS 後自動下一局）。規則：莊家 17 點（含軟 17）停牌；贏 1 賠 1、21 點（Blackjack，開局兩張）1 賠 1.5、平手退注、
// 莊家開局就 Blackjack 時只有 Blackjack 的玩家平手；玩家可要牌／停牌／雙倍（只有頭兩張、再下一份同額注、只拿一張）。**沒做**：分牌、保險、投降。
// 一次洗兩副牌（每局重洗）。籌碼：下注時原子扣款（登入者走 Registry /chips、訪客扣座位上的 session 餘額），結算時入帳（登入者的入帳先記在 g.credits，
// 動作結束時 bjFlush 一次送 Registry）；下注階段離座退注、發牌後離座＝放棄（算虧損）。虧損（總注 − 回收）離座時按 1 經驗值＝100 籌碼換成
// 「入座時抽到的島主」的經驗值（同小瑪莉，tableKick／tableLeave 的 maOwnerXp）。逾時由客戶端每秒送 timeout（伺服器核對 g.dl）。
// 與 tools/dev_server.py 的 bj_* 同一套，改規則兩邊一起改。
const BJ_MAX_BET = 10000, BJ_BET_MS = 15000, BJ_TURN_MS = 20000, BJ_RESULT_MS = 7000;
// 賭博桌不上大螢幕（2026-11-24 使用者定：賭博區都不轉播，但還是可以走到桌邊觀戰）：不進轉播清單、不會被自動選上。新增賭博遊戲時加進來（兩份伺服器一致）
const SCR_HIDDEN_GAMES = new Set(["mary", "blackjack", "slots", "fishslots", "sethslots", "journeyslots", "roulette", "sicbo", "mahjong"]);
const SINGLE_AUTO_GAMES = new Set(["mary", "slots", "fishslots", "sethslots", "journeyslots", "pinball", "breakout", "bubble", "g2048", "crowd", "zuma", "claw", "pusher", "barber"]);   // 單人機台：入座就自動開局（不用按「準備」；結算後想再玩一局還是按「準備」）
const CASINO_GAMES = new Set(["blackjack", "roulette", "sicbo"]);   // 賭桌型（沒有準備／開局流程，隨時入座離開）
const BJ_MSGS = new Set(["bbet", "bclr", "bok", "bhit", "bstand", "bdbl"]);
function bjTotal(cards) {   // 手牌點數：[點數, 是否軟牌]。A 算 11 或 1，J／Q／K 算 10
  let tot = 0, aces = 0;
  for (const c of cards) { const r = Number(c.slice(1)); if (r === 1) { aces++; tot += 11; } else tot += Math.min(r, 10); }
  while (tot > 21 && aces) { tot -= 10; aces--; }
  return [tot, aces > 0];
}
function bjDeck() { const d = []; for (let k = 0; k < 2; k++) for (const s of "SHDC") for (let r = 1; r <= 13; r++) d.push(`${s}${r}`); return shuffle(d); }
const bjResetSeat = (s, st = "") => Object.assign(s, { bet: 0, cards: [], st, dbl: false, res: null, pay: 0, ok: false });
function bjNewRound(t, now) {
  const g = t.g;
  Object.assign(g, { stage: "bet", dl: now + BJ_BET_MS, round: (g.round || 0) + 1, dealer: [], turn: -1, deck: [] });
  for (const s of t.seats) bjResetSeat(s);
}
function bjStart(t, now = Date.now()) {   // 第一個人入座：桌子開張，抽一位島主當莊家（桌子空了才換）
  const o = MARY_OWNERS[Math.floor(Math.random() * MARY_OWNERS.length)];
  t.g = { owner: o.id, stage: "bet", dl: now + BJ_BET_MS, round: 1, dealer: [], turn: -1, deck: [], credits: [] };
  t.result = null; t.phase = "playing"; t.turn = 0;
  for (const s of t.seats) { bjResetSeat(s); s.spent = 0; s.paid = 0; }
  tblLog(t, `21 點開桌（莊家：${o.name}）`);
}
function bjSeatNew(s, t) {   // 新入座的人：沒帳要記；下注階段可以直接下注，其他階段等下一局
  s.spent = 0; s.paid = 0;
  bjResetSeat(s, t.g.stage === "bet" ? "" : "wait");
}
function bjCredit(t, s, pay) {   // 結算入帳：訪客直接加在座位餘額；登入者先記在 g.credits（bjFlush 送 Registry）
  if (pay <= 0) return;
  s.paid += pay;
  if (s.uid) (t.g.credits || (t.g.credits = [])).push({ uid: s.uid, cid: s.cid, name: s.name || null, pay });   // 缺 credits 陣列時補上（避免機台開局漏初始化時 .push 炸掉、籌碼已扣卻通知不到）
  else {
    const before = s.chips || 0;
    s.chips = Math.min(CHIPS_MAX, before + pay);
    (t.g.guestCredits || (t.g.guestCredits = [])).push({ cid: s.cid, uid: null, name: s.name || null, before, delta: s.chips - before, after: s.chips });
  }
}
function bjDeal(t, now) {   // 發牌：下了注的人開局，其他人這局觀望。莊家一張明牌一張暗牌（結算前暗牌不送給客戶端）
  const g = t.g, act = t.seats.filter(s => s.bet > 0);
  if (!act.length) { g.dl = now + BJ_BET_MS; return; }   // 沒人下注：再等一輪
  for (const s of t.seats) s.st = s.bet > 0 ? "play" : "out";
  g.deck = bjDeck();
  for (let k = 0; k < 2; k++) { for (const s of act) s.cards.push(g.deck.pop()); g.dealer.push(g.deck.pop()); }
  for (const s of act) if (bjTotal(s.cards)[0] === 21) s.st = "bj";
  g.stage = "play";
  if (bjTotal(g.dealer)[0] === 21) {   // 莊家 Blackjack：沒人要玩了，直接結算
    for (const s of act) if (s.st === "play") s.st = "stand";
    bjDealer(t, now); return;
  }
  g.turn = -1;
  bjAdvance(t, 0, now);
}
function bjAdvance(t, start, now) {   // 輪到座位順序中從 start 起第一個還要動作的人；沒有就換莊家補牌結算
  const g = t.g;
  for (let k = start; k < t.seats.length; k++) if (t.seats[k].st === "play") { g.turn = k; g.dl = now + BJ_TURN_MS; return; }
  g.turn = -1;
  bjDealer(t, now);
}
function bjDealer(t, now) {   // 莊家亮牌補牌（17 點含軟 17 停牌）並結算所有人
  const g = t.g, act = t.seats.filter(s => ["stand", "bj", "bust"].includes(s.st));
  const nat = g.dealer.length === 2 && bjTotal(g.dealer)[0] === 21;
  if (act.some(s => s.st === "stand") && !nat) while (bjTotal(g.dealer)[0] < 17) g.dealer.push(g.deck.pop());
  const dt = bjTotal(g.dealer)[0];
  for (const s of act) {
    const pt = bjTotal(s.cards)[0];
    if (s.st === "bust") { s.res = "lose"; s.pay = 0; }
    else if (s.st === "bj") { if (nat) { s.res = "push"; s.pay = s.bet; } else { s.res = "bj"; s.pay = s.bet + Math.floor(s.bet * 3 / 2); } }
    else if (nat || (dt <= 21 && pt < dt)) { s.res = "lose"; s.pay = 0; }
    else if (dt > 21 || pt > dt) { s.res = "win"; s.pay = s.bet * 2; }
    else { s.res = "push"; s.pay = s.bet; }
    bjCredit(t, s, s.pay);
  }
  g.stage = "result"; g.turn = -1; g.dl = now + BJ_RESULT_MS;
  tblLog(t, `莊家 ${dt <= 21 ? dt : "爆牌"}：${act.filter(s => s.pay > s.bet).length} 人贏、${act.filter(s => s.res === "push").length} 人平手、${act.filter(s => s.res === "lose").length} 人輸`);
}
function bjDraw(t, s) { s.cards.push(t.g.deck.pop()); return bjTotal(s.cards)[0]; }
function bjOk(t, i, now) {   // 下好注按確定；全員下好注並確定就提早發牌
  const g = t.g, s = t.seats[i];
  if (!g || g.stage !== "bet" || s.bet <= 0 || s.ok) return [false, null];
  s.ok = true;
  if (t.seats.every(x => x.bet > 0 && x.ok)) bjDeal(t, now);
  return [true, null];
}
function bjAct(t, i, a, now) {   // 要牌／停牌：只有輪到自己時
  const g = t.g, s = t.seats[i];
  if (!g || g.stage !== "play" || g.turn !== i || s.st !== "play") return [false, null];
  if (a === "bhit") { const tot = bjDraw(t, s); if (tot > 21) s.st = "bust"; else if (tot === 21) s.st = "stand"; }
  else if (a === "bstand") s.st = "stand";
  else return [false, null];
  if (s.st !== "play") bjAdvance(t, i + 1, now);
  return [true, null];
}
function bjTimeout(t, now) {   // 逾時（客戶端每秒送 timeout）：下注逾時＝發牌、輪到的人逾時＝自動停牌、結果顯示完＝下一局。回是否有變化
  const g = t.g;
  if (t.game !== "blackjack" || t.phase !== "playing" || !g || now < g.dl) return false;
  if (g.stage === "bet") bjDeal(t, now);
  else if (g.stage === "play") {
    const i = g.turn;
    if (i >= 0 && i < t.seats.length) { t.seats[i].st = "stand"; tblLog(t, `${t.seats[i].name} 逾時，自動停牌`); bjAdvance(t, i + 1, now); }
    else bjAdvance(t, 0, now);
  } else bjNewRound(t, now);
  return true;
}
function bjLeave(t, i) {   // 21 點離座：下注階段退注、發牌後的注放棄（算虧損）；輪到的人離開換下一位。回 {uid, pot, owner, loss}（pot＝要退給登入者的注，由呼叫端入帳）
  const s = t.seats[i], g = t.g || {}, now = Date.now();
  let refund = 0;
  if (g.stage === "bet" && (s.bet || 0) > 0) { refund = s.bet; s.spent -= refund; s.bet = 0; }   // 訪客靠客戶端自己把餘額補回（下注階段 S.chips＝餘額＋下的注）
  const loss = Math.max(0, (s.spent || 0) - (s.paid || 0)), owner = g.owner || null;
  const turnWas = g.turn === i && g.stage === "play";
  t.seats.splice(i, 1);
  if (!t.seats.length) tblResetSeats(t);
  else if (t.g) {
    if (g.turn > i) g.turn--;
    if (turnWas) bjAdvance(t, i, now);
    else if (g.stage === "bet" && t.seats.every(x => x.bet > 0 && x.ok)) bjDeal(t, now);
  }
  return { uid: s.uid || null, pot: refund, owner, loss };
}
function bjView(t, cid, v) {
  const g = t.g, [role, i] = cid === SCR_CID ? ["spec", -1] : tblFind(t, cid);
  if (!g) return v;
  const hide = g.stage === "play";
  v.bj = {
    owner: g.owner, stage: g.stage, left: Math.max(0, g.dl - Date.now()), round: g.round, turn: g.turn,
    dealer: hide && g.dealer.length > 1 ? [g.dealer[0], null] : [...g.dealer],
    dt: g.dealer.length ? bjTotal(hide ? g.dealer.slice(0, 1) : g.dealer)[0] : 0,
    p: t.seats.map(s => ({ bet: s.bet || 0, cards: [...(s.cards || [])], st: s.st || "", dbl: !!s.dbl, res: s.res || null, pay: s.pay || 0, ok: !!s.ok, tot: s.cards && s.cards.length ? bjTotal(s.cards)[0] : 0 })),
    chips: role === "seat" ? Math.max(0, Math.floor(t.seats[i].chips || 0)) : null, maxBet: BJ_MAX_BET,
  };
  return v;
}

// ---- 吃角子老虎機（第 97 桌 t97，2026-11-24 放在小瑪莉左邊；2026-11-30 升級為 5×3、20 線、倍率 Wild ＋ Sticky Wild 免費遊戲）----
// 單人機台（GAME_LIMITS＝[1,1]，第二人自動觀戰）。入座就自動開局→slStart（抽一位島主當莊家，虧損換成島主經驗值，同小瑪莉）。
// 五條轉輪各有一條長 48 的環狀條帶（SL_RAW）。每次拉霸每條均勻抽停點：視窗由上到下是停點、停點+1、停點+2（繞回開頭）。
// 20 條固定線（SL_LINES），由左而右連續相同計分；線注＝總注÷20（SL_BETS 皆整除）。
// Wild（島主金冠，僅在 2/3/4 輪）：替代除 Scatter 外所有符號，參與連線時該線倍率 ×(1+Wild數)（最高 ×4）。
// Scatter（秘寶箱，不限線）：盤面任意 3/4/5 顆賠 2×/10×/50× 總注並觸發 8/12/15 次免費遊戲（FS 期間轉出 Wild 鎖定在原地成為 Sticky Wild，再開 3+ Scatter 加轉，上限 30 轉）。
// 基礎長期回收率約 93%（tools/slots_sim.py 驗證）。
// 暗池（純伺服器，slView 不送）：storage key `slpool`＝{pool, nextTrigger, releaseLeft}。平常走 SL_STRIPS；吐分期 Base Game 改走高熱條帶 SL_HOT_STRIPS。
// 離座／斷線若仍有未轉完的免費遊戲，slLeave 自動跑完剩餘免費轉並透過 pot 結算入帳。與 tools/dev_server.py 的 sl_* 同一套。
const SL_CODE = {
  C: "chicken", B: "bunny", F: "frog", S: "slime_grass",
  G: "goblin_grass", Z: "zombie_night", M: "golem_machine",
  D: "gold_dragon", W: "wild", T: "scatter",
};
const SL_RAW = [
  "CCBBFFSSCCBBFGZMTCCBBFFSSGGZMDCCBBFFSSCGZTBFFSSC",
  "CCBBFFSSWCCBBFGZMTCCBBFFSSWGGZMDCCBBFFSSCGZBFFSW",
  "CCBBFFSSWCCBBFGZMTCCBBFFSSWGGZMDCCBBFFSSCGZTBFFW",
  "CCBBFFSSWCCBBFGZMTCCBBFFSSWGGZMDCCBBFFSSCGZBFFSW",
  "CCBBFFSSCCBBFGZMTCCBBFFSSGGZMDCCBBFFSSCGZTBFFSSC",
];
const SL_FS_RAW = [
  "CCBBFFSSCCBBFGZMDCCBBFFSSGGZMTCCBBFFSSCGZBFFSSCC",
  "CCBBFFSSWCCBBFGZMDCCBBFFSSGGZMDCCBBFFSSCGZBWFFSC",
  "CCBBFFSSWCCBBFGZMDCCBBFFSSGGZMTCCBBFFSSCGZBWFFSC",
  "CCBBFFSSWCCBBFGZMDCCBBFFSSGGZMDCCBBFFSSCGZBWFFSC",
  "CCBBFFSSCCBBFGZMDCCBBFFSSGGZMTCCBBFFSSCGZBFFSSCC",
];
const SL_HOT_RAW = [
  "CCBBFFSGZMDTCBBFFSSGGZMDCCBBFGZMDTCCBBFFSSGGZMDC",
  "CCBBFFSWGZMDTCBBFFSWGGZMDCCBBFWGZMTCCBBFFSWGZMDC",
  "CCBBFFSWGZMDTCBBFFSWGGZMDCCBBFWGZMTCCBBFFSWGZMDC",
  "CCBBFFSWGZMDTCBBFFSWGGZMDCCBBFWGZMDCCBBFFSWGZMDC",
  "CCBBFFSGZMDTCBBFFSSGGZMDCCBBFGZMDTCCBBFFSSGGZMDC",
];
const SL_STRIPS = SL_RAW.map(s => [...s].map(c => SL_CODE[c]));
const SL_FS_STRIPS = SL_FS_RAW.map(s => [...s].map(c => SL_CODE[c]));
const SL_HOT_STRIPS = SL_HOT_RAW.map(s => [...s].map(c => SL_CODE[c]));
const SL_SYMS = ["chicken", "bunny", "frog", "slime_grass", "goblin_grass", "zombie_night", "golem_machine", "gold_dragon", "wild", "scatter"];
const SL_NM = {
  chicken: "咕咕雞", bunny: "跳跳兔", frog: "大肚蛙", slime_grass: "史萊姆",
  goblin_grass: "哥布林", zombie_night: "殭屍", golem_machine: "機械魔像",
  gold_dragon: "黃金肥龍", wild: "島主金冠", scatter: "秘寶箱",
};
const SL_PAY = {
  chicken:       { 3: 3,  4: 10,  5: 26 },
  bunny:         { 3: 4,  4: 12,  5: 36 },
  frog:          { 3: 5,  4: 16,  5: 48 },
  slime_grass:   { 3: 6,  4: 20,  5: 62 },
  goblin_grass:  { 3: 10, 4: 32,  5: 105 },
  zombie_night:  { 3: 12, 4: 44,  5: 145 },
  golem_machine: { 3: 16, 4: 60,  5: 195 },
  gold_dragon:   { 2: 4,  3: 27,  4: 112, 5: 390 },
};
const SL_SCATTER = { 3: [2, 8, 5], 4: [10, 12, 8], 5: [50, 15, 10] };   // 顆數 → [×總注, 免費轉數, 免費中加轉]
const SL_FS_MAX = 30;
const SL_BETS = [20, 100, 200, 1000, 2000, 10000];
const SL_LINES = [
  { name: "中橫", rows: [1, 1, 1, 1, 1] },
  { name: "上橫", rows: [0, 0, 0, 0, 0] },
  { name: "下橫", rows: [2, 2, 2, 2, 2] },
  { name: "V形",  rows: [0, 1, 2, 1, 0] },
  { name: "倒V",  rows: [2, 1, 0, 1, 2] },
  { name: "上凹", rows: [0, 0, 1, 0, 0] },
  { name: "下凸", rows: [2, 2, 1, 2, 2] },
  { name: "中上", rows: [1, 0, 0, 0, 1] },
  { name: "中下", rows: [1, 2, 2, 2, 1] },
  { name: "上梯", rows: [0, 1, 1, 1, 0] },
  { name: "下梯", rows: [2, 1, 1, 1, 2] },
  { name: "升坡", rows: [2, 2, 1, 0, 0] },
  { name: "降坡", rows: [0, 0, 1, 2, 2] },
  { name: "上波", rows: [1, 0, 1, 0, 1] },
  { name: "下波", rows: [1, 2, 1, 2, 1] },
  { name: "中拱", rows: [1, 1, 0, 1, 1] },
  { name: "中谷", rows: [1, 1, 2, 1, 1] },
  { name: "上折", rows: [0, 1, 0, 1, 0] },
  { name: "下折", rows: [2, 1, 2, 1, 2] },
  { name: "閃電", rows: [0, 2, 0, 2, 0] },
];
const SL_POOL_SEED = 500000;
function slWindow(strip, stop) {
  const n = strip.length;
  return [0, 1, 2].map(k => strip[(stop + k) % n]);
}
function slRollStrips(strips, rng = Math.random) {
  const stops = strips.map(strip => Math.floor(rng() * strip.length));
  return { stops, grid: stops.map((stop, r) => slWindow(strips[r], stop)) };
}
function slScore(grid, bet) {   // 20 條固定線由左而右計分，加上不限線 Scatter 獎金
  const lineBet = Math.floor(bet / SL_LINES.length), hits = [];
  let linePay = 0;
  SL_LINES.forEach((ln, i) => {
    const rows = ln.rows, sym = grid[0][rows[0]];
    if (sym === "scatter" || sym === "wild") return;
    let cnt = 1, wc = 0;
    for (let r = 1; r < 5; r++) {
      const cur = grid[r][rows[r]];
      if (cur === sym) cnt++;
      else if (cur === "wild") { cnt++; wc++; }
      else break;
    }
    const mul = (SL_PAY[sym] && SL_PAY[sym][cnt]) || 0;
    if (mul > 0) {
      const mult = 1 + wc, p = lineBet * mul * mult;
      linePay += p;
      hits.push({ i, sym, cnt, wc, mult, pay: p });
    }
  });
  const scCells = [];
  for (let r = 0; r < 5; r++) for (let row = 0; row < 3; row++) if (grid[r][row] === "scatter") scCells.push([r, row]);
  const scKey = Math.min(scCells.length, 5);
  const scPay = SL_SCATTER[scKey] ? bet * SL_SCATTER[scKey][0] : 0;
  return { pay: linePay + scPay, linePay, scPay, hits, scCells, scKey };
}
function slPoolNorm(raw) {   // 舊存檔缺欄位、或不是非負整數，就補預設（pool 0、門檻 50 萬、沒在吐分）
  const o = raw && typeof raw === "object" ? raw : {};
  const ok = (v, pred) => Number.isInteger(v) && pred(v);
  return {
    pool: ok(o.pool, v => v >= 0) ? o.pool : 0,
    nextTrigger: ok(o.nextTrigger, v => v > 0) ? o.nextTrigger : SL_POOL_SEED,
    releaseLeft: ok(o.releaseLeft, v => v >= 0) ? o.releaseLeft : 0,
  };
}
// ---- 賭狗榜（每台機器一份；2026-12-03）----
// 累計淨籌碼：入帳（正數）加、花掉的籌碼減、退注加回來。換人、最後一人離桌刪桌都不歸零。
// 正式站 storage key `gbdog`（跟 slpool 一樣獨立於牌桌）；畫面只送前三名名字與金額，不含暗池。
const GB_TOP = 3, GB_KEEP = 40;
function gbDogNorm(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [tid, mach] of Object.entries(raw)) {
    if (!/^t\d{1,3}$/.test(tid) || !mach || typeof mach !== "object") continue;
    const m = {};
    for (const [k, e] of Object.entries(mach)) {
      if (!e || typeof e !== "object" || !/^(u:|n:)/.test(k)) continue;
      const name = String(e.name || "").trim().slice(0, 12);
      const net = Math.trunc(Number(e.net));
      if (!name || !Number.isInteger(net) || net === 0) continue;
      m[k.slice(0, 48)] = { name, net };
    }
    gbTrim(m);
    if (Object.keys(m).length) out[tid] = m;
  }
  return out;
}
function gbKey(actor) {
  const uid = actor && actor.uid ? String(actor.uid).slice(0, 40) : "";
  const name = String((actor && actor.name) || "").trim().slice(0, 12);
  if (uid) return "u:" + uid;
  if (name) return "n:" + name;
  return "";
}
function gbTrim(mach) {
  const keys = Object.keys(mach);
  if (keys.length <= GB_KEEP) return;
  keys.sort((a, b) => Math.abs(mach[a].net) - Math.abs(mach[b].net));
  for (const k of keys.slice(0, keys.length - GB_KEEP)) delete mach[k];
}
function gbDogView(store, tid) {   // 只含名字與淨額。不放 pool／nextTrigger／releaseLeft
  const rows = Object.values((store && store[tid]) || {});
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), "zh-Hant");
  const win = rows.filter(r => r.net > 0).sort((a, b) => b.net - a.net || byName(a, b)).slice(0, GB_TOP);
  const lose = rows.filter(r => r.net < 0).sort((a, b) => a.net - b.net || byName(a, b)).slice(0, GB_TOP);
  return { win: win.map(r => ({ name: r.name, n: r.net })), lose: lose.map(r => ({ name: r.name, n: r.net })) };
}
function slApplyPool(pool, betSpent, win, rng = Math.random) {   // 每把都先記 pool。吐分中淨贏才扣 releaseLeft；吐完 pool 不歸零，門檻改成 pool+50 萬
  const was = pool.releaseLeft > 0;
  pool.pool = Math.max(0, pool.pool + betSpent - win);
  if (was) {
    if (win > betSpent) pool.releaseLeft -= (win - betSpent);
    if (pool.releaseLeft <= 0 || pool.pool <= 0) { pool.releaseLeft = 0; pool.nextTrigger = pool.pool + SL_POOL_SEED; }
  } else if (pool.pool >= pool.nextTrigger) pool.releaseLeft = Math.floor(pool.pool * (0.50 + rng() * 0.10));
  return pool;
}
function slStart(t) {
  const o = MARY_OWNERS[Math.floor(Math.random() * MARY_OWNERS.length)];
  t.g = { owner: o.id, seq: 0, last: null, credits: [], fsLeft: 0, fsTotal: 0, fsBet: 200, fsWin: 0, sticky: [] };
  t.result = null; t.phase = "playing"; t.turn = 0;
  for (const s of t.seats) { s.ready = false; s.left = false; s.spent = 0; s.paid = 0; }
  tblLog(t, `${t.seats[0].name} 開始吃角子老虎機（莊家：${o.name}）`);
}
function slLeave(t, i) {   // 離座／斷線保護：若尚有未轉完的免費遊戲，自動跑完剩餘免費轉並透過 pot 結算入帳
  const s = t.seats[i], g = t.g || {};
  let pot = 0;
  if ((g.fsLeft || 0) > 0) {
    const bet = g.fsBet || 200;
    const stickySet = new Set((g.sticky || []).map(([r, row]) => `${r},${row}`));
    let left = g.fsLeft, total = g.fsTotal || left;
    while (left > 0) {
      left--;
      const { grid } = slRollStrips(SL_FS_STRIPS);
      for (let r = 1; r <= 3; r++) for (let row = 0; row < 3; row++) {
        const k = `${r},${row}`;
        if (stickySet.has(k)) grid[r][row] = "wild";
        else if (grid[r][row] === "wild") stickySet.add(k);
      }
      const scored = slScore(grid, bet);
      pot += scored.pay;
      if (SL_SCATTER[scored.scKey] && total < SL_FS_MAX) {
        const add = Math.min(SL_SCATTER[scored.scKey][2], SL_FS_MAX - total);
        left += add; total += add;
      }
    }
    s.paid = (s.paid || 0) + pot;
  }
  const loss = Math.max(0, (s.spent || 0) - (s.paid || 0)), owner = g.owner || null;
  t.seats.splice(i, 1);
  if (!t.seats.length) tblResetSeats(t);
  return { uid: s.uid || null, pot, owner, loss };
}
function slView(t, cid, v) {   // 不放暗池（pool／nextTrigger／releaseLeft）。那些只在 DO storage `slpool`
  const g = t.g, [role, i] = cid === SCR_CID ? ["spec", -1] : tblFind(t, cid);
  v.sl = {
    owner: g ? g.owner : null, seq: g ? g.seq : 0, last: g ? g.last : null,
    bets: SL_BETS, syms: SL_SYMS, strips: SL_STRIPS, pay: SL_PAY, scatter: SL_SCATTER, lines: SL_LINES,
    fs: {
      left: g ? (g.fsLeft || 0) : 0, total: g ? (g.fsTotal || 0) : 0,
      bet: g ? (g.fsBet || 200) : 200, win: g ? (g.fsWin || 0) : 0,
      sticky: g ? (g.sticky || []) : [],
    },
    chips: role === "seat" ? Math.max(0, Math.floor(t.seats[i].chips || 0)) : null,
  };
  return v;
}
// ---- 大漁滿載・豐收祭（第 95 桌 t95，2026-12-01，第二台和風大漁老虎機：5×4、20 線、賞金魚收集＋漁夫升階＋神釣/水雷逆轉）----
// 獨立暗池 storage key `fspool`，結構與 slpool 相同。基礎長期 RTP 約 93%（tools/fishslots_sim.py 驗證）。與 tools/dev_server.py 的 fsl_* 同一套。
const FSL_CODE = {
  P: "pearl_starfish", C: "conch", O: "octopus", U: "pufferfish",
  L: "lobster", K: "king_crab", T: "golden_turtle", W: "starlight_whale",
  F: "money_fish", S: "flag", M: "fisherman",
};
const FSL_RAW = [
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCSOOKTW",
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCOSOKTW",
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCCOOKTW",
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCOSOKTW",
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCCOOKTW",
];
const FSL_FS_RAW = [
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTMFPPCCOOUUPPCCOOLKW",
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTMFPPCCOOUUPPCCOOLKW",
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTMFPPCCOOUUPPCCOOLKW",
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTWPPCCOOUUFPPCCOOLKW",
  "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTMFPPCCOOUUPPCCOOLKW",
];
const FSL_HOT_RAW = [
  "PPCCOOULKTSWWFPPCCOOUUFLKTSWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",
  "PPCCOOULKTSWWFPPCCOOUUFLKTSWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",
  "PPCCOOULKTSWWFPPCCOOUUFLKTSWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",
  "PPCCOOULKTSWWFPPCCOOUUFLKTWWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",
  "PPCCOOULKTSWWFPPCCOOUUFLKTSWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",
];
const FSL_STRIPS = FSL_RAW.map(s => [...s].map(c => FSL_CODE[c]));
const FSL_FS_STRIPS = FSL_FS_RAW.map(s => [...s].map(c => FSL_CODE[c]));
const FSL_HOT_STRIPS = FSL_HOT_RAW.map(s => [...s].map(c => FSL_CODE[c]));
const FSL_PAY = {
  pearl_starfish:  { 3: 8,  4: 26,  5: 85 },
  conch:           { 3: 10, 4: 34,  5: 105 },
  octopus:         { 3: 11, 4: 40,  5: 130 },
  pufferfish:      { 3: 14, 4: 50,  5: 165 },
  money_fish:      { 3: 10, 4: 36,  5: 115 },
  lobster:         { 3: 25, 4: 90,  5: 300 },
  king_crab:       { 3: 32, 4: 115, 5: 400 },
  golden_turtle:   { 3: 45, 4: 160, 5: 540 },
  starlight_whale: { 2: 11, 3: 75,  4: 300, 5: 1000 },
};
const FSL_FISH_VALS = [
  ["clownfish", 1, 50], ["clownfish", 2, 30], ["rainbow_koi", 5, 12],
  ["sailfish", 10, 5.0], ["goldfish_king", 25, 2.3], ["goldfish_king", 50, 0.7], ["goldfish_king", 100, 0.2],
];
const FSL_FISH_W_SUM = FSL_FISH_VALS.reduce((a, x) => a + x[2], 0);
const FSL_SCATTER_FS = { 3: 10, 4: 15, 5: 20 };
const FSL_STAGE_MULTS = [1, 2, 3, 10];
const FSL_BETS = [20, 100, 200, 1000, 2000, 10000];
const FSL_LINES = [
  { name: "上橫", rows: [0, 0, 0, 0, 0] }, { name: "中上", rows: [1, 1, 1, 1, 1] },
  { name: "中下", rows: [2, 2, 2, 2, 2] }, { name: "下橫", rows: [3, 3, 3, 3, 3] },
  { name: "上V",  rows: [0, 1, 2, 1, 0] }, { name: "下V",  rows: [3, 2, 1, 2, 3] },
  { name: "深V",  rows: [1, 2, 3, 2, 1] }, { name: "高拱", rows: [2, 1, 0, 1, 2] },
  { name: "長降", rows: [0, 0, 1, 2, 3] }, { name: "長升", rows: [3, 3, 2, 1, 0] },
  { name: "上梯", rows: [0, 1, 1, 1, 0] }, { name: "下梯", rows: [3, 2, 2, 2, 3] },
  { name: "上凹", rows: [1, 0, 0, 0, 1] }, { name: "下凸", rows: [2, 3, 3, 3, 2] },
  { name: "上波", rows: [0, 1, 0, 1, 0] }, { name: "下波", rows: [3, 2, 3, 2, 3] },
  { name: "中波", rows: [1, 2, 1, 2, 1] }, { name: "反波", rows: [2, 1, 2, 1, 2] },
  { name: "大浪", rows: [0, 2, 3, 2, 0] }, { name: "反浪", rows: [3, 1, 0, 1, 3] },
];
function fslRollFishVal(rng = Math.random) {
  let x = rng() * FSL_FISH_W_SUM;
  for (const [sp, mul, w] of FSL_FISH_VALS) { x -= w; if (x <= 0) return [sp, mul]; }
  return [FSL_FISH_VALS[0][0], FSL_FISH_VALS[0][1]];
}
function fslRollStrips(strips, rng = Math.random) {
  const stops = strips.map(st => Math.floor(rng() * st.length));
  const grid = stops.map((stop, r) => [0, 1, 2, 3].map(k => strips[r][(stop + k) % strips[r].length]));
  const fvals = [], fimgs = [];
  for (let r = 0; r < 5; r++) {
    const vc = [], ic = [];
    for (let row = 0; row < 4; row++) {
      if (grid[r][row] === "money_fish") { const [sp, mul] = fslRollFishVal(rng); vc.push(mul); ic.push(sp); }
      else { vc.push(0); ic.push(null); }
    }
    fvals.push(vc); fimgs.push(ic);
  }
  return { stops, grid, fvals, fimgs };
}
function fslScoreLines(grid, bet) {
  const lineBet = Math.floor(bet / FSL_LINES.length), hits = [];
  let pay = 0;
  FSL_LINES.forEach((ln, i) => {
    const rows = ln.rows;
    let sym = null;
    for (let r = 0; r < 5; r++) {
      const cur = grid[r][rows[r]];
      if (cur === "flag") { sym = null; break; }
      if (cur !== "fisherman") { sym = cur; break; }
    }
    if (!sym) return;
    let cnt = 0;
    for (let r = 0; r < 5; r++) {
      const cur = grid[r][rows[r]];
      if (cur === sym || cur === "fisherman") cnt++; else break;
    }
    const mul = (FSL_PAY[sym] && FSL_PAY[sym][cnt]) || 0;
    if (mul > 0) { const p = lineBet * mul; pay += p; hits.push({ i, sym, cnt, pay: p }); }
  });
  return { pay, hits };
}
function fslStart(t) {
  const o = MARY_OWNERS[Math.floor(Math.random() * MARY_OWNERS.length)];
  t.g = { owner: o.id, seq: 0, last: null, credits: [], fsLeft: 0, fsTotal: 0, fsBet: 200, fsWin: 0, men: 0, stage: 0 };
  t.result = null; t.phase = "playing"; t.turn = 0;
  for (const s of t.seats) { s.ready = false; s.left = false; s.spent = 0; s.paid = 0; }
  tblLog(t, `${t.seats[0].name} 開始大漁滿載・豐收祭（莊家：${o.name}）`);
}
function fslLeave(t, i) {   // 離座／斷線保護：自動跑完剩餘免費轉並透過 pot 結算入帳
  const s = t.seats[i], g = t.g || {};
  let pot = 0;
  if ((g.fsLeft || 0) > 0) {
    const bet = g.fsBet || 200;
    let left = g.fsLeft, menTotal = g.men || 0, stage = g.stage || 0;
    while (left > 0) {
      left--;
      const { grid, fvals } = fslRollStrips(FSL_FS_STRIPS);
      let men = [], fishes = [];
      for (let r = 0; r < 5; r++) for (let rw = 0; rw < 4; rw++) {
        if (grid[r][rw] === "fisherman") men.push([r, rw]);
        else if (grid[r][rw] === "money_fish") fishes.push([r, rw]);
      }
      if (men.length && !fishes.length && Math.random() < 0.35) {
        const cands = [];
        for (let r = 0; r < 5; r++) for (let rw = 0; rw < 4; rw++) if (grid[r][rw] !== "fisherman") cands.push([r, rw]);
        const n = Math.min(2 + Math.floor(Math.random() * 2), cands.length);
        for (let k = 0; k < n; k++) {
          const idx = Math.floor(Math.random() * cands.length), [r, rw] = cands.splice(idx, 1)[0];
          const [, mul] = fslRollFishVal(); grid[r][rw] = "money_fish"; fvals[r][rw] = mul; fishes.push([r, rw]);
        }
      } else if (!men.length && fishes.length >= 3 && Math.random() < 0.14) {
        const cands = [];
        for (let r = 0; r < 5; r++) for (let rw = 0; rw < 4; rw++) if (grid[r][rw] !== "money_fish") cands.push([r, rw]);
        if (cands.length) { const [r, rw] = cands[Math.floor(Math.random() * cands.length)]; grid[r][rw] = "fisherman"; men.push([r, rw]); }
      }
      const lp = fslScoreLines(grid, bet).pay;
      let cp = 0;
      if (men.length) {
        if (fishes.length) cp = fishes.reduce((a, [r, rw]) => a + fvals[r][rw] * bet, 0) * men.length * FSL_STAGE_MULTS[stage];
        menTotal += men.length;
        const ns = Math.min(3, Math.floor(menTotal / 4));
        if (ns > stage) { left += (ns - stage) * 10; stage = ns; }
      }
      pot += lp + cp;
    }
    s.paid = (s.paid || 0) + pot;
  }
  const loss = Math.max(0, (s.spent || 0) - (s.paid || 0)), owner = g.owner || null;
  t.seats.splice(i, 1);
  if (!t.seats.length) tblResetSeats(t);
  return { uid: s.uid || null, pot, owner, loss };
}
function fslView(t, cid, v) {
  const g = t.g, [role, i] = cid === SCR_CID ? ["spec", -1] : tblFind(t, cid);
  const stage = g ? (g.stage || 0) : 0;
  v.fsl = {
    owner: g ? g.owner : null, seq: g ? g.seq : 0, last: g ? g.last : null,
    bets: FSL_BETS, strips: FSL_STRIPS, pay: FSL_PAY, lines: FSL_LINES,
    fs: {
      left: g ? (g.fsLeft || 0) : 0, total: g ? (g.fsTotal || 0) : 0,
      bet: g ? (g.fsBet || 200) : 200, win: g ? (g.fsWin || 0) : 0,
      men: g ? (g.men || 0) : 0, stage, mult: FSL_STAGE_MULTS[stage],
    },
    chips: role === "seat" ? Math.max(0, Math.floor(t.seats[i].chips || 0)) : null,
  };
  return v;
}
// ---- 戰神賽特・沙漠秘境（第 94 桌 t94，2026-12-02，第三台老虎機：古埃及 6×5 全盤消除＋連鎖掉落＋靈魂之火最高 ×500＋免費倍數永久累積＋100× 買免費）----
// 獨立暗池 storage key `sspool`，結構與 slpool 相同。與 tools/dev_server.py 的 st_* 同一套。
const ST_BETS = [20, 100, 200, 1000, 2000, 10000];
const ST_BUY_MULT = 100, ST_MAX_MULT = 51000, ST_FS_INIT = 15, ST_FS_RETRIG = 5, ST_FS_CAP = 50;
const ST_W_BASE = [
  ["blue_gem", 17.2], ["green_gem", 15.8], ["purple_gem", 14.2], ["red_gem", 12.8], ["amber_gem", 11.2],
  ["ankh", 9.0], ["eye", 7.6], ["anubis", 6.2], ["pharaoh", 4.8], ["scarab", 1.98], ["orb", 0.95],
];
const ST_W_FS = [
  ["blue_gem", 16.8], ["green_gem", 15.4], ["purple_gem", 14.0], ["red_gem", 12.4], ["amber_gem", 11.0],
  ["ankh", 8.8], ["eye", 7.5], ["anubis", 6.2], ["pharaoh", 4.8], ["scarab", 1.65], ["orb", 6.00],
];
const ST_W_HOT = [
  ["blue_gem", 16.4], ["green_gem", 15.0], ["purple_gem", 13.6], ["red_gem", 12.2], ["amber_gem", 10.8],
  ["ankh", 9.2], ["eye", 7.9], ["anubis", 6.6], ["pharaoh", 5.2], ["scarab", 2.55], ["orb", 1.85],
];
const ST_PAY = {
  blue_gem:   [0.18, 0.55,  1.60],
  green_gem:  [0.25, 0.72,  2.30],
  purple_gem: [0.35, 0.95,  3.40],
  red_gem:    [0.50, 1.25,  5.00],
  amber_gem:  [0.70, 1.65,  7.00],
  ankh:       [1.10, 2.50, 10.50],
  eye:        [1.60, 4.20, 15.00],
  anubis:     [2.40, 7.20, 24.00],
  pharaoh:    [5.00, 15.0, 45.00],
};
const ST_SCATTER_PAY = { 4: 3.0, 5: 5.0, 6: 100.0 };
const ST_ORB_VALS = [
  [2, 28.0], [3, 20.0], [4, 14.0], [5, 11.0], [6, 7.5], [8, 5.5], [10, 4.2], [12, 2.8],
  [15, 2.1], [20, 1.5], [25, 1.1], [50, 0.75], [100, 0.40], [250, 0.18], [500, 0.10],
];
const ST_W_BASE_SUM = ST_W_BASE.reduce((a, b) => a + b[1], 0);
const ST_W_FS_SUM = ST_W_FS.reduce((a, b) => a + b[1], 0);
const ST_W_HOT_SUM = ST_W_HOT.reduce((a, b) => a + b[1], 0);
const ST_ORB_SUM = ST_ORB_VALS.reduce((a, b) => a + b[1], 0);
function stPick(table, total) {
  let x = Math.random() * total;
  for (const [k, w] of table) { x -= w; if (x <= 0) return k; }
  return table[table.length - 1][0];
}
function stPayMult(sym, cnt) {
  const row = ST_PAY[sym];
  return cnt >= 12 ? row[2] : cnt >= 10 ? row[1] : row[0];
}
function stRunTumble(table, total, bet, forceScatters = 0) {
  const cols = [], orbs = [];
  for (let c = 0; c < 6; c++) {
    const col = [], ocol = [];
    for (let r = 0; r < 5; r++) {
      const s = stPick(table, total);
      col.push(s); ocol.push(s === "orb" ? stPick(ST_ORB_VALS, ST_ORB_SUM) : 0);
    }
    cols.push(col); orbs.push(ocol);
  }
  if (forceScatters > 0) {
    const idx = [0, 1, 2, 3, 4, 5];
    for (let k = idx.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [idx[k], idx[j]] = [idx[j], idx[k]]; }
    for (let k = 0; k < Math.min(6, forceScatters); k++) {
      const c = idx[k], r = Math.floor(Math.random() * 5);
      cols[c][r] = "scarab"; orbs[c][r] = 0;
    }
  }
  const steps = [];
  let tumblePay = 0;
  for (let loop = 0; loop < 25; loop++) {
    const counts = {};
    for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) {
      const s = cols[c][r];
      if (ST_PAY[s]) counts[s] = (counts[s] || 0) + 1;
    }
    const winSyms = Object.keys(counts).filter(s => counts[s] >= 8);
    if (!winSyms.length) break;
    const wins = [];
    let stepPay = 0;
    for (const s of winSyms) {
      const cells = [];
      for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) if (cols[c][r] === s) cells.push([c, r]);
      const p = Math.round(bet * stPayMult(s, cells.length));
      stepPay += p;
      wins.push({ sym: s, cnt: cells.length, pay: p, cells });
    }
    tumblePay += stepPay;
    steps.push({ grid: cols.map(col => [...col]), orbs: orbs.map(ocol => [...ocol]), wins, stepPay });
    const wset = new Set(winSyms);
    for (let c = 0; c < 6; c++) {
      const ks = [], ko = [];
      for (let r = 0; r < 5; r++) if (!wset.has(cols[c][r])) { ks.push(cols[c][r]); ko.push(orbs[c][r]); }
      const need = 5 - ks.length, ns = [], no = [];
      for (let k = 0; k < need; k++) {
        const s = stPick(table, total);
        ns.push(s); no.push(s === "orb" ? stPick(ST_ORB_VALS, ST_ORB_SUM) : 0);
      }
      cols[c] = ns.concat(ks); orbs[c] = no.concat(ko);
    }
  }
  const scCells = [], orbCells = [];
  let orbSum = 0;
  for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) {
    if (cols[c][r] === "scarab") scCells.push([c, r]);
    else if (cols[c][r] === "orb" && orbs[c][r] > 0) { orbCells.push([c, r, orbs[c][r]]); orbSum += orbs[c][r]; }
  }
  return { steps, finalGrid: cols, finalOrbs: orbs, tumblePay, orbSum, orbCells, scCells };
}
function stStart(t) {
  const o = MARY_OWNERS[Math.floor(Math.random() * MARY_OWNERS.length)];
  t.g = { owner: o.id, seq: 0, last: null, credits: [], fsLeft: 0, fsTotal: 0, fsBet: 200, fsWin: 0, fsMult: 0 };
  t.result = null; t.phase = "playing"; t.turn = 0;
  for (const s of t.seats) { s.ready = false; s.left = false; s.spent = 0; s.paid = 0; }
  tblLog(t, `${t.seats[0].name} 進入戰神賽特・沙漠秘境（莊家：${o.name}）`);
}
function stLeave(t, i) {   // 離座／斷線保護：自動跑完剩餘免費轉並透過 pot 結算入帳
  const s = t.seats[i], g = t.g || {};
  let pot = 0;
  if ((g.fsLeft || 0) > 0) {
    const bet = g.fsBet || 200;
    let left = g.fsLeft, total = g.fsTotal || left, fsMult = g.fsMult || 0;
    while (left > 0) {
      left--;
      const res = stRunTumble(ST_W_FS, ST_W_FS_SUM, bet);
      if (res.tumblePay > 0) {
        let eff;
        if (res.orbSum > 0) { fsMult += res.orbSum; eff = fsMult; } else eff = Math.max(1, fsMult);
        pot += Math.floor(Math.min(bet * ST_MAX_MULT, res.tumblePay * eff));
      }
      if (res.scCells.length >= 3 && total < ST_FS_CAP) {
        const add = Math.min(ST_FS_RETRIG, ST_FS_CAP - total);
        left += add; total += add;
      }
    }
    g.fsLeft = 0; g.fsMult = fsMult;
    if (pot > 0) s.won = (s.won || 0) + pot;
  }
  const loss = Math.max(0, (s.spent || 0) - (s.won || 0));
  const res = { uid: s.uid, name: s.name, pot, loss, owner: g.owner };
  t.seats.splice(i, 1); if (!t.seats.length) tblResetSeats(t);
  return res;
}

function jyLeave(t, i) {
  const s = t.seats[i], g = t.g || {};
  let pot = 0;
  // 未答問答：hold 視同領獎；risk 視同跳過
  if (g.quiz) {
    const r = jyResolveQuiz(g, null);
    if (r.ok && r.delta > 0) pot += r.delta;
  }
  pot += jySimFsRemain(g);
  if (pot > 0) { s.won = (s.won || 0) + pot; s.paid = (s.paid || 0) + pot; }
  const loss = Math.max(0, (s.spent || 0) - (s.won || 0));
  const res = { uid: s.uid, name: s.name, pot, loss, owner: g.owner };
  t.seats.splice(i, 1); if (!t.seats.length) tblResetSeats(t);
  return res;
}

function stView(t, cid, v) {
  const g = t.g, [role, i] = cid === SCR_CID ? ["spec", -1] : tblFind(t, cid);
  v.st = {
    owner: g ? g.owner : null, seq: g ? g.seq : 0, last: g ? g.last : null,
    bets: ST_BETS, buyMult: ST_BUY_MULT, pay: ST_PAY,
    fs: {
      left: g ? (g.fsLeft || 0) : 0, total: g ? (g.fsTotal || 0) : 0,
      bet: g ? (g.fsBet || 200) : 200, win: g ? (g.fsWin || 0) : 0, mult: g ? (g.fsMult || 0) : 0,
    },
    chips: role === "seat" ? Math.max(0, Math.floor(t.seats[i].chips || 0)) : null,
  };
  return v;
}
// ---- 輪盤（第 96 桌 t96，2026-11-24，使用者要求：放在 21 點右邊，紅黑格子的那種）----
// 賭桌型（同 21 點：沒有準備流程、1～8 人、隨時入座離開）。歐式輪盤 0～36，0 綠、RO_RED 紅、其餘黑。一局：bet 下注 25 秒（全員確定提早開球）→ result 開球與結算 9 秒 → 下一局。
// 下注鍵：n0～n36（單一數字 ×37，含本金總賠率）、red／black／odd／even／low（1～18）／high（19～36）×2、d1／d2／d3（三打）×3、c1／c2／c3（三直欄：除 3 餘 1／2／0）×3；
// 開出 0 時只有押 0 的人贏，外圍注（紅黑／單雙／大小／三打／三直欄）退回本金（2026-12-03 使用者要求接近 100%）。單格上限 RO_MAX_SPOT、一局總注上限 RO_MAX_TOTAL。扣款／退注／入帳與離座虧損換島主經驗值同 21 點（共用 bjSpend／bjGive／bjCredit／bjFlush）。每種下注回收率都剛好 100%（37/37）。
// 訊息：rbet {k, n}（n＞0＝在 k 加 n 份注；n＜0＝在 k 退 |n| 份注、最多退到 0，開球前最後 RO_UNBET_LOCK_MS 不能退）／rclr（清空退注）／rrep（照上一局重押）／rok（確定）；逾時與 21 點共用 timeout。與 tools/dev_server.py 的 ro_* 同一套。
const RO_MAX_SPOT = 10000, RO_MAX_TOTAL = 50000, RO_BET_MS = 25000, RO_RESULT_MS = 9000, RO_UNBET_LOCK_MS = 1000;   // RO_UNBET_LOCK_MS：開球前最後 1 秒不能退注（2026-12-03 使用者要求）
const RO_RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const RO_KEYS = new Set([...Array.from({ length: 37 }, (_, k) => `n${k}`), "red", "black", "odd", "even", "low", "high", "d1", "d2", "d3", "c1", "c2", "c3"]);
const RO_MSGS = new Set(["rbet", "rclr", "rrep", "rok"]);
// ---- 骰寶 Sic Bo（第 93 桌 t93，2026-12-03，使用者要求：放在麻將旁邊、RTP 100%）----
// 跟輪盤共用整套賭桌流程（ro* 函式、rbet／rclr／rrep／rok 訊息、bjSpend／bjGive／bjCredit／bjFlush 扣款入帳）：只有「下注鍵」「怎麼開」「怎麼賠」不同。
// 三顆骰子（1～6）。每種下注鍵都精確 100%（總賠率＝含本金；[num, den]＝押注 ×num÷den，押注一律是 10 的倍數所以一定除得盡）：
//   u1～u6 單骰：開出 1／2／3 顆 → ×2／×3／×21；small（4～10）／big（11～17）：×2，三顆同號（圍骰）退回本金（×1）；odd／even（總和單雙）×2；
//   any3 任意圍骰 ×36；t1～t6 指定圍骰 ×216；p1～p6 指定對子（至少 2 顆是該號）×27/2；m12…m56 兩骰組合（兩個號碼都有出現）×36/5；
//   s4／s5／s6／s7／s10／s11／s14／s15／s16／s17 總和：×72／×36／×108/5／×72/5／×8；s8／s13 ×10、s9／s12 ×17/2（RTP 97.2%／98.4%）。
// 與 tools/dev_server.py 的 SB_*／sb_mult 同一套，改規則兩邊一起改。
const SB_SUMS = { 4: [72, 1], 5: [36, 1], 6: [108, 5], 7: [72, 5], 8: [10, 1], 9: [17, 2], 10: [8, 1], 11: [8, 1], 12: [17, 2], 13: [10, 1], 14: [72, 5], 15: [108, 5], 16: [36, 1], 17: [72, 1] };
const SB_KEYS = new Set([
  ...[1, 2, 3, 4, 5, 6].flatMap(k => [`u${k}`, `t${k}`, `p${k}`]),
  ...[1, 2, 3, 4, 5, 6].flatMap(a => [1, 2, 3, 4, 5, 6].filter(b => b > a).map(b => `m${a}${b}`)),
  ...Object.keys(SB_SUMS).map(k => `s${k}`), "small", "big", "odd", "even", "any3"]);
const RO_GAMES = new Set(["roulette", "sicbo"]);   // 共用 ro* 流程的賭桌
const SB_UNIT = 10;   // 骰寶押注單位（最小籌碼）：所有賠率的分母（2、5）都整除它，賠付一定是整數
function sbMult(key, dice) {   // 某個骰寶下注鍵在開出 dice（三顆）時的總賠率 [num, den]（含本金，沒中 [0, 1]）
  const tot = dice[0] + dice[1] + dice[2], tri = dice[0] === dice[1] && dice[1] === dice[2];
  switch (key) {
    case "small": return tri ? [1, 1] : tot >= 4 && tot <= 10 ? [2, 1] : [0, 1];
    case "big": return tri ? [1, 1] : tot >= 11 && tot <= 17 ? [2, 1] : [0, 1];
    case "odd": return tot % 2 === 1 ? [2, 1] : [0, 1];
    case "even": return tot % 2 === 0 ? [2, 1] : [0, 1];
    case "any3": return tri ? [36, 1] : [0, 1];
  }
  const c = key[0], n = Number(key.slice(1));
  if (c === "u") return [[0, 1], [2, 1], [3, 1], [21, 1]][dice.filter(x => x === n).length];
  if (c === "t") return tri && dice[0] === n ? [216, 1] : [0, 1];
  if (c === "p") return dice.filter(x => x === n).length >= 2 ? [27, 2] : [0, 1];
  if (c === "m") return dice.includes(Number(key[1])) && dice.includes(Number(key[2])) ? [36, 5] : [0, 1];
  if (c === "s") return tot === n ? SB_SUMS[n] : [0, 1];
  return [0, 1];
}
const sbPay = (bets, dice) => Object.entries(bets).reduce((a, [k, amt]) => { const [num, den] = sbMult(k, dice); return a + Math.floor(amt * num / den); }, 0);   // 押注是 10 的倍數，除得盡
function roMult(key, n) {   // 某個下注鍵在開出 n 時的總賠率（含本金，沒中 0）
  if (key[0] === "n") return Number(key.slice(1)) === n ? 37 : 0;
  if (n === 0) return 1;   // 外圍注遇 0 退回本金（不輸不贏）
  const red = RO_RED.has(n);
  switch (key) {
    case "red": return red ? 2 : 0; case "black": return red ? 0 : 2;
    case "odd": return n % 2 === 1 ? 2 : 0; case "even": return n % 2 === 0 ? 2 : 0;
    case "low": return n <= 18 ? 2 : 0; case "high": return n >= 19 ? 2 : 0;
    case "d1": return n <= 12 ? 3 : 0; case "d2": return n >= 13 && n <= 24 ? 3 : 0; case "d3": return n >= 25 ? 3 : 0;
    case "c1": return n % 3 === 1 ? 3 : 0; case "c2": return n % 3 === 2 ? 3 : 0; case "c3": return n % 3 === 0 ? 3 : 0;
  }
  return 0;
}
const roResetSeat = (s, st = "") => Object.assign(s, { bets: {}, bet: 0, ok: false, pay: 0, res: null, st });
function roNewRound(t, now) {
  const g = t.g;
  Object.assign(g, { stage: "bet", dl: now + RO_BET_MS, round: (g.round || 0) + 1, result: null });
  for (const s of t.seats) roResetSeat(s);
}
function roStart(t, now = Date.now()) {
  const o = MARY_OWNERS[Math.floor(Math.random() * MARY_OWNERS.length)];
  t.g = { owner: o.id, stage: "bet", dl: now + RO_BET_MS, round: 1, result: null, hist: [], credits: [] };   // 骰寶：result 是三顆骰子 [a, b, c]
  t.result = null; t.phase = "playing"; t.turn = 0;
  for (const s of t.seats) { roResetSeat(s); s.spent = 0; s.paid = 0; s.last = {}; }
  tblLog(t, `${t.game === "sicbo" ? "骰寶" : "輪盤"}開桌（莊家：${o.name}）`);
}
function roSeatNew(s) { s.spent = 0; s.paid = 0; s.last = {}; roResetSeat(s); }
function roSpin(t, now) {   // 開球並結算：每人每個下注鍵照開出的號碼算賠，入帳（登入者記在 g.credits，bjFlush 送 Registry）
  const g = t.g, sic = t.game === "sicbo", n = sic ? [1, 2, 3].map(() => 1 + Math.floor(Math.random() * 6)) : Math.floor(Math.random() * 37);
  g.result = n; g.hist = [...(g.hist || []), n].slice(-12);
  for (const s of t.seats) {
    if (!(s.bet > 0)) { s.st = "out"; s.res = null; s.pay = 0; continue; }
    s.last = { ...s.bets };
    s.pay = sic ? sbPay(s.bets, n) : Object.entries(s.bets).reduce((a, [k, amt]) => a + amt * roMult(k, n), 0);
    s.res = s.pay > s.bet ? "win" : s.pay === s.bet ? "push" : "lose"; s.st = "done";
    bjCredit(t, s, s.pay);
  }
  g.stage = "result"; g.dl = now + RO_RESULT_MS;
  if (sic) tblLog(t, `骰出 ${n[0]}・${n[1]}・${n[2]}（總和 ${n[0] + n[1] + n[2]}${n[0] === n[1] && n[1] === n[2] ? "，圍骰" : ""}）`);
  else tblLog(t, `開出 ${n}（${n === 0 ? "綠" : RO_RED.has(n) ? "紅" : "黑"}）`);
}
function roOk(t, i, now) {   // 確定；全員確定：有人下注就提早開球，沒人下注就把確定收掉繼續等
  const g = t.g, s = t.seats[i];
  if (!g || g.stage !== "bet" || s.ok) return [false, null];
  s.ok = true;
  if (t.seats.every(x => x.ok)) { if (t.seats.some(x => x.bet > 0)) roSpin(t, now); else for (const x of t.seats) x.ok = false; }
  return [true, null];
}
function roTimeout(t, now) {
  const g = t.g;
  if (!RO_GAMES.has(t.game) || t.phase !== "playing" || !g || now < g.dl) return false;
  if (g.stage === "bet") { if (t.seats.some(s => s.bet > 0)) roSpin(t, now); else g.dl = now + RO_BET_MS; }   // 沒人下注：再等一輪
  else roNewRound(t, now);
  return true;
}
function roLeave(t, i) {   // 輪盤離座：下注階段退注、開球後離座放棄；回 {uid, pot, owner, loss}（pot＝要退給登入者的注）
  const s = t.seats[i], g = t.g || {}, now = Date.now();
  let refund = 0;
  if (g.stage === "bet" && (s.bet || 0) > 0) { refund = s.bet; s.spent -= refund; s.bet = 0; }
  const loss = Math.max(0, (s.spent || 0) - (s.paid || 0)), owner = g.owner || null;
  t.seats.splice(i, 1);
  if (!t.seats.length) tblResetSeats(t);
  else if (t.g && g.stage === "bet" && t.seats.every(x => x.ok) && t.seats.some(x => x.bet > 0)) roSpin(t, now);
  return { uid: s.uid || null, pot: refund, owner, loss };
}
function roView(t, cid, v) {
  const g = t.g, [role, i] = cid === SCR_CID ? ["spec", -1] : tblFind(t, cid);
  if (!g) return v;
  v.ro = {
    owner: g.owner, stage: g.stage, left: Math.max(0, g.dl - Date.now()), round: g.round, result: g.result, hist: [...(g.hist || [])],
    p: t.seats.map(s => ({ bets: { ...(s.bets || {}) }, bet: s.bet || 0, ok: !!s.ok, pay: s.pay || 0, res: s.res || null, st: s.st || "" })),
    chips: role === "seat" ? Math.max(0, Math.floor(t.seats[i].chips || 0)) : null, maxSpot: RO_MAX_SPOT, maxTotal: RO_MAX_TOTAL,
    canRep: role === "seat" && !!(t.seats[i].last && Object.keys(t.seats[i].last).length),
  };
  return v;
}

// ---- 星球合成（第二十四桌 t24，2026-11-20，使用者要求：做一款類似西瓜遊戲的，隕石→冥王星→月球→火星→地球→海王星→土星→木星→太陽→紅巨星→黑洞）：兩台機台共用這一張邏輯桌 ----
// 跟俄羅斯方塊同一套做法（使用者要求：「應該要一樣是兩台單人機台，然後可以用邀請進行對戰」）：場上兩台機台（cab 0、1；同一台只能坐一個人），每台都是單人遊玩：
//   單人模式（solo）：各自獨立的一局，結束分數進排行榜（≥ PL_XP_MIN 分得 PL_XP XP）；
//   對戰模式（link）：發起的人（host）開邀請，另一台「閒置中」的人會看到「要接受對戰邀請嗎？」，接受後 host 按開始。兩人同一個 seed（隕石順序一樣），進行中互傳快照；
//     誰先合成出黑洞（over 帶 bh）誰贏，或有一方先頂到線（over 不帶 bh）另一方贏；先到的算。勝負出來後兩邊停住 PL_END_MS（10 秒）再結算（客戶端送 timeout 或之後任何牌桌訊息順便檢查）。
// 物理全在客戶端跑：伺服器只給 seed／t0、轉發盤面快照 pls → tpl（帶 cab）、收結算（分數、合成出的最大星體編號，限幅）。快照：b＝[星體編號, x, y, 角度（度，0～359）, …]（最多 PL_BODIES_MAX 顆）、
// cur／nx＝手上與下一顆的編號、cx＝落點的 x、sc 分數、mx 最大編號。與 tools/dev_server.py 的 pl_* 同一套，改規則兩邊一起改。
const PL_COUNTDOWN_MS = 1500, PL_LINK_COUNTDOWN_MS = 3000, PL_XP = 4, PL_XP_MIN = 1500, PL_SCORE_MAX = 99999999, PL_TIER_MAX = 11, PL_BODIES_MAX = 150;
const PL_END_MS = 10000, PL_XP_WIN = 6, PL_XP_LOSE = 2, PL_XP_MIN_MS = 20000;   // 對戰：勝負出來後的停留時間；贏／輸的 XP（撐過 PL_XP_MIN_MS 才給，擋互刷）
function plSoloOver(t, i, sc, mx) {
  const s = t.seats[i];
  s.st = "idle"; s.last = { sc, ln: 0 };
  const text = `${s.name}（${s.cab + 1} 號機）單人模式結束：${sc} 分`;
  t.result = { solo: true, cab: s.cab, text, rid: Math.floor(Math.random() * 4294967296), xp: t.seats.map((_, k) => (k === i && sc >= PL_XP_MIN ? PL_XP : 0)),
    ranking: [{ name: s.name, uid: s.uid || null, score: sc, left: false }],   // 排行榜由 tableBoard 記（只記單人模式）
    gs: t.seats.map((_, k) => (k === i ? gsMk({}, { best: sc, tier: mx }) : null)) };   // best＝最高分、tier＝合成出的最大星體編號（都取最大）
  tblLog(t, text);
}
// 對戰結算：g.end＝{w 贏家的機台, why 'bh'|'dead'|'left', at 可以結算的時間}；名字存在 g.names（有人離開後座位就找不到了）
function plFinish(t) {
  const g = t.g;
  if (t.game !== "planet" || !g || g.phase !== "playing" || !g.end) return;
  const w = g.end.w, lo = g.mem.find(c => c !== w), nm = c => g.names[c] || "?";
  const enough = g.end.why !== "left" && Date.now() - g.t0 >= PL_XP_MIN_MS;
  const text = g.end.why === "bh" ? `${nm(w)} 先合成出黑洞，獲勝！` : g.end.why === "dead" ? `${nm(lo)} 的星球堆過頂線，${nm(w)} 獲勝！` : `${nm(lo)} 離開了，${nm(w)} 獲勝！`;
  t.result = { link: true, winner: w, cabs: [...g.mem], text, rid: Math.floor(Math.random() * 4294967296),
    vsWin: enough ? { name: nm(w), uid: (g.uids || {})[w] || null } : null,   // 對戰排行榜（planetvs）加一勝：跟給 XP 同條件（撐過 PL_XP_MIN_MS、不是對手離開），擋互刷
    xp: t.seats.map(s => (enough && g.mem.includes(s.cab) ? (s.cab === w ? PL_XP_WIN : PL_XP_LOSE) : 0)),
    gs: t.seats.map(s => (enough && g.mem.includes(s.cab) ? gsMk(s.cab === w ? { w: 1 } : { l: 1 }, { tier: s.mx || 1 }) : null)) };
  for (const s of t.seats) if (s.st === "link") { s.st = "idle"; s.dead = false; }
  t.g = null; tblLog(t, text);
}
function plTimeout(t, now) { if (t.game === "planet" && t.g && t.g.phase === "playing" && t.g.end && now >= t.g.end.at - 300) plFinish(t); }
// 離開機台（Esc、換地形、斷線）：單人局直接作廢（不進排行榜）；對戰等待中離開＝退出（host 離開＝取消）；對戰進行中離開＝對手獲勝（不給 XP）；勝負已定、停在結果畫面時離開＝照勝負結算
function plLeave(t, i) {
  const s = t.seats.splice(i, 1)[0], g = t.g;
  if (s.st === "link" && g) {
    if (g.phase === "invite") {
      if (g.host === s.cab) arLinkCancel(t, `${s.name} 離開了，對戰邀請取消`);
      else { g.mem.splice(g.mem.indexOf(s.cab), 1); tblLog(t, `${s.name} 離開了對戰邀請`); }
    } else {
      if (!g.end) g.end = { w: g.mem.find(c => c !== s.cab), why: "left", at: 0 };
      tblLog(t, `${s.name} 離開了對戰`);
      plFinish(t);
    }
  } else {
    if (g && g.no.includes(s.cab)) g.no.splice(g.no.indexOf(s.cab), 1);
    tblLog(t, `${s.name} 離開了 ${s.cab + 1} 號機`);
  }
}
// 回 [畫面有變要通知, 額外要送的訊息 [[cid, msg]…]]
function plVoid(t, cid) {   // 星球合成：兩顆黑洞互相抵銷（plvd，稱號用）；回戰績增量（不加局數），不合格回 null。與 tools/dev_server.py 的 pl_void 同一套
  const [role, i] = tblFind(t, cid);
  if (t.game !== "planet" || role !== "seat" || !arPlaying(t, t.seats[i])) return null;
  const s = t.seats[i], now = Date.now();
  if (now - (s.voidAt || 0) < 3000) return null;
  s.voidAt = now;
  return { add: { void: 1 }, max: {}, min: {} };
}
function plMsg(t, cid, msg, now) {
  const [role, i] = tblFind(t, cid), a = msg.a;
  if (t.game !== "planet" || role !== "seat") return [false, []];
  const s = t.seats[i], g = t.g;
  if (a === "solo") {
    if (s.st !== "idle") return [false, []];
    Object.assign(s, { st: "solo", sc: 0, mx: 0, dead: false, seed: Math.floor(Math.random() * 2147483648), t0: now + PL_COUNTDOWN_MS });
    if (g && g.no.includes(s.cab)) g.no.splice(g.no.indexOf(s.cab), 1);
    tblLog(t, `${s.name} 開始了單人模式`);
    return [true, []];
  }
  if (a === "link") {   // 發起對戰邀請（同時只能有一場）
    if (s.st !== "idle" || g) return [false, []];
    t.g = { host: s.cab, phase: "invite", mem: [s.cab], no: [], end: null, names: {} };
    s.st = "link"; tblLog(t, `${s.name} 發起了對戰邀請`);
    return [true, []];
  }
  if (a === "ljoin") {
    if (g && g.phase === "invite" && s.st === "idle" && g.mem.length < CAB_GAMES.planet) {
      g.mem.push(s.cab);
      if (g.no.includes(s.cab)) g.no.splice(g.no.indexOf(s.cab), 1);
      s.st = "link"; tblLog(t, `${s.name} 接受了對戰邀請`);
      return [true, []];
    }
    return [false, []];
  }
  if (a === "lno") {
    if (g && g.phase === "invite" && s.st === "idle" && !g.no.includes(s.cab)) { g.no.push(s.cab); return [true, []]; }
    return [false, []];
  }
  if (a === "lquit") {   // 對戰等待中退出（host 退出＝取消邀請）
    if (g && g.phase === "invite" && s.st === "link") {
      if (g.host === s.cab) arLinkCancel(t, `${s.name} 取消了對戰邀請`);
      else { g.mem.splice(g.mem.indexOf(s.cab), 1); s.st = "idle"; tblLog(t, `${s.name} 退出了對戰`); }
      return [true, []];
    }
    return [false, []];
  }
  if (a === "lstart") {
    if (g && g.phase === "invite" && g.host === s.cab && g.mem.length >= 2) {
      Object.assign(g, { phase: "playing", seed: Math.floor(Math.random() * 2147483648), t0: now + PL_LINK_COUNTDOWN_MS, no: [], end: null });
      for (const c of g.mem) { const m = arSeat(t, c)[1]; Object.assign(m, { sc: 0, mx: 0, dead: false }); g.names[c] = m.name; (g.uids ||= {})[c] = m.uid || null; }
      t.result = null;
      tblLog(t, `對戰開始！${g.mem.map(c => g.names[c]).join(" 對 ")}`);
      return [true, []];
    }
    return [false, []];
  }
  if (a === "over") {   // 這局結束：單人＝最終分數；對戰＝bh（我合成出黑洞，我贏）或沒有（我頂到線，對手贏）
    const sc = msg.sc, mx = msg.mx;
    if (!(arPlaying(t, s) && arInt(sc, 0, PL_SCORE_MAX) && arInt(mx, 1, PL_TIER_MAX))) return [false, []];
    s.sc = sc; s.mx = mx;
    if (s.st === "solo") { plSoloOver(t, i, sc, mx); return [true, []]; }
    if (g.end) return [false, []];   // 對戰：先到的算
    const bh = msg.bh === true && mx >= PL_TIER_MAX;
    g.end = { w: bh ? s.cab : g.mem.find(c => c !== s.cab), why: bh ? "bh" : "dead", at: now + PL_END_MS };
    tblLog(t, bh ? `${s.name} 合成出黑洞！` : `${s.name} 的星球堆過頂線了`);
    return [true, []];
  }
  return [false, []];
}
function plView(t, cid, v) {
  const [role, i] = tblFind(t, cid), g = t.g, me = role === "seat" ? t.seats[i] : null, sn = Date.now();
  v.phase = me && arPlaying(t, me) ? "playing" : "lobby";
  v.cab = me ? me.cab : -1; v.sn = sn;
  t.seats.forEach((s, k) => Object.assign(v.seats[k], { cab: s.cab, st: s.st, sc: s.sc || 0, mx: s.mx || 0, last: s.last || null, play: arPlaying(t, s) }));
  const end = g && g.end ? { w: g.end.w, why: g.end.why, at: g.end.at } : null;
  if (me && me.st === "solo") v.pl = { seed: me.seed, t0: me.t0, sn, vs: false, end: null };
  else if (me && me.st === "link" && g && g.phase === "playing") v.pl = { seed: g.seed, t0: g.t0, sn, vs: true, end };
  v.link = g ? { host: g.host, phase: g.phase, mem: [...g.mem], no: [...g.no], end } : null;
  return v;
}
// 進行中的快照：轉給觀戰者與同桌另一位（對手；自己這邊不用管畫不畫）。回 [[cid, msg]…]
function plRelay(t, cid, msg, scrOut) {   // scrOut 傳進來的話，快照也放一份進去給大螢幕（2026-11-20，使用者要求星球合成能轉播）
  const [role, i] = tblFind(t, cid);
  if (t.game !== "planet" || role !== "seat") return [];
  const s = t.seats[i], g = t.g;
  if (!arPlaying(t, s) || (s.st === "link" && g.end)) return [];
  const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  const b = msg.b;
  if (!Array.isArray(b) || b.length > PL_BODIES_MAX * 4 || b.length % 4 || !b.every((n, k) => k % 4 === 0 ? arInt(n, 1, PL_TIER_MAX) : k % 4 === 3 ? arInt(n, 0, 359) : num(n, -100, 1000))) return [];
  if (!(arInt(msg.cur, 1, PL_TIER_MAX) && arInt(msg.nx, 1, PL_TIER_MAX) && num(msg.cx, -100, 1000) && arInt(msg.sc, 0, PL_SCORE_MAX) && arInt(msg.mx, 0, PL_TIER_MAX))) return [];
  const data = { t: "tpl", cab: s.cab, b: b.map((n, k) => k % 4 === 0 || k % 4 === 3 ? n : Math.round(n)), cur: msg.cur, nx: msg.nx, cx: Math.round(msg.cx), sc: msg.sc, mx: msg.mx };
  s.sc = msg.sc;
  if (scrOut) scrOut.push(data);
  return [...t.specs, ...t.seats.filter(x => x !== s)].filter(m => m.cid != null).map(m => [m.cid, data]);
}
// 豆豆那台回報結束：單人＝命用完（帶 lvl）；對抗＝win（豆子吃光）或沒有（命用完／tu 時間到），ct＝各幽靈位置抓到幾次
function mzOver(t, cid, msg) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "maze" || role !== "seat" || t.phase !== "playing" || !g || i !== g.pac || !mzInt(msg.sc, 0, MZ_SCORE_MAX)) return;
  const s = t.seats[i];
  s.sc = msg.sc;
  if (g.solo) { if (mzInt(msg.lvl, 1, 999)) s.lvl = msg.lvl; mzFinish(t, null, "命用完了"); return; }
  const ct = Array.isArray(msg.ct) && msg.ct.length === MZ_GHOSTS && msg.ct.every(x => mzInt(x, 0, 99)) ? msg.ct : null;
  const win = msg.win === true;
  mzFinish(t, win ? "pac" : "ghost", win ? "豆子全部吃光" : msg.tu === true ? "時間到" : "豆豆的命用完了", ct);
}
// ---- 空氣曲棍球（第十五、十六桌 t15／t16，2026-11-13，使用者要求）：2～4 人分藍紅兩隊（座位 0、2 藍隊，1、3 紅隊；2026-11-14 使用者要求最多 2v2，原本 2～8 人），人數要偶數 ----
// 先得 HK_GOALS 分、或 HK_LIM_MS 到時分數高的隊伍贏（同分平手），不進排行榜；有人離開＝這一局結束（一般桌子的規則）。
// 物理在桌主（座位 0）的客戶端跑：桌主送圓盤快照 hs → ths，每個人送自己握把的位置 hp → thp（非桌主打到圓盤時夾帶擊球結果 h，桌主照用），桌主判斷結束送 hend。
// 與 tools/dev_server.py 的 hk_* 同一套，改規則兩邊一起改。
const HK_W = 640, HK_H = 320, HK_GOALS = 7, HK_LIM_MS = 180000, HK_COUNTDOWN_MS = 3000, HK_XP = 3;
const HK_MSGS = new Set(["hend"]);
const hkNum = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
function hkStart(t) {
  if (t.seats.length % 2) return;   // 人數要偶數（全員準備了也不開始，畫面會提示）
  const now = Date.now();
  t.g = { seed: Math.floor(Math.random() * 2147483648), t0: now + HK_COUNTDOWN_MS, sa: 0, sb: 0 };
  t.result = null; t.phase = "playing";
  for (const s of t.seats) s.ready = false;
  tblLog(t, `比賽開始！${t.seats.length / 2} 對 ${t.seats.length / 2}`);
}
function hkFinish(t, sa, sb, why) {
  const win = sa > sb ? 0 : sb > sa ? 1 : -1;
  const text = `藍隊 ${sa} : ${sb} 紅隊，${win < 0 ? "平手" : win === 0 ? "藍隊獲勝" : "紅隊獲勝"}！${why ? `（${why}）` : ""}`;
  t.result = { text, sa, sb, win, rid: Math.floor(Math.random() * 4294967296), ranking: t.seats.map((s, i) => ({ name: s.name, uid: s.uid || null, team: i % 2, left: false })),
    xp: t.seats.map((_, i) => (i % 2 === win ? HK_XP : 0)), gs: t.seats.map((_, i) => gsMk(i % 2 === win ? { w: 1 } : {})) };   // w＝獲勝（平手沒人記）
  tblLog(t, text);
  tblResetSeats(t);
}
function hkTick(t, now) {   // 桌主那台當掉沒回報：時間上限過了 20 秒，伺服器照最後的比分結算
  if (t.game === "hockey" && t.phase === "playing" && t.g && now > t.g.t0 + HK_LIM_MS + 20000) { hkFinish(t, t.g.sa, t.g.sb, "時間到"); return true; }
  return false;
}
// 握把位置／圓盤快照：回要轉發的 [[cid, msg]…]（給同桌其他人與觀戰者）
function hkRelay(t, cid, msg) {
  const [role, i] = tblFind(t, cid), g = t.g;
  if (t.game !== "hockey" || role !== "seat" || t.phase !== "playing" || !g) return [];
  let data = null;
  if (msg.a === "hp") {   // 自己握把的位置（px）
    if (!hkNum(msg.x, 0, HK_W) || !hkNum(msg.y, 0, HK_H)) return [];
    data = { t: "thp", i, x: Math.round(msg.x), y: Math.round(msg.y) };
    // 擊球回報（2026-11-16）：非桌主自己的握把打到圓盤時，夾帶打完之後的圓盤 h＝[x, y, vx, vy, 遊戲時間毫秒, 握把還貼著圓盤 1／0]，桌主照用（不再自己另算一次）
    const h = msg.h;
    if (i !== 0 && Array.isArray(h) && h.length === 6 && (h[5] === 0 || h[5] === 1) && hkNum(h[0], -60, HK_W + 60) && hkNum(h[1], -60, HK_H + 60) && hkNum(h[2], -3000, 3000) && hkNum(h[3], -3000, 3000) && hkNum(h[4], 0, HK_LIM_MS + 60000)) data.h = h.map(Math.round);
  } else if (msg.a === "hs" && i === 0) {   // 桌主：圓盤 x／y／vx／vy、比分 sa／sb、開球前的凍結毫秒 f、桌主自己的握把 px／py
    if (!hkNum(msg.x, -60, HK_W + 60) || !hkNum(msg.y, -60, HK_H + 60) || !hkNum(msg.vx, -3000, 3000) || !hkNum(msg.vy, -3000, 3000)) return [];
    if (!Number.isInteger(msg.sa) || !Number.isInteger(msg.sb) || msg.sa < 0 || msg.sb < 0 || msg.sa > 99 || msg.sb > 99 || !hkNum(msg.f, 0, 5000)) return [];
    g.sa = msg.sa; g.sb = msg.sb;
    data = { t: "ths", x: Math.round(msg.x), y: Math.round(msg.y), vx: Math.round(msg.vx), vy: Math.round(msg.vy), sa: msg.sa, sb: msg.sb, f: Math.round(msg.f) };
    if (hkNum(msg.ts, 0, HK_LIM_MS + 60000)) data.ts = Math.round(msg.ts);   // 這份快照的遊戲時間（毫秒）：收到的人照真正的延遲往前推算
    if (hkNum(msg.k, 0, HK_LIM_MS + 60000)) data.k = Math.round(msg.k);    // 桌主最後採用的擊球回報的時間（回報的人用它確認「桌主已經照我的結果算了」）
  }
  if (!data) return [];
  const to = [...t.seats, ...t.specs].filter(m => m.cid != null && m.cid !== cid), out = to.map(m => [m.cid, data]);
  if (msg.a === "hs" && hkNum(msg.px, 0, HK_W) && hkNum(msg.py, 0, HK_H)) {   // 桌主自己的握把位置也夾在快照裡（hp 與 hs 共用限流，分開送會被吃掉）
    const pd = { t: "thp", i: 0, x: Math.round(msg.px), y: Math.round(msg.py) };
    for (const m of to) out.push([m.cid, pd]);
  }
  return out;
}
function hkEnd(t, cid, msg) {   // 桌主那台回報結束（有一隊到 HK_GOALS 分，或時間到）
  const [role, i] = tblFind(t, cid);
  if (t.game !== "hockey" || role !== "seat" || i !== 0 || t.phase !== "playing" || !t.g) return;
  if (!Number.isInteger(msg.sa) || !Number.isInteger(msg.sb) || msg.sa < 0 || msg.sb < 0 || msg.sa > 99 || msg.sb > 99) return;
  hkFinish(t, msg.sa, msg.sb, msg.sa >= HK_GOALS || msg.sb >= HK_GOALS ? "" : "時間到");
}
const GAME_START = { claw: cmStart, barber: bbStart, purify: pgStart, planet: () => {}, crowd: cwStart, g2048: tfStart, bubble: buStart, breakout: brStart, pinball: pbStart, bigtwo: btStart, kingdom: kgStart, arcade: () => {}, maze: mzStart, hockey: hkStart, oldmaid: omStart, gomoku: gmStart, dodge: dgStart, uno: unStart, typing: tyStart, zhtyping: tyStart, intel: itStart, mage: mgStart, blokus: bkStart, trigon: tgStart, mary: maStart, blackjack: () => {}, slots: slStart, fishslots: fslStart, sethslots: stStart, journeyslots: (t) => jyStart(t, MARY_OWNERS), roulette: () => {}, sicbo: () => {}, mahjong: () => {}, zuma: zmStart, pusher: psStart };   // 遊戲 → 開局函式（tblReady 全員準備時呼叫）
// 給某條連線看的版本：自己的手牌完整，別人只有張數
const SCR_CTL_CD_MS = 5000;   // 大螢幕影片的暫停／繼續／跳轉冷卻（全島共用；2026-11-19 使用者定：任何人都能控制，每次操作 5 秒冷卻）
const SCR_CD_MS = 5000;   // 大螢幕手動切台的冷卻（全島共用；2026-11-14 使用者要求）
const SCR_CID = "__screen__";   // 大螢幕轉播用的虛擬連線編號（tblView 把它當觀戰者：手牌全翻開）
function tblView(t, cid, jp = MARY_JP_SEED) {
  const [role, i] = cid === SCR_CID ? ["spec", -1] : tblFind(t, cid), [mn, mx] = GAME_LIMITS[t.game], playing = t.phase === "playing";
  const v = {
    id: t.id, game: t.game, phase: t.phase, min: mn, max: mx, role, me: role === "seat" ? i : -1, board: t.board || null, board2: t.board2 || null,
    dogs: t.dogs || { win: [], lose: [] },   // 這一台的賭狗榜（前三名）；不含暗池
    seats: t.seats.map((s, k) => ({ name: s.name, n: playing ? s.hand.length : 0, ready: s.ready, out: playing ? s.out : false, you: role === "seat" && k === i })),
    specs: t.specs.length, turn: playing ? t.turn : -1, target: playing ? tblNextActive(t, t.turn) : -1, result: t.result, log: [...t.log],
  };
  if (t.game === "arcade") return arView(t, cid, v);   // 俄羅斯方塊：每台機台的狀態、聯機狀況；phase 依「我自己是不是正在玩」
  if (t.game === "hockey") {   // 空氣曲棍球：進行中附上 seed、開始時間、伺服器時間、時間上限、目標分數
    if (t.g && playing) v.hk = { seed: t.g.seed, t0: t.g.t0, sn: Date.now(), lim: HK_LIM_MS, goals: HK_GOALS };
    return v;
  }
  if (t.game === "maze") {   // 豆豆迷宮：誰當豆豆（開局前＝桌主指定的人）、分數／關卡／離開；進行中附上 seed、開始時間、伺服器時間、幽靈位置分配
    v.pac = playing && t.g ? t.g.pac : mzPacIdx(t);
    t.seats.forEach((s, k) => Object.assign(v.seats[k], { sc: s.sc || 0, lvl: s.lvl || 1, left: !!s.left }));
    if (t.g && playing) v.mz = { seed: t.g.seed, t0: t.g.t0, sn: Date.now(), pac: t.g.pac, gh: [...t.g.gh], solo: t.g.solo, lim: MZ_VS_MS };
    return v;
  }
  if (t.game === "breakout") {   // 打磚塊：分數／離開；進行中附上 seed（關卡用）、開始時間與伺服器時間
    t.seats.forEach((s, k) => Object.assign(v.seats[k], { sc: s.sc || 0, left: !!s.left }));
    if (t.g && playing) v.br = { seed: t.g.seed, t0: t.g.t0, sn: Date.now() };
    return v;
  }
  if (t.game === "zuma") {   // 祖馬：分數／離開；進行中附上 seed（珠子顏色用）、開始時間與伺服器時間
    t.seats.forEach((s, k) => Object.assign(v.seats[k], { sc: s.sc || 0, left: !!s.left }));
    if (t.g && playing) v.zm = { seed: t.g.seed, t0: t.g.t0, sn: Date.now() };
    return v;
  }
  if (t.game === "claw") { if (t.g && playing) v.cm = { t0: t.g.t0 }; return v; }   // 夾娃娃機：t0 換了＝換人坐下，客戶端重新擺娃娃
  if (t.game === "pusher") {   // 推幣機：伺服器存的台面（t.pm 由 getTable 掛上）與自己的籌碼餘額
    const me = t.seats.find(x => x.cid === cid);
    if (t.g && playing) v.ps = { t0: t.g.t0, f: t.pm ? t.pm.f : [], tm: t.pm ? t.pm.tm : 0, sp: t.seats[0] ? t.seats[0].spent || 0 : 0, pd: t.seats[0] ? t.seats[0].paid || 0 : 0, ...(me ? { chips: me.chips || 0 } : {}) };
    return v;
  }
  if (t.game === "barber") { if (t.g && playing) v.bb = { t0: t.g.t0 }; return v; }   // バーバーカット：同夾娃娃機，t0 換了＝換人坐下   // 夾娃娃機：t0 換了＝換人坐下，客戶端重新擺娃娃
  if (t.game === "planet") return plView(t, cid, v);   // 星球合成：兩台機台、單人或對戰（phase 依「我自己是不是正在玩」）
  if (t.game === "g2048") {   // 2048：分數／離開；進行中附上 seed（新方塊用）、開始時間與伺服器時間
    t.seats.forEach((s, k) => Object.assign(v.seats[k], { sc: s.sc || 0, left: !!s.left }));
    if (t.g && playing) v.tf = { seed: t.g.seed, t0: t.g.t0, sn: Date.now() };
    return v;
  }
  if (t.game === "crowd") {   // 人海衝鋒：分數／離開；進行中附上 seed（關卡用）、開始時間與伺服器時間
    t.seats.forEach((s, k) => Object.assign(v.seats[k], { sc: s.sc || 0, left: !!s.left }));
    if (t.g && playing) v.cw = { seed: t.g.seed, t0: t.g.t0, sn: Date.now() };
    return v;
  }
  if (t.game === "bubble") {   // 泡泡射手：分數／離開；進行中附上 seed（盤面用）、開始時間與伺服器時間
    t.seats.forEach((s, k) => Object.assign(v.seats[k], { sc: s.sc || 0, left: !!s.left }));
    if (t.g && playing) v.bu = { seed: t.g.seed, t0: t.g.t0, sn: Date.now() };
    return v;
  }
  if (t.game === "pinball") {   // 彈珠台：分數／離開；進行中附上開始時間與伺服器時間（客戶端倒數用）
    t.seats.forEach((s, k) => Object.assign(v.seats[k], { sc: s.sc || 0, left: !!s.left }));
    if (t.g && playing) v.pb = { seed: t.g.seed, t0: t.g.t0, sn: Date.now() };
    return v;
  }
  if (t.game === "slots") return slView(t, cid, v);   // 吃角子老虎機：最後一次拉霸的轉輪與賠額、賠率表、我的籌碼
  if (t.game === "fishslots") return fslView(t, cid, v);   // 大漁滿載・豐收祭
  if (t.game === "sethslots") return stView(t, cid, v);   // 戰神賽特・沙漠秘境
  if (t.game === "journeyslots") {
    const g = t.g, [role, i] = cid === SCR_CID ? ["spec", -1] : tblFind(t, cid);
    v.jy = jyViewPatch(g || {});
    v.jy.chips = role === "seat" ? Math.max(0, Math.floor(t.seats[i].chips || 0)) : null;
    return v;
  }
  if (RO_GAMES.has(t.game)) return roView(t, cid, v);   // 輪盤／骰寶：階段、剩餘時間、開出的號碼與歷史、各座位的注與賠額、我的籌碼
  if (t.game === "blackjack") return bjView(t, cid, v);   // 21 點：莊家、各座位的手牌與注、階段與剩餘時間（暗牌在結算前不送）、我的籌碼
  if (t.game === "mahjong") { mjView(t, cid, v); return v; }   // 麻將：大廳設定＋明星三缺一風桌面資料（手牌只給本人）
  if (t.game === "mary") {   // 小瑪莉：獎池／開獎格／押注／比倍開的牌／座位上的籌碼（只有本人看得到自己的餘額）；外圈與賠率表一起送（單一真相在伺服器）
    const g = t.g;
    v.ma = { ring: MARY_RING, cols: MARY_COLS, pay: MARY_PAY, nm: MARY_NAME, owner: g ? g.owner : null, pot: g ? g.pot : 0, bets: g ? [...g.bets] : null, last: g ? g.last : -1, dcard: g ? g.dcard : -1, seq: g ? g.seq : 0, rseq: g ? (g.rseq || -1) : -1, lights: g ? (g.lights || 0) : 0,
             win: g ? (g.lastWin || 0) : 0, allwin: !!(g && g.allwin), show: g?.show || null, jp: jp ?? MARY_JP_SEED,
             chips: role === "seat" ? Math.max(0, Math.floor(t.seats[i].chips || 0)) : null, maxBet: MARY_MAX_BET };
    return v;
  }
  if (t.game === "mage") {   // 見習驅魔師：血量／擊殺數／倒下／離開；進行中附上 seed、難度、人數、已擊殺的幽靈編號、Boss 血量與被打中的次數
    v.diff = t.diff || 0;
    t.seats.forEach((s, k) => { v.seats[k].hp = Math.max(0, s.hp || 0); v.seats[k].syms = s.syms || 0; v.seats[k].dead = !!s.dead; v.seats[k].left = !!s.left; });
    if (t.g && playing) v.mg = { seed: t.g.seed, t0: t.g.t0, sn: Date.now(), diff: t.g.diff, n: t.g.n, killed: Object.keys(t.g.killed).map(Number), prog: Object.entries(t.g.prog).map(([x, y]) => [Number(x), y]), boss: t.g.boss, dmg: t.g.dmg, hits: t.g.hits };
  } else if (t.game === "dodge") {   // 躲彈幕：每個座位的命數／淘汰秒數／是否已離開；進行中附上 seed 與開始時間（彈幕由客戶端決定性地產生）、伺服器現在時間（客戶端對時用）
    t.seats.forEach((s, k) => { v.seats[k].lives = s.lives || 0; v.seats[k].died = s.died ?? null; v.seats[k].left = !!s.left; v.seats[k].bonus = s.bonus || 0; });
    if (t.g && playing) v.dg = { seed: t.g.seed, t0: t.g.t0, dur: DG_DUR, sn: Date.now(), n: t.g.n, taken: [...t.g.taken], fx: [...t.g.fx] };
  } else if (isTy(t)) {   // 英打／中文打字競賽：每個座位的分數／是否已離開；進行中附上 seed 與開始時間（題目由客戶端決定性地產生）、伺服器現在時間（客戶端對時用）
    t.seats.forEach((s, k) => { v.seats[k].score = s.score || 0; v.seats[k].left = !!s.left; });
    if (t.g && playing) v.ty = { seed: t.g.seed, t0: t.g.t0, dur: TY_DUR, sn: Date.now() };
  } else if (t.game === "intel") {   // 秘藥情報戰：情報區公開；身分只給本人、已出局／離開的人、觀戰者（使用者定：觀戰者看得到全部資訊）
    const all = role === "spec";
    t.seats.forEach((s, k) => {
      const vs = v.seats[k];
      vs.intel = playing ? [...(s.intel || [])] : []; vs.left = !!s.left;
      if (playing && (all || s.out || s.left || s.exposed || (role === "seat" && k === i))) vs.role = s.role;   // exposed：被解藥師「公開」暴露的陣營
      if (playing && t.g && t.g.chars) {   // 角色卡：公開型選完就翻開；隱藏型只有本人與觀戰者看得到；選角中只看得到「選好了沒」
        vs.picked = !!s.char; vs.up = !!s.faceUp;
        if (s.char && (all || s.faceUp || (role === "seat" && k === i))) vs.char = s.char;
        if (role === "seat" && k === i && s.choices) v.choices = [...s.choices];
        if (all && s.choices) vs.choices = [...s.choices];
      }
    });
    if (playing && t.g) {
      const g = t.g, L = g.letter;
      v.it = {
        step: g.step, deck: g.deck.length, discard: g.discard.length, deadline: g.deadline, sn: Date.now(),
        untimed: !!g.untimed, blocked: [...(g.blocked || [])], locked: [...(g.locked || [])], arrive: g.arrive && L ? { at: L.at, ok: [...g.arrive.ok] } : null, ack: g.ack ? { by: g.ack.by, ok: [...g.ack.ok] } : null,
        letter: L ? { from: L.from, at: L.at, seen: [...L.seen], kind: L.kind, open: !!L.open, next: itFwdTarget(t, L), icpt: L.icpt ?? null } : null,
        pend: g.pend ? { a: g.pend.a, by: g.pend.by, tgt: g.pend.tgt, until: g.pend.until, ok: [...g.pend.ok], chain: itChain(g.pend) } : null,
      };
      v.it.ask = g.ask ? { by: g.ask.by, tgt: g.ask.tgt } : null;   // 等誰回答查驗
      v.it.chars = !!g.chars; v.it.deaths = g.deaths.map(d => ({ seat: d.seat }));   // 角色卡模式；出局順序（公開）
      v.it.prompt = g.prompt ? { kind: g.prompt.kind, seat: g.prompt.seat, until: g.prompt.until } : null;   // 等誰做技能決定
      if (role === "seat" && g.prompt && g.prompt.seat === i) v.prompt = itPromptData(t, g.prompt);
      t.seats.forEach((s, k) => { if (g.chars && s.char) v.seats[k].used = !!s.onceUsed; });
      if (role === "seat" && g.chars) { v.aimed = t.seats[i].aimTurn === g.turnNo; v.shot = t.seats[i].shotTurn === g.turnNo; }   // 狙擊手：瞄準／亂槍打鳥這回合用過了   // 狙擊手「瞄準」這回合用過了   // 一局一次的技能用過沒（公開）
      if (role === "seat" && g.chars && itSkillReady(t, i, "doubleagent") && !t.seats[i].onceUsed) v.deckDouble = [...new Set(g.deck.filter(c => itCols(c).length === 2))];   // 雙面人生可以找的雙色牌
      const ex = itExtOf(g, false);
      v.it.ext = ex ? { by: [...ex.by], skip: [...ex.skip] } : null;   // 目前這段倒數的加時（誰按了、誰跳過了）
      t.seats.forEach((s, k) => { v.seats[k].ext = s.extLeft ?? 0; });   // 每人本局還剩幾次加時
      if (L && (all || L.kind === "pub" || L.open)) v.it.letter.card = L.card;                 // 觀戰者：看得到密函；公開情報：所有人都看得到
      else if (L && role === "seat" && L.from === i) v.it.letter.card = L.orig;     // 投遞的人：只知道自己送出的是哪張（被調包了也不知道）
      if (role === "seat") { v.hand = [...t.seats[i].hand]; v.note = t.seats[i].note || null; v.stolen = t.seats[i].stolen || null; }
      if (all) v.hands = t.seats.map(s => [...s.hand]);
    }
  } else if (t.g && t.game === "trigon") {   // Blokus Trigon：棋盤（702 個字元：0 空／1～4 顏色，格子編號 y * 39 + x）、各座位顏色、每人用掉的方塊、最後一手、期限；全部公開
    const g = t.g;
    v.tg = { board: g.board.join(""), col: [...g.col], corner: [...g.corner], used: g.sd.map(d => [...d.used]), done: g.sd.map(d => d.done), last: g.last, moves: g.moves, deadline: playing ? g.deadline : 0, sn: Date.now() };
    if (playing) t.seats.forEach((s, k) => { v.seats[k].left = !!s.left; v.seats[k].rem = tgRem(g, k); });
  } else if (t.g && t.game === "purify") {   // 淨土守護戰：整個盤面與手牌都公開（氣象員另外看得到擴散牌庫頂）
    pgView(t, cid, v);
  } else if (t.g && t.game === "bigtwo") {   // 大老二：桌面上最後一手、連續 pass 數、期限；手牌走共通的 hand／hands（觀戰者看得到每個人的牌）
    btView(t, cid, v);
  } else if (t.g && t.game === "kingdom") {   // 列島建國：整個盤面公開（市場、資源、各人的王國），只有自己保留的牌看得到內容
    kgView(t, cid, v);
  } else if (t.g && t.game === "blokus") {   // Blokus：棋盤（400 個字元：0 空／1～4 顏色）、各座位顏色、每人用掉的方塊、最後一手、期限（sn＝伺服器現在時間，客戶端對時用）；全部公開
    const g = t.g;
    v.bk = { size: bkSize(g), start: g.col.map((c, k) => [...bkStartOf(g, k)]), board: g.board.join(""), col: [...g.col], used: g.sd.map(d => [...d.used]), done: g.sd.map(d => d.done), last: g.last, moves: g.moves, deadline: playing ? g.deadline : 0, sn: Date.now() };
    if (playing) t.seats.forEach((s, k) => { v.seats[k].left = !!s.left; v.seats[k].rem = bkRem(g, k); });
  } else if (t.g && t.game === "gomoku") {   // 五子棋：棋盤（225 個字元：0 空／1 黑／2 白）、最後一手、執黑的座位、連線的五子（結束時）；棋盤公開，觀戰者也看得到
    v.board = t.g.board.join(""); v.last = t.g.last; v.black = t.g.black; v.line = t.g.line; v.moves = t.g.moves || [];   // moves：每一手的座標（偶數手＝黑棋）；結束後客戶端用來復盤
  }
  if (t.game === "intel") { v.untimed = !!t.untimed; v.chars = !!t.chars; }   // 模式（桌主在開局前選）：限時／不限時
  if (t.game === "uno") v.mode = t.mode || "classic";   // 玩法（桌主在開局前選）：classic 傳統／wild 無限制
  if (t.game === "uno" && playing && t.g) {   // UNO：目前顏色、方向、最上面一張、牌堆張數、這回合的期限（sn＝伺服器現在時間，客戶端對時用）、誰沒喊 UNO（可以抓）、累積加牌張數、是否正被跳過
    const g = t.g;
    v.un = { color: g.color, dir: g.dir, top: g.discard[g.discard.length - 1], deck: g.deck.length, drawn: g.drawn, pend: g.pend, pending: g.pending, skip: g.skip, deadline: g.deadline, sn: Date.now() };
    t.seats.forEach((s, k) => { v.seats[k].left = !!s.left; });
    if (role === "seat") {
      const me = t.seats[i], mine = i === t.turn;
      v.playable = mine ? me.hand.map((c, k) => k).filter(k => unPlayable(g, me.hand, me.hand[k]) && (!g.drawn || k === me.hand.length - 1)) : [];
      if (g.mode === "wild") {   // 無限制：有累積加牌時可以吃下；沒牌可出時可以一直抽；被跳過時只能出跳過牌或放棄
        v.canDraw = mine && (g.pending > 0 || (!g.skip && !unHasPlayable(t, i)));
        v.canPass = mine && (g.skip || (g.pending === 0 && !unHasPlayable(t, i) && !g.deck.length && g.discard.length <= 1));
      } else { v.canDraw = mine && !g.drawn; v.canPass = mine && g.drawn; }
    }
  }
  if (role === "spec" && playing && (t.game === "oldmaid" || t.game === "uno" || t.game === "bigtwo")) v.hands = t.seats.map(s => [...s.hand]);   // 觀戰者看得到每個人的手牌（使用者要求，2026-11-08），順序＝對手看到的牌背順序
  if (role === "seat" && playing && (t.game === "oldmaid" || t.game === "uno" || t.game === "bigtwo")) {
    v.hand = [...t.seats[i].hand];   // 照伺服器順序（不排序）：對方抽的第 k 張牌背＝這裡從左數第 k 張
  }
  return v;
}
// seated＝入座中的連線編號：客戶端在他們的名牌後面加「入座中／遊戲中」
const tblInfo = t => ({ game: t.game, n: t.seats.length, s: t.specs.length, max: GAME_LIMITS[t.game][1], play: t.phase === "playing", seated: t.seats.map(s => s.cid), ...(t.board ? { board: t.board } : {}), ...(t.board2 ? { board2: t.board2 } : {}), ...(CAB_GAMES[t.game] ? arInfo(t) : {}) });   // board／board2：排行榜（前三名），選「入座／觀戰」的畫面也要顯示（還沒加入、收不到牌桌畫面）

// ============ 一座島 ============
// 用 WebSocket Hibernation：沒人講話時 DO 可以休眠，不計費也省資源
// ---- 躲貓貓 Prop Hunt（2026-12-09，使用者要求；規則見 docs/prophunt.md）----
// 房間層級（不是遊戲桌：桌子綁在和平島，玩家換地形就離桌，這裡要把人送去別的地形）。和 tools/dev_server.py 的 PropHunt 是同一套，逐行對照，改規則兩邊一起改。
// 狀態只放記憶體（一局幾分鐘，且參加者的連線一直在送 state，DO 不會在局中休眠；真的被重啟＝這一局作廢，客戶端超時後自己回和平島）。
const PH_ARENAS = ["ph1", "ph2", "ph3", "ph4"];
const PH_LOBBY = "peace";
const PH_MIN = 2, PH_MAX = 8;
const PH_HIDE_MS = 25000, PH_SEEK_MS = 180000;
const PH_HP = 100, PH_MISS_DMG = 10, PH_REGEN = 4;     // 搜尋者血量、揮到真擺設扣多少、每秒恢復多少
const PH_STUN_MS = 4000, PH_STUN_HP = 40;              // 血量歸零：暈眩幾毫秒、醒來時有多少血
const PH_SWING_CD = 450;                               // 搜尋者兩次揮擊的最短間隔（ms）
const PH_REACH = 90, PH_HIT_R = 34;                    // 揮擊點離搜尋者最遠多少 px、離躲藏者多近算打到
const PH_PING_CD = 1500, PH_PING_MOVE = 24;            // 躲藏者移動波紋：最短間隔（ms）、離上次波紋至少移動多少 px
const PH_AUTO_PING_MS = 10000;                          // 躲藏者就算站著不動，距離上次波紋滿這麼久也自動發一次（地圖放大後防止躲到底）
const GAMBLE_GS = new Set(["slots", "fishslots", "sethslots", "journeyslots", "roulette", "sicbo", "blackjack"]);   // 賭博類戰績（稱號用）的遊戲
const PH_CLONES = 2, PH_CLONE_CD = 5000;                // 躲藏者「分身」：每局次數、兩次之間的冷卻（ms）
const PH_SCAN_CD = 20000;                              // 搜尋者「掃描」冷卻（ms）
const PH_FX_RE = /^as-[0-9a-z]{1,10}-[0-3]o?$/;         // 分身的樣子（與客戶端 morph 的 state.fx 同格式）
const PH_XP = 4;                                       // 打完一局固定給的 XP（沒中途離開的人都給；開局後沒進到搜尋階段就結束的不給）
const phNew = () => ({ phase: "idle", pl: new Map(), watch: new Set(), decoys: [], host: null, arena: null, t0: 0, seekSent: false });   // watch：沒參加但進競技場觀戰的人（連線編號）   // pl：連線編號 → 玩家

export class Island {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.rate = new Map();       // ws -> {sec, n}；休眠醒來會重置，無妨
    this.furnDefs = null;        // id -> {w,h}，由 furniture.json 載入
    this.floorDefs = null;       // 地板 id -> {w,h}，由 floors.json 載入
    this.targets = null;         // 可破壞物件定義（tools.json 的 targets）
    this.lastHit = new Map();    // ws -> 上次打擊的時間
    this.lastSign = new Map();   // ws -> 上次改看板的時間
    this.lastFurnOpen = new Map();   // ws -> 上次開關家具的時間
    this.commitBucket = new Map();   // ws -> {n（剩幾批）, t（上次結算時間）}：保存擺設的令牌桶
    this.dragons = new Map();        // 地形 → 島主狀態（每座有島主的地形各一隻，懒載入 storage）
    this.dragonLoaded = new Set();   // 已嘗試從 storage 載過的地形
    this.dragonMaps = new Map();     // 地形 → 陸地位圖（懒載入）——只放記憶體的話 DO 休眠後就沒了，打島主不會反擊
    this.dragonMapLoaded = new Set();
    this.dragonMapRaw = new Map();   // 地形 → storage 裡目前存的島形字串（比對用：內容沒變就不重寫）
    this.fishDB = null;              // 釣魚：fish.json（懶載入）
    this.lastFish = new Map();       // ws → 上次抽魚的時間（冷卻）
    this.fishPend = new Map();       // ws → 拋竿時先抽好、還沒拉上來的那條魚 { terrain, at, res, lurk }（見 fishHook；只放記憶體，掉了就退回拉竿時當場抽）
    this.lastOb = new Map();         // ws → 上次島主委託操作的時間（每連線夾頻）
    this.lastBk = new Map();         // ws → 上次回報「擊倒委託怪」的時間（怪物委託夾頻；2026-12-04）
    this.lastXpMob = new Map();      // ws → 上次擊倒非主動怪的時間（XP 夾頻；2026-11-07）
    this.lastDeathCredit = new Map();   // ws → 上次倒地記帳的時間（DEATH_CREDIT_MIN_MS）
    this.tables = new Map();         // 桌 id → 牌桌狀態（和平島遊戲桌；懶載入 storage，每次變動都寫回）
    this.maryJp = null;              // 小瑪莉的累積獎池（storage key `maryjp`；獨立於牌桌——最後一人離桌會刪掉整張桌，獎池不能跟著消失）
    this.maryJpReady = state.storage.get("maryjp").then(v => { this.maryJp = v ?? MARY_JP_SEED; }).catch(e => { this.maryJp = MARY_JP_SEED; this.log("err", "storage_error", { key: "maryjp", err: String(e) }); });   // 建構時先非同步載入（tblView 同步讀取，最多在最初幾毫秒顯示種子值）
    this.slPool = null;              // 吃角子老虎機暗池（storage key `slpool`；同樣獨立於牌桌，換人、重連、休眠都不歸零。不進 slView）
    this.slPoolReady = state.storage.get("slpool").then(v => { this.slPool = slPoolNorm(v); }).catch(e => { this.slPool = slPoolNorm(null); this.log("err", "storage_error", { key: "slpool", err: String(e) }); });
    this.fsPool = null;              // 大漁滿載・豐收祭獨立暗池（storage key `fspool`）
    this.fsPoolReady = state.storage.get("fspool").then(v => { this.fsPool = slPoolNorm(v); }).catch(e => { this.fsPool = slPoolNorm(null); this.log("err", "storage_error", { key: "fspool", err: String(e) }); });
    this.stPool = null;              // 戰神賽特・沙漠秘境獨立暗池（storage key `sspool`）
    this.stPoolReady = state.storage.get("sspool").then(v => { this.stPool = slPoolNorm(v); }).catch(e => { this.stPool = slPoolNorm(null); this.log("err", "storage_error", { key: "sspool", err: String(e) }); });
    this.jyPool = null;              // 西遊取經・火焰山獨立暗池（storage key `jypool`）
    this.jyPoolReady = state.storage.get("jypool").then(v => { this.jyPool = slPoolNorm(v); }).catch(e => { this.jyPool = slPoolNorm(null); this.log("err", "storage_error", { key: "jypool", err: String(e) }); });
    this.gbDog = null;               // 賭狗榜（storage key `gbdog`；每台機器一份，換人、離桌、休眠都不歸零。不進暗池、slView 也不帶 pool）
    this.gbDogReady = state.storage.get("gbdog").then(v => { this.gbDog = gbDogNorm(v); }).catch(e => { this.gbDog = {}; this.log("err", "storage_error", { key: "gbdog", err: String(e) }); });
    this.roomName = "local";         // 島名（guild:channel）；fetch 時更新並存 storage，醒來與管理員查詢都看得到
    this.logs = [];                  // 最近 LOG_RING_MAX（200）筆結構化事件（管理員查詢 API 用）
    this.lastTbl = new Map();        // ws → 上次牌桌操作的時間（TBL_CD_MS）
    this.screen = new Map();         // 地形 → 大螢幕目前轉播的桌 id（null／沒有＝關閉；2026-11-14，所有人共用；只放記憶體）
    this.scrLast = new Map();        // 地形 → 上一次送出的螢幕訊息（內容一樣就不重送）
    this.scrCd = new Map();          // 地形 → 手動切台冷卻到什麼時候（毫秒；全島共用，自動換台不算）
    this.screenVid = new Map();      // 地形 → { id, t0 }：螢幕正在播的影片（screen 的值是 "v:<影片 id>" 的時候；2026-11-19，影片檔在客戶端的 assets/screen/，伺服器只記「播哪一支、從什麼時候開始」，大家用同一個時間算進度；只放記憶體）
    this.scrCtlCd = new Map();       // 地形 → 影片控制（暫停／繼續／跳轉）冷卻到什麼時候（毫秒）
    this.scrHold = new Map();        // 地形 → Set(桌 id)：手動關閉螢幕那一刻已經在進行的桌——它們不會把螢幕再打開，要等「新開局」才算（使用者定：螢幕關著、有新遊戲開始才自動跳過去）
    this.lastTblPos = new Map();     // ws → 上次躲彈幕位置回報的時間（TBL_POS_CD_MS）
    this.lastTblTyp = new Map();     // ws → 上次英打進度回報的時間（TBL_TYP_CD_MS）
    this.lastGameXp = new Map();     // 帳號 id → 上次玩小遊戲得 XP 的時間（GAME_XP_CD_MS；只放記憶體，休眠後重置無妨）
    this.dragonHits = new Map();     // ws → {terrain, t}：上次打哪座島的島主（冷卻＋仇恨換人用）
    this.provokes = new Map();       // ws → {terrain, t}：上次挑釁哪座島的島主（冷卻只在成功出手時計）
    this.debuffs = new Map();        // ws → {vuln: t, weak: t}：上次放破綻／降傷的時刻（冷卻只在成功時計）
    this.skillHits = new Map();      // ws → {"技能:owner|lurker": t}：職業技能打怪的冷卻
    this.lurkers = new Map();        // 地形 → 釣上來的敵對怪物（每個地形同時最多一隻；只放記憶體，見 L_* 常數的說明）
    this.lurkHits = new Map();       // ws → {terrain, t}：上次打釣上來的怪物（冷卻＋仇恨換人用）
    this.dragonSavedAt = new Map();  // 地形 → 上次真的寫 storage 的時間（saveDragonLazy 節流用）
    this.dragonDirty = new Set();    // 有變動但還沒寫進 storage 的地形
    this.ph = phNew();               // 躲貓貓（房間層級，見 PH_* 常數；只放記憶體）
    this.phLastArena = null;         // 上一局的競技場（下一局盡量換一張）
    this.alarmAt = null;             // 目前排著的鬧鐘時間（記憶體；醒來後重置，只用來略過重複的 setAlarm）
    this.seq = 0; this.seqCeil = 0;  // 連線編號：記憶體遞增，storage 只存「預留上限」，重啟後從上限接續，不會重複
    state.blockConcurrencyWhile(async () => {
      try {
        this.seqCeil = (await state.storage.get("seq")) || 0;
        this.seq = this.seqCeil;
        const rn = await state.storage.get("roomName");
        if (typeof rn === "string" && rn) this.roomName = rn;
      } catch (e) {
        this.log("err", "storage_error", { key: "init", err: String(e) });
      }
    });
  }

  log(category, event, data = {}) {
    return gameLog(category, event, { room: this.roomName || "local", ...data }, this.logs);
  }

  logChips(actor, before, delta, after, reason, extra = {}) {
    if (!delta) return;
    this.log("econ", "chips", { ...(actor || {}), before, delta, after, reason, ...extra });
  }

  logTableStart(t, extra = {}) {
    this.log("game", "start", {
      table: t.id,
      game: t.game,
      players: t.seats.map(s => ({ uid: s.uid || null, name: s.name })),
      ...extra,
    });
  }

  logTableSettle(t, resBefore) {
    const r = t.result;
    if (!r || r === resBefore) return;
    this.log("game", "settle", {
      table: t.id,
      game: t.game,
      aborted: !!r.aborted,
      solo: !!r.solo,
      text: r.text || null,
      ...(Array.isArray(r.ranking) ? { ranking: r.ranking.map(x => ({ uid: x.uid || null, name: x.name, score: x.score })) } : {}),
      ...(Array.isArray(r.xp) ? { xp: r.xp } : {}),
    });
  }

  logCasinoSettle(t) {
    const g = t.g;
    if (!g || g.stage !== "result") return;
    if (t.game === "blackjack") {
      this.log("game", "settle", {
        table: t.id,
        game: "blackjack",
        round: g.round,
        dealer: bjTotal(g.dealer)[0],
        seats: t.seats.filter(s => s.bet > 0).map(s => ({ uid: s.uid || null, name: s.name, bet: s.bet, pay: s.pay, res: s.res })),
      });
    } else if (RO_GAMES.has(t.game)) {
      this.log("game", "settle", {
        table: t.id,
        game: t.game,
        round: g.round,
        result: g.result,
        seats: t.seats.filter(s => s.bet > 0).map(s => ({ uid: s.uid || null, name: s.name, bet: s.bet, pay: s.pay, res: s.res })),
      });
    }
  }

  // 可破壞物件的血量/重生秒數取自前端 tools.json
  async getTargets() {
    if (this.targets) return this.targets;
    try {
      const res = await this.env.ASSETS.fetch(new Request("https://assets.local/assets/tools/tools.json"));
      this.targets = (await res.json()).targets || {};
    } catch (e) {
      this.log("err", "asset_error", { asset: "tools.json", err: String(e) });
      return {};
    }
    return this.targets;
  }

  // 每個地形一份「受損/已破壞」的可破壞物件：{ 物件編號: {hp, cell, until} }（沒受損的不存）
  async getDecos(terrain) {
    return (await this.state.storage.get("deco:" + terrain)) || {};
  }

  // 已破壞、到了重生時間、且該格沒有家具的 → 回到滿血（移除紀錄）
  async pruneDecos(terrain, map) {
    const items = await this.getFurn(terrain), defs = await this.getFurnDefs();
    let changed = false;
    for (const [i, e] of Object.entries(map)) {
      if (e.hp <= 0 && e.until <= Date.now() && !cellHasFurn(items, defs, e.cell)) { delete map[i]; changed = true; }
    }
    if (changed) await this.state.storage.put("deco:" + terrain, map);
    return map;
  }

  decoList(map) {
    return Object.entries(map).map(([i, e]) => ({ i: Number(i), hp: e.hp, ttl: e.hp <= 0 ? Math.max(0, e.until - Date.now()) : 0 }));
  }

  // 家具尺寸取自前端 manifest，伺服器據此驗證擺放
  // 室內地形的北牆正面（terrain.json 的 walls／roomBox；與 main.js 的 wallCell 一致）。沒有牆回 null；讀不到就當沒有牆，下次再試
  async getWall(terrain) {
    this.walls ||= new Map();
    if (this.walls.has(terrain)) return this.walls.get(terrain);
    try {
      const res = await this.env.ASSETS.fetch(new Request(`https://assets.local/assets/terrain/${terrain}/terrain.json`));
      const td = await res.json(), b = td.layout === "room" && td.walls && td.roomBox;
      const wall = b ? (x, y) => x >= b[0] && x <= b[2] && y < b[1] && y >= b[1] - (td.walls.h || 2) : null;
      this.walls.set(terrain, wall);
      return wall;
    } catch (e) {
      this.log("err", "asset_error", { asset: `terrain/${terrain}`, err: String(e) });
      return null;
    }
  }

  async getFurnDefs() {
    if (this.furnDefs) return this.furnDefs;
    try {
      const res = await this.env.ASSETS.fetch(new Request("https://assets.local/assets/furniture/furniture.json"));
      const man = await res.json();
      this.furnDefs = new Map(man.items.map(it => [it.id, { w: it.w, h: it.h, text: !!it.text, rot: !!it.rotSwap, open: !!it.open, small: !!it.small, rug: !!it.rug }]));
    } catch (e) {
      this.log("err", "asset_error", { asset: "furniture.json", err: String(e) });
      return new Map();          // 載入失敗就不接受擺放，下次再試
    }
    return this.furnDefs;
  }

  // 島主招式設定取自前端 skills.json（key＝攻擊樣式 dash/gaze）。目前伺服器只用 say：false＝被打不講台詞、直接開始預警。
  // 載入失敗就當作全部都要講台詞（與以前行為相同），下次再試
  async getSkillDefs() {
    if (this.skillDefs) return this.skillDefs;
    try {
      const res = await this.env.ASSETS.fetch(new Request("https://assets.local/assets/skills/skills.json"));
      this.skillDefs = (await res.json()).skills || {};
    } catch (e) {
      this.log("err", "asset_error", { asset: "skills.json", err: String(e) });
      return {};
    }
    return this.skillDefs;
  }
  // ---- 冒險者酒吧：怪物討伐委託（2026-12-04，docs/todo-bounty.md 階段 2）----
  // 每個房間（Island DO）每週自動一份（週界＝epoch 起算的 7 天整段，到期整份消失、沒有報酬）；「這週的委託」第一次被問到時照 房間名＋週數 決定論地抽一隻並存成 bty:cur（之後怪物表變動也不影響這週）。
  // 玩家進度：btyp:<uid> = {wk, k（已擊倒數）, paid}；擊倒數靠客戶端回報（bk，信任事件＋夾頻，比照非主動怪 XP）；交付時伺服器照 n×xp1 一次性發 XP（先標 paid 再發，input gate 擋重複交付）。登入者限定。
  async bountyCur() {
    const wk = Math.floor(Date.now() / BTY_WEEK_MS);
    let b = await this.state.storage.get("bty:cur");
    if (b && b.wk === wk) return b;
    const pool = (await this.getMobDefs()).filter(m => !m.owner && !m.lurker && !/^(cat|dog)(_|$)/.test(m.id)).sort((x, y) => (x.id < y.id ? -1 : 1));   // 除了島主：不含釣上來的魚人、和平島貓狗（殺寵要受罰）
    if (!pool.length) return null;
    let h = 2166136261; for (const c of `${this.roomName}:${wk}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    const m = pool[h % pool.length], scaled = m.ownerFrac != null && m.lv == null;   // 隨島主等級提升的怪（舊的 ownerFrac 組、沒有 lv）＝5 隻，其餘固定素質＝20 隻
    let ol = 1;
    for (const t of Object.keys(OWNER_TERRAINS)) { const d = await this.state.storage.get("dragon:" + t); if (d) ol = Math.max(ol, dlLv(d.xp)); }
    const xp1 = Math.max(1, m.xp ?? (m.retaliate ? Math.floor(ownerKillXp(ol) / (m.xpFrac || m.ownerFrac || 10)) : 1));   // 單隻 XP＝客戶端 mobKillXp 同一套（隨島主的怪用建立當下最高的島主等級定）
    b = { wk, id: "w" + wk, mob: m.id, name: String(m.name || m.id), n: scaled ? BTY_N_SCALED : BTY_N_FIXED, xp1, start: wk * BTY_WEEK_MS, end: (wk + 1) * BTY_WEEK_MS };
    await this.state.storage.put("bty:cur", b);
    this.log("island", "bounty_new", { id: b.id, mob: b.mob, n: b.n, xp1: b.xp1 });
    return b;
  }
  async bountySend(ws, att) {   // 把這週委託與自己的進度回給這條連線（不廣播）
    const b = await this.bountyCur(); if (!b) return;
    let mine = null;
    if (att.user) { const p = await this.state.storage.get("btyp:" + att.user.id); if (p && p.wk === b.wk) mine = { k: p.k, paid: !!p.paid }; }
    try { ws.send(JSON.stringify({ t: "bty", b: { id: b.id, mob: b.mob, name: b.name, n: b.n, xp1: b.xp1, end: b.end }, mine, login: !!att.user })); } catch { /* 對方已斷線 */ }
  }
  async bountyMsg(ws, att, msg) {   // bty {a: list|accept|deliver}：只能在酒吧裡；accept／deliver 要登入
    if (att.terrain !== "bar") return;
    const b = await this.bountyCur(); if (!b) return;
    if (att.user && (msg.a === "accept" || msg.a === "deliver")) {
      const pk = "btyp:" + att.user.id, p = await this.state.storage.get(pk), mine = p && p.wk === b.wk ? p : null;
      if (msg.a === "accept" && !mine && Date.now() < b.end) {
        await this.state.storage.put(pk, { wk: b.wk, k: 0, paid: false });
        this.log("island", "bounty_accept", { cid: att.id, ...attActor(att), id: b.id, mob: b.mob });
      } else if (msg.a === "deliver" && mine && !mine.paid && mine.k >= b.n && Date.now() < b.end) {
        await this.state.storage.put(pk, { ...mine, paid: true });   // 先標已領（storage 操作期間 input gate 擋住同一人重複交付）
        const amt = b.n * b.xp1;
        this.log("island", "bounty_deliver", { cid: att.id, ...attActor(att), id: b.id, mob: b.mob, xp: amt });
        await this.grantXp(ws, amt, "bounty");
      }
    }
    await this.bountySend(ws, att);
  }
  // ---- 冒險者酒吧：島主討伐委託（階段 3 核心＋階段 4 疊加／更新／不知名的勇者）----
  // 資料：Island storage 的 ob:<地形>＝這個房間該地形島主目前的委託（同一島主同時只有一份）：
  //   {id, terr, L0（最初／最近一次更新時的島主等級；賞金一律照它算）, n（目前總降級數）, amt（賞金總額＝所有出資者出的籌碼加總，由櫃檯保管）,
  //    funders:[{uid,name,amt}]（第一位＝委託人）, by（＝funders[0]，舊欄位）, at（最初提出）, last（最後一次疊加）, end（＝min(last+7天, at+14天)）,
  //    taker:{uid,name}|null, killed:{lv,at}|null, heroAt（勇者下次出動時間；有人承接時不出動）, notes:[勇者紀錄 {hero,ok,ts,msg}]}；
  //   提出中的占位 {pending:true, by, end:+60s}（先占位再扣款，同一島主同時兩人提出才不會雙重扣款而互相覆蓋）。
  // 籌碼：全部走 Registry /chips（spend 原子扣款、add 入帳）；任何「發錢」之前先把委託的終態寫進 storage（刪除），再發，所以重複交付／撤銷／到期不會重複發；
  //   發錢失敗就把委託寫回。疊加／更新的扣款在 await 期間別人可能改了委託：扣款後重讀比對，變了就退回請玩家重試。
  // 通知：Registry 的 inbox:<uid>（跟著帳號、跨房間；登入時提示件數，到櫃檯看／已讀）。
  obName(terr) { return (MARY_OWNERS.find(o => o.terrain === terr) || {}).name || terr; }
  obNorm(b) {   // 舊格式（階段 3）補欄位
    if (!b || b.pending) return b;
    if (!b.funders) b.funders = [{ uid: b.by.uid, name: b.by.name, amt: b.amt }];
    if (b.last === undefined) b.last = b.at;
    if (b.heroAt === undefined) b.heroAt = b.taker ? null : b.at + OB_HERO_WAIT_MS;
    if (!b.notes) b.notes = [];
    return b;
  }
  async obGet(terr) { return this.obNorm(await this.state.storage.get("ob:" + terr)); }
  async obChips(ws, uid, delta, reason, extra = {}) {   // delta>0 入帳（add）、<0 扣款（spend）；成功回 true，並把餘額送給該帳號的連線（ws 為 null＝送給所有連線）
    const r = await this.registryCall("/chips", delta < 0 ? { uid, spend: -delta } : { uid, add: delta });
    if (!r || r.ok === false) return false;
    this.logChips({ uid }, r.before, r.delta, r.chips, reason, extra);
    for (const w of ws ? [ws] : this.state.getWebSockets()) {
      const a = w.deserializeAttachment() || {};
      if (a.user && a.user.id === uid) try { w.send(JSON.stringify({ t: "chips", chips: r.chips, k: "ob" })); } catch { /* 對方已斷線 */ }
    }
    return true;
  }
  async obNotify(uid, item) {   // 寫進對方的收件匣；對方正好在線（這個 Island 的任何連線）就即時提示
    const r = await this.registryCall("/inbox", { uid, push: { ...item, ts: Date.now() } });
    for (const w of this.state.getWebSockets()) {
      const a = w.deserializeAttachment() || {};
      if (a.user && a.user.id === uid) try { w.send(JSON.stringify({ t: "ob", inboxN: r ? (r.items || []).length : undefined, note: obNoteText(item) })); } catch { /* 對方已斷線 */ }
    }
  }
  async obLower(terr, baseLv, n) {   // 降級：xp 設成 Lv max(5, baseLv−n) 的起點、hp 夾到新上限（比照 maOwnerXp）；不會把島主往上調。回 [原等級, 之後等級]
    const d = await this.getDragon(terr), cur = dlLv(d.xp), target = Math.max(OB_MIN_LV, baseLv - n);
    if (target < cur) {
      d.xp = obXpAtLv(target); d.hp = Math.min(d.hp, dragonMaxHp(d));
      await this.saveDragon(terr);
      this.broadcast({ t: "dragon", ev: "hp", hp: d.hp, lvl: dlLv(d.xp), max: dragonMaxHp(d) }, null, terr);
    }
    return [cur, Math.min(cur, target)];
  }
  async obExpire(terr, b) {   // 到期（或島主已降到最低、勇者無事可做）：每位出資者全額退回自己出的；退不了的留著一分鐘後重試，不吞錢
    const key = "ob:" + terr, now = Date.now();
    await this.state.storage.delete(key);   // 先寫終態
    const failed = [];
    for (const f of b.funders) if (!(await this.obChips(null, f.uid, f.amt, "ob_expire_refund", { terr }))) failed.push(f);
    this.log("island", "ob_expire", { terr, id: b.id, funders: b.funders.length, amt: b.amt, failed: failed.length });
    if (failed.length) { await this.state.storage.put(key, { ...b, funders: failed, amt: failed.reduce((s, f) => s + f.amt, 0), end: now + 60000, heroAt: null, taker: null, killed: null }); return; }
    for (const f of b.funders) await this.obNotify(f.uid, { k: "expired", terr, name: this.obName(terr), n: b.n, amt: f.amt });
    if (b.taker) await this.obNotify(b.taker.uid, { k: "expired_taker", terr, name: this.obName(terr), n: b.n });
  }
  async obHero(terr, b) {   // 不知名的勇者出動一次：成功率 95% 起算、島主現在的等級比 L0 高越多越容易失敗（上限 50% 失敗）。成功＝賞金燒掉（純回收）、島主降 n 級；失敗＝留言、1 天後換下一位勇者。回更新後的委託（或 null＝已結束）
    const key = "ob:" + terr, now = Date.now(), d = await this.getDragon(terr), cur = dlLv(d.xp);
    if (cur <= OB_MIN_LV) { await this.obExpire(terr, b); return null; }   // 島主已經降到最低：沒有可降的，全額退費
    const job = HERO_JOBS[(Math.random() * HERO_JOBS.length) | 0], race = HERO_RACES[(Math.random() * HERO_RACES.length) | 0], hero = `不知名的勇者（${race}・${job}）`;
    const failP = Math.min(0.5, 0.05 + 0.25 * Math.max(0, cur - b.L0) / b.L0), ok = Math.random() >= failP;
    if (ok) {
      await this.state.storage.delete(key);   // 先寫終態（賞金不發給任何人＝燒掉）
      const [from, to] = await this.obLower(terr, cur, b.n);
      const text = HERO_WIN[(Math.random() * HERO_WIN.length) | 0];
      this.log("island", "ob_hero_done", { terr, id: b.id, n: b.n, amt: b.amt, burned: b.amt, from, to, failP });
      for (const f of b.funders) await this.obNotify(f.uid, { k: "hero_done", terr, name: this.obName(terr), n: b.n, amt: f.amt, by: hero, msg: text });
      return null;
    }
    const text = HERO_FAIL[(Math.random() * HERO_FAIL.length) | 0];
    const nb = { ...b, notes: [...b.notes, { hero, ok: false, ts: now, msg: text }].slice(-5), heroAt: b.heroAt + OB_HERO_RETRY_MS };
    if (nb.heroAt >= nb.end) nb.heroAt = null;   // 下一次出動已經超過時限：不再出動，等到期退費
    await this.state.storage.put(key, nb);
    this.log("island", "ob_hero_fail", { terr, id: b.id, failP, next: nb.heroAt });
    return nb;
  }
  async obSweep() {   // 結算到期的委託（退費）、占位逾時丟掉、勇者到點出動；回下一個要醒的時間（沒有回 null）
    const now = Date.now(); let next = null;
    const bump = t => { if (t !== null && t !== undefined && (next === null || t < next)) next = t; };
    for (const terr of Object.keys(OWNER_TERRAINS)) {
      let b = await this.obGet(terr);
      if (!b) continue;
      if (b.pending) { if (now >= b.end) { await this.state.storage.delete("ob:" + terr); this.log("island", "ob_pending_drop", { terr, uid: b.by && b.by.uid }); } else bump(b.end); continue; }
      if (now >= b.end) { await this.obExpire(terr, b); const r = await this.obGet(terr); if (r) bump(r.end); continue; }
      while (b && !b.taker && b.heroAt && now >= b.heroAt && now < b.end) b = await this.obHero(terr, b);
      if (!b) continue;
      bump(b.end); if (!b.taker) bump(b.heroAt);
    }
    return next;
  }
  async obArm() { const w = await this.obSweep(); if (w !== null) await this.setOwnerAlarm(w); }
  async obOwnerKilled(terrain, killLv) {   // 島主被擊倒（30 秒內的參與者）：承接者在其中就記「已擊倒」，之後才能到櫃檯交付
    const key = "ob:" + terrain, b = await this.obGet(terrain);
    if (!b || b.pending || !b.taker || b.killed) return;
    for (const att of this.aggroCandidates(Date.now(), terrain)) {
      if (!att.user || att.user.id !== b.taker.uid) continue;
      await this.state.storage.put(key, { ...b, killed: { lv: killLv, at: Date.now() } });
      this.log("island", "ob_killed", { terr: terrain, id: b.id, uid: b.taker.uid, lv: killLv });
      const ws = this.socketById(att.id, terrain);
      if (ws) try { ws.send(JSON.stringify({ t: "ob", note: `你擊倒了${this.obName(terrain)}！到酒吧櫃檯交付委託領賞金` })); } catch { /* 對方已斷線 */ }
      return;
    }
  }
  async obSend(ws, att, err) {   // 回這條連線：四座島主的等級與委託狀態、（登入者）收件匣
    const owners = [], uid = att.user && att.user.id;
    for (const terr of Object.keys(OWNER_TERRAINS)) {
      const d = await this.getDragon(terr), b = await this.obGet(terr), lv = dlLv(d.xp);
      const o = { terr, name: this.obName(terr), lv };
      if (b) o.b = b.pending ? { pending: true } : {
        n: b.n, amt: b.amt, L0: b.L0, end: b.end, by: b.funders[0].name, funders: b.funders.map(f => ({ name: f.name, amt: f.amt, mine: f.uid === uid })),
        taker: b.taker ? b.taker.name : null, killed: !!b.killed, mineBy: b.funders[0].uid === uid, mineFunder: b.funders.some(f => f.uid === uid), mineTaker: !!b.taker && b.taker.uid === uid,
        heroAt: b.taker ? null : b.heroAt, notes: b.notes.slice(-3), urgent: !!b.urgent,
      };
      owners.push(o);
    }
    let inbox = [];
    if (uid) { const r = await this.registryCall("/inbox", { uid }); inbox = r ? r.items || [] : []; }
    try { ws.send(JSON.stringify({ t: "ob", owners, inbox, login: !!uid, ...(err ? { err } : {}) })); } catch { /* 對方已斷線 */ }
  }
  async obMsg(ws, att, msg) {   // ob {a: list|propose|stack|update|urgent|accept|abandon|deliver|cancel|clear, terr, n, m}：只能在酒吧裡；除了 list 都要登入
    if (att.terrain !== "bar") return;
    const now = Date.now(), a = msg.a, uid = att.user && att.user.id, uname = uid ? String(att.user.name).slice(0, NAME_MAX) : "";
    let err = null;
    if (a !== "list" && now - (this.lastOb.get(ws) || 0) < OB_CD_MS) return;
    if (a !== "list") this.lastOb.set(ws, now);
    await this.obSweep();
    const terr = String(msg.terr || ""), key = "ob:" + terr, valid = Object.prototype.hasOwnProperty.call(OWNER_TERRAINS, terr);
    if (a === "list") { /* 只回狀態 */ }
    else if (!uid) err = "訪客不能使用委託，請用 Discord 登入";
    else if (a === "clear") await this.registryCall("/inbox", { uid, clear: true });
    else if (!valid) err = "找不到這位島主";
    else if (a === "propose") {
      const d = await this.getDragon(terr), L = dlLv(d.xp), n = Math.floor(Number(msg.n));
      if (!(n >= 1) || L <= OB_MIN_LV || n > L - OB_MIN_LV) err = L <= OB_MIN_LV ? `${this.obName(terr)}已經是 Lv${L}，不能再降了（最低 Lv${OB_MIN_LV}）` : `最多只能降 ${L - OB_MIN_LV} 級（島主現在 Lv${L}、最低降到 Lv${OB_MIN_LV}）`;
      else {
        const cost = obCost(L, n), ph = { pending: true, by: { uid, name: uname }, end: now + 60000 };
        if (await this.state.storage.get(key)) err = "這位島主已經有一份委託了，可以到它那裡疊加";
        else {
          await this.state.storage.put(key, ph);   // 先占位（檢查與寫入之間沒有非 storage 的 await）
          if (!(await this.obChips(ws, uid, -cost, "ob_propose", { terr, n, L }))) { await this.state.storage.delete(key); err = `籌碼不足（賞金需要 ${cost}）`; }
          else {
            const f0 = { uid, name: uname, amt: cost };
            const b = { id: `o${now}`, terr, L0: L, n, amt: cost, funders: [f0], by: f0, at: now, last: now, end: obEnd(now, now), heroAt: now + OB_HERO_WAIT_MS, taker: null, killed: null, notes: [] };
            try { await this.state.storage.put(key, b); } catch (e) { await this.obChips(ws, uid, cost, "ob_propose_rollback", { terr }); await this.state.storage.delete(key); err = "建立委託失敗，已退回籌碼"; }
            if (!err) this.log("island", "ob_new", { cid: att.id, ...attActor(att), terr, n, L0: L, amt: cost });
          }
        }
      }
    } else {
      const b = await this.obGet(terr);
      if (!b || b.pending) err = "這位島主目前沒有委託";
      else if (a === "stack") {   // 疊加：指定新的總降級數 N（> 目前、≤ min(島主現在等級−5, 最初等級 L0)），付 cost(L0,N)−cost(L0,目前總 n) 的差額；已被承接就不能疊加
        const d = await this.getDragon(terr), curLv = dlLv(d.xp), N = Math.floor(Number(msg.n)), maxN = Math.min(curLv - OB_MIN_LV, b.L0);
        if (b.taker) err = "委託已經有人承接了，等結束才能疊加";
        else if (!(N > b.n) || N > maxN) err = maxN <= b.n ? "已經降不更多了" : `總降級數要在 ${b.n + 1}～${maxN} 之間`;
        else {
          const diff = obCost(b.L0, N) - obCost(b.L0, b.n);
          if (!(await this.obChips(ws, uid, -diff, "ob_stack", { terr, from: b.n, to: N }))) err = `籌碼不足（疊加需要 ${diff}）`;
          else {
            const b2 = await this.obGet(terr);   // 扣款期間可能被別人變更：重讀比對，變了就退回
            if (!b2 || b2.pending || b2.id !== b.id || b2.n !== b.n || b2.taker) { await this.obChips(ws, uid, diff, "ob_stack_rollback", { terr }); err = "委託剛被變更，已退回籌碼，請重試"; }
            else {
              const f = b2.funders.find(x => x.uid === uid);
              if (f) f.amt += diff; else b2.funders.push({ uid, name: uname, amt: diff });
              b2.n = N; b2.amt += diff; b2.last = now; b2.end = obEnd(b2.at, now);
              await this.state.storage.put(key, b2);
              this.log("island", "ob_stack", { cid: att.id, ...attActor(att), terr, id: b2.id, from: b.n, to: N, diff, end: b2.end });
              for (const o of b2.funders) if (o.uid !== uid) await this.obNotify(o.uid, { k: "stacked", terr, name: this.obName(terr), n: N, by: uname });
            }
          }
        }
      } else if (a === "update") {   // 更新：把 L0 換成島主現在的等級、照新 L0 重算總賞金；補差額（更新的人付）或按出資比例退差額；已被承接就不能更新
        const d = await this.getDragon(terr), curLv = dlLv(d.xp);
        if (!b.funders.some(f => f.uid === uid)) err = "只有出資的人能更新委託";
        else if (b.taker) err = "委託已經有人承接了，等結束才能更新";
        else if (curLv - OB_MIN_LV < b.n) err = `島主現在 Lv${curLv}，這份委託要降 ${b.n} 級已超過上限，請撤銷或等島主長回來`;
        else {
          const total = obCost(curLv, b.n), diff = total - b.amt;
          if (diff === 0) err = "賞金不需要更新（島主等級跟提出時一樣）";
          else if (diff > 0) {
            if (!(await this.obChips(ws, uid, -diff, "ob_update", { terr, from: b.L0, to: curLv }))) err = `籌碼不足（更新需要補 ${diff}）`;
            else {
              const b2 = await this.obGet(terr);
              if (!b2 || b2.pending || b2.id !== b.id || b2.n !== b.n || b2.amt !== b.amt || b2.taker) { await this.obChips(ws, uid, diff, "ob_update_rollback", { terr }); err = "委託剛被變更，已退回籌碼，請重試"; }
              else {
                b2.funders.find(x => x.uid === uid).amt += diff; b2.amt = total; b2.L0 = curLv;
                await this.state.storage.put(key, b2);
                this.log("island", "ob_update", { cid: att.id, ...attActor(att), terr, id: b2.id, to: curLv, diff });
              }
            }
          } else {   // 島主等級變低：按出資比例退差額
            const give = -diff, shares = b.funders.map(f => Math.floor(give * f.amt / b.amt));
            shares[0] += give - shares.reduce((s, x) => s + x, 0);
            const nb = { ...b, amt: total, L0: curLv, funders: b.funders.map((f, i) => ({ ...f, amt: f.amt - shares[i] })) };
            await this.state.storage.put(key, nb);   // 先寫新狀態再退款
            for (let i = 0; i < nb.funders.length; i++) if (shares[i] > 0 && !(await this.obChips(null, nb.funders[i].uid, shares[i], "ob_update_refund", { terr }))) this.log("err", "ob_refund_lost", { terr, uid: nb.funders[i].uid, amt: shares[i] });
            this.log("island", "ob_update", { cid: att.id, ...attActor(att), terr, id: b.id, to: curLv, diff });
          }
        }
      } else if (a === "urgent") {   // 急件：n＝畫面上顯示的加價（期間賞金變了就擋下，不會多扣）
        const curLv = dlLv((await this.getDragon(terr)).xp), fee = Math.floor(b.amt * OB_URGENT);
        if (b.funders[0].uid !== uid) err = "只有最初提出委託的人能按急件";
        else if (b.taker) err = "委託已經有人承接了，不能按急件";
        else if (b.urgent) err = "這份委託已經用過急件了";
        else if (curLv <= OB_MIN_LV) err = `${this.obName(terr)}已經是 Lv${curLv}，不能再降了`;
        else if (Math.floor(Number(msg.n)) !== fee) err = "賞金剛有變動，請看新的加價再按一次";
        else if (!(await this.obChips(ws, uid, -fee, "ob_urgent", { terr }))) err = `籌碼不足（急件要加價 ${fee}）`;
        else {
          const b2 = await this.obGet(terr);   // 扣款期間可能被別人變更：重讀比對，變了就退回
          if (!b2 || b2.pending || b2.id !== b.id || b2.amt !== b.amt || b2.taker || b2.urgent) { await this.obChips(ws, uid, fee, "ob_urgent_rollback", { terr }); err = "委託剛被變更，已退回籌碼，請重試"; }
          else {
            const nb = { ...b2, urgent: true, heroAt: Date.now() };
            await this.state.storage.put(key, nb);
            this.log("island", "ob_urgent", { cid: att.id, ...attActor(att), terr, id: nb.id, fee });
            const left = await this.obHero(terr, nb), fail = left && left.notes[left.notes.length - 1];   // 成功的通知由 obHero 送給所有出資者
            if (fail) {   // 失敗：加價退回
              if (!(await this.obChips(ws, uid, fee, "ob_urgent_refund", { terr }))) this.log("err", "ob_refund_lost", { terr, uid, amt: fee });
              try { ws.send(JSON.stringify({ t: "ob", note: `${fail.hero}：${fail.msg}（急件加價 ${fee} 籌碼已退回）` })); } catch { /* 對方已斷線 */ }
            }
          }
        }
      } else if (a === "accept") {
        if (b.taker) err = "已經有人接了這份委託";
        else if (b.funders.some(f => f.uid === uid)) err = "出資的人不能接自己出資的委託";
        else {
          let holding = false;
          for (const t2 of Object.keys(OWNER_TERRAINS)) { const o2 = t2 === terr ? null : await this.obGet(t2); if (o2 && o2.taker && o2.taker.uid === uid) holding = true; }
          if (holding) err = "你已經接了另一份島主委託，先完成或放棄它";
          else {
            const b2 = await this.obGet(terr);   // 重讀再寫（上面掃描期間可能被別人接走）
            if (!b2 || b2.pending || b2.taker) err = "已經有人接了這份委託";
            else {
              await this.state.storage.put(key, { ...b2, taker: { uid, name: uname }, killed: null, heroAt: null });
              this.log("island", "ob_accept", { cid: att.id, ...attActor(att), terr, id: b2.id });
              for (const f of b2.funders) await this.obNotify(f.uid, { k: "taken", terr, name: this.obName(terr), n: b2.n, by: uname });
            }
          }
        }
      } else if (a === "abandon") {
        if (!b.taker || b.taker.uid !== uid) err = "你沒有承接這份委託";
        else {
          const heroAt = now + OB_HERO_RETRY_MS;   // 玩家放棄：固定 1 天後由勇者接手（超過時限就不出動）
          await this.state.storage.put(key, { ...b, taker: null, killed: null, heroAt: heroAt < b.end ? heroAt : null });
          this.log("island", "ob_abandon", { cid: att.id, ...attActor(att), terr, id: b.id });
          for (const f of b.funders) await this.obNotify(f.uid, { k: "released", terr, name: this.obName(terr), n: b.n });
        }
      } else if (a === "deliver") {
        if (!b.taker || b.taker.uid !== uid) err = "你沒有承接這份委託";
        else if (!b.killed) err = `還沒擊倒${this.obName(terr)}（要在承接之後親手打倒，30 秒內參與也算）`;
        else {
          await this.state.storage.delete(key);   // 先寫終態，再發錢
          if (!(await this.obChips(ws, uid, b.amt, "ob_deliver", { terr, n: b.n }))) { await this.state.storage.put(key, b); err = "領賞金失敗，請稍後再試"; }
          else {
            const text = String(msg.m || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, OB_MSG_MAX);
            const [from, to] = await this.obLower(terr, b.killed.lv, b.n);
            this.log("island", "ob_deliver", { cid: att.id, ...attActor(att), terr, id: b.id, n: b.n, amt: b.amt, from, to });
            for (const f of b.funders) await this.obNotify(f.uid, { k: "done", terr, name: this.obName(terr), n: b.n, amt: f.amt, by: b.taker.name, msg: text, ...(att.state && att.state.look ? { look: att.state.look } : {}) });   // look：承接者交付當下的造型（過濾後的 state.look），留言視窗畫他的頭像
          }
        }
      } else if (a === "cancel") {   // 撤銷：只有第一位委託人；付「他自己出的金額」的 5 成違約金（有承接者給承接者，沒人就燒掉），其他疊加者全額退費並收到通知
        if (b.funders[0].uid !== uid) err = "只有最初提出委託的人能撤銷";
        else {
          await this.state.storage.delete(key);
          const f0 = b.funders[0], pen = Math.floor(f0.amt * OB_PENALTY);
          if (!(await this.obChips(ws, uid, f0.amt - pen, "ob_cancel_refund", { terr, penalty: pen }))) { await this.state.storage.put(key, b); err = "退款失敗，請稍後再試"; }
          else {
            this.log("island", "ob_cancel", { cid: att.id, ...attActor(att), terr, id: b.id, amt: b.amt, penalty: pen, taker: b.taker ? b.taker.uid : null });
            for (const f of b.funders.slice(1)) {
              if (!(await this.obChips(null, f.uid, f.amt, "ob_cancel_stack_refund", { terr }))) this.log("err", "ob_refund_lost", { terr, uid: f.uid, amt: f.amt });
              await this.obNotify(f.uid, { k: "cancelled_stack", terr, name: this.obName(terr), n: b.n, amt: f.amt });
            }
            if (b.taker) {
              if (!(await this.obChips(null, b.taker.uid, pen, "ob_cancel_penalty", { terr }))) this.log("err", "ob_penalty_lost", { terr, uid: b.taker.uid, pen });
              await this.obNotify(b.taker.uid, { k: "cancelled", terr, name: this.obName(terr), n: b.n, pen });
            }
          }
        }
      } else err = "未知的操作";
    }
    await this.obArm();   // 結算到點的事、把下一個到期／勇者出動時間排進鬧鐘
    await this.obSend(ws, att, err);
  }
  async getMobDefs() {   // mobs.json（台詞招式表 lineSkills 用）
    if (this.mobDefs) return this.mobDefs;
    try {
      const res = await this.env.ASSETS.fetch(new Request("https://assets.local/assets/mobs/mobs.json"));
      this.mobDefs = (await res.json()).mobs || [];
    } catch (e) {
      this.log("err", "asset_error", { asset: "mobs.json", err: String(e) });
      return [];
    }
    return this.mobDefs;
  }
  // 被激怒時要不要改放台詞招式：skills.json 該樣式的 quoteChance 機率；是的話隨機挑一句（不連續重複）回 {line, skills}，否則 null
  async pickQuote(terrain) {
    const style = OWNER_TERRAINS[terrain];
    const sk = (await this.getSkillDefs())[style];
    if (!sk || !(sk.quoteChance > 0) || Math.random() >= sk.quoteChance) return null;
    const def = (await this.getMobDefs()).find(m => m.owner && m.atk === style && Array.isArray(m.lineSkills));
    if (!def) return null;
    const d = this.dragons.get(terrain);
    const cands = def.lineSkills.map((v, i) => i).filter(i => def.lineSkills[i].length && i !== d.lastLine);
    if (!cands.length) return null;
    const line = cands[Math.floor(Math.random() * cands.length)];
    d.lastLine = line;
    return { line, skills: def.lineSkills[line].slice(0, 3) };
  }
  // 開始台詞招式：原地說台詞 D_SAY_MS，之後每 Q_GAP_MS 放一招（stepQuote 推進）；廣播 say（帶台詞編號，全島同一句）。存檔由呼叫端負責
  startQuote(now, terrain, q, pos) {
    const d = this.dragons.get(terrain);
    d.wander = null; d.aimTms = 0;
    d.pos = [pos[0], pos[1]];
    d.sayUntil = now + D_SAY_MS;
    const fires = q.skills.map((_, i) => d.sayUntil + Q_GAP_MS * (i + 1));
    d.quote = { line: q.line, skills: q.skills, fires, fired: 0 };
    d.cooldownUntil = fires[fires.length - 1] + D_RAGE_MS;
    this.broadcast({ t: "dragon", ev: "say", x: d.pos[0], y: d.pos[1], ms: D_SAY_MS, line: q.line, lvl: dlLv(d.xp) }, null, terrain);
  }
  // 台詞招式的目標（放招當下才挑；客戶端同時顯示範圍並自判傷害）：月華衝＝仇恨目標、隕石流＝場上每個人、離子砲＝隨機一人；月環／鋼鐵以島主為中心不需要
  quoteTargets(terrain, skill, d) {
    const alive = [];
    for (const ws of this.state.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (a.terrain === terrain && a.state && !a.state.dead) alive.push(a.id);
    }
    if (!alive.length) return [];
    if (skill === "meteor") return alive;
    if (skill === "dive") return [d.aggro && alive.includes(d.aggro.id) ? d.aggro.id : alive[Math.floor(Math.random() * alive.length)]];
    if (skill === "ion") return [alive[Math.floor(Math.random() * alive.length)]];
    return [];
  }
  // 推進台詞招式：到點的招式依序廣播 qfire；全部放完就結束（仇恨保持，接著追殺）。回傳下一個要醒的時間
  async stepQuote(now, terrain) {
    const d = this.dragons.get(terrain), q = d.quote;
    while (q.fired < q.skills.length && now >= q.fires[q.fired] - 30) {
      const skill = q.skills[q.fired];
      this.broadcast({ t: "dragon", ev: "qfire", skill, i: q.fired, x: d.pos[0], y: d.pos[1], lvl: dlLv(d.xp), ids: this.quoteTargets(terrain, skill, d) }, null, terrain);
      q.fired++;
    }
    if (q.fired >= q.skills.length) {
      d.quote = null; d.sayUntil = 0;
      await this.saveDragon(terrain);
      return now + 400;   // 最後一招的特效放一下再開始追
    }
    await this.saveDragonLazy(terrain);
    return q.fires[q.fired];
  }
  async ownerSays(terrain) {   // 這座島的島主放招前要不要先講台詞
    const sk = (await this.getSkillDefs())[OWNER_TERRAINS[terrain]];
    return !sk || sk.say !== false;
  }

  // 地板種類與大小取自前端 floors.json：id -> {w,h}（沒標的是 1×1）
  async getFloorDefs() {
    if (this.floorDefs) return this.floorDefs;
    try {
      const res = await this.env.ASSETS.fetch(new Request("https://assets.local/assets/floors/floors.json"));
      this.floorDefs = new Map((await res.json()).items.map(it => [it.id, { w: it.w || 1, h: it.h || 1 }]));
    } catch (e) {
      this.log("err", "asset_error", { asset: "floors.json", err: String(e) });
      return new Map();
    }
    return this.floorDefs;
  }

  async getFloor(terrain) {   // 儲存格式 [[x,y,id],…]；記憶體裡用 Map 方便逐格改
    return new Map(((await this.state.storage.get("floor:" + terrain)) || []).map(([x, y, id]) => [y * COLS + x, id]));
  }

  // 釣魚：各地形的魚與稀有度取自前端 fish.json
  async getFishDB() {
    if (this.fishDB) return this.fishDB;
    try {
      const res = await this.env.ASSETS.fetch(new Request("https://assets.local/assets/fish/fish.json"));
      this.fishDB = await res.json();
    } catch (e) {
      this.log("err", "asset_error", { asset: "fish.json", err: String(e) });
      return { terrains: {} };
    }
    return this.fishDB;
  }

  // 呼叫全域 Registry（跨島的玩家資料）；沒有綁定或失敗回 null（釣魚照樣能玩，只是圖鑑存不進伺服器）
  async registryCall(path, body) {
    if (!this.env.REGISTRY) return null;
    try {
      const stub = this.env.REGISTRY.get(this.env.REGISTRY.idFromName("global"));
      const res = await stub.fetch("https://registry" + path, { method: "POST", body: JSON.stringify(body) });
      if (!res.ok) {
        this.log("err", "registry_error", { path, status: res.status });
        return null;
      }
      return await res.json();
    } catch (e) {
      this.log("err", "registry_error", { path, err: String(e) });
      return null;
    }
  }

  // 記一次 XP（登入者）：經 Registry 累加、更新這條連線的 att.xp／state.lvl、回給本人（不廣播）。
  // nochips＝這筆 XP 不回饋籌碼（小瑪莉的「兌換」：真把籌碼換成 XP，不然兌換＝領出＋免費 XP）。
  // await 之後要重讀 attachment（hello／state 可能在等 Registry 的期間先到，與 hello 處理同一慣例）
  async grantXp(ws, d, k, nochips = false) {
    const att = ws.deserializeAttachment() || {};
    if (!att.user || !Number.isInteger(d) || d === 0) return;
    const r = await this.registryCall("/addxp", nochips ? { uid: att.user.id, d, nochips: 1 } : { uid: att.user.id, d });
    if (!r || typeof r.xp !== "number") return;   // Registry 掛了：這次不記不回，等下次事件再算
    const cur = ws.deserializeAttachment() || {};
    cur.xp = r.xp;
    cur.xpKnown = true;
    if (cur.state) cur.state.lvl = xpInfo(r.xp).lv;   // 自己的名牌與之後的 p 廣播即時跟上
    ws.serializeAttachment(cur);
    const actor = attActor(cur);
    this.log("econ", "xp", { ...actor, before: r.xpBefore ?? null, delta: d, after: r.xp, reason: k, ...(nochips ? { nochips: true } : {}) });
    if (typeof r.chipsDelta === "number" && r.chipsDelta !== 0) {
      this.logChips(actor, r.chipsBefore, r.chipsDelta, r.chips, "xp:" + k);
    }
    try { ws.send(JSON.stringify({ t: "xp", xp: r.xp, d, k })); } catch { /* 對方已斷線 */ }
    if (typeof r.chips === "number") try { ws.send(JSON.stringify({ t: "chips", chips: r.chips, k })); } catch { /* 對方已斷線 */ }   // 籌碼同步加碼的結果（client 的 onNetChips）
  }
  // 擊倒島主：獎勵 XP 給 D_DROPOUT（30 秒）內打過牠、還在線沒死的所有連線（與擊倒稱號「參與擊倒」同一批人）。
  // 訪客不進 Registry：grantXp 自然跳過，由各客戶端在 dead 事件本機補發
  async rewardOwnerKill(terrain, lv) {
    const amt = ownerKillXp(lv);
    for (const att of this.aggroCandidates(Date.now(), terrain)) {
      const ws = this.socketById(att.id, terrain);   // aggroCandidates 回 attachment：用連線編號找回 socket
      if (!ws) continue;
      await this.grantXp(ws, amt, "owner");
      const a = ws.deserializeAttachment() || {};
      if (a.user) {   // 擊倒島主紀錄跟著帳號（稱號／發光武器外觀換電腦也在）
        const r = await this.registryCall("/kills", { uid: a.user.id, add: [terrain] });
        if (r) try { ws.send(JSON.stringify({ t: "kills", kills: r.kills || {} })); } catch { /* 對方已斷線 */ }
      }
    }
  }
  // 擊倒深海魚人：同上（牠的參與者名單用 lurkHits；獎勵按牠被擊倒當下的等級）
  async rewardLurkerKill(terrain, lv) {
    const amt = lurkKillXp(lv);
    for (const att of this.aggroCandidates(Date.now(), terrain, L_DROPOUT, this.lurkHits)) {
      const ws = this.socketById(att.id, terrain);
      if (ws) await this.grantXp(ws, amt, "lurk");
    }
  }
  // 島主／深海魚人擊倒玩家的等級記帳（第 3 步）：死因都是客戶端自判（state.dead 0→1），伺服器用「誰在追他」推斷凶手——
  // 該地形魚人的 aggro.id 是死者＝牠殺的（session 等級 +1、血量上限 +5 並回一點血）；
  // 否則該地形島主活著就記牠的 XP（爪擊／龍衝／石化／波動砲／台詞招式都可能害死；石化每秒扣 1 的 tick 不隨等級變）。
  // 島主得 XP＝10＋2×受害者等級、順手回一點血；XP 存在 dragon:<地形>（等級存一起、永不重置）
  async creditMobKill(att) {
    const terrain = att.terrain, L = this.lurkers.get(terrain);
    if (L && L.aggro && L.aggro.id === att.id) {
      L.lvl = (L.lvl || 1) + 1;
      L.max = lurkerMaxHp(L);
      L.hp = Math.min(L.max, L.hp + L_HP_UP);
      this.log("island", "lurker_kill_player", { ...attActor(att), terrain, mob: L.mob, lvl: L.lvl });
      this.broadcast({ t: "lurker", ev: "hp", hp: L.hp, lvl: L.lvl, max: L.max }, null, terrain);
      return;
    }
    const d = this.dragons.get(terrain);
    if (!d || d.st === "dead") return;   // 沒有島主／已被擊倒：記不到任何人頭上
    // 受害者等級：只有登入、且等級是伺服器存檔算出來的才採用；訪客／還沒有紀錄的人 state.lvl 是客戶端自己報的，一律當 Lv 1（防謊報灌島主 XP）
    const vl = att.user && att.xpKnown ? Math.max(1, Math.floor((att.state && att.state.lvl) || 1)) : 1;
    d.xp = Math.max(0, (d.xp ?? 0)) + 10 + 2 * vl;
    d.hp = Math.min(dragonMaxHp(d), d.hp + DL_HP_UP);
    this.log("island", "owner_kill_player", { ...attActor(att), terrain, victimLvl: vl, ownerLvl: dlLv(d.xp), ownerXp: d.xp });
    await this.saveDragonLazy(terrain);
    this.broadcast(dragonHpMsg(d), null, terrain);
  }

  // 玩家等級（打島主／魚人的傷害上限用）：登入且伺服器有存檔才採用存檔等級，其餘一律 Lv 1（不信客戶端自報的 state.lvl）
  playerLvlOf(att) {
    return att && att.user && att.xpKnown && typeof att.xp === "number" ? xpInfo(att.xp).lv : 1;
  }

  // 釣魚（2026-11-17 起）：拋竿時客戶端送 fish_hook → 伺服器當下就抽好這一竿的魚、暫存在這條連線上，只回稀有度
  // （客戶端要在上鉤那一刻知道稀有度：頭上「!」「!!」「!!!」、罕見／稀有要先玩拉扯小遊戲）。拉上來（fish）時用暫存的結果。
  // 已經有暫存（收竿重拋）就回同一條、不重抽；小遊戲失敗／上鉤沒拉＝客戶端送 fish_hook {drop:1} 丟掉。
  // 每條連線 FISH_CD_MS 內最多抽一次（跟原本 fish 的冷卻同一個計時），所以重拋／drop 都刷不出更多次抽魚。
  // 小遊戲有沒有真的玩，伺服器驗不了（跟「有沒有等到上鉤」一樣信任客戶端）。
  async fishHook(ws, att, msg) {
    if (msg.drop) { this.fishPend.delete(ws); return; }
    const now = Date.now();
    let pd = this.fishPend.get(ws);
    if (!pd || pd.terrain !== att.terrain) {
      if (now - (this.lastFish.get(ws) || 0) < FISH_CD_MS) return;
      this.lastFish.set(ws, now);
      const db = await this.getFishDB();
      // 釣到敵對怪物也在這時決定（拉上來時該地形已經有一隻就照常給魚）；牠沒有小遊戲，所以備用的那條魚重抽到沒有小遊戲的稀有度
      const lurk = !!db.lurker && !(db.noLurker || []).includes(att.terrain) && Math.random() < (db.lurkerChance || 0);   // noLurker：和平島不會釣到
      let res = rollFish(db, att.terrain);
      for (let i = 0; lurk && i < 20 && FISH_TUG.includes(res.rarity); i++) res = rollFish(db, att.terrain);
      pd = { terrain: att.terrain, at: now, res, lurk };
      this.fishPend.set(ws, pd);
    }
    try { ws.send(JSON.stringify({ t: "fish_hook", rar: pd.res.escaped ? null : pd.res.rarity })); } catch { /* 對方已斷線 */ }
  }

  // 拉竿成功（罕見／稀有＝小遊戲贏了）→ 把魚回給這條連線；登入的人同時記進 Registry 的圖鑑（帶回最新紀錄）。
  // 有 fish_hook 暫存的結果就用它；沒有（舊客戶端、暫存掉了）就照舊當場抽
  async fishCatch(ws, att) {
    const now = Date.now(), pd = this.fishPend.get(ws);
    this.fishPend.delete(ws);
    const db = await this.getFishDB();
    let res, lurk;
    if (pd && pd.terrain === att.terrain) {
      if (now - pd.at < FISH_CD_MS) return;   // 拋竿到上鉤最快 3 秒：太早來的不理
      res = pd.res; lurk = pd.lurk;
    } else {
      if (now - (this.lastFish.get(ws) || 0) < FISH_CD_MS) return;
      this.lastFish.set(ws, now);
      res = rollFish(db, att.terrain);
      lurk = !!db.lurker && !(db.noLurker || []).includes(att.terrain) && Math.random() < (db.lurkerChance || 0);   // noLurker：和平島不會釣到
    }
    // 極低機率釣到敵對怪物（該地形沒有其他還在的怪物時才會）：不記圖鑑，改成在浮標旁落地追殺釣到牠的人
    if (!res.escaped && lurk && !this.lurkers.has(att.terrain)
        && await this.spawnLurker(ws, att, String(db.lurker), now)) {
      this.log("island", "fish", { cid: att.id, ...attActor(att), terrain: att.terrain, escaped: false, lurker: String(db.lurker) });
      try { ws.send(JSON.stringify({ t: "fish_result", terrain: att.terrain, lurker: String(db.lurker), saved: false })); } catch { /* 對方已斷線 */ }
      return;
    }
    const out = { t: "fish_result", ...res, saved: false };
    const curAtt = ws.deserializeAttachment() || att;   // 重讀：hello 可能剛驗證完
    const user = curAtt.user;
    if (!res.escaped && user) {
      const r = await this.registryCall("/catch", { uid: user.id, terrain: res.terrain, id: res.id, size: res.size });
      if (r && r.entry) {
        Object.assign(out, { saved: true, entry: r.entry, isNew: r.isNew, isRecord: r.isRecord });
        await this.grantXp(ws, r.isNew ? 5 : 1, r.isNew ? "first" : "fish");   // 釣到 +1、圖鑑首捕 +5（2026-11-07）
      }
    }
    this.log("island", "fish", {
      cid: att.id,
      ...attActor(curAtt),
      terrain: res.terrain || att.terrain,
      escaped: !!res.escaped,
      ...(res.escaped ? {} : { fishId: res.id, rarity: res.rarity, size: res.size, isNew: !!out.isNew, isRecord: !!out.isRecord }),
    });
    try { ws.send(JSON.stringify(out)); } catch { /* 對方已斷線 */ }
  }

  async getFurn(terrain) {
    await this.getFurnDefs();   // 先確保 manifest 已載入（失敗時 this.furnDefs 維持 null、下面不會清）
    const items = (await this.state.storage.get("furn:" + terrain)) || [];
    // 舊家具清除（2026-12-07，使用者決定把所有舊家具刪掉改用新素材）：manifest 沒有的種類一律移除，免得變成「看不見卻放不下」的 1×1 鬼擋格。
    // 只在 furniture.json 已成功載入時才清（this.furnDefs 為 null＝尚未載入或載入失敗，絕不動資料）
    const defs = this.furnDefs;
    if (defs && items.length) {
      const kept = items.filter(it => it && defs.has(it.type));
      if (kept.length !== items.length) {
        await this.state.storage.put("furn:" + terrain, kept);
        this.log("island", "furn_purge", { terrain, removed: items.length - kept.length, kept: kept.length });
        return kept;
      }
    }
    return items;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const room = (url.searchParams.get("room") || this.roomName || "local").slice(0, 120);
    if (room && room !== this.roomName) {
      this.roomName = room;
      this.state.storage.put("roomName", room).catch(e => this.log("err", "storage_error", { key: "roomName", err: String(e) }));
    }

    if (url.pathname === "/admin/logs") {
      await this.slPoolReady;
      if (!this.slPool) this.slPool = slPoolNorm(null);
      const category = (url.searchParams.get("category") || url.searchParams.get("cat") || "").trim();
      const rawLim = Number(url.searchParams.get("limit"));
      const limit = Number.isFinite(rawLim) && rawLim > 0 ? Math.min(LOG_RING_MAX, Math.floor(rawLim)) : LOG_RING_MAX;
      const filtered = category ? this.logs.filter(e => e.cat === category) : this.logs;
      const logs = filtered.slice(-limit);
      const slpool = { pool: this.slPool.pool, nextTrigger: this.slPool.nextTrigger, releaseLeft: this.slPool.releaseLeft };
      const adminUid = request.headers.get("X-Admin-Uid") || null;
      let adminName = null;
      try { const raw = request.headers.get("X-Admin-Name"); adminName = raw ? decodeURIComponent(raw) : null; } catch { adminName = null; }
      gameLog("admin", "query_logs", { room: this.roomName, uid: adminUid, name: adminName, category: category || null, limit, count: logs.length });
      return json({
        room: this.roomName,
        total: this.logs.length,
        count: logs.length,
        limit,
        category: category || null,
        slpool,
        logs,
      }, 200, { "Access-Control-Allow-Origin": "*" });
    }

    if (this.state.getWebSockets().length >= MAX_PLAYERS) {
      this.log("conn", "full", { online: this.state.getWebSockets().length });
      return new Response("island full", { status: 503 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // 連線編號（島內遞增）
    const seq = ++this.seq;
    if (seq > this.seqCeil) {   // 用完預留的編號才寫一次 storage（舊資料存的是「最後用掉的編號」，語意相容）
      this.seqCeil = seq + SEQ_BLOCK;
      await this.state.storage.put("seq", this.seqCeil);
    }
    server.serializeAttachment({ id: seq });

    this.state.acceptWebSocket(server);
    this.log("conn", "connect", { cid: seq, online: this.state.getWebSockets().length });

    // 剛連上時還沒進任何地形（terrain 為空）：看不到也不被看到，等客戶端送 enter
    server.send(JSON.stringify({ t: "init", id: seq, admin: false }));
    return new Response(null, { status: 101, webSocket: client });
  }

  // terrain 有給時只送給「目前在該地形」的連線；沒給就是全部
  broadcast(msg, skip, terrain) {
    if (terrain !== undefined && (msg.t === "dragon" || msg.t === "lurker") && msg.terrain === undefined) msg = { ...msg, terrain };   // 島主事件註明是哪座地形的，客戶端才能擋掉切地形空檔收到的舊島事件
    const data = JSON.stringify(msg);
    for (const ws of this.state.getWebSockets()) {
      if (ws === skip) continue;
      if (terrain !== undefined && (ws.deserializeAttachment() || {}).terrain !== terrain) continue;
      try { ws.send(data); } catch { /* 對方已斷線 */ }
    }
  }

  // 玩家進入某地形：每個人各自在自己的地形，只有同地形的人看得到彼此
  async enter(ws, att, v) {
    if (!TERRAIN_RE.test(v) || att.terrain === v) return;
    if (!this.phCanEnter(att.id, v)) return;   // 躲貓貓競技場：只有進行中那一局的參加者進得去
    await this.phOnEnter(att.id, v);   // 躲貓貓：入座的人離開和平島＝離座；進行中的人離開競技場＝視同淘汰離場
    if (att.table) await this.tableLeave(ws);   // 換地形：離開牌桌（牌局進行中就結束這一局）
    att = ws.deserializeAttachment() || att;
    const old = att.terrain;
    // leave 帶 to＝去了哪個地形（讓留下的人顯示「XXX 移動到了OO區域」）；斷線的 leave 不帶
    if (old) this.broadcast({ t: "leave", id: att.id, to: v }, ws, old);
    att.terrain = v; att.scrWatch = false;   // 換地形：重新走近螢幕時才會收到大螢幕畫面（客戶端會送 scr_watch）
    ws.serializeAttachment(att);
    if (old) this.log("conn", "terrain", { cid: att.id, ...attActor(att), from: old, to: v });
    else this.log("conn", "join", { cid: att.id, ...attActor(att), terrain: v });

    const players = {};
    for (const o of this.state.getWebSockets()) {
      if (o === ws) continue;
      const oa = o.deserializeAttachment() || {};
      if (oa.terrain === v && oa.state && !this.phIsGhost(oa.id)) players[oa.id] = oa.state;   // 躲貓貓：出局的人／觀戰者不在名單裡（看不到他們）
    }
    await this.getFurnDefs();     // 先載入（pruneDecos 會用到）
    const decos = this.decoList(await this.pruneDecos(v, await this.getDecos(v)));
    let dragon;
    if (OWNER_TERRAINS[v]) {    // 島主同步：進有島主的地形時給一份當下的快照（重算現在的階段）
      await this.getDragon(v);
      dragon = this.dragonSnapshot(v);
      await this.armOwnerAlarm();   // 有人進來了：醒來恢復散步（統一匯總，不會蓋掉別座島更早的排程）
    }
    const lurker = this.lurkerSnapshot(v);   // 釣上來的怪物（沒有就是 null，客戶端據此清掉殘留的）
    ws.send(JSON.stringify({ t: "enter", terrain: v, players, furn: await this.getFurn(v), floor: floorToList(await this.getFloor(v)), decos, dragon, lurker }));
    if (TABLE_DEFS[v]) { ws.send(JSON.stringify(await this.tableInfoMsg(v))); this.phSendView(ws); }   // 和平島：躲貓貓告示牌面板要看的目前狀態；   // 和平島：給這位玩家各桌目前的人數／狀態（大螢幕的畫面等他走近螢幕再給）
    if (this.phIsGhost(att.id)) return;   // 躲貓貓：後來進場的觀戰者也是幽靈，不通知別人（不然會在出生點被畫成一般玩家）
    this.broadcast({ t: "join", id: att.id, name: att.state && att.state.name }, ws, v);
    if (att.state) this.broadcast({ t: "p", id: att.id, s: att.state }, ws, v);
  }


  // ---- 躲貓貓（見 PH_* 常數的說明；與 tools/dev_server.py 的 PropHunt 逐行對照）----
  phSock(id) {
    for (const ws of this.state.getWebSockets()) if ((ws.deserializeAttachment() || {}).id === id) return ws;
    return null;
  }
  phSend(id, msg) {
    const ws = this.phSock(id);
    if (ws) try { ws.send(JSON.stringify(msg)); } catch { /* 對方已斷線 */ }
  }
  phName(ws) {
    const a = ws.deserializeAttachment() || {};
    return String((a.state && a.state.name) || a.nick || (a.user && a.user.name) || "旅人").slice(0, NAME_MAX);
  }
  phPos(id) {
    const ws = this.phSock(id), st = ws && (ws.deserializeAttachment() || {}).state;
    return st ? [st.x, st.y] : [null, null];
  }
  phRoleIds() {   // 目前參加者的身分名單（給躲藏者與觀戰者畫名條用）
    const seekers = [], hiders = [];
    for (const [k, p] of this.ph.pl) if (!p.left) (p.role === "seeker" ? seekers : hiders).push(k);
    return { seekers, hiders };
  }
  phAliveHiders() { return [...this.ph.pl].filter(([, p]) => p.role === "hider" && !p.out && !p.left).map(([k]) => k); }
  phAliveSeekers() { return [...this.ph.pl].filter(([, p]) => p.role === "seeker" && !p.left).map(([k]) => k); }
  phView() {
    const g = this.ph;
    const v = { phase: g.phase, max: PH_MAX, min: PH_MIN, host: g.host, players: [...g.pl].filter(([, p]) => !p.left).map(([k, p]) => ({ id: k, name: p.name, out: !!p.out })), watchers: g.watch.size };
    if (g.phase === "play") Object.assign(v, { arena: g.arena, t0: g.t0, hideMs: PH_HIDE_MS, seekMs: PH_SEEK_MS, hiders: this.phAliveHiders().length, seekers: this.phAliveSeekers().length });
    return v;
  }
  phSendView(to) {
    const data = JSON.stringify({ t: "ph", v: this.phView() });
    if (to) { try { to.send(data); } catch { /* 對方已斷線 */ } return; }
    for (const ws of this.state.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (a.terrain === PH_LOBBY || this.ph.pl.has(a.id) || this.ph.watch.has(a.id)) try { ws.send(data); } catch { /* 對方已斷線 */ }
    }
  }
  phToPlayers(msg, role) {
    for (const [k, p] of this.ph.pl) {
      if (p.left || (role && p.role !== role)) continue;
      this.phSend(k, msg);
    }
    if (!role) for (const k of this.ph.watch) this.phSend(k, msg);   // 觀戰者也收得到公開事件（開始搜尋、被找到…）
  }
  phHp(p, now) { return now < p.stunUntil ? 0 : Math.min(PH_HP, p.hp + (now - p.hpT) / 1000 * PH_REGEN); }
  phIsGhost(id) { const p = this.ph.pl.get(id); return this.ph.phase === "play" && (this.ph.watch.has(id) || (!!p && p.out && !p.left)); }   // 出局的人與觀戰者都不轉送位置
  phCanEnter(id, v) {   // 競技場地形只有「正在進行的這一局、沒出局的參加者」與按了觀戰的人進得去
    if (!PH_ARENAS.includes(v)) return true;
    if (this.ph.phase === "play" && v === this.ph.arena && this.ph.watch.has(id)) return true;
    const p = this.ph.pl.get(id);
    return this.ph.phase === "play" && v === this.ph.arena && !!p && !p.out && !p.left;
  }
  async phOnEnter(id, v) {   // 玩家換地形（換完之前呼叫）：入座中離開和平島＝離座；進行中的人離開競技場＝視同淘汰離場
    const g = this.ph, p = g.pl.get(id);
    if (g.watch.has(id) && !PH_ARENAS.includes(v)) { g.watch.delete(id); this.phSendView(); }   // 觀戰的人離開競技場
    if (!p) return;
    if (g.phase === "lobby" && v !== PH_LOBBY) this.phRemove(id);
    else if (g.phase === "play" && !PH_ARENAS.includes(v) && !p.out && !p.left) await this.phLeavePlay(id, "離開了");
  }
  async phDrop(id) {   // 斷線
    const g = this.ph, p = g.pl.get(id);
    if (g.watch.delete(id)) this.phSendView();
    if (!p) return;
    if (g.phase === "lobby") this.phRemove(id);
    else if (g.phase === "play" && !p.left) await this.phLeavePlay(id, "斷線了");
  }
  phRemove(id) {
    const g = this.ph;
    g.pl.delete(id);
    if (g.host === id) g.host = g.pl.size ? g.pl.keys().next().value : null;
    if (!g.pl.size) g.phase = "idle";
    this.phSendView();
  }
  async phLeavePlay(id, why) {
    const p = this.ph.pl.get(id);
    p.left = true;
    this.log("game", "leave", { game: "prophunt", cid: id, name: p.name, role: p.role || null, why });
    this.phToPlayers({ t: "ph", ev: "log", text: `${p.name} ${why}` });
    await this.phCheckEnd(Date.now());
    if (this.ph.phase === "play") this.phSendView();
  }
  async phMsg(ws, att, msg) {
    const a = msg.a, now = Date.now(), g = this.ph;
    await this.phAdvance(now);
    if (a === "info") { this.phSendView(ws); return; }
    if (a === "join") {
      if (att.terrain !== PH_LOBBY || g.phase === "play" || g.pl.has(att.id) || g.pl.size >= PH_MAX) { this.phSendView(ws); return; }
      g.pl.set(att.id, { name: this.phName(ws), out: false, left: false });
      g.phase = "lobby";
      if (g.host === null) g.host = att.id;
      this.phSendView();
    } else if (a === "watch") {   // 沒參加的人在和平島按「觀戰」：進行中的這一局才行；之後就能進競技場（位置不轉送）
      if (att.terrain !== PH_LOBBY || g.phase !== "play" || g.pl.has(att.id) || g.watch.has(att.id)) { this.phSendView(ws); return; }
      g.watch.add(att.id);
      this.phSend(att.id, { t: "ph", ev: "watch", arena: g.arena, el: now - g.t0, hideMs: PH_HIDE_MS, seekMs: PH_SEEK_MS, decoys: g.decoys, ...this.phRoleIds() });
      this.phSendView();
    } else if (a === "leave") {
      if (g.watch.delete(att.id)) { this.phSendView(); return; }
      const p = g.pl.get(att.id);
      if (!p) return;
      if (g.phase === "lobby") this.phRemove(att.id);
      else if (g.phase === "play" && !p.left && !p.out) await this.phLeavePlay(att.id, "離開了");
    } else if (a === "start") {
      if (g.phase !== "lobby" || att.id !== g.host || g.pl.size < PH_MIN || att.terrain !== PH_LOBBY) return;
      await this.phStart(now);
    } else if (a === "swing") {
      await this.phSwing(att.id, msg, now);
    } else if (a === "skill") {
      this.phSkill(att.id, msg, now);
    }
  }
  async phStart(now) {
    const g = this.ph, ids = [...g.pl.keys()];
    for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    const ns = ids.length <= 3 ? 1 : 2;
    const choices = PH_ARENAS.filter(x => x !== this.phLastArena);
    g.arena = this.phLastArena = choices[Math.floor(Math.random() * choices.length)];
    g.t0 = now; g.seekSent = false; g.phase = "play";
    ids.forEach((k, i) => Object.assign(g.pl.get(k), { role: i < ns ? "seeker" : "hider", found: 0, out: false, left: false, hp: PH_HP, hpT: now, stunUntil: 0, lastSwing: 0, pingT: 0, pingX: null, pingY: null, clones: PH_CLONES, skillT: 0 }));
    g.decoys = []; g.decoyN = 0;
    this.log("game", "start", { game: "prophunt", arena: g.arena, n: ids.length, seekers: ns });
    const roleIds = this.phRoleIds();   // 躲藏者要看得到彼此與搜尋者的名條，所以告訴他們誰是誰（搜尋者不給：看不到躲藏者的名條）
    for (const k of ids) this.phSend(k, { t: "ph", ev: "start", arena: g.arena, role: g.pl.get(k).role, t0: now, hideMs: PH_HIDE_MS, seekMs: PH_SEEK_MS, hp: PH_HP, hpMax: PH_HP, ...(g.pl.get(k).role === "hider" ? roleIds : {}) });
    this.phSendView();
    await this.setOwnerAlarm(now + PH_HIDE_MS + 50);
  }
  // 時程：到了就推進（開始搜尋、時間到）。每次 ph 訊息與鬧鐘醒來都會呼叫；回傳下一個要醒的時間（沒有＝null）
  async phAdvance(now) {
    const g = this.ph;
    if (g.phase !== "play") return null;
    if (now >= g.t0 + PH_HIDE_MS + PH_SEEK_MS) { await this.phFinish("hiders", now); return null; }
    if (!g.seekSent && now >= g.t0 + PH_HIDE_MS) { g.seekSent = true; this.phToPlayers({ t: "ph", ev: "seek" }); }
    return g.seekSent ? g.t0 + PH_HIDE_MS + PH_SEEK_MS : g.t0 + PH_HIDE_MS;
  }
  async phCheckEnd(now) {
    if (this.ph.phase !== "play") return;
    if (!this.phAliveHiders().length) await this.phFinish("seekers", now);
    else if (!this.phAliveSeekers().length) await this.phFinish("hiders", now);
  }
  async phFinish(winner, now) {
    const g = this.ph;
    if (g.phase !== "play") return;
    const seekRan = now >= g.t0 + PH_HIDE_MS, xp = seekRan ? PH_XP : 0;
    const stay = [...g.pl].filter(([, p]) => !p.left), watchers = [...g.watch];
    const res = { sec: Math.round((now - g.t0) / 1000), seekRan, players: [...g.pl.values()].map(p => ({ name: p.name, role: p.role || null, found: p.found || 0, out: !!p.out, left: !!p.left })) };   // 結算畫面用：這一局的名單（角色在結束後才公開）
    this.log("game", "settle", { game: "prophunt", arena: g.arena, winner, n: g.pl.size, xp, sec: Math.round((now - g.t0) / 100) / 10,
      players: [...g.pl.values()].map(p => ({ name: p.name, role: p.role || null, out: p.out, left: p.left })) });
    this.ph = phNew();   // 先重置再發獎（發獎有 await，期間別人的訊息會看到乾淨的狀態）
    const text = winner === "seekers" ? "搜尋者獲勝！" : "躲藏者獲勝！";
    for (const [k, p] of stay) {
      const ws = this.phSock(k);
      if (!ws) continue;
      if (xp) {
        await this.grantXp(ws, xp, "ph");
        const u = (ws.deserializeAttachment() || {}).user;   // 戰績（稱號用）：w 獲勝、ws／wh 以搜尋者／躲藏者獲勝、found 累計找出的躲藏者
        if (u) {
          const won = (winner === "seekers") === (p.role === "seeker");
          await this.gstatPush(u.id, "ph", { add: { p: 1, found: p.found || 0, ...(won ? { w: 1, [p.role === "seeker" ? "ws" : "wh"]: 1 } : {}) } });
        }
      }
      try { ws.send(JSON.stringify({ t: "ph", ev: "end", winner, role: p.role, xp, text, res })); } catch { /* 對方已斷線 */ }
    }
    for (const k of watchers) this.phSend(k, { t: "ph", ev: "end", winner, role: null, xp: 0, text, res });   // 觀戰者：只收結果，沒有經驗
    this.phSendView();
  }
  async phSwing(id, msg, now) {
    const g = this.ph, p = g.pl.get(id);
    if (g.phase !== "play" || !p || p.role !== "seeker" || p.left || now < g.t0 + PH_HIDE_MS) return;
    if (now < p.stunUntil || now - p.lastSwing < PH_SWING_CD) return;
    const x = msg.x, y = msg.y;
    if (typeof x !== "number" || typeof y !== "number" || !isFinite(x) || !isFinite(y)) return;
    const [sx, sy] = this.phPos(id);
    if (sx === null || sx === undefined || (x - sx) ** 2 + (y - sy) ** 2 > PH_REACH ** 2) return;
    p.lastSwing = now;
    let best = null, bd = PH_HIT_R ** 2;
    for (const k of this.phAliveHiders()) {
      const [hx, hy] = this.phPos(k);
      if (hx === null || hx === undefined) continue;
      const d = (x - hx) ** 2 + (y - hy) ** 2;
      if (d <= bd) { best = k; bd = d; }
    }
    if (best !== null) {
      const h = g.pl.get(best);
      h.out = true; p.found = (p.found || 0) + 1;
      const left = this.phAliveHiders().length;
      this.log("game", "ph_found", { game: "prophunt", seeker: p.name, hider: h.name, left });
      this.phToPlayers({ t: "ph", ev: "found", id: best, name: h.name, by: p.name, left });
      await this.phCheckEnd(now);
      if (this.ph.phase === "play") this.phSendView();
      return;
    }
    const di = g.decoys.findIndex(d => (x - d.x) ** 2 + (y - d.y) ** 2 <= PH_HIT_R ** 2);
    if (di >= 0) {   // 打到分身：分身碎掉，照揮到真擺設扣血
      const [d] = g.decoys.splice(di, 1);
      this.phToPlayers({ t: "ph", ev: "decoy_gone", n: d.n });
      this.phSend(id, { t: "ph", ev: "log", text: "那是分身！" });
    }
    if (di >= 0 || msg.prop === true) {   // 客戶端說打到的是真擺設：扣血（誤判只會傷到自己，信任客戶端）
      const hp = this.phHp(p, now) - PH_MISS_DMG;
      if (hp <= 0) {
        p.hp = PH_STUN_HP; p.hpT = now + PH_STUN_MS; p.stunUntil = now + PH_STUN_MS;
        this.phSend(id, { t: "ph", ev: "hp", hp: 0, stun: PH_STUN_MS, wake: PH_STUN_HP });
      } else {
        p.hp = hp; p.hpT = now;
        this.phSend(id, { t: "ph", ev: "hp", hp: Math.round(hp * 10) / 10, stun: 0 });
      }
    }
  }
  // 局內技能：躲藏者「分身」（原地留下目前變身的樣子，本人由客戶端傳送到別處）、搜尋者「掃描」（回傳還活著的躲藏者位置）
  phSkill(id, msg, now) {
    const g = this.ph, p = g.pl.get(id);
    if (g.phase !== "play" || !p || p.left || p.out) return;
    if (p.role === "hider") {
      const fx = msg.fx, [x, y] = this.phPos(id);
      if (p.clones <= 0 || now - p.skillT < PH_CLONE_CD || typeof fx !== "string" || !PH_FX_RE.test(fx) || x === null || x === undefined) return;
      p.clones--; p.skillT = now; p.pingX = null;   // 傳送後下一個 state 只記位置、不發波紋
      const d = { n: ++g.decoyN, x: Math.round(x), y: Math.round(y), fx };
      g.decoys.push(d);
      this.phToPlayers({ t: "ph", ev: "decoy", d });
      this.phSend(id, { t: "ph", ev: "cloned", left: p.clones, cd: PH_CLONE_CD });
    } else if (p.role === "seeker") {
      if (now < g.t0 + PH_HIDE_MS || now < p.stunUntil || now - p.skillT < PH_SCAN_CD) return;
      p.skillT = now;
      const pts = this.phAliveHiders().map(k => this.phPos(k)).filter(([x]) => x !== null && x !== undefined).map(([x, y]) => [Math.round(x), Math.round(y)]);
      this.phSend(id, { t: "ph", ev: "scan", pts, cd: PH_SCAN_CD });
    }
  }
  // 躲藏者移動波紋（state 封包進來時呼叫；只在搜尋階段、只送給搜尋者，客戶端自己決定看不看得到）
  phOnState(id, st) {
    const g = this.ph, p = g.pl.get(id), now = Date.now();
    if (g.phase !== "play" || !p || p.role !== "hider" || p.out || p.left || now < g.t0 + PH_HIDE_MS) return;
    const x = st.x, y = st.y;
    if (p.pingX === null) { p.pingX = x; p.pingY = y; p.pingT = now; this.phSend(id, { t: "ph", ev: "pingt", ms: PH_AUTO_PING_MS }); return; }
    const auto = now - p.pingT >= PH_AUTO_PING_MS;   // 站著不動也每 PH_AUTO_PING_MS 發一次（靠客戶端 1 秒一次的心跳封包推動）
    if (!auto && (!st.moving || now - p.pingT < PH_PING_CD || (x - p.pingX) ** 2 + (y - p.pingY) ** 2 < PH_PING_MOVE ** 2)) return;
    p.pingT = now; p.pingX = x; p.pingY = y;
    this.phSend(id, { t: "ph", ev: "pingt", ms: PH_AUTO_PING_MS });   // 告訴躲藏者：離下一次自動波紋還有多久（客戶端據此在快發出時提醒）
    this.phToPlayers({ t: "ph", ev: "ping", x: Math.round(x), y: Math.round(y) }, "seeker");
  }

  // ---- 和平島遊戲桌 ----
  tableGame(tid) {
    for (const defs of Object.values(TABLE_DEFS)) if (defs[tid]) return defs[tid];
    return null;
  }
  liveIds() { return new Set(this.state.getWebSockets().map(w => (w.deserializeAttachment() || {}).id)); }
  // 載入一桌（沒有就建立空桌）；載入時把已經不在線的連線踢出（DO 重啟／斷線當下沒處理到的）
  // 列島建國的牌庫（client/assets/kingdom/cards.json，模組層級快取；載入失敗回 false，下次再試）
  async kgLoad() {
    if (KG) return true;
    try {
      const res = await this.env.ASSETS.fetch(new Request("https://assets.local/assets/kingdom/cards.json"));
      kgSetData(await res.json());
      return true;
    } catch (e) {
      this.log("err", "asset_error", { asset: "kingdom/cards.json", err: String(e) });
      return false;
    }
  }
  async getTable(tid) {
    let t = this.tables.get(tid);
    if (t) return t;
    const game = this.tableGame(tid);
    if (!game) return null;
    if (game === "kingdom" && !(await this.kgLoad())) return null;   // 列島建國的牌庫要先從 assets 讀進來（載入失敗＝這張桌開不了，其他遊戲不受影響）
    t = (await this.state.storage.get("table:" + tid)) || tblNew(tid, game);
    if (BOARD_GAMES.has(game)) t.board = (await this.getBoards())[boardKey(game)] || [];   // 排行榜（前三名）
    if (game === "planet") t.board2 = ((await this.getBoards()).planetvs || []).slice(0, BOARD_N);   // 星球合成的對戰排行榜（勝場數前三名）
    const alive = this.liveIds(), nowH = Date.now();
    let held = false;
    for (const m of [...t.seats, ...t.specs]) if (!alive.has(m.cid)) {
      if (tblCanHold(t, m)) { if (!m.gone) m.gone = nowH; held = true; }   // 伺服器重啟（部署）後連線都不在了：進行中的入座者先保留座位，等他們連回來
      else tblLeave(t, m.cid);
    }
    this.tables.set(tid, t);
    if (game === "pusher") t.pm = await this.psMachine(tid);
    await this.gbReady();
    this.gbAttach(t);
    if (held) { await this.saveTable(t); await this.holdArm(tid, nowH); }
    return t;
  }
  // 賭博類（吃角子老虎機系列／輪盤／骰寶／21 點）沒有「一局」的結算結果，改在籌碼進出的地方記：每次下注 p＋1、每次入帳（只認 *_win）w＋1、best＝單次入帳最大值。
  // 只記登入者；小瑪莉（自己的一套）、麻將（mjFlush）另記。與 tools/dev_server.py 的 gamble_stat 同一套。
  async gambleStat(tid, uid, kind, amt) {
    const game = this.tableGame(tid);
    if (!uid || !GAMBLE_GS.has(game)) return;
    await this.gstatPush(uid, game, kind === "bet" ? { add: { p: 1 } } : { add: { w: 1 }, max: { best: Math.trunc(amt) } });
  }
  async gstatPush(uid, game, body) {   // 把戰績增量記進帳號，並把整份送給這個帳號所有在線的連線
    const res = await this.registryCall("/gstats", { uid, game, ...body });
    if (!res) return;
    for (const w of this.state.getWebSockets()) {
      const a = w.deserializeAttachment() || {};
      if (a.user && a.user.id === uid) try { w.send(JSON.stringify({ t: "gstats", gstats: res.gstats || {} })); } catch { /* 對方已斷線 */ }
    }
  }
  async gbReady() {
    await this.gbDogReady;
    if (!this.gbDog) this.gbDog = {};
    return this.gbDog;
  }
  gbAttach(t) { if (t) t.dogs = gbDogView(this.gbDog || {}, t.id); }
  async gbApply(tid, actor, delta) {   // 這一台的累計淨額。delta＞0 入帳、＜0 花掉。退注用正數加回來
    delta = Math.trunc(Number(delta) || 0);
    if (!tid || !delta) return;
    const key = gbKey(actor);
    if (!key) return;
    const store = await this.gbReady();
    const mach = store[tid] || (store[tid] = {});
    const prev = mach[key] || { name: String((actor && actor.name) || "玩家").slice(0, 12), net: 0 };
    const name = String((actor && actor.name) || prev.name || "玩家").trim().slice(0, 12) || prev.name;
    const net = Math.trunc(prev.net + delta);
    if (!net) delete mach[key];
    else mach[key] = { name, net };
    gbTrim(mach);
    if (!Object.keys(mach).length) delete store[tid];
    try { await this.state.storage.put("gbdog", store); }
    catch (e) { this.log("err", "storage_error", { key: "gbdog", err: String(e) }); }
    const t = this.tables.get(tid);
    if (t) this.gbAttach(t);
  }
  async saveTable(t) {
    const dogs = t.dogs, pm = t.pm;   // 榜的本體在 gbdog、推幣機的台面在 pusher:<桌 id>，牌桌存檔不帶（刪桌不會清掉）
    delete t.dogs; delete t.pm;
    try {
      if (!t.seats.length && !t.specs.length) { this.tables.delete(t.id); await this.state.storage.delete("table:" + t.id); }
      else await this.state.storage.put("table:" + t.id, t);
    } finally { if (dogs) t.dogs = dogs; if (pm) t.pm = pm; }
  }
  sendToId(cid, msg) {
    const data = JSON.stringify(msg);
    for (const w of this.state.getWebSockets()) {
      if ((w.deserializeAttachment() || {}).id === cid) { try { w.send(data); } catch { /* 對方已斷線 */ } }
    }
  }
  tableNotify(t) { this.gbAttach(t); for (const m of [...t.seats, ...t.specs]) this.sendToId(m.cid, { t: "table", id: t.id, v: tblView(t, m.cid, this.maryJp ?? MARY_JP_SEED) }); }   // tblView 是模組函式沒有 this：JP 由這裡帶進去（2026-11-22 修：原本在 tblView 裡用 this.maryJp 會 throw，join 後的 table 訊息永遠送不出＝DC 裡一直「連線中」）
  // ---- 大螢幕（和平島左上角的圍觀休息區；2026-11-14，使用者要求；規則與 tools/dev_server.py 的 _scr_* 同一套）----
  // 全島共用一個頻道，轉播某一桌（觀戰者視角）。可轉播的桌：進行中、或有人入座但還沒開始；一局結束後畫面停在結算，
  // 直到那桌沒人入座才自動換成別的進行中的桌（沒有就關閉）。螢幕訊息 {t:'scr', id, game, v} 送給同地形、而且不在牌桌裡的連線。
  scrActive(terr) {
    const out = [];
    for (const [tid, game] of Object.entries(TABLE_DEFS[terr] || {})) {
      const t = this.tables.get(tid);
      if (t && !SCR_HIDDEN_GAMES.has(t.game) && (t.phase === "playing" || t.seats.length)) out.push(t);   // 賭博桌不轉播（SCR_HIDDEN_GAMES）
    }
    return out;
  }
  // 這桌算不算「進行中」：俄羅斯方塊＝有任何一台正在玩（單人或聯機已開始）；其他＝牌局進行中
  scrPlaying(t) { return t.game === "arcade" ? t.seats.some(s => arPlaying(t, s)) : t.phase === "playing"; }
  // 俄羅斯方塊的盤面快照轉播（arMsg 附一筆 [null, data]＝給大螢幕）：螢幕正在轉播這桌就送 sttb 給同地形不在牌桌裡的人
  arSend(terr, t, out) {
    for (const [cid, m] of out) {
      if (cid !== null) { this.sendToId(cid, m); continue; }
      if (this.screen.get(terr) !== t.id) continue;
      const key = JSON.stringify({ ...m, t: "sttb" });
      for (const ws of this.state.getWebSockets()) {
        const a = ws.deserializeAttachment() || {};
        if (a.terrain === terr && !a.table && a.scrWatch) { try { ws.send(key); } catch { /* 對方已斷線 */ } }
      }
    }
  }
  // 螢幕正在轉播這桌：把訊息送給同地形、走近螢幕而且不在牌桌裡的人（打字競賽的進度 sttp 用）
  scrFwd(terr, t, m) {
    if (this.screen.get(terr) !== t.id) return;
    const data = JSON.stringify(m);
    for (const ws of this.state.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (a.terrain === terr && !a.table && a.scrWatch) { try { ws.send(data); } catch { /* 對方已斷線 */ } }
    }
  }
  scrMsg(terr) {
    const tid = this.screen.get(terr);
    if (tid && tid.startsWith("v:")) {   // 影片頻道：客戶端用 vid.t0（伺服器時間）與 now 算出現在播到哪
      const sv = this.screenVid.get(terr);
      return sv ? { t: "scr", id: tid, game: "video", vid: sv, now: Date.now() } : { t: "scr", id: null };
    }
    const t = tid ? this.tables.get(tid) : null;
    if (t) this.gbAttach(t);
    return t ? { t: "scr", id: tid, game: t.game, v: tblView(t, SCR_CID, this.maryJp ?? MARY_JP_SEED) } : { t: "scr", id: null };
  }
  scrResolve(terr) {
    const tid = this.screen.get(terr);
    if (!tid || tid.startsWith("v:")) return;   // 影片不會因為沒人入座而被換掉
    const t = this.tables.get(tid);
    if (t && t.seats.length) return;
    const cands = this.scrActive(terr).filter(x => this.scrPlaying(x) && x.id !== tid);
    this.screen.set(terr, cands.length ? cands[Math.floor(Math.random() * cands.length)].id : null);
  }
  scrPush(terr, force) {
    const msg = this.scrMsg(terr), { now: _n, ...rest } = msg, key = JSON.stringify(msg.game === "video" ? rest : msg);   // 影片訊息的 now 每次不同，不算在「內容有沒有變」裡
    if (!force && this.scrLast.get(terr) === key) return;
    this.scrLast.set(terr, key);
    if (msg.game === "video") { const out = JSON.stringify(msg); for (const ws of this.state.getWebSockets()) { const a = ws.deserializeAttachment() || {}; if (a.terrain === terr && !a.table && a.scrWatch) { try { ws.send(out); } catch { /* 對方已斷線 */ } } } return; }
    for (const ws of this.state.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (a.terrain === terr && !a.table && a.scrWatch) { try { ws.send(key); } catch { /* 對方已斷線 */ } }   // 只推給「走近螢幕」的人（客戶端送 scr_watch）
    }
  }
  scrAfter(terr) {
    this.scrResolve(terr);
    const hold = this.scrHold.get(terr);
    if (hold) for (const id of [...hold]) { const t = this.tables.get(id); if (!t || !this.scrPlaying(t)) hold.delete(id); }   // 手動關閉時進行中的桌，結束之後再開的新局就算「新開局」
    if (!this.screen.get(terr)) {   // 螢幕關閉時有人開局：自動開始播（已經在播的時候——遊戲或影片——不會被別桌搶走）
      const cands = this.scrActive(terr).filter(x => this.scrPlaying(x) && !(hold && hold.has(x.id)));
      if (cands.length) this.screen.set(terr, cands[0].id);
    }
    this.scrPush(terr, false);
  }
  async tableInfoMsg(terrain) {
    const info = {};
    for (const [tid, game] of Object.entries(TABLE_DEFS[terrain] || {})) {
      const t = await this.getTable(tid);
      info[tid] = t ? tblInfo(t) : { game, n: 0, s: 0, max: GAME_LIMITS[game][1], play: false };
    }
    return { t: "tblinfo", info };
  }
  async tableBroadcastInfo(terrain) { this.broadcast(await this.tableInfoMsg(terrain), undefined, terrain); this.scrAfter(terrain); }
  // 離開牌桌（Esc、換地形、斷線）：牌局進行中就結束這一局
  // 保留座位：記下「哪幾桌有保留中的座位」（storage 的 holds；DO 休眠後記憶體裡的桌子會不見，鬧鐘醒來要靠它找回來）並排鬧鐘（與島主共用同一個）
  async holdArm(tid, from) {
    const tids = (await this.state.storage.get("holds")) || [];
    if (!tids.includes(tid)) { tids.push(tid); await this.state.storage.put("holds", tids); }
    const at = from + TBL_HOLD_MS + 50, cur = await this.state.storage.getAlarm();
    if (cur && cur <= at) return;   // 已經有更早的鬧鐘（島主）：它醒來時 holdSweep 會回下一次要醒的時間
    await this.setOwnerAlarm(at);
  }
  // 鬧鐘醒來：保留時間過了還沒連回來的座位，照原本的規則離桌。回下一次要醒的時間（null＝沒有保留中的座位）
  async holdSweep(now) {
    const tids = (await this.state.storage.get("holds")) || [];
    if (!tids.length) return null;
    let next = null;
    const keep = [];
    for (const tid of tids) {
      const t = await this.getTable(tid);
      if (!t) continue;
      for (const s of t.seats.filter(x => x.gone)) {
        if (now < s.gone + TBL_HOLD_MS) { const at = s.gone + TBL_HOLD_MS + 50; if (next === null || at < next) next = at; if (!keep.includes(tid)) keep.push(tid); continue; }
        if (!t.seats.includes(s)) continue;   // 前一個人離桌時這一局已經結束、座位被清掉了
        delete s.gone;
        await this.tableKick(t, s.cid);
      }
    }
    if (keep.length) await this.state.storage.put("holds", keep); else await this.state.storage.delete("holds");
    return next;
  }
  // 小瑪莉：這次座位 session 的虧損（總注 − 領出／兌換）按 1 經驗值＝100 籌碼，換成「入座時抽到的島主」的經驗值
  // （記到該地形島主的 dragon:<terrain> XP；島主還沒在這座島出現過也照記——getDragon 懶初始化，像那座地形本來就有隻帶著這些 XP 的島主）。
  // 等級上升上限血量跟著長：現值不變，廣播 hp 事件讓在該地形的人看到新等級
  async maOwnerXp(t, cr) {
    if (!cr || !(cr.loss > 0) || !cr.owner) return;
    const o = MARY_OWNERS.find(x => x.id === cr.owner), xp = Math.floor(cr.loss / CHIPS_PER_XP);
    if (!o || xp <= 0) return;
    const d = await this.getDragon(o.terrain);
    d.xp = Math.max(0, (d.xp ?? 0)) + xp;
    tblLog(t, `${o.name} 收下 ${cr.loss} 籌碼虧損，換成 ${xp} 經驗值（Lv ${dlLv(d.xp)}）`);
    await this.saveDragon(o.terrain);
    this.broadcast({ t: "dragon", ev: "hp", hp: d.hp, lvl: dlLv(d.xp), max: dragonMaxHp(d) }, null, o.terrain);
  }
  // 某個座位（或觀戰者）離桌之後的收尾：存檔、通知同桌、更新島上的桌況、結算 XP／戰績／排行榜
  async tableKick(t, cid) {
    const resBefore = t.result;
    const seatBefore = t.seats.find(x => x.cid === cid) || t.specs.find(x => x.cid === cid);
    const cr = tblLeave(t, cid);
    await this.gbLeavePot(t, cr, seatBefore);   // 離座領回的獎池／未轉完的免費遊戲，或下注階段退回的注
    await this.psLeft(t, cr);
    this.log("game", "leave", {
      ...seatActor(seatBefore),
      table: t.id,
      game: t.game,
      reason: "hold_expire",
      ...(cr && cr.loss > 0 ? { loss: cr.loss } : {}),
      ...(cr && cr.pot > 0 ? { pot: cr.pot } : {}),
    });
    await this.maOwnerXp(t, cr);   // 小瑪莉：虧損換成入座抽到的島主的經驗值
    await this.saveTable(t);
    this.tableNotify(t);
    for (const [terr, defs] of Object.entries(TABLE_DEFS)) if (defs[t.id]) await this.tableBroadcastInfo(terr);
    this.logTableSettle(t, resBefore);
    await this.tableXp(t, resBefore);
    await this.tableStats(t, resBefore);
    await this.tableBoard(t, resBefore);
  }
  async tableLeave(ws, closing = false) {   // closing＝連線斷了（不是主動離開／換地形）：進行中的入座者先保留座位
    const att = ws.deserializeAttachment() || {};
    const tid = att.table;
    if (!tid) return;
    att.table = null;
    try { ws.serializeAttachment(att); } catch { /* 連線已關閉：記憶體裡的 att 已改，不影響後面的清理 */ }
    const t = await this.getTable(tid);
    if (!t) return;
    if (closing) {
      const s = t.seats.find(x => x.cid === att.id);
      if (s && tblCanHold(t, s)) {
        s.gone = Date.now();
        tblLog(t, `${s.name} 斷線了，座位保留 ${TBL_HOLD_MS / 1000} 秒`);
        this.log("game", "leave", { ...seatActor(s), table: tid, game: t.game, reason: "disconnect_hold" });
        await this.saveTable(t);
        this.tableNotify(t);
        await this.holdArm(tid, s.gone);
        return;
      }
    }
    const resBefore = t.result;
    const seatBefore = t.seats.find(x => x.cid === att.id) || t.specs.find(x => x.cid === att.id);
    const cr = tblLeave(t, att.id);
    await this.gbLeavePot(t, cr, seatBefore, att);   // 離座領回的獎池／未轉完的免費遊戲，或下注階段退回的注
    await this.psLeft(t, cr);
    this.log("game", "leave", {
      ...(seatBefore ? seatActor(seatBefore) : attActor(att)),
      table: tid,
      game: t.game,
      reason: closing ? "disconnect" : "leave",
      ...(cr && cr.loss > 0 ? { loss: cr.loss } : {}),
      ...(cr && cr.pot > 0 ? { pot: cr.pot } : {}),
    });
    await this.maOwnerXp(t, cr);   // 小瑪莉：虧損換成入座抽到的島主的經驗值
    try { ws.send(JSON.stringify({ t: "table", id: tid, v: null })); } catch { /* 已斷線 */ }
    if (att.scrWatch) for (const [terr, defs] of Object.entries(TABLE_DEFS)) if (defs[tid]) { try { ws.send(JSON.stringify(this.scrMsg(terr))); } catch { /* 已斷線 */ } }   // 離開牌桌的人（還在看螢幕的話）：補上現在大螢幕的畫面（在牌桌裡時沒有收）
    await this.saveTable(t);
    this.tableNotify(t);
    for (const [terr, defs] of Object.entries(TABLE_DEFS)) if (defs[tid]) await this.tableBroadcastInfo(terr);
    this.logTableSettle(t, resBefore);
    await this.tableXp(t, resBefore);   // 躲彈幕：最後一個活人離開會結束遊戲，留下的入座者照常得 XP
    await this.tableStats(t, resBefore);
    await this.tableBoard(t, resBefore);
  }
  // 排行榜：每座島一份，記在 storage 的 boards。2026-11-14 使用者定：今後上線都不清空排行榜（曾有過 BOARDS_REV 一次性清空機制，尚未上線就拿掉了）
  async getBoards() {
    if (!this.boards) this.boards = (await this.state.storage.get("boards")) || {};
    return this.boards;
  }
  // 暱稱改了：排行榜裡有這個 uid 的項目改成新的顯示名稱（有變動才存檔、通知正在看這桌的人）
  async boardRename(uid, name) {
    const boards = await this.getBoards();
    let changed = false;
    for (const list of Object.values(boards)) for (const e of list) if (e.uid === uid && e.name !== name) { e.name = name; changed = true; }
    if (!changed) return;
    await this.state.storage.put("boards", boards);
    for (const t of this.tables.values()) if (BOARD_GAMES.has(t.game)) { t.board = boards[boardKey(t.game)] || []; if (t.game === "planet") t.board2 = (boards.planetvs || []).slice(0, BOARD_N); this.tableNotify(t); }
  }
  // 星球合成的對戰排行榜（2026-11-20，使用者要求）：記每個人的對戰勝場數（boards.planetvs，不截前三名，才能一直累加；畫面只帶前三名 board2）
  async vsBoardWin(t, w) {
    const boards = await this.getBoards(), list = boards.planetvs || [], key = x => (x.uid ? "u:" + x.uid : "n:" + x.name), k = key(w), ts = Date.now();
    const e = list.find(x => key(x) === k);
    if (e) { e.score++; e.name = w.name; e.ts = ts; } else list.push({ name: w.name, uid: w.uid, score: 1, ts });
    list.sort((a, b) => b.score - a.score || a.ts - b.ts);
    boards.planetvs = list.slice(0, 200);
    await this.state.storage.put("boards", boards);
    t.board2 = boards.planetvs.slice(0, BOARD_N);
    await this.saveTable(t); this.tableNotify(t);
  }
  // 這個操作結束了一局：更新排行榜（沒離開、成績 > 0 的入座者；有變動才存檔並通知畫面）
  async tableBoard(t, resBefore) {
    const r = t.result;
    if (t.game === "planet" && r && r !== resBefore && !r.aborted && r.link && r.vsWin) { await this.vsBoardWin(t, r.vsWin); return; }   // 星球合成對戰：贏家勝場 +1
    if (!BOARD_GAMES.has(t.game) || !r || r === resBefore || r.aborted || !r.ranking) return;
    if ((t.game === "arcade" || t.game === "maze" || t.game === "planet") && !r.solo) return;   // 俄羅斯方塊／豆豆迷宮：聯機／對抗分數不進排行榜（使用者定）
    const ts = Date.now(), entries = t.game === "mage" ? (r.win && r.solo ? [{ name: r.ranking[0].name, uid: r.ranking[0].uid, score: r.score, ts }] : []) : r.ranking.filter(x => !x.left).map(x => ({ name: x.name, uid: x.uid, score: x.score, ts })).filter(e => e.score > 0);   // 見習驅魔師：只有單人勝利進排行榜
    if (!entries.length) return;
    const bk = boardKey(t.game), boards = await this.getBoards(), old = boards[bk] || [], nb = boardMerge(old, entries);
    if (JSON.stringify(nb.map(e => [e.uid, e.name, e.score])) === JSON.stringify(old.map(e => [e.uid, e.name, e.score]))) return;
    boards[bk] = nb; await this.state.storage.put("boards", boards); t.board = nb;
    await this.saveTable(t); this.tableNotify(t);
  }
  // 這個操作結束了一局：登入的入座者把這局的戰績（result.gs）記進帳號，再把整份戰績送給本人（訪客由客戶端本機套用）
  async tableStats(t, resBefore) {
    const r = t.result;
    if (!r || r === resBefore || r.aborted || !Array.isArray(r.gs) || !GS_GAMES.has(t.game)) return;
    for (let i = 0; i < t.seats.length; i++) {
      const gs = r.gs[i], cid = t.seats[i].cid;
      if (!gs || cid == null) continue;
      const ws2 = this.state.getWebSockets().find(w => (w.deserializeAttachment() || {}).id === cid), user = ws2 && (ws2.deserializeAttachment() || {}).user;
      if (!user) continue;
      const res = await this.registryCall("/gstats", { uid: user.id, game: t.game, add: gs.add, max: gs.max, min: gs.min });
      if (res) try { ws2.send(JSON.stringify({ t: "gstats", gstats: res.gstats || {} })); } catch { /* 對方已斷線 */ }
    }
  }
  // 這個操作結束了一局：登入的入座者各得 XP（訪客由客戶端看 result.xp 本機補發）；同一帳號 GAME_XP_CD_MS 內只算一次
  async tableXp(t, resBefore) {
    const r = t.result;
    if (!r || r === resBefore || r.aborted || !r.xp) return;
    for (let i = 0; i < t.seats.length; i++) {
      const n = r.xp[i] || 0, ws2 = n > 0 && t.seats[i].cid != null ? this.state.getWebSockets().find(w => (w.deserializeAttachment() || {}).id === t.seats[i].cid) : null;
      const user = ws2 && (ws2.deserializeAttachment() || {}).user;
      if (!user) continue;
      const nowMs = Date.now();
      if (nowMs - (this.lastGameXp.get(user.id) || 0) < GAME_XP_CD_MS) continue;
      this.lastGameXp.set(user.id, nowMs);
      await this.grantXp(ws2, n, "game");
    }
  }
  // 21 點（同 bj* 純函式一套）：入座者補上籌碼；桌子還沒開就開桌（第一個人），已經開著就等下一局（下注階段可直接下注）
  singleAutoStart(t, cid) {   // 小瑪莉／吃角子老虎機：坐上位子就自動準備、開局（單人機台，反正要操作才會開始）
    const s = t.seats.find(x => x.cid === cid);
    if (s && t.phase === "lobby") { s.ready = true; tblCheckStart(t); }
  }
  async bjAfterSeat(t, cid, localChips) {
    const s = t.seats.find(x => x.cid === cid);
    if (!s || "bet" in s) return;
    await this.maInitChips(t, cid, localChips);
    if (t.phase !== "playing" || !t.g) (t.game === "blackjack" ? bjStart : roStart)(t);
    else if (t.game === "blackjack") bjSeatNew(s, t);
    else roSeatNew(s);
  }
  async bjSpend(s, n, reason = "bet", tableId = null) {   // 下注／雙倍的扣款：成功回 true。登入者走 Registry 原子扣款、訪客扣座位餘額
    if (n <= 0) return false;
    let before = 0, after = 0;
    if (s.uid) {
      const r = await this.registryCall("/chips", { uid: s.uid, spend: n });
      if (!r || r.ok === false) return false;
      before = r.before ?? (r.chips + n);
      after = r.chips;
      s.chips = r.chips;
    } else {
      before = s.chips || 0;
      if (before < n) return false;
      s.chips = before - n;
      after = s.chips;
    }
    s.spent = (s.spent || 0) + n;
    this.logChips(seatActor(s), before, after - before, after, reason, tableId ? { table: tableId } : {});
    if (tableId) await this.gbApply(tableId, seatActor(s), after - before);   // 花掉的籌碼（淨額減少）
    if (tableId && s.uid) await this.gambleStat(tableId, s.uid, "bet", n);   // 稱號用的戰績：下注一次 p＋1
    return true;
  }
  async gbLeavePot(t, cr, seat, att) {   // 離座時實際回到玩家身上的籌碼：登入者看 Registry 的 delta，訪客看 pot（客戶端入袋）
    if (!cr || !(cr.pot > 0)) return;
    const name = (seat && seat.name) || (att && attActor(att).name) || null;
    let delta = 0;
    if (cr.uid) {
      const r = await this.registryCall("/chips", { uid: cr.uid, add: cr.pot });
      if (r && r.delta) {
        this.logChips(att ? attActor(att) : { uid: cr.uid, name }, r.before, r.delta, r.chips, t.game === "mary" ? "mary_leave_collect" : t.game + "_leave_refund", { table: t.id });
        delta = r.delta;
      }
    } else delta = cr.pot;
    if (delta) await this.gbApply(t.id, { uid: cr.uid || null, name }, delta);
  }
  async bjGive(s, n, reason = "refund", tableId = null) {   // 退款（清空注、扣款後發現階段已變）
    if (n <= 0) return;
    s.spent -= n;
    let before = 0, after = 0;
    if (s.uid) {
      const r = await this.registryCall("/chips", { uid: s.uid, add: n });
      if (r) { before = r.before ?? (r.chips - n); after = r.chips; s.chips = r.chips; }
      else return;
    } else {
      before = s.chips || 0;
      s.chips = Math.min(CHIPS_MAX, before + n);
      after = s.chips;
    }
    this.logChips(seatActor(s), before, after - before, after, reason, tableId ? { table: tableId } : {});
    if (tableId && after !== before) await this.gbApply(tableId, seatActor(s), after - before);   // 退注：把剛扣的加回來
  }
  async bjFlush(t, reason = null) {   // 把 g.credits 的登入者入帳送 Registry（結算在同步函式裡算好，這裡才做 I/O）
    const g = t.g;
    if (!g) return;
    const rsn = reason || (t.game + "_win");
    if (g.credits && g.credits.length) {
      const list = g.credits; g.credits = [];
      for (const c of list) {
        const r = await this.registryCall("/chips", { uid: c.uid, add: c.pay });
        const seat = r ? t.seats.find(x => x.cid === c.cid && x.uid === c.uid) : null;
        if (seat) seat.chips = r.chips;
        if (r && r.delta) {
          this.logChips({ uid: c.uid, name: c.name || (seat ? seat.name : null) }, r.before, r.delta, r.chips, rsn, { table: t.id });
          await this.gbApply(t.id, { uid: c.uid, name: c.name || (seat ? seat.name : null) }, r.delta);   // 入帳（淨額增加）
          if (rsn.endsWith("_win")) await this.gambleStat(t.id, c.uid, "win", r.delta);   // 稱號用的戰績（只認結算入帳）
        }
      }
    }
    if (g.guestCredits && g.guestCredits.length) {
      const gl = g.guestCredits; g.guestCredits = [];
      for (const c of gl) {
        this.logChips({ uid: null, name: c.name }, c.before, c.delta, c.after, rsn, { table: t.id });
        if (c.delta) await this.gbApply(t.id, { uid: null, name: c.name }, c.delta);
      }
    }
  }
  async bjBet(t, i, amount) {
    const g = t.g, s = t.seats[i];
    if (!g || g.stage !== "bet") return [false, "現在不能下注"];
    if (!Number.isInteger(amount) || amount <= 0 || amount > BJ_MAX_BET) return [false, "押注格式不對"];
    if ((s.bet || 0) + amount > BJ_MAX_BET) return [false, `單局最多押 ${BJ_MAX_BET}`];
    if (!(await this.bjSpend(s, amount, "bj_bet", t.id))) return [false, "籌碼不足"];
    if (!t.seats.includes(s) || t.g !== g || g.stage !== "bet") { await this.bjGive(s, amount, "bj_refund", t.id); return [false, "這一局已經開始，注退回"]; }   // 等扣款期間階段變了（逾時發牌）
    s.bet = (s.bet || 0) + amount; s.ok = false;   // 改了注要重新按確定
    return [true, null];
  }
  async bjClear(t, i) {
    const g = t.g, s = t.seats[i];
    if (!g || g.stage !== "bet" || !(s.bet > 0)) return [false, null];
    const n = s.bet; s.bet = 0; s.ok = false;
    await this.bjGive(s, n, "bj_clear", t.id);
    return [true, null];
  }
  async bjDouble(t, i, now) {   // 雙倍：只有輪到自己、頭兩張牌時；再下一份同額注，只拿一張牌
    const g = t.g, s = t.seats[i];
    if (!g || g.stage !== "play" || g.turn !== i || s.st !== "play") return [false, null];
    if (s.cards.length !== 2) return [false, "只有頭兩張牌可以雙倍"];
    const n = s.bet;
    if (!(await this.bjSpend(s, n, "bj_double", t.id))) return [false, "籌碼不足，不能雙倍"];
    if (!t.seats.includes(s) || t.g !== g || g.stage !== "play" || g.turn !== t.seats.indexOf(s) || s.st !== "play") { await this.bjGive(s, n, "bj_refund", t.id); return [false, null]; }   // 等扣款期間輪次變了（逾時停牌）
    s.bet += n; s.dbl = true;
    s.st = bjDraw(t, s) > 21 ? "bust" : "stand";
    bjAdvance(t, t.seats.indexOf(s) + 1, now);
    return [true, null];
  }
  async bjMsg(t, i, a, msg, now) {
    let r;
    if (a === "bbet") r = await this.bjBet(t, i, msg.n);
    else if (a === "bclr") r = await this.bjClear(t, i);
    else if (a === "bok") r = bjOk(t, i, now);
    else if (a === "bdbl") r = await this.bjDouble(t, i, now);
    else r = bjAct(t, i, a, now);
    await this.bjFlush(t, "bj_win");
    return r;
  }
  async slSpin(t, i, msg) {   // 吃角子老虎機：免費遊戲期間不扣款並套用 Sticky Wild；普通轉走標準條帶（暗池吐分期走高熱條帶）
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g) return [false, null];
    const isFs = (g.fsLeft || 0) > 0;
    let bet, betSpent;
    if (isFs) {
      bet = g.fsBet || 200;
      betSpent = 0;
    } else {
      bet = msg.bet;
      if (!SL_BETS.includes(bet)) return [false, "押注格式不對"];
      if (!(await this.bjSpend(s, bet, "slots_bet", t.id))) return [false, "籌碼不足"];
      if (!t.seats.includes(s) || t.g !== g) { await this.bjGive(s, bet, "slots_refund", t.id); return [false, null]; }   // 等扣款期間座位沒了
      betSpent = bet;
      g.sticky = [];
      g.fsTotal = 0;
      g.fsWin = 0;
    }
    await this.slPoolReady;
    if (!this.slPool) this.slPool = slPoolNorm(null);
    const pool = this.slPool;
    const poolBefore = pool.pool, relBefore = pool.releaseLeft, wasReleasing = pool.releaseLeft > 0;
    const strips = isFs ? SL_FS_STRIPS : (wasReleasing ? SL_HOT_STRIPS : SL_STRIPS);
    const { stops, grid } = slRollStrips(strips);

    const newSticky = [];
    if (isFs) {
      const stickySet = new Set((g.sticky || []).map(([r, row]) => `${r},${row}`));
      for (let r = 1; r <= 3; r++) for (let row = 0; row < 3; row++) {
        const k = `${r},${row}`;
        if (stickySet.has(k)) grid[r][row] = "wild";
        else if (grid[r][row] === "wild") { stickySet.add(k); newSticky.push([r, row]); }
      }
      g.sticky = [...stickySet].map(k => k.split(",").map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    }

    const scored = slScore(grid, bet);
    bjCredit(t, s, scored.pay);

    let fsAward = 0, fsEnded = false, fsTotalWin = 0;
    if (isFs) {
      g.fsLeft--;
      g.fsWin = (g.fsWin || 0) + scored.pay;
      if (SL_SCATTER[scored.scKey] && g.fsTotal < SL_FS_MAX) {
        const add = Math.min(SL_SCATTER[scored.scKey][2], SL_FS_MAX - g.fsTotal);
        if (add > 0) { g.fsLeft += add; g.fsTotal += add; fsAward = add; }
      }
      if (g.fsLeft <= 0) { fsEnded = true; fsTotalWin = g.fsWin; }
    } else if (SL_SCATTER[scored.scKey]) {
      const add = SL_SCATTER[scored.scKey][1];
      g.fsLeft = add; g.fsTotal = add; g.fsBet = bet; g.fsWin = scored.pay; g.sticky = [];
      fsAward = add;
    }

    slApplyPool(pool, betSpent, scored.pay);
    try {
      await this.state.storage.put("slpool", { pool: pool.pool, nextTrigger: pool.nextTrigger, releaseLeft: pool.releaseLeft });
    } catch (e) {
      this.log("err", "storage_error", { key: "slpool", err: String(e) });
    }
    this.log("slots", "spin", {
      ...seatActor(s), table: t.id, bet, spent: betSpent, win: scored.pay,
      lines: scored.hits.length, sc: scored.scCells.length, isFs, fsLeft: g.fsLeft,
      stops, mode: isFs ? "fs" : (wasReleasing ? "release" : "normal"),
      poolBefore, poolAfter: pool.pool, releaseBefore: relBefore, releaseAfter: pool.releaseLeft, nextTrigger: pool.nextTrigger,
    });
    if (!wasReleasing && pool.releaseLeft > 0) {
      this.log("slots", "pool_trigger", { ...seatActor(s), table: t.id, pool: pool.pool, releaseLeft: pool.releaseLeft, nextTrigger: pool.nextTrigger });
    } else if (wasReleasing && pool.releaseLeft <= 0) {
      this.log("slots", "pool_end", { ...seatActor(s), table: t.id, pool: pool.pool, nextTrigger: pool.nextTrigger });
    }
    g.seq++;
    g.last = {
      stops, grid, bet, pay: scored.pay,
      linePay: scored.linePay, scPay: scored.scPay, scCount: scored.scCells.length, scCells: scored.scCells,
      hits: scored.hits, isFs, fsAward, fsEnded, fsTotalWin, newSticky,
      sticky: (g.sticky || []).map(c => [...c]),
    };
    const prefix = isFs ? `${s.name} 免費轉` : `${s.name} 拉霸 ${bet}`;
    if (fsAward && !isFs) tblLog(t, `${prefix}：秘寶箱 ×${scored.scCells.length}！觸發 ${fsAward} 次免費遊戲（+${scored.pay}）`);
    else if (fsEnded) tblLog(t, `${prefix}：免費遊戲結束！累計贏得 ${fsTotalWin}`);
    else if (scored.pay > 0) tblLog(t, `${prefix}：中 ${scored.hits.length} 線共 +${scored.pay}${fsAward ? `（加贈 ${fsAward} 免費轉！）` : ""}`);
    else tblLog(t, `${prefix}：沒中`);
    await this.bjFlush(t, "slots_win");
    return [true, null];
  }
  async fslSpin(t, i, msg) {   // 大漁滿載・豐收祭：免費遊戲期間不扣款並觸發賞金魚收集／漁夫升階／神釣與水雷逆轉
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g) return [false, null];
    const isFs = (g.fsLeft || 0) > 0;
    let bet, betSpent;
    if (isFs) {
      bet = g.fsBet || 200; betSpent = 0;
    } else {
      bet = msg.bet;
      if (!FSL_BETS.includes(bet)) return [false, "押注格式不對"];
      if (!(await this.bjSpend(s, bet, "fishslots_bet", t.id))) return [false, "籌碼不足"];
      if (!t.seats.includes(s) || t.g !== g) { await this.bjGive(s, bet, "fishslots_refund", t.id); return [false, null]; }
      betSpent = bet;
      g.fsTotal = 0; g.fsWin = 0; g.men = 0; g.stage = 0;
    }
    await this.fsPoolReady;
    if (!this.fsPool) this.fsPool = slPoolNorm(null);
    const pool = this.fsPool;
    const poolBefore = pool.pool, relBefore = pool.releaseLeft, wasReleasing = pool.releaseLeft > 0;
    const strips = isFs ? FSL_FS_STRIPS : (wasReleasing ? FSL_HOT_STRIPS : FSL_STRIPS);
    const { stops, grid, fvals, fimgs } = fslRollStrips(strips);

    let revive = null;
    if (isFs) {
      const men = [], fishes = [];
      for (let r = 0; r < 5; r++) for (let rw = 0; rw < 4; rw++) {
        if (grid[r][rw] === "fisherman") men.push([r, rw]);
        else if (grid[r][rw] === "money_fish") fishes.push([r, rw]);
      }
      if (men.length && !fishes.length && Math.random() < 0.35) {
        const cands = [];
        for (let r = 0; r < 5; r++) for (let rw = 0; rw < 4; rw++) if (grid[r][rw] !== "fisherman") cands.push([r, rw]);
        const n = Math.min(2 + Math.floor(Math.random() * 2), cands.length), added = [];
        for (let k = 0; k < n; k++) {
          const idx = Math.floor(Math.random() * cands.length), [r, rw] = cands.splice(idx, 1)[0];
          const [sp, mul] = fslRollFishVal();
          grid[r][rw] = "money_fish"; fvals[r][rw] = mul; fimgs[r][rw] = sp;
          added.push([r, rw, mul, sp]);
        }
        revive = { kind: "bomb", cells: added };
      } else if (!men.length && fishes.length >= 3 && Math.random() < 0.14) {
        const cands = [];
        for (let r = 0; r < 5; r++) for (let rw = 0; rw < 4; rw++) if (grid[r][rw] !== "money_fish") cands.push([r, rw]);
        if (cands.length) {
          const [r, rw] = cands[Math.floor(Math.random() * cands.length)];
          grid[r][rw] = "fisherman";
          revive = { kind: "hook", cell: [r, rw] };
        }
      }
    }

    const scored = fslScoreLines(grid, bet);
    const menCells = [], fishCells = [], scCells = [];
    for (let r = 0; r < 5; r++) for (let rw = 0; rw < 4; rw++) {
      if (grid[r][rw] === "fisherman") menCells.push([r, rw]);
      else if (grid[r][rw] === "money_fish") fishCells.push([r, rw, fvals[r][rw]]);
      else if (grid[r][rw] === "flag") scCells.push([r, rw]);
    }
    const scKey = Math.min(scCells.length, 5);
    const curMult = isFs ? FSL_STAGE_MULTS[g.stage || 0] : 1;
    let collectPay = 0, stageUp = 0, fsAward = 0, fsEnded = false, fsTotalWin = 0, pay = scored.pay;

    if (isFs) {
      g.fsLeft--;
      if (menCells.length) {
        if (fishCells.length) collectPay = fishCells.reduce((a, x) => a + x[2] * bet, 0) * menCells.length * curMult;
        g.men = (g.men || 0) + menCells.length;
        const ns = Math.min(3, Math.floor(g.men / 4));
        if (ns > (g.stage || 0)) {
          const diff = ns - (g.stage || 0);
          g.stage = ns; g.fsLeft += diff * 10; g.fsTotal += diff * 10;
          stageUp = ns; fsAward = diff * 10;
        }
      }
      pay = scored.pay + collectPay;
      g.fsWin = (g.fsWin || 0) + pay;
      if (g.fsLeft <= 0) { fsEnded = true; fsTotalWin = g.fsWin; }
    } else if (FSL_SCATTER_FS[scKey]) {
      const add = FSL_SCATTER_FS[scKey];
      g.fsLeft = add; g.fsTotal = add; g.fsBet = bet; g.fsWin = pay; g.men = 0; g.stage = 0;
      fsAward = add;
    }

    bjCredit(t, s, pay);
    slApplyPool(pool, betSpent, pay);
    try {
      await this.state.storage.put("fspool", { pool: pool.pool, nextTrigger: pool.nextTrigger, releaseLeft: pool.releaseLeft });
    } catch (e) {
      this.log("err", "storage_error", { key: "fspool", err: String(e) });
    }
    this.log("fishslots", "spin", {
      ...seatActor(s), table: t.id, bet, spent: betSpent, win: pay, collect: collectPay,
      lines: scored.hits.length, sc: scCells.length, isFs, fsLeft: g.fsLeft, stage: g.stage,
      revive: revive ? revive.kind : null, mode: isFs ? "fs" : (wasReleasing ? "release" : "normal"),
      poolBefore, poolAfter: pool.pool, releaseBefore: relBefore, releaseAfter: pool.releaseLeft, nextTrigger: pool.nextTrigger,
    });
    g.seq++;
    g.last = {
      stops, grid, fvals, fimgs, bet, pay, linePay: scored.pay, collectPay, collectMult: curMult,
      menCells, fishCells, scCount: scCells.length, scCells, hits: scored.hits,
      isFs, fsAward, stageUp, fsEnded, fsTotalWin, revive,
    };
    const prefix = isFs ? `${s.name} 大漁祭` : `${s.name} 大漁拉霸 ${bet}`;
    if (fsAward && !isFs) tblLog(t, `${prefix}：大漁旗 ×${scCells.length}！觸發 ${fsAward} 次《大漁祭 RUSH》！`);
    else if (fsEnded) tblLog(t, `${prefix}：大漁祭結束！總漁獲 +${fsTotalWin}`);
    else if (collectPay > 0) tblLog(t, `${prefix}：漁夫收網 +${collectPay}（總計 +${pay}）${stageUp ? `【升階 ×${FSL_STAGE_MULTS[g.stage]} +10轉！】` : ""}`);
    else if (pay > 0) tblLog(t, `${prefix}：中 ${scored.hits.length} 線共 +${pay}`);
    else tblLog(t, `${prefix}：沒中`);
    await this.bjFlush(t, "fishslots_win");
    return [true, null];
  }
  async stSpin(t, i, action, msg) {   // 戰神賽特・沙漠秘境：6×5 全盤消除＋連鎖掉落＋靈魂之火最高 ×500＋免費倍數永久累積＋100× 買免費
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g) return [false, null];
    const isBuy = action === "stbuy", isFs = (g.fsLeft || 0) > 0;
    if (isBuy && isFs) return [false, "免費遊戲中無法購買"];
    let bet, cost = 0;
    if (isFs) {
      bet = g.fsBet; g.fsLeft--;
    } else {
      bet = msg.bet;
      if (!Number.isInteger(bet) || !ST_BETS.includes(bet)) return [false, "下注額無效"];
      cost = isBuy ? bet * ST_BUY_MULT : bet;
      if (!(await this.bjSpend(s, cost, isBuy ? "sethslots_buy" : "sethslots_bet", t.id))) return [false, "籌碼不足"];
      if (!t.seats.includes(s) || t.g !== g) { await this.bjGive(s, cost, "sethslots_refund", t.id); return [false, null]; }
    }
    await this.stPoolReady;
    if (!this.stPool) this.stPool = slPoolNorm(null);
    const pool = this.stPool;
    const wasReleasing = pool.releaseLeft > 0, poolBefore = pool.pool, relBefore = pool.releaseLeft;
    const [wtable, wtot] = isFs ? [ST_W_FS, ST_W_FS_SUM] : (wasReleasing && !isBuy) ? [ST_W_HOT, ST_W_HOT_SUM] : [ST_W_BASE, ST_W_BASE_SUM];
    const res = stRunTumble(wtable, wtot, bet, isBuy ? 4 : 0);
    const scCnt = res.scCells.length;
    const scPay = (!isFs && scCnt >= 4) ? Math.round(bet * (ST_SCATTER_PAY[Math.min(6, scCnt)] || 0)) : 0;
    const fsMultBefore = g.fsMult || 0;
    let fsMultAfter = fsMultBefore, effMult = 1, pay = scPay;
    if (res.tumblePay > 0) {
      if (isFs) {
        if (res.orbSum > 0) { fsMultAfter = fsMultBefore + res.orbSum; g.fsMult = fsMultAfter; effMult = fsMultAfter; }
        else effMult = Math.max(1, fsMultBefore);
      } else {
        effMult = Math.max(1, res.orbSum);
      }
      pay = Math.floor(Math.min(bet * ST_MAX_MULT, res.tumblePay * effMult + scPay));
    }
    let fsAward = 0, fsEnded = false, fsTotalWin = 0;
    if (!isFs) {
      if (scCnt >= 4) {
        fsAward = ST_FS_INIT; g.fsLeft = fsAward; g.fsTotal = fsAward; g.fsBet = bet; g.fsWin = scPay; g.fsMult = 0;
      }
    } else {
      g.fsWin = (g.fsWin || 0) + pay;
      if (scCnt >= 3 && g.fsTotal < ST_FS_CAP) {
        const add = Math.min(ST_FS_RETRIG, ST_FS_CAP - g.fsTotal);
        g.fsLeft += add; g.fsTotal += add; fsAward = add;
      }
      if (g.fsLeft === 0) { fsEnded = true; fsTotalWin = g.fsWin; }
    }
    slApplyPool(pool, cost, pay);
    try {
      await this.state.storage.put("sspool", { pool: pool.pool, nextTrigger: pool.nextTrigger, releaseLeft: pool.releaseLeft });
    } catch (e) {
      this.log("err", "storage_error", { key: "sspool", err: String(e) });
    }
    this.log("sethslots", isBuy ? "buy" : "spin", {
      tid: t.id, uid: s.uid || null, name: s.name, bet, cost, isFs, isBuy, cascades: res.steps.length,
      orbSum: res.orbSum, effMult, pay, fsLeft: g.fsLeft, fsMult: g.fsMult,
      mode: isBuy ? "buy" : (isFs ? "fs" : (wasReleasing ? "release" : "normal")),
      poolBefore, poolAfter: pool.pool, releaseBefore: relBefore, releaseAfter: pool.releaseLeft, nextTrigger: pool.nextTrigger,
    });
    bjCredit(t, s, pay);
    g.seq++;
    g.last = {
      bet, cost, isBuy, isFs, steps: res.steps, finalGrid: res.finalGrid, finalOrbs: res.finalOrbs,
      tumblePay: res.tumblePay, orbSum: res.orbSum, orbCells: res.orbCells, effMult,
      fsMultBefore, fsMultAfter, scCount: scCnt, scCells: res.scCells, scPay,
      pay, fsAward, fsEnded, fsTotalWin,
    };
    const prefix = isFs ? `${s.name} 賽特免費` : isBuy ? `${s.name} 購買賽特免費(${cost})` : `${s.name} 賽特 ${bet}`;
    if (fsAward && !isFs) tblLog(t, `${prefix}：聖甲蟲 ×${scCnt}！觸發 ${fsAward} 次《戰神免費遊戲》！`);
    else if (fsEnded) tblLog(t, `${prefix}：免費遊戲結束！總獎金 +${fsTotalWin}（最終倍數 ×${g.fsMult}）`);
    else if (pay > 0) tblLog(t, `${prefix}：得分 +${pay}（連消 ${res.steps.length} 次${effMult > 1 ? ` ×${effMult}` : ""}）${fsAward ? `【+${fsAward} 轉！】` : ""}`);
    else tblLog(t, `${prefix}：沒中`);
    await this.bjFlush(t, "sethslots_win");
    return [true, null];
  }
  async jySpin(t, i, action, msg) {   // 西遊取經・火焰山
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g) return [false, null];
    if (g.quiz) return [false, "請先完成師徒問答或領獎"];
    const isBuy = action === "jybuy", isFs = (g.fsLeft || 0) > 0;
    if (isBuy && isFs) return [false, "免費遊戲中無法購買"];
    let bet, cost = 0;
    if (isFs) {
      bet = g.fsBet; g.fsLeft--;
    } else {
      bet = msg.bet;
      if (!Number.isInteger(bet) || !JY_BETS.includes(bet)) return [false, "下注額無效"];
      cost = isBuy ? bet * JY_BUY_MULT : bet;
      if (!(await this.bjSpend(s, cost, isBuy ? "journeyslots_buy" : "journeyslots_bet", t.id))) return [false, "籌碼不足"];
      if (!t.seats.includes(s) || t.g !== g) { await this.bjGive(s, cost, "journeyslots_refund", t.id); return [false, null]; }
    }
    // 扣款後若算盤／入帳炸掉：退回本金並還原免費轉次數，避免「籌碼沒了、輪子不轉」
    const fsLeftBefore = isFs ? (g.fsLeft + 1) : g.fsLeft;
    try {
      if (!g.credits) g.credits = [];   // 舊桌／漏初始化：補 credits，否則登入者派彩 bjCredit 會 throw
      await this.jyPoolReady;
      if (!this.jyPool) this.jyPool = slPoolNorm(null);
      const pool = this.jyPool;
      const wasReleasing = pool.releaseLeft > 0, poolBefore = pool.pool, relBefore = pool.releaseLeft;
      const evaled = jyEvalSpin(g, { isBuy, isFs, bet, wasReleasing });
      const applied = jyApplySpinResult(g, evaled, { isBuy, isFs, bet, cost });
      slApplyPool(pool, cost, applied.creditPay);
      try {
        await this.state.storage.put("jypool", { pool: pool.pool, nextTrigger: pool.nextTrigger, releaseLeft: pool.releaseLeft });
      } catch (e) {
        this.log("err", "storage_error", { key: "jypool", err: String(e) });
      }
      this.log("journeyslots", isBuy ? "buy" : "spin", {
        tid: t.id, uid: s.uid || null, name: s.name, bet, cost, isFs, isBuy,
        cascades: evaled.res.steps.length, orbSum: evaled.res.orbSum, effMult: evaled.effMult,
        pay: evaled.pay, creditPay: applied.creditPay, fsLeft: g.fsLeft, fsMult: g.fsMult,
        station: evaled.station?.name || null, destiny: g.destiny || null,
        poolBefore, poolAfter: pool.pool, releaseBefore: relBefore, releaseAfter: pool.releaseLeft,
      });
      if (applied.creditPay > 0) bjCredit(t, s, applied.creditPay);
      const last = applied.last;
      const prefix = isFs ? `${s.name} 取經` : isBuy ? `${s.name} 購買取經免費(${cost})` : `${s.name} 西遊 ${bet}`;
      if (last.fsAward && !isFs) tblLog(t, `${prefix}：經書 ×${last.scCount}！踏上取經之路 ${last.fsAward} 轉（天命：${last.destiny}）！`);
      else if (last.fsEnded) tblLog(t, `${prefix}：取經結束！總獎金 +${last.fsTotalWin}（功德 ×${g.fsMult}）`);
      else if (last.pay > 0) tblLog(t, `${prefix}：得分 +${last.pay}（連消 ${last.steps.length} 次${last.effMult > 1 ? ` ×${last.effMult}` : ""}）${last.fsAward ? `【+${last.fsAward} 轉】` : ""}${last.westBonus ? "【西天 +1】" : ""}`);
      else tblLog(t, `${prefix}：沒中`);
      if (g.quiz) tblLog(t, `${s.name} 觸發師徒問答（${g.quiz.mode === "risk" ? "風險加倍" : "待領獎"} ${g.quiz.pot}）`);
      await this.bjFlush(t, "journeyslots_win");
      return [true, null];
    } catch (e) {
      this.log("err", "journeyslots_spin", { tid: t.id, uid: s.uid || null, name: s.name, err: String(e) });
      if (isFs) g.fsLeft = fsLeftBefore;
      if (cost > 0) await this.bjGive(s, cost, "journeyslots_refund", t.id);
      return [false, "旋轉失敗，籌碼已退回"];
    }
  }
  async jyQuiz(t, i, action, msg) {
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g || !g.quiz) return [false, "沒有問答"];
    const choice = action === "jyskip" ? null : msg.choice;
    if (action === "jyquiz" && !(choice === 0 || choice === 1 || choice === 2)) return [false, "選項無效"];
    const r = jyResolveQuiz(g, choice);
    if (!r.ok) return [false, r.err || "問答失敗"];
    if (r.delta > 0) bjCredit(t, s, r.delta);
    else if (r.delta < 0) {
      const need = -r.delta;
      // risk 答錯：扣回已入帳總額（籌碼不足則扣到 0）
      const take = Math.min(need, Math.max(0, Math.floor(s.chips || 0)));
      if (take > 0) await this.bjSpend(s, take, "journeyslots_quiz_lose", t.id);
    }
    const label = r.result === "win" ? "答對，獎金加倍！" : r.result === "lose" ? "答錯，獎金歸零…" : "領獎離座";
    tblLog(t, `${s.name} 師徒問答：${label}（Δ${r.delta}）`);
    this.log("journeyslots", "quiz", { tid: t.id, uid: s.uid || null, name: s.name, result: r.result, delta: r.delta, pot: r.pot, mode: r.mode });
    await this.bjFlush(t, "journeyslots_quiz");
    return [true, null];
  }
  async jyDemo(t, i, msg) {
    // 正式站預設關閉；只有環境變數 JY_ALLOW_DEMO=1 才開（本機 dev_server 另開）
    if (String(this.env?.JY_ALLOW_DEMO || "") !== "1") return [false, "測試指令未開放"];
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g) return [false, null];
    const mode = String(msg.mode || "");
    const bet = JY_BETS.includes(msg.bet) ? msg.bet : (g.fsBet || 200);
    if (mode === "topup") {
      s.chips = JY_TEST_CHIPS;
      tblLog(t, `${s.name}［測試］補籌碼 → ${JY_TEST_CHIPS}`);
      this.log("journeyslots", "demo_topup", { tid: t.id, uid: s.uid || null, name: s.name, chips: JY_TEST_CHIPS });
      return [true, null];
    }
    const r = jyApplyDemo(g, mode, bet);
    if (!r.ok) return [false, r.err || "測試失敗"];
    tblLog(t, `${s.name}［測試］${mode}`);
    this.log("journeyslots", "demo", { tid: t.id, uid: s.uid || null, name: s.name, mode });
    return [true, null];
  }
  async roPlace(t, i, key, amount) {
    const g = t.g, s = t.seats[i];
    if (!g || g.stage !== "bet") return [false, "現在不能下注"];
    if (!(t.game === "sicbo" ? SB_KEYS : RO_KEYS).has(key) || !Number.isInteger(amount) || amount === 0 || Math.abs(amount) > RO_MAX_SPOT) return [false, "押注格式不對"];
    if (t.game === "sicbo" && amount % SB_UNIT) return [false, "押注必須是 10 的倍數"];
    if (amount < 0) {   // 退注（右鍵減注）：最多退到 0；開球前最後 1 秒不能退。先改狀態再退款（同 roClear），退款走 bjGive 並寫 econ 日誌
      if (g.dl - Date.now() <= RO_UNBET_LOCK_MS) return [false, "開球前 1 秒不能退注"];
      const cur = s.bets[key] || 0;
      if (!(cur > 0)) return [false, null];
      const n = Math.min(-amount, cur);
      s.bets[key] = cur - n; if (!s.bets[key]) delete s.bets[key];
      s.bet -= n; s.ok = false;
      await this.bjGive(s, n, "ro_unbet", t.id);
      return [true, null];
    }
    if ((s.bets[key] || 0) + amount > RO_MAX_SPOT) return [false, `單格最多押 ${RO_MAX_SPOT}`];
    if (s.bet + amount > RO_MAX_TOTAL) return [false, `一局最多押 ${RO_MAX_TOTAL}`];
    if (!(await this.bjSpend(s, amount, "ro_bet", t.id))) return [false, "籌碼不足"];
    if (!t.seats.includes(s) || t.g !== g || g.stage !== "bet") { await this.bjGive(s, amount, "ro_refund", t.id); return [false, "這一局已經開球，注退回"]; }
    s.bets[key] = (s.bets[key] || 0) + amount; s.bet += amount; s.ok = false;
    return [true, null];
  }
  async roClear(t, i) {
    const g = t.g, s = t.seats[i];
    if (!g || g.stage !== "bet" || !(s.bet > 0)) return [false, null];
    const n = s.bet; s.bets = {}; s.bet = 0; s.ok = false;
    await this.bjGive(s, n, "ro_clear", t.id);
    return [true, null];
  }
  async roRepeat(t, i) {
    const g = t.g, s = t.seats[i];
    if (!g || g.stage !== "bet") return [false, null];
    const last = s.last || {}, total = Object.values(last).reduce((a, n) => a + n, 0);
    if (!(total > 0)) return [false, "沒有上一局的押注"];
    if (s.bet > 0) return [false, "請先清空再重複上局"];
    if (!(await this.bjSpend(s, total, "ro_repeat", t.id))) return [false, "籌碼不足"];
    if (!t.seats.includes(s) || t.g !== g || g.stage !== "bet") { await this.bjGive(s, total, "ro_refund", t.id); return [false, "這一局已經開球，注退回"]; }
    s.bets = { ...last }; s.bet = total; s.ok = false;
    return [true, null];
  }
  async roMsg(t, i, a, msg, now) {
    let r;
    if (a === "rbet") r = await this.roPlace(t, i, msg.k, msg.n);
    else if (a === "rclr") r = await this.roClear(t, i);
    else if (a === "rrep") r = await this.roRepeat(t, i);
    else r = roOk(t, i, now);
    await this.bjFlush(t, "ro_win");
    return r;
  }
  // 小瑪莉：座位補上籌碼餘額（登入者讀 Registry；訪客用 client 帶上來的本機餘額，session 內以機台為準）
  // ---- 推幣機（規則見 ps* 函式上方的說明）----
  async psMachine(tid) {
    if (!this.pushers) this.pushers = new Map();
    if (!this.pushers.has(tid)) {
      const raw = await this.state.storage.get("pusher:" + tid);
      if (!this.pushers.has(tid)) this.pushers.set(tid, psNorm(raw));
    }
    return this.pushers.get(tid);
  }
  async psSave(tid, m) {
    m.savedAt = Date.now();
    try { await this.state.storage.put("pusher:" + tid, m); }
    catch (e) { this.log("err", "storage_error", { key: "pusher:" + tid, err: String(e) }); }
  }
  async psChips(s, delta) {   // 扣（負）或入帳（正）：成功回 true。一枚一次，不寫籌碼日誌（太密），離座時記總帳
    if (s.uid) {
      const r = await this.registryCall("/chips", delta < 0 ? { uid: s.uid, spend: -delta } : { uid: s.uid, add: delta });
      if (!r || r.ok === false) return false;
      s.chips = r.chips;
    } else {
      if (delta < 0 && (s.chips || 0) < -delta) return false;
      s.chips = Math.min(CHIPS_MAX, (s.chips || 0) + delta);
    }
    return true;
  }
  async psMsg(t, cid, msg, terr) {
    const [role, i] = tblFind(t, cid);
    if (role !== "seat" || t.phase !== "playing" || !t.g) return;
    const s = t.seats[i], g = t.g, m = await this.psMachine(t.id);
    t.pm = m;
    if (msg.a === "pdrop") {
      const no = text => this.sendToId(cid, { t: "tps", k: "no", text });
      if (!m.led || Date.now() - g.dropAt < PS_CD_MS) return no("");
      g.dropAt = Date.now();
      if (!(await this.psChips(s, -PS_PRICE))) return no("籌碼不夠了");
      if (!t.seats.includes(s) || t.g !== g) { await this.psChips(s, PS_PRICE); return; }   // 等扣款期間座位沒了
      s.spent = (s.spent || 0) + PS_PRICE;
      const r = psDrop(m);
      this.sendToId(cid, { t: "tps", k: "drop", kind: r.kind, gift: r.gift, chips: s.chips, sp: s.spent || 0, pd: s.paid || 0 });
      await this.psSave(t.id, m);
      await this.saveTable(t);
      return;
    }
    // psync：回報掉出去的幣與目前台面
    if (!psFieldOk(msg.f) || !mzInt(msg.tm, 0, 3600)) return;
    let pay = 0, gifts = 0;
    if (!m.led) { if (!msg.f.length) return; m.led = psCount(msg.f); }
    else ({ pay, gifts } = psClaim(m, msg.w, msg.l));
    m.f = msg.f; m.tm = msg.tm;
    // 對帳：禮物盒的帳面數量不能高過台面上實際的數量。回報遺失（重新整理、斷線）時禮物盒掉出去了卻沒扣帳，帳面會虛增到上限、之後再也不掉禮物盒。
    // 只往下修（謊報台面灌不高）；剛掉出一個的 2 秒內不修（快照可能還沒帶到它）
    if (!pay && Date.now() - (m.giftT || 0) > PS_GIFT_GRACE_MS) m.led[2] = Math.min(m.led[2], psGiftsOn(msg.f));
    if (pay > 0) {
      await this.psChips(s, pay);
      s.paid = (s.paid || 0) + pay;
      s.gift = (s.gift || 0) + gifts;
    }
    const snap = { t: "tps", k: "snap", f: m.f, tm: m.tm, sp: s.spent || 0, pd: s.paid || 0 };   // sp／pd＝這一局投入、賺回的籌碼（給觀戰者與大螢幕）
    for (const x of t.specs) if (x.cid != null) this.sendToId(x.cid, snap);
    this.scrFwd(terr, t, { ...snap, t: "sttm", w: "tps" });   // 大螢幕轉播
    if (pay > 0) {
      this.sendToId(cid, { t: "tps", k: "pay", pay, chips: s.chips, sp: s.spent || 0, pd: s.paid || 0 });
      await this.psSave(t.id, m);
      await this.saveTable(t);
    } else if (Date.now() - (m.savedAt || 0) >= PS_SAVE_MS) await this.psSave(t.id, m);
  }
  async psLeft(t, cr) {   // 離座：台面存檔、記這一輪的總帳與賭狗榜
    if (!cr || !cr.psNet) return;
    const { uid, name, spent, paid, gift } = cr.psNet, m = await this.psMachine(t.id);
    await this.psSave(t.id, m);
    if (!spent && !paid) return;
    this.log("chips", "pusher_session", { uid, name, table: t.id, spent, paid, bank: m.bank });
    await this.gbApply(t.id, { uid, name }, paid - spent);
    if (spent && uid) { const gs = gsMk({ paid, gift }); await this.gstatPush(uid, "pusher", { add: gs.add, max: gs.max, min: gs.min }); }   // 戰績（稱號）：離座時記這一輪——p＝輪數、paid＝領回的籌碼、gift＝推下的禮物盒；只記登入者
  }
  async maInitChips(t, cid, localChips) {
    const i = t.seats.findIndex(s => s.cid === cid);
    if (i < 0 || t.seats[i].chips != null) return;
    const s = t.seats[i];
    if (s.uid) { const r = await this.registryCall("/chips", { uid: s.uid }); if (r) s.chips = r.chips; }
    else s.chips = Math.max(0, Math.min(CHIPS_MAX, Math.floor(Number(localChips) || 0)));
  }
  async mjFlush(t) {   // 麻將：把每局結算的登入者籌碼增減原子寫入 Registry，並同步推送最新餘額
    const g = t.g;
    if (!g) return;
    const pend = Array.isArray(g.gbPend) ? g.gbPend : [];
    g.gbPend = [];
    for (const c of pend) {
      const delta = Math.trunc(Number(c.delta) || 0);
      if (delta) await this.gbApply(t.id, { uid: c.uid || null, name: c.name || null }, delta);
    }
    if (!Array.isArray(g.mjCredits) || !g.mjCredits.length) return;
    const list = g.mjCredits;
    g.mjCredits = [];
    const mSt = g.match;
    for (const c of list) {
      const uid = c.uid, delta = Math.trunc(Number(c.delta) || 0);
      if (!uid || !delta) continue;
      let r = null;
      if (delta > 0) {
        r = await this.registryCall("/chips", { uid, add: delta });
      } else {
        const cur = await this.registryCall("/chips", { uid });
        const before = cur && typeof cur.chips === "number" ? cur.chips : 0;
        const spend = Math.min(before, -delta);
        r = spend > 0 ? await this.registryCall("/chips", { uid, spend }) : cur;
      }
      if (!r || typeof r.chips !== "number") continue;
      const before = typeof r.before === "number" ? r.before : (r.chips - (r.delta || 0));
      this.logChips({ uid, name: c.name || null }, before, r.chips - before, r.chips, "mahjong", { table: t.id });
      if (r.chips !== before) await this.gstatPush(uid, "mahjong", { add: { p: 1, ...(r.chips > before ? { w: 1 } : {}) }, max: { best: Math.max(0, r.chips - before) } });   // 稱號用的戰績：每個有輸贏的一手 p＋1、贏錢的一手 w＋1、best＝單手贏最多
      const si = c.seat;
      if (Number.isInteger(si) && t.seats[si] && t.seats[si].uid === uid) t.seats[si].chips = r.chips;
      if (mSt && Array.isArray(mSt.seats) && Number.isInteger(si) && mSt.seats[si] && mSt.seats[si].uid === uid) {
        mSt.seats[si].chips = r.chips;
      }
      if (c.cid != null) {
        const ws2 = this.state.getWebSockets().find(w => (w.deserializeAttachment() || {}).id === c.cid);
        if (ws2) try { ws2.send(JSON.stringify({ t: "chips", chips: r.chips, k: "mahjong" })); } catch { /* 對方已斷線 */ }
      }
    }
  }
  // 小瑪莉：押注開獎（回 [changed, err文字]）。付費開獎先原子扣總注（登入者走 Registry、訪客扣座位上的 session 餘額），
  // 加權 RNG 開獎、贏額進獎池；開到 ONCE MORE（'more'，不在 MARY_COLS）＝**送燈**：押注維持、隨機免費多開 1～5 次
  // （本注不退，燈就是獎勵；燈中再開到會再加送）。戰績 p（局數）／best（最大單次贏得）只記付費開獎。
  // 小瑪莉累積獎池：storage key `maryjp`（跨玩家、跨局、跨島主經驗；最後一人離桌刪桌也不會消失）。記憶體快取，建構時非同步載入
  async maryJpAdd(n) {
    await this.maryJpReady;
    this.maryJp += n;
    await this.state.storage.put("maryjp", this.maryJp);
    return this.maryJp;
  }
  async maryJpSet(v) {
    await this.maryJpReady;
    this.maryJp = v;
    await this.state.storage.put("maryjp", v);
    return v;
  }
  async maSpin(t, i, msg) {
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g || (g.pot > 0 && !(g.lights > 0))) return [false, null];   // 獎池有錢要先領出或比倍（經典機台規矩）；送燈期間例外：燈的獎金先累積在獎池，開完燈再一次結算
    const bets = Array.isArray(msg.bets) ? msg.bets : null;
    if (!bets || bets.length !== MARY_COLS.length || bets.some(b => !Number.isInteger(b) || b < 0 || b > MARY_MAX_BET)) return [false, "押注格式不對"];
    if (msg.light === 1 && !(g.lights > 0)) return [false, null];   // 自動送燈的開獎：燈已被手動開獎用完就安靜略過（絕不能變成扣款開獎）
    const total = bets.reduce((a, b) => a + b, 0), pending = g.lights || 0;
    if (pending > 0) {   // 送燈中：押注維持（不能改注）、免費多開
      if (total <= 0 || g.bets.some((b, x) => b !== bets[x])) return [false, "送燈期間不能改押注"];
    } else {
      if (total <= 0) return [false, "先押注再開始"];
      if (s.uid) {   // 登入者：Registry 原子扣款
        const r = await this.registryCall("/chips", { uid: s.uid, spend: total });
        if (!r || r.ok === false) return [false, "籌碼不足"];
        s.chips = r.chips;
        this.logChips(seatActor(s), r.before ?? (r.chips + total), r.delta ?? -total, r.chips, "mary_bet", { table: t.id });
        await this.gbApply(t.id, seatActor(s), r.delta ?? -total);
      } else {   // 訪客：機台上的 session 餘額
        const before = s.chips || 0;
        if (before < total) return [false, "籌碼不足"];
        s.chips = before - total;
        this.logChips(seatActor(s), before, -total, s.chips, "mary_bet", { table: t.id });
        await this.gbApply(t.id, seatActor(s), -total);
      }
      g.spent += total;   // 付費開獎：總注記進虧損帳（送燈的免費開獎不記）
    }
    const sym = maRoll(), ks = [];
    for (let x = 0; x < MARY_RING.length; x++) if (MARY_RING[x] === sym) ks.push(x);   // 同符號多格：隨機挑一格停（照機台手感，不然每次都停第一格）
    g.bets = bets; g.last = ks[(Math.random() * ks.length) | 0]; g.seq++; g.rseq = g.seq; g.dcard = -1;   // rseq＝最後一次開獎的 seq（client 判「這一輪是開獎」用，開到同一格也不會漏亮結果）；dcard 清掉——猜錯歸零後沒有領出可清，卡著會讓 client 不跑跑馬燈（2026-11-19 使用者回饋）
    if (sym === "more") {   // ONCE MORE＝送燈：押注維持、隨機免費多開 1～5 次（燈中再開到＝再加送；本注不退，燈就是獎勵）
      const add = 1 + Math.floor(Math.random() * 5);
      g.lights = pending + add;
      tblLog(t, pending > 0 ? `${s.name} 的燈開出 ONCE MORE！再加送 ${add} 個燈（剩 ${g.lights} 個）` : `${s.name} 開出 ONCE MORE！送 ${add} 個燈（免費多開 ${add} 次）`);
      this.log("mary", "spin", { ...seatActor(s), table: t.id, total, free: pending > 0, sym, win: 0, allwin: false, pot: g.pot, jp: g.jp, lightsBefore: pending, lightsAfter: g.lights });
      this.log("mary", "lights", { ...seatActor(s), table: t.id, add, lightsBefore: pending, lightsAfter: g.lights });
      return [true, null];
    }
    if (pending > 0) g.lights = pending - 1;   // 這一個燈開掉了
    const col = MARY_COLS.indexOf(sym);
    let win = bets[col] * MARY_PAY[sym], allwin = false;
    if (sym === "gold_dragon" && Math.random() < MARY_ALLWIN_CHANCE) {   // 全中獎（低機率）：另外 7 種怪物也照賠率全中
      allwin = true;
      win = MARY_COLS.reduce((a, c, x) => a + bets[x] * MARY_PAY[c], 0);
    }
    g.pot += win; g.lastWin = win; g.allwin = allwin;
    tblLog(t, (allwin ? `${s.name} 開出 ${MARY_NAME[sym]}！全中獎！七種怪物全中，共贏 ${win}` : win > 0 ? `${s.name} 開出 ${MARY_NAME[sym]}，${bets[col]} 注贏 ${win}` : `${s.name} 開出 ${MARY_NAME[sym]}，沒押中`) + (pending > 0 ? `（燈剩 ${g.lights}）` : ""));
    let heroEv = null;
    if (pending <= 0) {   // 送燈的免費開獎：不累積獎池、不出勇者、不記戰績
      g.jp = await this.maryJpAdd(Math.floor(total * MARY_JP_RATE));   // 總注 10% 累積進獎池（沒中不歸零、換玩家不歸零）
      if (Math.random() < MARY_HERO_CHANCE) {   // 勇者挑戰島主（中機率）
        const ownerNm = (MARY_OWNERS.find(o => o.id === g.owner) || {}).name || "島主";
        if (Math.random() < MARY_HERO_WIN) {   // 打倒島主（中偏低）→ 拉霸啟動
          const reels = maSlotRoll(), triple = reels[0] === reels[1] && reels[1] === reels[2] ? reels[0] : null;
          let prize = 0;
          if (triple === "gold_dragon") {   // 三個黃金肥龍：獨得累積獎池全額，回補種子
            prize = g.jp; await this.maryJpSet(MARY_JP_SEED); g.jp = MARY_JP_SEED;
            g.pot += prize;
            tblLog(t, `勇者打倒了${ownerNm}！拉霸三個黃金肥龍！獨得累積獎池 ${prize} 籌碼！`);
          } else if (triple) {
            prize = total * MARY_PAY[triple] * MARY_SLOT_MUL;
            g.pot += prize;
            tblLog(t, `勇者打倒了${ownerNm}！拉霸三同 ${MARY_NAME[triple]}！贏 ${prize} 籌碼`);
          } else tblLog(t, `勇者打倒了${ownerNm}！拉霸沒有中…`);
          g.show = { seq: g.seq, heroWin: true, reels, triple, prize };
        } else {
          g.show = { seq: g.seq, heroWin: false, reels: null, triple: null, prize: 0 };
          tblLog(t, `勇者現身挑戰${ownerNm}，戰敗消失…`);
        }
        heroEv = g.show;
      }
      if (s.uid) {
        const gr = await this.registryCall("/gstats", { uid: s.uid, game: "mary", add: { p: 1 }, max: { best: win } });
        const w2 = gr && this.state.getWebSockets().find(w => (w.deserializeAttachment() || {}).id === s.cid);
        if (w2) try { w2.send(JSON.stringify({ t: "gstats", gstats: gr.gstats || {} })); } catch { /* 對方已斷線 */ }
      }
    }
    this.log("mary", "spin", { ...seatActor(s), table: t.id, total, free: pending > 0, sym, win, allwin, pot: g.pot, jp: g.jp, lightsBefore: pending, lightsAfter: g.lights || 0 });
    if (heroEv) {
      this.log("mary", "hero", { ...seatActor(s), table: t.id, owner: g.owner, heroWin: heroEv.heroWin, reels: heroEv.reels, triple: heroEv.triple, prize: heroEv.prize, pot: g.pot, jp: g.jp });
    }
    return [true, null];
  }
  // 小瑪莉：領出（獎池 → 籌碼）。回 [changed, err文字]
  async maCollect(t, i) {
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g || g.pot <= 0) return [false, null];
    const pot = g.pot;
    if (s.uid) {
      const r = await this.registryCall("/chips", { uid: s.uid, add: pot });
      if (!r) return [false, null];
      s.chips = r.chips;
      this.logChips(seatActor(s), r.before ?? (r.chips - pot), r.delta ?? pot, r.chips, "mary_collect", { table: t.id });
      await this.gbApply(t.id, seatActor(s), r.delta ?? pot);
    } else {
      const before = s.chips || 0;
      s.chips = Math.min(CHIPS_MAX, before + pot);
      this.logChips(seatActor(s), before, s.chips - before, s.chips, "mary_collect", { table: t.id });
      await this.gbApply(t.id, seatActor(s), s.chips - before);
    }
    g.pot = 0; g.dcard = -1; g.seq++; g.paid += pot;
    tblLog(t, `${s.name} 領出 ${pot} 籌碼`);
    this.log("mary", "collect", { ...seatActor(s), table: t.id, pot, chips: s.chips });
    return [true, null];
  }
  // 小瑪莉：兌換（獎池 → 角色經驗值，1 經驗值＝CHIPS_PER_XP 籌碼）。**這筆 XP 不回饋籌碼**（真兌換，不然兌換＝領出＋免費 XP）：
  // 登入者走 Registry /addxp 的 nochips；訪客的 XP 在本機，獎池直接燒掉、由 client 自己加 XP。回 [changed, err文字]
  async maExchange(t, i, ws) {
    const s = t.seats[i], g = t.g;
    if (t.phase !== "playing" || !g || g.pot <= 0) return [false, null];
    const pot = g.pot, xp = Math.floor(pot / CHIPS_PER_XP);
    if (xp <= 0) return [false, `獎池 ${pot} 籌碼不足 ${CHIPS_PER_XP}，不能兌換`];
    g.pot = 0; g.dcard = -1; g.seq++; g.paid += pot;   // 兌換＝把獎金拿走（變成 XP），不算虧損
    tblLog(t, `${s.name} 把獎池 ${pot} 籌碼兌換成 ${xp} 經驗值`);
    this.log("mary", "exchange", { ...seatActor(s), table: t.id, pot, xp });
    if (s.uid) await this.grantXp(ws, xp, "mary", true);   // XP 記進 Registry（不回饋籌碼）、回 xp 訊息演出
    return [true, null];
  }
  async tableMsg(ws, att, msg) {
    const now = Date.now(), a = msg.a;
    if (a === "pos" || a === "word" || a === "tb" || a === "ms" || a === "mp" || a === "hp" || a === "hs" || a === "pbs" || a === "brs" || a === "zms" || a === "cms" || a === "bbs" || a === "bus" || a === "tfs" || a === "pls" || a === "cws" || a === "psync") {   // 躲彈幕的位置回報、英文打字競賽的分數回報、豆豆迷宮的快照／幽靈位置：自己的限流，不影響 hit／finish 等操作
      if (now - (this.lastTblPos.get(ws) || 0) < TBL_POS_CD_MS) return;
      this.lastTblPos.set(ws, now);
    } else if (a === "typ" || a === "sync") {   // 英文打字競賽的打字進度（只轉發給觀戰者）、見習驅魔師的每秒對時：自己的限流
      if (now - (this.lastTblTyp.get(ws) || 0) < TBL_TYP_CD_MS) return;
      this.lastTblTyp.set(ws, now);
    } else if (a === "kill" || a === "boss" || a === "clr" || a === "pdrop") {   // 推幣機的投幣自己有冷卻（PS_CD_MS），不跟「離開」搶限流；見習驅魔師的擊殺／打 Boss、俄羅斯方塊的消行：不限流（兩次之間本來就隔著一筆畫，限流反而會吃掉擊殺）
    } else {
      if (now - (this.lastTbl.get(ws) || 0) < TBL_CD_MS) return;
      this.lastTbl.set(ws, now);
    }
    const terr = att.terrain;
    if (!terr) return;
    if (a === "scr_watch") {   // 大螢幕：走近螢幕＝開始收畫面，走遠＝停止（流量只花在真的在看的人身上）
      const cur = ws.deserializeAttachment() || {};
      cur.scrWatch = !!msg.on; ws.serializeAttachment(cur);
      if (cur.scrWatch) ws.send(JSON.stringify(this.scrMsg(terr)));
      return;
    }
    if (a === "scr_list") {   // 大螢幕：目前可轉播的桌（進行中或有人入座）
      const list = this.scrActive(terr).map(x => ({ id: x.id, game: x.game, n: x.seats.length, max: GAME_LIMITS[x.game][1], play: this.scrPlaying(x), names: x.seats.map(m => m.name) }));
      list.sort((p, q) => (p.play === q.play ? (p.id < q.id ? -1 : 1) : p.play ? -1 : 1));
      ws.send(JSON.stringify({ t: "scrlist", list, cur: this.screen.get(terr) || null, cd: Math.max(0, (this.scrCd.get(terr) || 0) - now) }));
      return;
    }
    if (a === "scr_pick") {   // 大螢幕：切到某一桌（所有人共用；搶著切也是樂趣）
      const tid = String(msg.id || "");
      if (now < (this.scrCd.get(terr) || 0)) ws.send(JSON.stringify({ t: "scrcd", left: this.scrCd.get(terr) - now }));   // 冷卻中（全島共用 5 秒）
      else if (tid && this.scrActive(terr).some(x => x.id === tid)) {
        if (this.screen.get(terr) !== tid) this.scrCd.set(terr, now + SCR_CD_MS);
        this.scrHold.delete(terr); this.screen.set(terr, tid); this.scrPush(terr, true);
      }
      return;
    }
    if (a === "scr_vid") {   // 大螢幕：播某一支影片（所有人共用；影片檔在客戶端，伺服器只驗 id 的格式；同一個冷卻）
      const vid = String(msg.id || "");
      if (!/^[a-z0-9_-]{1,40}$/.test(vid)) return;
      if (now < (this.scrCd.get(terr) || 0)) ws.send(JSON.stringify({ t: "scrcd", left: this.scrCd.get(terr) - now }));
      else {
        if (this.screen.get(terr) !== "v:" + vid) this.scrCd.set(terr, now + SCR_CD_MS);
        this.scrHold.delete(terr); this.screen.set(terr, "v:" + vid); this.screenVid.set(terr, { id: vid, t0: now, paused: false, pos: 0 }); this.scrPush(terr, true);
      }
      return;
    }
    if (a === "scr_ctl") {   // 大螢幕影片：暫停／繼續／跳轉（任何人都能；全島共用冷卻）。pos＝操作的人那邊現在的秒數（伺服器不知道影片長度）
      const sv = this.screenVid.get(terr), op = String(msg.op || ""), pos = Number(msg.pos);
      if (!sv || !String(this.screen.get(terr) || "").startsWith("v:") || !["pause", "play", "seek"].includes(op) || !Number.isFinite(pos) || pos < 0 || pos > 86400) return;
      if (now < (this.scrCtlCd.get(terr) || 0)) { ws.send(JSON.stringify({ t: "scrcd", ctl: true, left: this.scrCtlCd.get(terr) - now })); return; }
      this.scrCtlCd.set(terr, now + SCR_CTL_CD_MS);
      if (op === "pause") { sv.paused = true; sv.pos = pos; }
      else if (op === "play") { sv.paused = false; sv.t0 = now - Math.round(pos * 1000); }
      else if (sv.paused) sv.pos = pos;
      else sv.t0 = now - Math.round(pos * 1000);
      this.scrPush(terr, true);
      return;
    }
    if (a === "scr_close") {   // 大螢幕：關閉（轉播或影片都一樣，所有人共用；不另外加冷卻，但冷卻中不能關）
      if (!this.screen.get(terr)) return;
      if (now < (this.scrCd.get(terr) || 0)) ws.send(JSON.stringify({ t: "scrcd", left: this.scrCd.get(terr) - now }));
      else {
        this.scrHold.set(terr, new Set(this.scrActive(terr).filter(x => this.scrPlaying(x)).map(x => x.id)));   // 現在進行中的桌不會把螢幕再打開
        this.screen.set(terr, null); this.scrPush(terr, true);
      }
      return;
    }
    if (a === "rejoin") {   // 斷線後連回來：用回座代碼接回保留中的座位；接不回去（過期／這一局已結束）回 v:null 讓客戶端關掉牌桌
      const tid = String(msg.id || ""), rk = tblRk(msg.rk), game = (TABLE_DEFS[terr] || {})[tid];
      const t = game && rk ? await this.getTable(tid) : null;
      const s = t && (t.phase === "playing" || t.game === "planet") ? t.seats.find(x => x.gone && x.rk === rk) : null;   // 星球合成機台的 t.phase 一直是 lobby，靠 gone＋rk 找座位
      if (!s) { ws.send(JSON.stringify({ t: "table", id: tid, v: null })); return; }
      if (att.table && att.table !== tid) await this.tableLeave(ws);
      if (t.pacCid === s.cid) t.pacCid = att.id;   // 豆豆迷宮：桌主指定的豆豆是記連線編號的，跟著換
      s.cid = att.id; delete s.gone;
      const cur = ws.deserializeAttachment() || {};
      cur.table = tid; ws.serializeAttachment(cur);
      tblLog(t, `${s.name} 連回來了`);
      this.log("game", "join", { ...seatActor(s), table: tid, game, role: "rejoin", seats: t.seats.length });
      await this.saveTable(t);
      this.tableNotify(t);
      await this.tableBroadcastInfo(terr);
      return;
    }
    if (a === "join") {
      const tid = String(msg.id || ""), game = (TABLE_DEFS[terr] || {})[tid];
      if (!game) return;
      if (att.table && att.table !== tid) await this.tableLeave(ws);
      const t = await this.getTable(tid);
      if (!t) return;   // 桌子載入失敗（例如列島建國的牌庫讀不到）
      const wasPlaying = t.phase === "playing";
      const cur = ws.deserializeAttachment() || {};
      const pname = String((att.state && att.state.name) || (att.user && att.user.name) || `玩家${att.id}`).slice(0, 12);
      const wantRole = msg.role === "spec" ? "spec" : "seat";
      if (CAB_GAMES[game]) arJoin(t, att.id, pname, wantRole, att.user ? att.user.id : null, msg.cab, tblRk(msg.rk));   // 俄羅斯方塊：坐哪一台由 cab 決定
      else tblJoin(t, att.id, pname, wantRole, att.user ? att.user.id : null, tblRk(msg.rk));
      if (game === "mary" || game === "pusher" || game === "slots" || game === "fishslots" || game === "sethslots" || game === "journeyslots") await this.maInitChips(t, att.id, msg.chips);
      else if (CASINO_GAMES.has(game)) await this.bjAfterSeat(t, att.id, msg.chips);   // 21 點：入座帶籌碼、第一個人入座就開桌
      else if (game === "mahjong") {   // 麻將：入座帶島上籌碼；開局由桌長開始、空位補電腦
        await this.maInitChips(t, att.id, msg.chips);
        mjEnsureOpts(t);
        mjAttachLook(t, att.id, att, msg.look);
        const hi = mjHostIdx(t);
        if (hi >= 0) t.g.host = hi;
      }
      if (SINGLE_AUTO_GAMES.has(game)) this.singleAutoStart(t, att.id);   // 單人機台入座就開局（2026-11-24 使用者定：不用再按「準備」）
        // 小瑪莉：入座就把籌碼餘額帶上機台（登入者讀 Registry；訪客用 client 帶的本機餘額）
      cur.table = tid; ws.serializeAttachment(cur);
      this.log("game", "join", { uid: att.user ? att.user.id : null, name: pname, table: tid, game, role: wantRole, seats: t.seats.length });
      if (!wasPlaying && t.phase === "playing") this.logTableStart(t);
      await this.saveTable(t);
      this.tableNotify(t);
      await this.tableBroadcastInfo(terr);
      return;
    }
    const tid = (ws.deserializeAttachment() || {}).table;
    if (!tid) return;
    if (a === "leave") { await this.tableLeave(ws); return; }
    const t = await this.getTable(tid);
    if (!t) return;
    if (t.game === "arcade" && (a === "tb" || a === "clr")) {   // 俄羅斯方塊：盤面快照／垃圾行，只轉發（不存檔、不通知整個畫面、不廣播 tblinfo；分數記在記憶體，下一次存檔時一起寫）
      this.arSend(terr, t, arMsg(t, att.id, msg, now)[1]);
      return;
    }
    if (t.game === "hockey" && (a === "hp" || a === "hs")) {   // 空氣曲棍球：握把位置／圓盤快照，只轉發（不存檔、不通知畫面）；時間上限過了才順便結算
      for (const [cid, m] of hkRelay(t, att.id, msg)) this.sendToId(cid, m);
      const resBefore = t.result;
      if (hkTick(t, now)) { await this.saveTable(t); this.tableNotify(t); await this.tableBroadcastInfo(terr); this.logTableSettle(t, resBefore); await this.tableXp(t, resBefore); }
      return;
    }
    if (t.game === "crowd" && a === "cws") {   // 人海衝鋒：進行中的快照，只轉發給觀戰者與大螢幕（不存檔、不通知畫面）
      const scrOut = [];
      for (const [cid, m] of cwRelay(t, att.id, msg, scrOut)) this.sendToId(cid, m);
      for (const d of scrOut) this.scrFwd(terr, t, { ...d, w: "tcw", t: "sttm" });
      return;
    }
    if (t.game === "g2048" && a === "tfs") {   // 2048：每一步的盤面，只轉發給觀戰者與大螢幕（不存檔、不通知畫面）
      const scrOut = [];
      for (const [cid, m] of tfRelay(t, att.id, msg, scrOut)) this.sendToId(cid, m);
      for (const d of scrOut) this.scrFwd(terr, t, { ...d, w: "ttf", t: "sttm" });
      return;
    }
    if (t.game === "bubble" && a === "bus") {   // 泡泡射手：進行中的快照，只轉發給觀戰者與大螢幕（不存檔、不通知畫面）
      const scrOut = [];
      for (const [cid, m] of buRelay(t, att.id, msg, scrOut)) this.sendToId(cid, m);
      for (const d of scrOut) this.scrFwd(terr, t, { ...d, w: "tbu", t: "sttm" });
      return;
    }
    if (t.game === "planet" && a === "pls") {   // 星球合成：進行中的快照，只轉發給觀戰者（不存檔、不通知畫面）
      const scrOut = [];
      for (const [cid, m] of plRelay(t, att.id, msg, scrOut)) this.sendToId(cid, m);
      for (const d of scrOut) this.scrFwd(terr, t, { ...d, w: "tpl", t: "sttm" });   // 大螢幕轉播：帶 cab（哪一台）
      return;
    }
    if (t.game === "breakout" && a === "brs") {   // 打磚塊：進行中的快照，只轉發給觀戰者（不存檔、不通知畫面）
      for (const [cid, m] of brRelay(t, att.id, msg)) this.sendToId(cid, m);
      return;
    }
    if (t.game === "pusher" && (a === "pdrop" || a === "psync")) { await this.psMsg(t, att.id, msg, terr); return; }   // 推幣機：扣款／入帳／台面（自己存檔，不通知整個畫面）
    if (t.game === "claw" && a === "cgot") {   // 夾娃娃機：這一次夾到幾隻（稱號戰績）
      const gs = cmGot(t, att.id, msg);
      if (gs && att.user) {
        const res = await this.registryCall("/gstats", { uid: att.user.id, game: "claw", add: gs.add, max: gs.max, min: gs.min });
        if (res) try { ws.send(JSON.stringify({ t: "gstats", gstats: res.gstats || {} })); } catch { /* 對方已斷線 */ }
      }
      return;
    }
    if (t.game === "claw" && a === "cms") {   // 夾娃娃機：快照轉給觀戰者與大螢幕（不存檔、不通知畫面）
      const d = cmRelay(t, att.id, msg);
      if (d) { for (const m of t.specs) if (m.cid != null) this.sendToId(m.cid, d); this.scrFwd(terr, t, { ...d, w: "tcl", t: "sttm" }); }
      return;
    }
    if (t.game === "planet" && a === "plvd") {   // 星球合成：黑洞抵銷（稱號戰績）
      const gs = plVoid(t, att.id);
      if (gs && att.user) await this.gstatPush(att.user.id, "planet", gs);
      return;
    }
    if (t.game === "barber" && a === "bbres") {   // 剪刀機：這一剪的結果（稱號戰績）
      const gs = bbRes(t, att.id, msg);
      if (gs && att.user) await this.gstatPush(att.user.id, "barber", { add: gs.add, max: gs.max, min: gs.min });
      return;
    }
    if (t.game === "barber" && a === "bbs") {   // バーバーカット：快照轉給觀戰者與大螢幕（不存檔、不通知畫面）
      const d = bbRelay(t, att.id, msg);
      if (d) { for (const m of t.specs) if (m.cid != null) this.sendToId(m.cid, d); this.scrFwd(terr, t, { ...d, w: "tbb", t: "sttm" }); }
      return;
    }
    if (t.game === "zuma" && a === "zms") {   // 祖馬：進行中的快照，只轉發給觀戰者
      for (const [cid, m] of zmRelay(t, att.id, msg)) this.sendToId(cid, m);
      return;
    }
    if (t.game === "pinball" && a === "pbs") {   // 彈珠台：進行中的快照，只轉發給觀戰者與大螢幕（不存檔、不通知畫面）
      const scrOut = [];
      for (const [cid, m] of pbRelay(t, att.id, msg, scrOut)) this.sendToId(cid, m);
      for (const d of scrOut) this.scrFwd(terr, t, { ...d, w: "tpb", t: "sttm" });
      return;
    }
    if (t.game === "maze" && (a === "ms" || a === "mp")) {   // 豆豆迷宮：豆豆的快照／幽靈玩家的位置，只轉發（不存檔、不通知畫面）；對抗時間上限過了才順便結算
      const scrOut = [];
      for (const [cid, m] of mzRelay(t, att.id, msg, scrOut)) this.sendToId(cid, m);
      for (const d of scrOut) this.scrFwd(terr, t, { ...d, w: d.t, t: "sttm" });   // 大螢幕正在轉播這桌：豆豆快照／幽靈位置也轉給走近螢幕的人（w＝原本的訊息種類 tms／tmp）
      const resBefore = t.result;
      if (mzTick(t, now)) { await this.saveTable(t); this.tableNotify(t); await this.tableBroadcastInfo(terr); this.logTableSettle(t, resBefore); await this.tableXp(t, resBefore); }
      return;
    }
    if (a === "pos") {   // 躲彈幕：位置回報，轉發給同桌其他人（不存檔、不通知畫面、不廣播 tblinfo）
      const [role, i] = tblFind(t, att.id);
      if (t.game === "dodge" && role === "seat" && t.phase === "playing" && !t.seats[i].out) {
        const x = Math.max(0, Math.min(DG_W, Number(msg.x) || 0)), y = Math.max(0, Math.min(DG_H, Number(msg.y) || 0));
        t.seats[i].px = x; t.seats[i].py = y;   // 道具撿取驗證用
        const data = JSON.stringify({ t: "tpos", i, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
        for (const m of [...t.seats, ...t.specs]) {
          if (m.cid == null || m.cid === att.id) continue;
          for (const w of this.state.getWebSockets()) if ((w.deserializeAttachment() || {}).id === m.cid) { try { w.send(data); } catch { /* 對方已斷線 */ } }
        }
      }
      return;
    }
    if (a === "miss") {   // 英文／中文打字競賽：我剛打錯一次，轉發 tmx {i} 給同桌其他人與觀戰者（對手的分數框閃紅；看不到字）；不存檔、不通知畫面
      const [role, i] = tblFind(t, att.id);
      if (!isTy(t) || role !== "seat" || t.phase !== "playing" || !t.g) return;
      const data = JSON.stringify({ t: "tmx", i });
      for (const m of [...t.seats, ...t.specs]) {
        if (m.cid == null || m.cid === att.id) continue;
        for (const w of this.state.getWebSockets()) if ((w.deserializeAttachment() || {}).id === m.cid) { try { w.send(data); } catch { /* 對方已斷線 */ } }
      }
      return;
    }
    if (a === "typ") {   // 英文打字競賽：打字進度 {n 第幾個字, p 已打對幾個字母, e 是否剛打錯}，只轉發給觀戰者（tpg）；不存檔、不通知畫面、沒人觀戰就什麼都不送
      const [role, i] = tblFind(t, att.id);
      const n = msg.n, p = msg.p;
      if (!isTy(t) || role !== "seat" || t.phase !== "playing" || !t.g) return;
      if (!Number.isInteger(n) || n < 0 || n > 100000 || !Number.isInteger(p) || p < 0 || p > 64) return;
      const data = JSON.stringify({ t: "tpg", i, n, p, e: msg.e === 1 ? 1 : 0 });
      for (const m of t.specs) {
        if (m.cid == null) continue;
        for (const w of this.state.getWebSockets()) if ((w.deserializeAttachment() || {}).id === m.cid) { try { w.send(data); } catch { /* 對方已斷線 */ } }
      }
      this.scrFwd(terr, t, { t: "sttp", i, n, p, e: msg.e === 1 ? 1 : 0 });   // 大螢幕也要看到打字進度
      return;
    }
    if (a === "word") {   // 英文打字競賽：分數回報，轉發 tsc 給同桌其他人（不通知整個畫面、不廣播 tblinfo；storage 每 TY_SAVE_MS 才寫一次）
      if (!tyWord(t, att.id, msg.n, now)) return;
      const i = tblFind(t, att.id)[1], data = JSON.stringify({ t: "tsc", i, n: msg.n });
      for (const m of [...t.seats, ...t.specs]) {
        if (m.cid == null || m.cid === att.id) continue;
        for (const w of this.state.getWebSockets()) if ((w.deserializeAttachment() || {}).id === m.cid) { try { w.send(data); } catch { /* 對方已斷線 */ } }
      }
      this.scrFwd(terr, t, { t: "sttp", i, n: msg.n, p: 0, e: 0 });   // 大螢幕：打完一個字（中文打字沒有逐字進度，靠這個更新分數）
      if (now - (t.g.saved || 0) >= TY_SAVE_MS) { t.g.saved = now; await this.saveTable(t); }
      return;
    }
    const resBefore = t.result;
    const wasPlaying = t.phase === "playing";
    const stageBefore = t.g ? t.g.stage : null;
    const cabPlayBefore = CAB_GAMES[t.game] ? t.seats.filter(s => arPlaying(t, s)).length : 0;
    dgCheckEnd(t, now);   // 時間到了就先結算（下面的動作若是 finish／hit 就只是確認）
    tyCheckEnd(t, now);
    itTick(t, now);   // 秘藥情報戰：識破時間過了就生效、逾時自動處理
    const mgChanged = mgTick(t, now);   // 見習驅魔師：沒被消除的幽靈扣血、勝負
    mzTick(t, now);   // 豆豆迷宮：對抗超過時間上限還沒結算
    plTimeout(t, now);   // 星球合成對戰：勝負出來後 10 秒到了
    hkTick(t, now);   // 空氣曲棍球：超過時間上限還沒結算
    if (t.game === "arcade" && AR_MSGS.has(a)) {   // 俄羅斯方塊：單人／聯機邀請／接受／拒絕／開始／結束
      const [changed, extra] = arMsg(t, att.id, msg, now);
      this.arSend(terr, t, extra);
      if (!changed) return;
    }
    else if (t.game === "planet" && AR_MSGS.has(a)) {   // 星球合成：單人／對戰邀請／接受／拒絕／開始／結束（over 帶最終分數、最大星體，對戰另帶 bh）
      const [changed, extra] = plMsg(t, att.id, msg, now);
      this.arSend(terr, t, extra);
      if (!changed) return;
    }
    else if (t.game === "hockey" && HK_MSGS.has(a)) hkEnd(t, att.id, msg);   // 空氣曲棍球：桌主那台回報結束
    else if (t.game === "crowd" && a === "over") cwOver(t, att.id, msg);   // 人海衝鋒：客戶端回報結束（最終分數、關卡）
    else if (t.game === "g2048" && a === "over") tfOver(t, att.id, msg);   // 2048：客戶端回報結束（最終分數、最大方塊）
    else if (t.game === "bubble" && a === "over") buOver(t, att.id, msg);   // 泡泡射手：客戶端回報結束（最終分數、關卡）
    else if (t.game === "breakout" && a === "over") brOver(t, att.id, msg);   // 打磚塊：客戶端回報結束（最終分數、關卡）
    else if (t.game === "zuma" && a === "over") zmOver(t, att.id, msg);   // 祖馬：客戶端回報結束（最終分數、關卡）
    else if (t.game === "pinball" && a === "over") pbOver(t, att.id, msg);   // 彈珠台：客戶端回報結束（最終分數）
    else if ((t.game === "blackjack" && (BJ_MSGS.has(a) || a === "timeout")) || (RO_GAMES.has(t.game) && (RO_MSGS.has(a) || a === "timeout")) || (t.game === "slots" && a === "sspin") || (t.game === "fishslots" && a === "fspin") || (t.game === "sethslots" && (a === "stspin" || a === "stbuy")) || (t.game === "journeyslots" && JY_MSGS.has(a))) {   // 21 點／輪盤／骰寶／老虎機：一切都是伺服器權威；timeout＝逾時（任何人都能送，伺服器核對時鐘）
      let r;
      if (a === "timeout") { r = [(t.game === "blackjack" ? bjTimeout : roTimeout)(t, now), null]; await this.bjFlush(t, t.game === "blackjack" ? "bj_win" : "ro_win"); }
      else {
        const [role, i] = tblFind(t, att.id); if (role !== "seat") return;
        r = t.game === "blackjack" ? await this.bjMsg(t, i, a, msg, now)
          : RO_GAMES.has(t.game) ? await this.roMsg(t, i, a, msg, now)
          : t.game === "slots" ? await this.slSpin(t, i, msg)
          : t.game === "fishslots" ? await this.fslSpin(t, i, msg)
          : t.game === "journeyslots" ? (
            a === "jyquiz" || a === "jyskip" ? await this.jyQuiz(t, i, a, msg)
              : a === "jydemo" ? await this.jyDemo(t, i, msg)
                : await this.jySpin(t, i, a, msg)
          )
          : await this.stSpin(t, i, a, msg);
      }
      const [changed, err] = r;
      if (err) { try { ws.send(JSON.stringify({ t: "tblerr", id: t.id, text: err })); } catch { /* 對方已斷線 */ } return; }
      if (!changed) return;
    }
    else if (t.game === "mary" && (a === "mspin" || a === "mcol" || a === "mxp" || a === "mdbl")) {   // 小瑪莉：押注開獎／領出／兌換經驗值／猜大小（押注與結果都是伺服器權威）
      const [role, i] = tblFind(t, att.id);
      if (role !== "seat") return;
      const potBefore = t.g ? t.g.pot : 0;
      const [changed, err, lost] = a === "mspin" ? await this.maSpin(t, i, msg) : a === "mcol" ? await this.maCollect(t, i) : a === "mxp" ? await this.maExchange(t, i, ws) : maDbl(t, i, msg);
      if (err) { try { ws.send(JSON.stringify({ t: "tblerr", id: t.id, text: err })); } catch { /* 對方已斷線 */ } return; }
      if (!changed) return;
      if (lost > 0) t.g.jp = await this.maryJpAdd(lost);   // 比大小輸掉的獎池全額進入累積獎池（2026-11-19 使用者定：三同 40 萬賭輸了，池裡要多 40 萬）
      if (a === "mdbl") {
        this.log("mary", "guess", {
          ...seatActor(t.seats[i]),
          table: t.id,
          pick: msg.big === 1 ? "big" : "small",
          card: t.g.dcard,
          win: lost === 0,
          potBefore,
          potAfter: t.g.pot,
          lost,
          jp: t.g.jp,
        });
      }
    }
    else if (t.game === "mahjong" && (MJ_MSGS.has(a) || a === "timeout")) {   // 麻將：開桌設定／打牌／宣告／投票／下一局／逾時（伺服器權威）
      let tickCh = false;
      if (t.phase === "playing") tickCh = mjTick(t, now, this, tblLog);
      const [changed, err] = mjAct(t, att.id, a, msg, now, this, tblLog);
      await this.mjFlush(t);
      if (err) { try { ws.send(JSON.stringify({ t: "tblerr", id: t.id, text: err })); } catch { /* 對方已斷線 */ } return; }
      if (!changed && !tickCh) return;
    }
    else if (t.game === "maze" && MZ_MSGS.has(a)) { if (a === "mpac") mzSetPac(t, att.id, msg.v); else mzOver(t, att.id, msg); }   // 豆豆迷宮：桌主指定豆豆／豆豆那台回報結束
    else if (t.game === "bigtwo" && BT_MSGS.has(a)) { if (!(a === "bplay" ? btPlay(t, att.id, msg.cs, now) : btPass(t, att.id, now))) return; }   // 大老二：出牌 {cs: [牌]}／pass
    else if (t.game === "purify" && PG_MSGS.has(a)) { if (!pgAct(t, att.id, msg, now)) return; }   // 淨土守護戰：移動／清潔／給牌／取素材／合成／道具／丟牌／結束行動
    else if (t.game === "kingdom" && KG_MSGS.has(a)) { if (!kgAct(t, att.id, msg, now)) return; }   // 列島建國：拿資源／保留／建造／交易／封鎖／跳過
    else if (t.game === "intel" && IT_MSGS.has(a)) itMsg(t, att.id, msg, now);   // 秘藥情報戰：投遞／收下／轉手／行動牌／逾時
    else if (a === "ready") tblReady(t, att.id, msg.v);
    else if (a === "sit") { tblSit(t, att.id); if (t.game === "mary" || t.game === "pusher" || t.game === "slots" || t.game === "fishslots" || t.game === "sethslots" || t.game === "journeyslots") await this.maInitChips(t, att.id, msg.chips); else if (CASINO_GAMES.has(t.game)) await this.bjAfterSeat(t, att.id, msg.chips); else if (t.game === "mahjong") { await this.maInitChips(t, att.id, msg.chips); mjAttachLook(t, att.id, att, msg.look); mjEnsureOpts(t).host = mjHostIdx(t); } if (SINGLE_AUTO_GAMES.has(t.game)) this.singleAutoStart(t, att.id); }   // 單人機台入座就開局   // 小瑪莉／麻將：觀戰轉入座也要補上籌碼
    else if (a === "stand") tblStand(t, att.id);
    else if (a === "draw") { if (t.game === "uno") unDraw(t, att.id, now); else omDraw(t, att.id, msg.idx); }   // UNO：抽牌；抽鬼牌：抽對方的牌
    else if (a === "shuffle") omShuffle(t, att.id);
    else if (a === "move") gmMove(t, att.id, msg.x, msg.y);
    else if (a === "play") unPlay(t, att.id, msg.idx, msg.color, now, msg.uno === true);   // UNO：出牌（idx、變色牌帶 color）
    else if (a === "pass") unPass(t, att.id, now);
    else if (a === "uno") unSay(t, att.id);
    else if (a === "catch") unCatch(t, att.id);
    else if (a === "timeout") { if (t.game === "purify") pgTimeout(t, now); else if (t.game === "bigtwo") btTimeout(t, now); else if (t.game === "kingdom") kgTimeout(t, now); else if (t.game === "blokus") bkTimeout(t, now); else if (t.game === "trigon") tgTimeout(t, now); else if (t.game === "planet") plTimeout(t, now); else unTimeout(t, now); }   // UNO／Blokus：回合限時到了（伺服器核對時鐘）
    else if (a === "place") { if (t.game === "trigon") tgPlace(t, att.id, msg.p, msg.c, now); else bkPlace(t, att.id, msg.p, msg.c, now); }   // Blokus：放方塊 {p 第幾塊, c 佔用的格子座標}
    else if (a === "mode") unSetMode(t, att.id, msg.v);   // UNO：桌主在開局前選玩法（classic／wild）
    else if (a === "hit") dgHit(t, att.id, now);   // 躲彈幕：我被打到（客戶端自判，伺服器管命數與無敵時間）
    else if (a === "kill") mgKill(t, att.id, msg.i, msg.p, now);   // 見習驅魔師：我消除了幽靈 i（符號辨識在客戶端，伺服器驗時間與先到先得）
    else if (a === "boss") mgBossHit(t, att.id, msg.k, now);   // 見習驅魔師：我畫對了 Boss 的第 k 個符號
    else if (a === "mdiff") mgSetDiff(t, att.id, msg.v);   // 見習驅魔師：桌主選難度
    else if (a === "sync") { if (!mgChanged && t.phase === "playing") return; }   // 見習驅魔師：客戶端每秒一次，讓伺服器結算沒被消除的幽靈；沒有變化就不存檔、不通知畫面
    else if (a === "pick") dgPick(t, att.id, msg.n, now, msg.x, msg.y);   // 躲彈幕：我吃到道具 n（客戶端自判，伺服器驗時間／距離／先到先得並結算）
    else if (a === "finish") { dgCheckEnd(t, now + 300); tyCheckEnd(t, now + 300); }   // 躲彈幕／英文打字競賽：客戶端看時間到了請求結算（伺服器核對時鐘，沒到時間不理）
    else return;
    if (!wasPlaying && t.phase === "playing") this.logTableStart(t);
    else if (CAB_GAMES[t.game] && t.seats.filter(s => arPlaying(t, s)).length > cabPlayBefore) this.logTableStart(t, { action: a });
    if (CASINO_GAMES.has(t.game) && stageBefore !== "result" && t.g && t.g.stage === "result") this.logCasinoSettle(t);
    this.logTableSettle(t, resBefore);
    await this.saveTable(t);
    this.tableNotify(t);
    await this.tableBroadcastInfo(terr);
    await this.tableXp(t, resBefore);
    await this.tableStats(t, resBefore);
    await this.tableBoard(t, resBefore);
  }

  // 簡易限流：超過就丟棄，不回應
  overRate(ws) {
    const sec = Math.floor(Date.now() / 1000);
    let r = this.rate.get(ws);
    if (!r || r.sec !== sec) r = { sec, n: 0 };
    r.n++;
    this.rate.set(ws, r);
    return r.n > RATE_MAX;
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > MAX_MSG) return;
    if (this.overRate(ws)) return;
    let msg;
    try { msg = JSON.parse(message); } catch { return; }
    if (!msg || typeof msg !== "object") return;
    const att = ws.deserializeAttachment() || {};
    try {
      await this.handleWsMessage(ws, att, msg);
    } catch (e) {
      this.log("err", "ws_message_error", { cid: att.id, ...attActor(att), msgType: msg.t || null, err: String(e) });
    }
  }

  async handleWsMessage(ws, att, msg) {
    if (msg.t === "hello") {
      // 帶簽章憑證表明身分；驗證失敗就維持訪客
      const user = await verifySession(this.env, msg.s);
      // 驗證期間（await）其他訊息（state／enter）可能已改過 attachment：要重讀再合併，
      // 否則用開頭讀到的舊 att 寫回會蓋掉剛設好的 terrain／state（玩家就會卡在「沒進任何地形」）
      let cur = ws.deserializeAttachment() || {};
      cur.user = user;
      cur.admin = !!user && isAdminId(this.env, user.id);
      let xpKnown = false;
      if (user) {   // 登入者：把伺服器存檔的 XP 讀回來（之後 state.lvl 與記帳都靠它）
        const r = await this.registryCall("/profile", { uid: user.id });
        cur = ws.deserializeAttachment() || {};   // 重讀：等 Registry 的期間可能有 state／enter 進來改過 attachment（不能用 await 前的舊值蓋掉）
        cur.user = user;
        cur.admin = !!user && isAdminId(this.env, user.id);
        if (r && typeof r.xp === "number") {
          cur.xp = Math.max(0, Math.min(XP_MAX, Math.floor(r.xp)));
          cur.xpKnown = xpKnown = !!r.has;
          if (cur.state) cur.state.lvl = xpInfo(cur.xp).lv;
          if (typeof r.chips === "number") try { ws.send(JSON.stringify({ t: "chips", chips: r.chips, k: "init" })); } catch { /* 對方已斷線 */ }   // 籌碼餘額（老玩家第一次會在 Registry 按現有 XP 一次性補發）
        }
      }
      if (user) {   // 暱稱：存在 Registry，登入時讀回來（顯示名稱＝暱稱，沒設就是 Discord 名稱）
        const nr = await this.registryCall("/nick", { uid: user.id });
        cur = ws.deserializeAttachment() || {}; cur.user = user; cur.admin = !!user && isAdminId(this.env, user.id);
        cur.nick = nr ? nickClean(nr.nick) : "";
      }
      if (user && cur.state) cur.state = { ...cur.state, name: cur.nick || String(user.name).slice(0, NAME_MAX), uid: user.id };
      ws.serializeAttachment(cur);
      if (user) {   // 酒吧委託通知：收件匣有東西就提示一次（到櫃檯看、已讀）
        const ir = await this.registryCall("/inbox", { uid: user.id });
        if (ir && (ir.items || []).length) try { ws.send(JSON.stringify({ t: "ob", inboxN: ir.items.length, note: `你有 ${ir.items.length} 則酒吧委託通知，到冒險者酒吧櫃檯查看` })); } catch { /* 對方已斷線 */ }
      }
      this.log("conn", "hello", { cid: cur.id, ...attActor(cur), auth: !!user, admin: cur.admin });
      // me 的 uid／xpKnown：客戶端據此決定 XP 記帳走伺服器（xpKnown=false 時要把本機存檔一次性上繳）
      ws.send(JSON.stringify({ t: "me", admin: cur.admin, auth: !!user, uid: user ? user.id : null, xpKnown }));
      if (user) try { ws.send(JSON.stringify({ t: "nick", nick: cur.nick || "" })); } catch { /* 對方已斷線 */ }   // 我的暱稱（客戶端據此顯示自己的名字與設定面板）
      if (user) {   // 登入的人：送他存在伺服器的魚類圖鑑與 XP（XP 只在「伺服器有紀錄」時會收到 init；沒有就等 xpsync 上繳）
        const r = await this.registryCall("/dex", { uid: user.id });
        if (r) try { ws.send(JSON.stringify({ t: "dex", dex: r.dex || {} })); } catch { /* 對方已斷線 */ }
        if (cur.xpKnown) try { ws.send(JSON.stringify({ t: "xp", xp: cur.xp, d: 0, k: "init" })); } catch { /* 對方已斷線 */ }
        const cr = await this.registryCall("/craft", { uid: user.id, add: {} });   // 合成解鎖紀錄（素材圖鑑／配方筆記）
        if (cr) try { ws.send(JSON.stringify({ t: "craftdb", craft: cr.craft || {} })); } catch { /* 對方已斷線 */ }
        const kr = await this.registryCall("/kills", { uid: user.id, add: [] });   // 擊倒島主紀錄
        if (kr) try { ws.send(JSON.stringify({ t: "kills", kills: kr.kills || {} })); } catch { /* 對方已斷線 */ }
        const gr = await this.registryCall("/gstats", { uid: user.id });   // 遊戲戰績（稱號用）
        if (gr) try { ws.send(JSON.stringify({ t: "gstats", gstats: gr.gstats || {} })); } catch { /* 對方已斷線 */ }
      }
    } else if (msg.t === "state") {
      const prevState = att.state;
      const s = sanitizeState(msg.s && typeof msg.s === "object" ? msg.s : {}, prevState);
      // 已驗證身分的人，名字與 uid 以伺服器為準（不能冒名）；等級以伺服器存檔為準（訪客照客戶端報的，只影響名牌）
      if (att.user) {
        s.name = att.nick || String(att.user.name).slice(0, NAME_MAX);
        s.uid = att.user.id;
        if (att.xpKnown && typeof att.xp === "number") s.lvl = xpInfo(att.xp).lv;
      }
      // 倒地扣 XP（2026-11-07）：死因都是客戶端自判（state.dead），伺服器只看「本連線首次 dead」抽 10%
      const wasDead = !!(prevState && prevState.dead);
      att.state = s;
      ws.serializeAttachment(att);
      if (prevState) {
        const ch = outfitChanges(prevState, s);
        if (ch) this.log("island", "outfit", { cid: att.id, ...attActor(att), terrain: att.terrain || null, changes: ch });
      }
      if (att.terrain && !this.phIsGhost(att.id)) this.broadcast({ t: "p", id: att.id, s }, ws, att.terrain);   // 躲貓貓：已出局的人留在競技場觀戰，位置不轉送
      if (this.ph.phase === "play") this.phOnState(att.id, s);   // 躲貓貓：躲藏者移動時對搜尋者發波紋
      if (att.user && att.xpKnown && !wasDead && s.dead) {   // 0→1 的那一格才判
        const loss = xpDeathLoss(att.xp ?? 0);
        if (loss > 0 && Math.random() < .1) await this.grantXp(ws, -loss, "death");
      }
      if (!wasDead && s.dead && att.terrain) {   // 島主／魚人擊倒玩家的等級記帳（creditMobKill）；同一條連線最短間隔 DEATH_CREDIT_MIN_MS
        const nowD = Date.now();
        if (nowD - (this.lastDeathCredit.get(ws) || 0) >= DEATH_CREDIT_MIN_MS) {
          this.lastDeathCredit.set(ws, nowD);
          await this.creditMobKill(att);
        }
      }
    } else if (msg.t === "ph") {   // 躲貓貓 {a: info|join|leave|start|swing}（見 phMsg）
      await this.phMsg(ws, att, msg);
    } else if (msg.t === "bty") {   // 冒險者酒吧的怪物委託（見 bountyCur）
      await this.bountyMsg(ws, att, msg);
    } else if (msg.t === "buy") {   // 酒吧餐飲 {id}：登入者、在酒吧裡、價目表上的 id；原子扣款成功才回 {t:"buy", id, ok:true}（客戶端收到才給效果）；每連線 OB_CD_MS 夾頻
      const price = BAR_MENU[msg.id], now = Date.now();
      if (att.user && att.terrain === "bar" && price && now - (this.lastOb.get(ws) || 0) >= OB_CD_MS) {
        this.lastOb.set(ws, now);
        const ok = await this.obChips(ws, att.user.id, -price, "bar_food", { id: msg.id });
        try { ws.send(JSON.stringify({ t: "buy", id: msg.id, ok })); } catch { /* 對方已斷線 */ }
      }
    } else if (msg.t === "ob") {   // 冒險者酒吧的島主討伐委託（見 obMsg）
      await this.obMsg(ws, att, msg);
    } else if (msg.t === "bk") {   // 擊倒委託怪的回報 {m: 怪 id}：只認已承接、還沒領的本週委託；每條連線 BTY_KILL_CD_MS 最多一次
      const now = Date.now();
      if (att.user && typeof msg.m === "string") {
        const b = await this.state.storage.get("bty:cur");
        if (b && b.wk === Math.floor(now / BTY_WEEK_MS) && b.mob === msg.m && now - (this.lastBk.get(ws) || 0) >= BTY_KILL_CD_MS) {   // 冷卻只在「是委託怪」時計（客戶端不知道委託時會把每隻擊倒都報上來）
          this.lastBk.set(ws, now);
          const pk = "btyp:" + att.user.id, p = await this.state.storage.get(pk);
          if (p && p.wk === b.wk && !p.paid && p.k < b.n) {
            await this.state.storage.put(pk, { ...p, k: p.k + 1 });
            try { ws.send(JSON.stringify({ t: "bty", b: { id: b.id, mob: b.mob, name: b.name, n: b.n, xp1: b.xp1, end: b.end }, mine: { k: p.k + 1, paid: false }, login: true, kill: 1 })); } catch { /* 對方已斷線 */ }
          }
        }
      }
    } else if (msg.t === "nick") {   // 改暱稱 {v}（空字串＝恢復 Discord 名稱）：只有登入者；存 Registry，之後的 state 帶新名字給大家；兩次最短間隔 NICK_CD_MS
      if (!att.user || Date.now() - (att.nickAt || 0) < NICK_CD_MS) return;
      att.nickAt = Date.now(); ws.serializeAttachment({ ...(ws.deserializeAttachment() || {}), nickAt: att.nickAt });
      const r = await this.registryCall("/nick", { uid: att.user.id, set: nickClean(msg.v) });
      if (!r) return;
      const cur = ws.deserializeAttachment() || {}, nick = nickClean(r.nick), name = nick || String(att.user.name).slice(0, NAME_MAX);
      cur.nick = nick;
      if (cur.state) cur.state = { ...cur.state, name };
      ws.serializeAttachment(cur);
      this.log("conn", "nick", { cid: att.id, uid: att.user.id, name, nick });
      try { ws.send(JSON.stringify({ t: "nick", nick })); } catch { /* 對方已斷線 */ }
      await this.boardRename(att.user.id, name);
    } else if (msg.t === "xpsync") {   // 舊存檔一次性上繳（2026-11-07 使用者定 (a)）：伺服器沒有紀錄才收，有就回現值（冪等）
      const user = att.user;
      if (user) {
        const v = Math.max(0, Math.min(XP_MAX, Math.floor(Number(msg.v) || 0)));
        const r = await this.registryCall("/deposit", { uid: user.id, v });
        if (r && typeof r.xp === "number") {
          const cur = ws.deserializeAttachment() || {};
          cur.xp = r.xp;
          cur.xpKnown = true;
          if (cur.state) cur.state.lvl = xpInfo(r.xp).lv;
          ws.serializeAttachment(cur);
          if (r.created && r.chips > 0) this.logChips(attActor(cur), 0, r.chips, r.chips, "xp_deposit");
          try { ws.send(JSON.stringify({ t: "xp", xp: r.xp, d: 0, k: "init" })); } catch { /* 對方已斷線 */ }
          if (typeof r.chips === "number") try { ws.send(JSON.stringify({ t: "chips", chips: r.chips, k: "init" })); } catch { /* 對方已斷線 */ }   // 上繳建立的紀錄：籌碼也一次性補發
        }
      }
    } else if (msg.t === "tbl") {   // 和平島遊戲桌（join／leave／ready／sit／draw）；牌局邏輯全在伺服器
      await this.tableMsg(ws, att, msg);
    } else if (msg.t === "craft") {   // 合成解鎖一筆（素材／家具／配方；客戶端自判，伺服器只存，不驗證 id 是否存在；訪客略過）
      if (att.user && CRAFT_KINDS.includes(msg.k) && ID_RE.test(String(msg.id))) {
        await this.registryCall("/craft", { uid: att.user.id, add: { [msg.k]: [String(msg.id)] } });
        this.log("island", "craft", { cid: att.id, ...attActor(att), kind: msg.k, id: String(msg.id) });
      }
    } else if (msg.t === "craftsync") {   // 補傳本機有、伺服器沒有的解鎖（訪客時期的進度併進帳號）；回整份 craftdb
      if (att.user) {
        const add = {};
        for (const k of CRAFT_KINDS) add[k] = (Array.isArray(msg[k]) ? msg[k] : []).slice(0, CRAFT_SYNC_MAX).map(String).filter(id => ID_RE.test(id));
        const r = await this.registryCall("/craft", { uid: att.user.id, add });
        if (r) try { ws.send(JSON.stringify({ t: "craftdb", craft: r.craft || {} })); } catch { /* 對方已斷線 */ }
      }
    } else if (msg.t === "xpe") {   // 擊倒非主動怪的 XP 事件（伺服器無法驗證：信任事件＋夾頻；2026-11-07 使用者同意）
      if (att.user && att.terrain && (msg.k === "mob" || msg.k === "petkill")) {
        const now = Date.now();
        if (now - (this.lastXpMob.get(ws) || 0) >= XP_MOB_CD_MS) {
          this.lastXpMob.set(ws, now);
          if (msg.k === "mob") {
            // 數量照客戶端帶的（會反擊的野怪＝島主經驗 1/10，2026-11-09 使用者同意延伸）；夾 1～XP_XPE_MAX，防亂報
            const n = Math.min(XP_XPE_MAX, Math.max(1, Math.floor(Number(msg.n) || 1)));
            this.log("island", "mob_kill", { cid: att.id, ...attActor(att), terrain: att.terrain, xp: n });
            await this.grantXp(ws, n, "mob");
          } else {   // 和平島殺寵懲罰（2026-11-13 使用者定）：扣「掉一等」＝這級累積＋前一級需求，Lv1 扣到 0。限定和平島；扣量照 Registry 現值自己算，不信任客戶端帶的數字
            if (att.terrain === "peace") {
              const pr = await this.registryCall("/profile", { uid: att.user.id });
              if (pr && typeof pr.xp === "number") {
                const i = xpInfo(pr.xp);
                const loss = i.lv > 1 ? i.cur + XP_NEED(i.lv - 1) : i.cur;
                this.log("island", "pet_kill", { cid: att.id, ...attActor(att), terrain: att.terrain, loss });
                if (loss > 0) await this.grantXp(ws, -loss, "petkill");
              }
            }
          }
        }
      }
    } else if (msg.t === "enter" || msg.t === "terrain") {
      // "terrain" 是舊客戶端的訊息名，當作 enter 處理
      await this.enter(ws, att, String(msg.v));
    } else if (msg.t === "hit") {
      await this.hitDeco(ws, att, msg);
    } else if (msg.t === "dragonMap") {   // 陸地位圖（島主路徑＋擺設的水邊驗證；各客戶端島形相同，誰上傳都一樣；後上傳的覆蓋也無妨）。上傳者所在地形決定是哪座島的
      const t = att.terrain;
      if (t) {
        const land = dragonLand(msg.v);
        if (land) {
          this.dragonMaps.set(t, land);
          this.dragonMapLoaded.add(t);
          // 一定要存：DO 休眠會清空記憶體，沒存的話之後打島主不會反擊、擺設也驗不到水邊。
          // 但各客戶端島形相同，絕大多數上傳都是重複的：和已存的內容一樣就不寫（休眠醒來第一次比對要讀一次 storage）
          if (!this.dragonMapRaw.has(t)) this.dragonMapRaw.set(t, await this.state.storage.get("dragonMap:" + t));
          if (this.dragonMapRaw.get(t) !== msg.v) {
            await this.state.storage.put("dragonMap:" + t, msg.v);
            this.dragonMapRaw.set(t, msg.v);
          }
        }
      }
    } else if (msg.t === "dragonSnap") {   // 客戶端凍結恢復：回一份島主即時快照（只給這條連線，走 dragon 事件的 state）
      if (att.terrain && OWNER_TERRAINS[att.terrain]) {
        await this.getDragon(att.terrain);
        ws.send(JSON.stringify({ t: "dragon", ev: "state", terrain: att.terrain, ...this.dragonSnapshot(att.terrain) }));
      }
    } else if (msg.t === "dragonHit") {
      await this.dragonHit(ws, att, msg);
    } else if (msg.t === "lurkerHit") {   // 打釣上來的敵對怪物
      await this.lurkerHit(ws, att, msg);
    } else if (msg.t === "provoke") {   // 挑釁（坦職限定，client 的 R 鍵）：把島主的仇恨拉到自己身上
      await this.provoke(ws, att);
    } else if (msg.t === "debuff") {    // 破綻（近戰輸出）／降傷（遠程輸出）：client 的 R 鍵
      await this.debuff(ws, att, msg);
    } else if (msg.t === "commit" || msg.t === "place" || msg.t === "remove" || msg.t === "clear") {
      // 舊客戶端的單一操作（place/remove/clear）也走同一套驗證與權限
      if (att.terrain) await this.commitFurn(ws, att, msg.t === "commit" ? msg.ops : [msg]);
    } else if (msg.t === "sign") {
      if (att.terrain) await this.editSign(ws, att, msg);
    } else if (msg.t === "furnopen") {
      if (att.terrain) await this.openFurn(ws, att, msg);
    } else if (msg.t === "event") {
      if (att.terrain) this.broadcast({ t: "event", id: att.id, kind: msg.kind }, ws, att.terrain);
    } else if (msg.t === "fish_hook") {   // 釣魚：拋竿，伺服器先抽好這一竿的魚、回稀有度（drop＝丟掉）
      if (att.terrain) await this.fishHook(ws, att, msg);
    } else if (msg.t === "fish") {   // 釣魚：拉竿成功，把魚給他
      if (att.terrain) await this.fishCatch(ws, att);
    }
  }

  // 打可破壞物件：血量由伺服器扣，改完廣播給同地形的所有人（含打的人）
  // 物件編號（i）是客戶端依地形種子確定性產生的順序；伺服器不重建世界，只驗證格式、距離與目標種類
  async hitDeco(ws, att, msg) {
    const terrain = att.terrain, cell = msg.cell, i = msg.i;
    if (!terrain || !att.state) return;
    if (!Number.isInteger(i) || i < 0 || i >= 5000) return;
    if (!Array.isArray(cell) || cell.length !== 2 || !cell.every(Number.isInteger) || cell[0] < 0 || cell[1] < 0 || cell[0] >= COLS || cell[1] >= ROWS) return;
    const now = Date.now();
    if (now - (this.lastHit.get(ws) || 0) < HIT_CD_MS) return;
    const tgt = (await this.getTargets())[String(msg.sprite)];
    if (!tgt) return;
    const dx = cell[0] * CELL + CELL / 2 - att.state.x, dy = (cell[1] + .5) * CELL - att.state.y;
    if (!(Math.hypot(dx, dy) <= HIT_RANGE)) return;     // 也擋掉 NaN／缺座標
    this.lastHit.set(ws, now);

    await this.getFurnDefs();
    const map = await this.pruneDecos(terrain, await this.getDecos(terrain));
    const e = map[i] || { hp: tgt.hp, cell };
    if (e.hp <= 0) return;                               // 已經壞了
    e.hp -= 1; e.cell = cell;
    const ttl = (tgt.respawn || 60) * 1000;
    if (e.hp <= 0) e.until = now + ttl;
    map[i] = e;
    await this.state.storage.put("deco:" + terrain, map);
    this.broadcast({ t: "deco", i, hp: e.hp, ttl: e.hp <= 0 ? ttl : 0, by: att.id }, null, terrain);
    if (e.hp <= 0) {
      this.log("island", "deco_break", { cid: att.id, ...attActor(att), terrain, idx: i, sprite: String(msg.sprite), cell });
      await this.grantXp(ws, 1, "mine");   // 採集打壞 +1 XP（只有打壞的這條連線；2026-11-07）
    }
  }

  // ---- 島主（伺服器端同步）----
  async getDragon(terrain) {
    if (!this.dragonLoaded.has(terrain)) {
      this.dragonLoaded.add(terrain);
      let d = await this.state.storage.get("dragon:" + terrain);
      if (d === undefined && terrain === "grass") {   // 舊版存在沒有地形後綴的 key：搬一份到新 key（之後都讀新 key）
        d = await this.state.storage.get("dragon");
        if (d) await this.state.storage.put("dragon:" + terrain, d);
      }
      this.dragons.set(terrain, d || null);
      if (d && d.st === "dead") await this.scheduleDragonRespawn(terrain);   // 休眠醒來仍在死，把鬧鐘補回來
    }
    let d = this.dragons.get(terrain);
    if (!d) {
      d = { hp: D_HP, st: "idle", pos: [...D_CENTER], aimTms: 0, deadAt: 0, wander: null, cooldownUntil: 0, sayUntil: 0, regenT: 0, aggro: null, lastHitAt: 0, xp: 0 };
      this.dragons.set(terrain, d);
    }
    if (d.xp === undefined) d.xp = 0;   // 第 3 步前的舊存檔沒有等級 XP 欄位
    if (d.wander === undefined) d.wander = null;   // 舊存檔沒有這個欄位
    if (d.cooldownUntil === undefined) d.cooldownUntil = 0;
    if (d.sayUntil === undefined) d.sayUntil = 0;
    if (d.regenT === undefined) d.regenT = Date.now();   // 舊存檔從現在起算（不憑空補血）
    if (d.aggro === undefined) d.aggro = null;
    if (d.lastHitAt === undefined) d.lastHitAt = 0;
    if (d.quote === undefined) d.quote = null;
    return d;
  }
  saveDragon(terrain) {
    this.dragonDirty.delete(terrain);
    this.dragonSavedAt.set(terrain, Date.now());
    return this.state.storage.put("dragon:" + terrain, this.dragons.get(terrain));
  }
  // 熱路徑（每次被打、爪擊、追腿、回血都會呼叫）：D_SAVE_MS 內只標 dirty，不重複寫 storage。
  // 關鍵轉換（死亡、重生、開招、仇恨開始／結束）仍用 saveDragon 立即寫；dirty 的由 flushDragons 補寫
  saveDragonLazy(terrain) {
    if (Date.now() - (this.dragonSavedAt.get(terrain) || 0) >= D_SAVE_MS) return this.saveDragon(terrain);
    this.dragonDirty.add(terrain);
    return Promise.resolve();
  }
  // 把 dirty 且已超過節流間隔的寫掉（force＝全部寫）；回傳還沒到期的 dirty 最早要補寫的時間（沒有則 null），讓鬧鐘排得進去
  async flushDragons(force = false) {
    let wake = null;
    for (const terrain of [...this.dragonDirty]) {
      const due = (this.dragonSavedAt.get(terrain) || 0) + D_SAVE_MS;
      if (force || due <= Date.now()) await this.saveDragon(terrain);
      else if (wake === null || due < wake) wake = due;
    }
    return wake;
  }
  // 唯一設定鬧鐘的地方：已經有更早（或同時）的鬧鐘就不重複寫；醒來時會重算，所以不會漏
  async setOwnerAlarm(at) {
    const now = Date.now();
    at = Math.max(now + 60, at);
    if (this.alarmAt && this.alarmAt > now && this.alarmAt <= at) return;
    this.alarmAt = at;
    await this.state.storage.setAlarm(at);
  }
  // ---- 島主仇恨（反擊冷卻期間的追殺行為；client 的演出在 ownerAggro 系列）----
  // D_DROPOUT（30 秒）內在該地形打過島主、還在線上沒死的連線名單（仇恨換人從這裡隨機挑）
  aggroCandidates(now, terrain, win = D_DROPOUT, hits = this.dragonHits) {   // hits＝攻擊紀錄（島主用 dragonHits，釣上來的怪物用 lurkHits）
    const out = [];
    for (const [ws, h] of hits) {
      if (h.terrain !== terrain || now - h.t > win) continue;
      const att = ws.deserializeAttachment?.() || {};
      if (att.terrain === terrain && att.state && !att.state.dead) out.push(att);
    }
    return out;
  }
  // 依連線編號找仇恨目標（斷線／離開該地形／死了就找不到）
  aggroTarget(id, terrain) {
    for (const ws of this.state.getWebSockets()) {
      const att = ws.deserializeAttachment() || {};
      if (att.id === id && att.terrain === terrain && att.state && !att.state.dead) return att;
    }
    return null;
  }
  // 依連線編號找回 WebSocket（aggroCandidates 回的是 attachment，獎勵記帳與送訊息需要 socket 本體）
  socketById(id, terrain) {
    for (const ws of this.state.getWebSockets()) {
      const att = ws.deserializeAttachment() || {};
      if (att.id === id && att.terrain === terrain && att.state) return ws;
    }
    return null;
  }
  // 開始/切換追殺目標：廣播 aggro 事件（id＝被鎖定的連線編號，客戶端用來鎖定自己）；存檔由呼叫端負責
  startAggro(now, att, terrain) {
    const d = this.dragons.get(terrain);
    d.aggro = { id: att.id, rotateAt: now + D_AGGRO_MS, clawAt: now + D_CLAW_MS };
    d.wander = null;
    this.broadcast({ t: "dragon", ev: "aggro", id: att.id, name: (att.state && att.state.name) || "玩家" }, null, terrain);
  }
  dropAggro(terrain, chill = true) {
    this.dragons.get(terrain).aggro = null;
    if (chill) this.broadcast({ t: "dragon", ev: "chill" }, null, terrain);
  }
  // 回血：每秒回 D_REGEN 點（用牆鐘 lazy 計算，不需要計時器；滿血或死亡時把錨點重置為現在，扣血後才重新開始累積）
  regenDragon(terrain, now) {
    const d = this.dragons.get(terrain);
    const mx = dragonMaxHp(d);
    if (d.st === "dead" || d.hp >= mx) { d.regenT = now; return; }
    const n = Math.floor((now - d.regenT) / 1000);
    if (n > 0) {
      d.hp = Math.min(mx, d.hp + n * D_REGEN);
      d.regenT = d.hp >= mx ? now : d.regenT + n * 1000;
    }
  }
  // 島形位圖：玩家上傳後存 storage（懒載入）。各客戶端的島相同，誰上傳都一樣。所有地形都有（島主＋擺設的水邊驗證）
  async getDragonMap(terrain) {
    if (!this.dragonMapLoaded.has(terrain)) {
      this.dragonMapLoaded.add(terrain);
      let v = await this.state.storage.get("dragonMap:" + terrain);
      if (!this.dragonMapRaw.has(terrain)) this.dragonMapRaw.set(terrain, v);   // 順便記下 storage 現值（上傳時比對用）
      if (v === undefined && terrain === "grass") v = await this.state.storage.get("dragonMap");   // 舊版 key
      this.dragonMaps.set(terrain, typeof v === "string" ? dragonLand(v) : null);
    }
    return this.dragonMaps.get(terrain) || null;
  }
  // 由 aimTms 推導現在的階段（閒置/說台詞/開眼/瞬移鎖定/龍衝/停留），不需要每幀醒著跑
  dragonPhase(terrain, now) {
    const d = this.dragons.get(terrain);
    if (d.st === "dead") return ["dead", d.pos, 0];
    if (!d.aimTms) {
      if (d.sayUntil && now < d.sayUntil) return ["say", d.pos, d.sayUntil - now];   // 說台詞中：原地不動
      if (d.quote) return ["quote", d.pos, 0];   // 台詞招式放招中：原地不動
      if (!d.wander) return ["idle", d.pos, 0];
      const t = Math.min(1, Math.max(0, (now - d.wander.t0) / d.wander.tms));
      return ["idle", [d.wander.fx + (d.wander.tx - d.wander.fx) * t, d.wander.fy + (d.wander.ty - d.wander.fy) * t], 0];
    }
    const style = OWNER_TERRAINS[terrain];
    if (style === "gaze" || style === "beam" || style === "command") {   // 原地施放（石化之瞳開眼／波動砲讀條／命令讀條）：不瞬移不移動，放完就地回 idle
      const castMs = style === "gaze" ? D_GAZE_CAST_MS : style === "beam" ? D_BEAM_CAST_MS : D_COMMAND_CAST_MS;
      const dt = now - d.aimTms;
      if (dt < castMs) return ["cast", d.pos, castMs - dt];
      return ["idle", d.pos, 0];
    }
    let dt = now - d.aimTms;
    if (dt < D_CAST_MS) return ["aim", d.warp, D_CAST_MS - dt];
    dt -= D_CAST_MS;
    const dashMs = d.dashLen / D_DASH * 1000;
    if (dt < dashMs) return ["dash", [d.warp[0] + d.unit[0] * (dt / 1000 * D_DASH), d.warp[1] + d.unit[1] * (dt / 1000 * D_DASH)], dashMs - dt];
    dt -= dashMs;
    if (dt < D_REST_MS) return ["rest", d.dest, D_REST_MS - dt];
    return ["idle", d.dest, 0];   // 衝完在對岸就地閒晃（不回中心）
  }
  // idle 開始的時間（沒被觸發過就是 0）；用於 D_RAGE_MS 冷卻
  dragonIdleAt(terrain) {
    const d = this.dragons.get(terrain);
    if (!d.aimTms) return 0;
    const style = OWNER_TERRAINS[terrain];
    if (style === "gaze") return d.aimTms + D_GAZE_CAST_MS;
    if (style === "beam") return d.aimTms + D_BEAM_CAST_MS;
    if (style === "command") return d.aimTms + D_COMMAND_CAST_MS;
    return d.aimTms + D_CAST_MS + d.dashLen / D_DASH * 1000 + D_REST_MS;
  }
  dragonSnapshot(terrain) {
    const now = Date.now();
    this.regenDragon(terrain, now);   // 讀快照前先把該補的血補上（快照帶 hp）
    const [ph, pos, ms] = this.dragonPhase(terrain, now);
    const d = this.dragons.get(terrain);
    const o = { ph, x: pos[0], y: pos[1], hp: d.hp, lvl: dlLv(d.xp), max: dragonMaxHp(d) };
    if (d.aggro) o.aggro = d.aggro.id;   // 仇恨中：附上追殺目標（中途進場的人才知道牠在戰鬥）
    if (ph === "aim") { o.castMs = Math.round(ms); o.tx = d.atk[0]; o.ty = d.atk[1]; o.dx = d.dest[0]; o.dy = d.dest[1]; }
    if (ph === "cast") {
      o.castMs = Math.round(ms);
      if (d.command) o.kind = d.command;   // 命令：行動還是靜止（中途進場的人也要知道）
      else { o.tx = d.atk[0]; o.ty = d.atk[1]; o.bx = d.beam[0]; o.by = d.beam[1]; }   // 石化之瞳：開眼中（直線已鎖定）
    }
    if (ph === "dash") { o.ux = d.unit[0]; o.uy = d.unit[1]; o.dx = d.dest[0]; o.dy = d.dest[1]; }
    if (ph === "rest") o.restMs = Math.round(ms);
    if (ph === "say") o.sayMs = Math.round(ms);   // 說台詞中：附上剩餘時間
    if (d.quote) o.line = d.quote.line;           // 台詞招式中：哪一句（中途進場的人也看到同一句）
    if (now < (d.vulnUntil || 0)) o.vulnMs = d.vulnUntil - now;   // 破綻／降傷剩餘時間
    if (now < (d.weakUntil || 0)) o.weakMs = d.weakUntil - now;
    if (ph === "idle" && d.wander) {   // 散步中：附上路點與已走時間，客戶端接著插值
      const w = d.wander;
      o.wleg = { fx: w.fx, fy: w.fy, tx: w.tx, ty: w.ty, tms: w.tms, el: Math.max(0, Math.min(w.tms, now - w.t0)) };
    }
    return o;
  }
  // 職業技能的命中（msg.sk）：回 {dmg, range}；不是技能＝null；是技能但不合法（職業不對、冷卻中）＝false（整擊忽略）
  skillHit(ws, att, msg, kind, now) {
    if (!msg.sk) return null;
    const sk = SKILL_HITS[msg.sk];
    if (!sk || att.state.job !== sk.job || att.state.dead) return false;
    const book = this.skillHits.get(ws) || {}, key = msg.sk + ":" + kind;
    if (now - (book[key] || 0) < sk.cdMs) return false;
    book[key] = now; this.skillHits.set(ws, book);
    return { dmg: Math.max(1, Math.round(sk.dmg * skillLvMul(this.playerLvlOf(att)))), range: sk.range };   // 技能傷害由伺服器算：基礎值 × 攻擊者等級倍率（訪客一律 Lv 1）
  }
  // 打到島主：扣血；若在閒置且冷卻過了 → 開始反擊（樣式照 OWNER_TERRAINS）。攻擊者所在地形決定打的是哪座島的島主
  async dragonHit(ws, att, msg) {
    if (!att.state || !att.terrain) return;
    const terrain = att.terrain;
    if (!OWNER_TERRAINS[terrain]) return;
    const d = await this.getDragon(terrain);
    const now = Date.now();
    if (d.st === "dead") return;
    const sk = this.skillHit(ws, att, msg, "owner", now);
    if (sk === false) return;
    const h = this.dragonHits.get(ws);
    if (!sk && now - (h ? h.t : 0) < D_CD_MS) return;   // 一般攻擊的間隔；職業技能另有自己的冷卻
    this.regenDragon(terrain, now);   // 扣血前先把該補的血補上（之後廣播的 hp 是回血後的值）
    let dmg = sk ? sk.dmg : Math.max(1, Math.min(dlHitMax(this.playerLvlOf(att)), Math.round(Number(msg.dmg) || 1)));   // 夾值隨攻擊者等級放寬（dlHitMax）；等級由伺服器決定（訪客 Lv 1，不信 state.lvl）
    if (now < (d.vulnUntil || 0)) dmg += 1;   // 破綻（近戰輸出的職能技能）：每擊 +1
    const [ph, pos] = this.dragonPhase(terrain, now);
    if (ph === "dash") return;     // 龍衝飛行中打不到（開眼/預警/歇腳與散步時都打得到）
    // 客戶端可能漏接一個路點事件（散步腿落後）：只要它宣稱的島主位置離伺服器的不遠、且玩家貼著宣稱的位置，就接受
    const distSrv = Math.hypot(Number(msg.x) - pos[0], Number(msg.y) - pos[1]);
    const cdx = Number(msg.ddx), cdy = Number(msg.ddy);
    const maxR = sk ? sk.range : msg.staff && RANGED_WEAPONS.includes(att.state.weapon) ? D_STAFF_RANGE : D_RANGE;   // 法杖旗標要配上 state 裡真的拿著法杖／咒杖才算
    let near = distSrv <= maxR;
    if (!near && Number.isFinite(cdx) && Number.isFinite(cdy)) {
      near = Math.hypot(Number(msg.x) - cdx, Number(msg.y) - cdy) <= maxR
          && Math.hypot(cdx - pos[0], cdy - pos[1]) <= D_DRIFT_TOLER;
    }
    if (!near) return;
    if (!sk) this.dragonHits.set(ws, { terrain, t: now });
    else if (!h || h.t < now - D_CD_MS) this.dragonHits.set(ws, { terrain, t: now - D_CD_MS });   // 技能命中也算現役攻擊者（進仇恨換人的候選池），但不佔一般攻擊的間隔
    d.lastHitAt = now;   // 仇恨計時：D_DROPOUT 內沒有人再打牠就脫離追殺
    d.hp -= dmg;
    if (d.hp <= 0) {   // 打倒了：全地形廣播死亡（帶等級，給訪客本機算獎勵用），30 秒後用鬧鐘重生
      const killLv = dlLv(d.xp);   // 獎勵按被擊倒當下的等級；xp 不清零（島主等級存一起、永不重置）
      d.st = "dead"; d.hp = 0; d.pos = [pos[0], pos[1]]; d.aimTms = 0; d.deadAt = now; d.wander = null; d.aggro = null; d.quote = null; d.sayUntil = 0;
      await this.saveDragon(terrain);
      this.log("island", "owner_dead", { cid: att.id, ...attActor(att), terrain, lvl: killLv, style: OWNER_TERRAINS[terrain] });
      this.broadcast({ t: "dragon", ev: "dead", x: pos[0], y: pos[1], lvl: killLv }, null, terrain);
      await this.rewardOwnerKill(terrain, killLv);   // Registry 的 XP 獎勵（30 秒內的參與者）
      await this.obOwnerKilled(terrain, killLv);   // 酒吧島主委託：承接者在參與者裡就記「已擊倒」
      await this.armOwnerAlarm();
      return;
    }
    // 反擊：閒置且冷卻過了才觸發。一被打就先建立仇恨（30 秒從最後一次被打起算）；
    // 反擊照樣先放：說台詞（skills.json 的 say:false 就跳過）→（龍衝＝瞬移島緣／石化之瞳＝原地開眼），放完不用再被打就馬上接著追殺同一個攻擊者
    const map = await this.getDragonMap(terrain);
    if (ph === "idle" && map && now >= (d.cooldownUntil || 0)) {
      const q = await this.pickQuote(terrain);   // 黃金肥龍：80% 台詞招式（說台詞→依序放招）、20% 照樣式（龍衝）
      if (q) {
        d.aggro = { id: att.id, rotateAt: now + D_AGGRO_MS, clawAt: now + D_CLAW_MS };
        this.log("island", "owner_aggro", { cid: att.id, ...attActor(att), terrain, hp: d.hp, lvl: dlLv(d.xp), style: "quote" });
        this.broadcast({ t: "dragon", ev: "aggro", id: att.id, name: (att.state && att.state.name) || "玩家" }, null, terrain);
        this.startQuote(now, terrain, q, pos);
        await this.saveDragon(terrain);
        await this.armOwnerAlarm();
        return;
      }
      const says = await this.ownerSays(terrain);
      d.aggro = { id: att.id, rotateAt: now + D_AGGRO_MS, clawAt: now + D_CLAW_MS };
      d.sayUntil = says ? now + D_SAY_MS : 0;
      d.atk = [Number(msg.x), Number(msg.y)];   // 記住攻擊者位置：龍衝要穿過這裡／石化之瞳要朝這裡射
      d.wander = null;
      d.pos = [pos[0], pos[1]];   // 打斷散步腿：把位置同步到目前插值點（否則之後的追腿會從舊腿起點出發，client 看起來像瞬移）
      await this.saveDragon(terrain);
      this.log("island", "owner_aggro", { cid: att.id, ...attActor(att), terrain, hp: d.hp, lvl: dlLv(d.xp), style: OWNER_TERRAINS[terrain] });
      this.broadcast({ t: "dragon", ev: "aggro", id: att.id, name: (att.state && att.state.name) || "玩家" }, null, terrain);
      if (says) this.broadcast({ t: "dragon", ev: "say", x: pos[0], y: pos[1], ms: D_SAY_MS }, null, terrain);
      else await this.startCycle(now, terrain);   // 不講台詞：直接開始預警（會自己存檔並廣播 aim/gaze）
      await this.armOwnerAlarm();
      return;
    }
    // 反擊冷卻中：把攻擊者納入仇恨（從 D_DROPOUT 內打過牠的人隨機挑一位開始追殺；已有目標時由 tick 負責換人）
    if (!d.aggro && ph === "idle" && now < (d.cooldownUntil || 0) && map) {
      const cands = this.aggroCandidates(now, terrain);
      if (cands.length) this.startAggro(now, cands[Math.floor(Math.random() * cands.length)], terrain);
    }
    await this.saveDragonLazy(terrain);   // 扣血：節流存（多人圍毆每秒會打很多下；漏掉的最多 D_SAVE_MS 內的血量，由 dirty 補寫）
    this.broadcast(dragonHpMsg(d), null, terrain);
    await this.armOwnerAlarm();   // 仇恨開始：快點醒來追殺（下一個醒的時間統一在這裡算）
  }
  // 破綻／降傷（R 鍵，近戰／遠程輸出的職能技能）：所在地形島主 D_DEBUFF_MS 內受到的傷害每擊 +1（伺服器加）／
  // 對所有人造成的傷害 −30%（受害者自判，客戶端看 weakUntil）。伺服器驗證職能、距離、每條連線冷卻；記在島主狀態並廣播、進快照
  async debuff(ws, att, msg) {
    if (!att.state || !att.terrain) return;
    const terrain = att.terrain, st = att.state;
    if (!OWNER_TERRAINS[terrain]) return;
    const kind = msg.kind === "vuln" ? "vuln" : msg.kind === "weak" ? "weak" : null;
    if (!kind || st.dead || roleOf(st) !== (kind === "vuln" ? "melee" : "ranged")) return;
    const d = await this.getDragon(terrain);
    const now = Date.now();
    if (d.st === "dead") return;
    const book = this.debuffs.get(ws) || {};
    if (now - (book[kind] || 0) < D_DEBUFF_CD_MS - 1000) return;
    const [, pos] = this.dragonPhase(terrain, now);
    if (Math.hypot(Number(st.x) - pos[0], Number(st.y) - pos[1]) > D_PROVOKE_RANGE) return;   // 距離同挑釁
    book[kind] = now; this.debuffs.set(ws, book);
    if (kind === "vuln") d.vulnUntil = now + D_DEBUFF_MS; else d.weakUntil = now + D_DEBUFF_MS;
    this.log("island", "owner_debuff", { cid: att.id, ...attActor(att), terrain, kind });
    await this.saveDragonLazy(terrain);
    this.broadcast({ t: "dragon", ev: "debuff", kind, ms: D_DEBUFF_MS, id: att.id, name: st.name || "玩家" }, null, terrain);
  }
  // 挑釁（R 鍵，坦職限定，玩家自選）：把島主的仇恨拉到自己身上。
  // 已有仇恨 → 直接換目標；沒有仇恨且 idle → 照「被打」的同一套反擊流程演出（說台詞→反擊，樣式照 OWNER_TERRAINS）。
  // 伺服器驗證職業（信任 state 的 job 欄位）、距離、每條連線冷卻；不扣血。挑釁者所在地形決定挑釁的是哪座島的島主。
  async provoke(ws, att) {
    if (!att.state || !att.terrain) return;
    const terrain = att.terrain;
    if (!OWNER_TERRAINS[terrain]) return;
    const st = att.state;
    if (roleOf(st) !== "tank" || st.dead) return;   // 坦克職能限定（騎士、戰士）；死了無法挑釁（客戶端會擋 R 鍵，這裡再驗一次）
    const d = await this.getDragon(terrain);
    const now = Date.now();
    if (d.st === "dead") return;
    const pr = this.provokes.get(ws);
    if (now - (pr ? pr.t : 0) < D_PROVOKE_CD_MS) return;   // 冷卻中：忽略（冷卻只在成功出手時計）
    const [ph, pos] = this.dragonPhase(terrain, now);
    if (Math.hypot(Number(st.x) - pos[0], Number(st.y) - pos[1]) > D_PROVOKE_RANGE) return;   // 離島主太遠
    this.provokes.set(ws, { terrain, t: now });
    this.dragonHits.set(ws, { terrain, t: now });   // 挑釁者視同現役攻擊者：進仇恨換人的候選池、並重置脫離計時
    d.lastHitAt = now;
    this.log("island", "owner_provoke", { cid: att.id, ...attActor(att), terrain });
    const name = (st && st.name) || "玩家";
    if (d.aggro) {   // 已在追殺別人（含說台詞中）：仇恨直接轉向挑釁者
      d.aggro = { id: att.id, rotateAt: now + D_AGGRO_MS, clawAt: now + D_CLAW_MS };
      if (d.sayUntil && now < d.sayUntil) d.atk = [Number(st.x), Number(st.y)];   // 還在說台詞：反擊目標改成挑釁者位置
      await this.saveDragon(terrain);
      this.broadcast({ t: "dragon", ev: "aggro", id: att.id, name }, null, terrain);
      await this.armOwnerAlarm();   // 快點醒來，追殺改鎖定挑釁者
      return;
    }
    const map = await this.getDragonMap(terrain);
    if (ph === "idle" && map && now >= (d.cooldownUntil || 0)) {
      // 沒有仇恨且閒置：照被打的反擊流程（台詞招式，或照樣式：要講台詞就先講再反擊）
      d.aggro = { id: att.id, rotateAt: now + D_AGGRO_MS, clawAt: now + D_CLAW_MS };
      d.atk = [Number(st.x), Number(st.y)];
      d.wander = null;
      d.pos = [pos[0], pos[1]];   // 打斷散步腿：位置同步到目前插值點（同 dragonHit 的理由）
      this.broadcast({ t: "dragon", ev: "aggro", id: att.id, name }, null, terrain);
      const q = await this.pickQuote(terrain);
      if (q) this.startQuote(now, terrain, q, pos);
      else if (await this.ownerSays(terrain)) {
        d.sayUntil = now + D_SAY_MS;
        this.broadcast({ t: "dragon", ev: "say", x: pos[0], y: pos[1], ms: D_SAY_MS }, null, terrain);
      } else await this.startCycle(now, terrain);
      await this.saveDragon(terrain);
      await this.armOwnerAlarm();
      return;
    }
    if (ph === "idle" && map) {   // 反擊冷卻中且沒有仇恨：直接進入追殺（同 dragonHit 的冷卻路徑）
      d.pos = [pos[0], pos[1]];
      this.startAggro(now, att, terrain);
      await this.saveDragon(terrain);
      await this.armOwnerAlarm();
    }
  }
  // 仇恨狀態的 tick（鬧鐘）：追殺目標（每腿重新瞄準目標目前位置）、進爪擊範圍就站定每秒一抓、
  // 目標死了或 5 秒到隨機換攻擊者、反擊 CD 一到自動放招、超過 D_DROPOUT 沒人打就脫離仇恨回閒晃。
  // 回傳下一個要醒的時間（ms 時間戳），鬧鐘統一由 alarm() 匯總安排
  async aggroTick(now, terrain) {
    const d = this.dragons.get(terrain);
    const ag = d.aggro;
    await this.syncRegen(terrain, now);   // 帶傷回血同步：追殺途中沒人打牠時血條也要爬升
    const map = await this.getDragonMap(terrain);
    // 太久沒人攻擊／沒有島形：脫離仇恨；鬧鐘照 一般 idle 路徑（aggro 已清）走散步
    if (!map || now - (d.lastHitAt || 0) > D_DROPOUT) {
      this.dropAggro(terrain);
      await this.saveDragon(terrain);
      return now + 100;
    }
    let att = this.aggroTarget(ag.id, terrain);
    if (!att || now >= ag.rotateAt) {   // 目標死了或 5 秒到：隨機換下一個攻擊者（沒有其他人就維持原目標）
      const cands = this.aggroCandidates(now, terrain).filter(v => v.id !== ag.id);
      if (cands.length) {
        att = cands[Math.floor(Math.random() * cands.length)];
        ag.id = att.id; ag.rotateAt = now + D_AGGRO_MS;
        await this.saveDragon(terrain);
        this.broadcast({ t: "dragon", ev: "aggro", id: att.id, name: (att.state && att.state.name) || "玩家" }, null, terrain);
      } else if (!att) {   // 目標死了又沒有其他人可換：脫離仇恨
        this.dropAggro(terrain);
        await this.saveDragon(terrain);
        return now + 100;
      }
    }
    // 反擊冷卻到了：直接對現在的仇恨目標放招（龍衝＝瞬移島緣→預警→衝穿牠；石化之瞳＝原地開眼）；仇恨保持，放完接著追殺
    if (now >= (d.cooldownUntil || 0)) {
      const [, pos2] = this.dragonPhase(terrain, now);
      const q = await this.pickQuote(terrain);
      if (q) {   // 台詞招式：原地說台詞後依序放招（stepQuote 接手），仇恨保持
        this.startQuote(now, terrain, q, pos2);
        await this.saveDragon(terrain);
        return now + 100;
      }
      d.wander = null;
      d.pos = [pos2[0], pos2[1]];   // 打斷追腿：位置同步到目前插值點（同 say 的理由）
      d.atk = [att.state.x, att.state.y];
      const ok = await this.startCycle(now, terrain);
      await this.saveDragon(terrain);
      return ok ? this.dragonIdleAt(terrain) + 100 : now + 100;
    }
    const [ph2, pos] = this.dragonPhase(terrain, now);
    if (ph2 === "say") {   // 還在說台詞：說完（鬧鐘接手反擊）再醒，期間不追不抓
      return (d.sayUntil || now) + 80;
    }
    if (ph2 !== "idle") {   // 預警/龍衝/開眼中：不追不抓、不發 wander（避免 client 的演出被 wander 事件打斷），等循環結束再醒
      return Math.max(now + 60, this.dragonIdleAt(terrain) + 80);
    }
    if (d.aimTms) {   // 反擊循環剛結束（仇恨中沒有人清 aimTms）：清掉讓之後的追腿正常插值
      d.aimTms = 0;
      const st2 = OWNER_TERRAINS[terrain];
      if (st2 !== "gaze" && st2 !== "beam" && st2 !== "command") d.pos = [...d.dest];   // 龍衝落在對岸；石化之瞳／波動砲／命令沒有位移，留在原地
      await this.saveDragon(terrain);
    }
    const dist = Math.hypot(att.state.x - pos[0], att.state.y - pos[1]);
    if (dist <= D_CLAW_RANGE) {   // 進爪擊範圍：站定連抓（每秒一下）；記下位置，快照不會跳回舊點
      d.pos = [pos[0], pos[1]];
      d.wander = null;
      if (now >= ag.clawAt) {
        ag.clawAt = now + D_CLAW_MS;
        await this.saveDragonLazy(terrain);
        this.broadcast({ t: "dragon", ev: "claw", x: pos[0], y: pos[1], tx: att.state.x, ty: att.state.y, lvl: dlLv(d.xp), id: att.id }, null, terrain);
      }
    } else {   // 追殺腿：接着上一腿走完就重新瞄準目標目前位置（ev: wander 重用同一套客户端插值）
      const w = d.wander;
      // 腿走完、或走了 0.6 秒就重新瞄準：緊咬目標現在的位置（否則龍只會抓到幾秒前的舊位置＝抓空氣）
      if (!w || now >= w.t0 + w.tms || now >= w.t0 + 600) {
        let tx = att.state.x, ty = att.state.y;
        // 不走海：龍在陸地時，直線前方連續 3 格是水就截在海邊（0.6 秒後的重新瞄準會繼續沿岸繞）；
        // 龍本來就在水裡（舊狀態卡海）則不截，直線走回陸地
        if (map) {
          const gx0 = Math.floor(pos[0] / CELL), gy0 = Math.floor(pos[1] / CELL);
          const onLand = gx0 >= 0 && gy0 >= 0 && gx0 < COLS && gy0 < ROWS && !!map[gy0 * COLS + gx0];
          const steps = Math.max(1, Math.ceil(Math.hypot(tx - pos[0], ty - pos[1]) / CELL));
          let water = 0;
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const gx = Math.floor((pos[0] + (tx - pos[0]) * t) / CELL), gy = Math.floor((pos[1] + (ty - pos[1]) * t) / CELL);
            if (onLand && (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS || !map[gy * COLS + gx])) {
              if (++water >= 3) {   // 連續 3 格水：截在海邊最後的陸地
                const tt = Math.max(0, (s - water) / steps);
                tx = pos[0] + (tx - pos[0]) * tt;
                ty = pos[1] + (ty - pos[1]) * tt;
                break;
              }
            } else water = 0;
          }
        }
        const tms = Math.max(80, Math.round(Math.hypot(tx - pos[0], ty - pos[1]) / D_CHASE * 1000));
        d.wander = { fx: pos[0], fy: pos[1], tx, ty, tms, t0: now, pause: 0 };
        await this.saveDragonLazy(terrain);
        this.broadcast({ t: "dragon", ev: "wander", fx: pos[0], fy: pos[1], tx, ty, tms }, null, terrain);
      }
    }
    // 下一個醒的時間：腿走完／爪擊／換人／反擊 CD／脫離時限，取最近
    const w = d.wander;
    const ends = [ag.rotateAt, d.cooldownUntil || now, (d.lastHitAt || 0) + D_DROPOUT, ag.clawAt];
    if (w) ends.push(w.t0 + w.tms + 60);
    return Math.max(now + 60, Math.min(...ends) + 25);
  }
  // 回血同步：補血後若 hp 有變化就廣播 hp 事件（lazy 回血只在被打／快照時結算，血條會卡住不動）
  async syncRegen(terrain, now) {
    const d = this.dragons.get(terrain);
    const mx = dragonMaxHp(d);
    if (d.st === "dead" || d.hp >= mx) { this.regenDragon(terrain, now); return false; }
    const before = d.hp;
    this.regenDragon(terrain, now);
    if (d.hp !== before) {
      await this.saveDragonLazy(terrain);
      this.broadcast(dragonHpMsg(d), null, terrain);
      return true;
    }
    return false;
  }
  // 死亡重生：鬧鐘統一由 armOwnerAlarm 依「deadAt + D_RESPAWN_MS」安排（這裡只是觸發重算）
  async scheduleDragonRespawn(terrain) { await this.armOwnerAlarm(); }
  // 該地形上還有沒有人（沒人的話島主停擺省資源，有人進來再恢復散步）
  hasPlayers(terrain) {
    for (const ws of this.state.getWebSockets()) {
      if ((ws.deserializeAttachment() || {}).terrain === terrain) return true;
    }
    return false;
  }
  // idle 時挑一個新路點散步：附近 6～16 格的隨機陸地，直線別太抄水（與 client 的 ownerPickLeg 一致）
  async startWanderLeg(terrain) {
    const d = this.dragons.get(terrain);
    const map = await this.getDragonMap(terrain);
    if (d.st === "dead" || !map) return null;
    const [, pos] = this.dragonPhase(terrain, Date.now());
    let fx = pos[0], fy = pos[1];
    // 卡海自救（舊狀態）：龍在海裡時先拉回最近的陸地，散步才挑得到路點
    const gx0 = Math.floor(fx / CELL), gy0 = Math.floor(fy / CELL);
    if (!(gx0 >= 0 && gy0 >= 0 && gx0 < COLS && gy0 < ROWS && map[gy0 * COLS + gx0])) {
      const land = this.nearestLand(fx, fy, map);
      if (land) { fx = land[0]; fy = land[1]; d.pos = [fx, fy]; }
    }
    for (let tries = 0; tries < 24; tries++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = (6 + Math.random() * 10) * CELL;
      const tx = fx + Math.cos(ang) * dist, ty = fy + Math.sin(ang) * dist;
      const gx = jsRound(tx / CELL - .5), gy = jsRound(ty / CELL - .5);
      if (gx < 1 || gy < 1 || gx >= COLS - 1 || gy >= ROWS - 1) continue;
      if (!map[gy * COLS + gx]) continue;
      const steps = Math.max(1, Math.ceil(dist / CELL));
      let water = 0;
      for (let s = 0; s <= steps; s++) {
        const sx = fx + (tx - fx) * s / steps, sy = fy + (ty - fy) * s / steps;
        if (!map[Math.floor(sy / CELL) * COLS + Math.floor(sx / CELL)]) water++;
      }
      if (water / (steps + 1) > .1) continue;
      d.wander = { fx, fy, tx: gx * CELL + CELL / 2, ty: gy * CELL + CELL / 2,
                   tms: Math.max(1500, Math.round(dist / D_WALK * 1000)), t0: Date.now(),
                   pause: D_WANDER_PAUSE[0] + Math.round(Math.random() * (D_WANDER_PAUSE[1] - D_WANDER_PAUSE[0])) };
      this.broadcast({ t: "dragon", ev: "wander", fx: d.wander.fx, fy: d.wander.fy, tx: d.wander.tx, ty: d.wander.ty, tms: d.wander.tms }, null, terrain);
      return d.wander;
    }
    return null;   // 挑不到合適的路點：原地下次再試
  }
  // 從 (x,y) 找最近的陸地格中心（卡海自救用）；找不到回 null
  nearestLand(x, y, map) {
    const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL);
    if (gx >= 0 && gy >= 0 && gx < COLS && gy < ROWS && map[gy * COLS + gx]) return [gx * CELL + CELL / 2, gy * CELL + CELL / 2];
    for (let r = 1; r <= 44; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;   // 只看外圈
          const nx = gx + dx, ny = gy + dy;
          if (nx >= 0 && ny >= 0 && nx < COLS && ny < ROWS && map[ny * COLS + nx]) {
            return [nx * CELL + CELL / 2, ny * CELL + CELL / 2];
          }
        }
      }
    }
    return null;
  }
  // 散步的下一個醒的時間（回傳給 alarm() 匯總，不直接排鬧鐘）
  wanderWake(terrain) {
    const d = this.dragons.get(terrain);
    const w = d.wander;
    let at = w ? w.t0 + w.tms + w.pause : Date.now() + 2000;   // 挑不到路點：2 秒後再試
    if (d.st !== "dead") {   // 帶傷：散步鬧鐘提前到「回滿血時刻」，醒來補滿並廣播一次（滿血＝目前等級的血量上限）
      const mx = dragonMaxHp(d);
      if (d.hp < mx) at = Math.min(at, d.regenT + Math.ceil((mx - d.hp) / D_REGEN) * 1000);
    }
    return at + 50;
  }
  // 說完台詞：開始反擊循環（龍衝＝瞬移島緣鎖定攻擊者；石化之瞳＝原地開眼直線鎖定）。回傳是否成功啟動
  async startCycle(now, terrain) {
    const d = this.dragons.get(terrain);
    const map = await this.getDragonMap(terrain);
    if (d.st === "dead" || !map) return false;
    d.sayUntil = 0;
    const ax = d.atk[0], ay = d.atk[1];
    const style = OWNER_TERRAINS[terrain];
    if (style === "gaze" || style === "beam" || style === "command") {   // 原地施放：石化之瞳開眼／波動砲讀條／命令讀條（命令隨機二選一，檢定在各客戶端本地）
      d.command = style === "command" ? (Math.random() < .5 ? "act" : "still") : null;
      if (style !== "command") {   // gaze／beam：直線朝攻擊者方向鎖到島緣對岸（光束幾何）
        const ux = ax - d.pos[0], uy = ay - d.pos[1];
        const ul = Math.hypot(ux, uy) || 1;
        d.unit = [ux / ul, uy / ul];
        d.beam = dragonDashDest(map, d.pos[0], d.pos[1], d.unit[0], d.unit[1]);
      }
      d.aimTms = now;
      const castMs = style === "gaze" ? D_GAZE_CAST_MS : style === "beam" ? D_BEAM_CAST_MS : D_COMMAND_CAST_MS;
      d.cooldownUntil = now + castMs + D_RAGE_MS;
      await this.saveDragon(terrain);
      const ev = style === "gaze" ? "gaze" : style === "beam" ? "beam" : "command";
      const msg = { t: "dragon", ev, x: d.pos[0], y: d.pos[1], castMs, hp: d.hp, lvl: dlLv(d.xp), max: dragonMaxHp(d) };
      if (style === "command") msg.kind = d.command;
      else { msg.tx = ax; msg.ty = ay; msg.bx = d.beam[0]; msg.by = d.beam[1]; }
      this.broadcast(msg, null, terrain);
      return true;
    }
    const warp = dragonEdge(map, Math.random() * Math.PI * 2);
    const ux = ax - warp[0], uy = ay - warp[1];
    const ul = Math.hypot(ux, uy) || 1;
    d.warp = warp; d.unit = [ux / ul, uy / ul];
    d.dest = dragonDashDest(map, warp[0], warp[1], d.unit[0], d.unit[1]);
    d.dashLen = Math.hypot(d.dest[0] - warp[0], d.dest[1] - warp[1]);
    d.aimTms = now;
    d.cooldownUntil = now + D_CAST_MS + d.dashLen / D_DASH * 1000 + D_REST_MS + D_RAGE_MS;
    await this.saveDragon(terrain);
    this.broadcast({ t: "dragon", ev: "aim", x: warp[0], y: warp[1], fx: d.pos[0], fy: d.pos[1], tx: ax, ty: ay, dx: d.dest[0], dy: d.dest[1], castMs: D_CAST_MS, hp: d.hp, lvl: dlLv(d.xp), max: dragonMaxHp(d) }, null, terrain);
    return true;
  }
  // 島主鬧鐘（唯一一個鬧鐘，多座島共用）：每座有島主的地形各自推進一步（死→重生；說完台詞→反擊；
  // 仇恨→追殺 tick；閒置→推進散步路點），再取所有島主「下一個要醒的時間」的最早值排鬧鐘。
  // 沒有人在線的島停擺（回 null），等有人進該地形的 enter 再恢復。
  async alarm() {
    const now = Date.now();
    this.alarmAt = null;   // 這個鬧鐘已觸發；之後 setOwnerAlarm 才會真的重排
    let next = null;
    for (const terrain of Object.keys(OWNER_TERRAINS)) {
      try {
        const wake = await this.stepOwner(terrain, now);
        if (wake !== null && wake !== undefined && (next === null || wake < next)) next = wake;
      } catch (e) {
        this.log("err", "alarm_error", { phase: "stepOwner", terrain, err: String(e) });
        const retry = Date.now() + 5000;   // 出錯的島也要排下一次，否則其他島回 null 時整個鬧鐘就斷了，島主停擺
        if (next === null || retry < next) next = retry;
      }
    }
    for (const terrain of [...this.lurkers.keys()]) {   // 釣上來的怪物（與島主共用同一個鬧鐘）
      try {
        const wake = await this.stepLurker(terrain, now);
        if (wake !== null && (next === null || wake < next)) next = wake;
      } catch (e) {
        this.log("err", "alarm_error", { phase: "stepLurker", terrain, err: String(e) });
        this.lurkers.delete(terrain);   // 出錯就讓牠消失，不要卡住鬧鐘（客戶端幾秒沒收到事件會自己移除）
      }
    }
    try {   // 牌桌：保留時間過了還沒連回來的座位
      const hw = await this.holdSweep(now);
      if (hw !== null && (next === null || hw < next)) next = hw;
    } catch (e) { this.log("err", "alarm_error", { phase: "holdSweep", err: String(e) }); }
    try {   // 酒吧島主委託：結算過期的（退費），並把下一個到期時間排進鬧鐘
      const ow = await this.obSweep();
      if (ow !== null && (next === null || ow < next)) next = ow;
    } catch (e) { this.log("err", "alarm_error", { phase: "obSweep", err: String(e) }); }
    try {   // 躲貓貓：躲藏期結束、時間到
      const pw = await this.phAdvance(now);
      if (pw !== null && (next === null || pw < next)) next = pw;
    } catch (e) { this.log("err", "alarm_error", { phase: "phAdvance", err: String(e) }); }
    let dirtyWake = null;
    try {
      dirtyWake = await this.flushDragons();   // 節流中沒寫的變動：到期的現在補寫，沒到期的把鬧鐘排進去
    } catch (e) { this.log("err", "storage_error", { key: "dragon", err: String(e) }); }
    if (dirtyWake !== null && (next === null || dirtyWake < next)) next = dirtyWake;
    if (next !== null) await this.setOwnerAlarm(next);
  }
  // 推進某座島的島主一步，回傳該島下一個要醒的時間（null＝停擺／不用排）
  async stepOwner(terrain, now) {
    const d = await this.getDragon(terrain);
    if (d.st === "dead") {
      if (now < d.deadAt + D_RESPAWN_MS - 500) return d.deadAt + D_RESPAWN_MS;
      const map = await this.getDragonMap(terrain);
      const pos = map ? dragonEdge(map, Math.random() * Math.PI * 2) : [...D_CENTER];
      d.st = "idle"; d.hp = dragonMaxHp(d); d.pos = pos; d.aimTms = 0; d.wander = null; d.sayUntil = 0; d.aggro = null; d.quote = null; d.command = null;
      await this.saveDragon(terrain);
      this.log("island", "owner_spawn", { terrain, hp: d.hp, lvl: dlLv(d.xp), style: OWNER_TERRAINS[terrain] });
      this.broadcast({ t: "dragon", ev: "spawn", x: pos[0], y: pos[1], hp: d.hp, lvl: dlLv(d.xp), max: dragonMaxHp(d) }, null, terrain);
      if (!this.hasPlayers(terrain)) return null;   // 沒人看：等 enter 恢復散步
      await this.startWanderLeg(terrain);
      await this.saveDragon(terrain);
      return this.wanderWake(terrain);
    }
    if (!this.hasPlayers(terrain)) return null;   // 沒人看：停擺（enter 時會恢復）
    if (d.quote) return await this.stepQuote(now, terrain);   // 台詞招式：說完台詞後依序放招
    if (d.sayUntil && now >= d.sayUntil - 50) {   // 說完台詞：開始反擊循環
      d.sayUntil = 0;
      const ok = await this.startCycle(now, terrain);
      return ok ? this.dragonIdleAt(terrain) + 100 : now + 100;
    }
    if (d.sayUntil) {   // 還在說台詞：說完再醒
      return d.sayUntil + 50;
    }
    const [ph] = this.dragonPhase(terrain, now);
    if (ph === "idle") {
      if (d.aggro) {   // 仇恨中：追殺（tick 回傳下一個醒的時間）；保險：tick 出錯就清仇恨讓散步接手，不會卡死
        try { return await this.aggroTick(now, terrain); }
        catch (e) { this.log("err", "alarm_error", { phase: "aggroTick", terrain, err: String(e) }); d.aggro = null; await this.saveDragon(terrain); return now + 100; }
      }
      if (d.aimTms) {   // 反擊循環剛結束：龍衝落在對岸（dest）清掉 aimTms 讓散步插值生效；石化之瞳／波動砲／命令留在原地
        d.aimTms = 0;
        const style = OWNER_TERRAINS[terrain];
        if (style !== "gaze" && style !== "beam" && style !== "command") d.pos = [...d.dest];
      }
      // 帶傷回血：補血（滿血那一刻醒來廣播一次的事由 wanderWake 的提前量處理，不用定期輪詢）
      const damaged = d.st !== "dead" && d.hp < dragonMaxHp(d);
      if (damaged) await this.syncRegen(terrain, now);
      const w = d.wander;
      if (w && now < w.t0 + w.tms + w.pause) return this.wanderWake(terrain);   // 腿還沒走完／還在休息：照表再睡
      await this.startWanderLeg(terrain);
      await this.saveDragon(terrain);
      return this.wanderWake(terrain);
    }
    // 反擊循環中：idle 開始時醒來接著散步
    return this.dragonIdleAt(terrain) + 100;
  }
  // 統一的鬧鐘安排：狀態變動後呼叫，重算所有島主下一次要醒的最早時間（單一 DO 鬧鐘，誰先到誰先處理）
  async armOwnerAlarm() {
    const now = Date.now();
    let next = null;
    for (const terrain of Object.keys(OWNER_TERRAINS)) {
      const d = this.dragons.get(terrain);
      if (!d) continue;   // 還沒用過的島主：等 enter／被打時才會需要
      let wake;
      if (d.st === "dead") wake = d.deadAt + D_RESPAWN_MS;   // 死亡重生不受「有沒有人看」影響
      else if (!this.hasPlayers(terrain)) continue;
      else if (d.quote) wake = d.quote.fires[d.quote.fired] ?? now + 60;   // 台詞招式：下一招放出的時間
      else if (d.sayUntil && now < d.sayUntil) wake = d.sayUntil + 50;
      else if (d.aggro) wake = now + 60;   // 仇恨中：快醒（追殺 tick 會自己細排）
      else if (d.aimTms) wake = this.dragonIdleAt(terrain) + 100;
      else wake = this.wanderWake(terrain);
      if (next === null || wake < next) next = wake;
    }
    for (const terrain of this.dragonDirty) {   // 有節流中沒寫的變動：最晚到期時要醒來補寫
      const due = (this.dragonSavedAt.get(terrain) || 0) + D_SAVE_MS;
      if (next === null || due < next) next = due;
    }
    if (this.lurkers.size && (next === null || now + 60 < next)) next = now + 60;   // 有釣上來的怪物：快醒（追殺 tick 會自己細排）
    if (next !== null) await this.setOwnerAlarm(next);
  }

  // ---- 釣上來的敵對怪物（lurker）----
  // 牠現在的位置：沿著目前這一腿插值（與島主散步同一套，客戶端用同一個 wander 插值演出）
  lurkerPos(L, now) {
    const w = L.wander;
    if (!w) return L.pos;
    const t = Math.min(1, Math.max(0, (now - w.t0) / w.tms));
    return [w.fx + (w.tx - w.fx) * t, w.fy + (w.ty - w.fy) * t];
  }
  lurkerSnapshot(terrain) {
    const L = this.lurkers.get(terrain);
    if (!L) return null;
    const now = Date.now(), pos = this.lurkerPos(L, now), o = { mob: L.mob, x: pos[0], y: pos[1], hp: L.hp, max: L.max, lvl: L.lvl || 1, aggro: L.aggro.id };
    if (L.wander) o.wleg = { fx: L.wander.fx, fy: L.wander.fy, tx: L.wander.tx, ty: L.wander.ty, tms: L.wander.tms, el: Math.max(0, Math.min(L.wander.tms, now - L.wander.t0)) };
    return o;
  }
  // 釣到怪物：落在浮標旁最近的陸地（沒有島形就落在釣的人旁邊），立刻鎖定釣到牠的人
  async spawnLurker(ws, att, mob, now) {
    const st = att.state || {}, terrain = att.terrain;
    const map = await this.getDragonMap(terrain);
    const bx = Number(st.fish && st.fish.x), by = Number(st.fish && st.fish.y);
    const fx = Number.isFinite(bx) ? bx : Number(st.x), fy = Number.isFinite(by) ? by : Number(st.y);
    if (!Number.isFinite(fx) || !Number.isFinite(fy)) return false;
    const land = map ? this.nearestLand(fx, fy, map) : null;
    const pos = land || [Number(st.x) || fx, Number(st.y) || fy];
    this.lurkers.set(terrain, { mob, hp: L_HP, max: L_HP, lvl: 1, pos, wander: null, lastHitAt: now,
                                aggro: { id: att.id, rotateAt: now + D_AGGRO_MS, clawAt: now + L_CLAW_MS } });
    this.lurkHits.set(ws, { terrain, t: now });   // 釣到牠的人視同攻擊者（仇恨換人的候選池）
    this.log("island", "lurker_spawn", { cid: att.id, ...attActor(att), terrain, mob });
    this.broadcast({ t: "lurker", ev: "spawn", terrain, mob, x: pos[0], y: pos[1], fx, fy, hp: L_HP, max: L_HP, lvl: 1,
                     id: att.id, name: st.name || "玩家" }, null, terrain);
    await this.armOwnerAlarm();
    return true;
  }
  // 打釣上來的怪物：扣血（伺服器權威），打倒就消失；距離驗證比照島主（容許客戶端漏接一腿的落後）
  async lurkerHit(ws, att, msg) {
    if (!att.state || !att.terrain) return;
    const terrain = att.terrain, L = this.lurkers.get(terrain);
    if (!L) return;
    const now = Date.now(), h = this.lurkHits.get(ws);
    const sk = this.skillHit(ws, att, msg, "lurker", now);
    if (sk === false) return;
    if (!sk && h && h.terrain === terrain && now - h.t < D_CD_MS) return;
    const pos = this.lurkerPos(L, now);
    const maxR = sk ? sk.range : msg.staff && RANGED_WEAPONS.includes(att.state.weapon) ? L_STAFF_RANGE : L_RANGE;
    const px = Number(msg.x), py = Number(msg.y), cdx = Number(msg.lx), cdy = Number(msg.ly);
    let near = Math.hypot(px - pos[0], py - pos[1]) <= maxR;
    if (!near && Number.isFinite(cdx) && Number.isFinite(cdy))
      near = Math.hypot(px - cdx, py - cdy) <= maxR && Math.hypot(cdx - pos[0], cdy - pos[1]) <= D_DRIFT_TOLER;
    if (!near) return;
    if (!sk) this.lurkHits.set(ws, { terrain, t: now });
    else if (!h || h.t < now - D_CD_MS) this.lurkHits.set(ws, { terrain, t: now - D_CD_MS });   // 技能命中也算攻擊者（仇恨候選），但不佔一般攻擊的間隔
    L.lastHitAt = now;
    L.hp -= sk ? sk.dmg : Math.max(1, Math.min(dlHitMax(this.playerLvlOf(att)), Math.round(Number(msg.dmg) || 1)));   // 夾值隨攻擊者等級放寬（dlHitMax）
    if (L.hp <= 0) {
      const killLv = L.lvl || 1, mob = L.mob;
      this.lurkers.delete(terrain);
      this.log("island", "lurker_dead", { cid: att.id, ...attActor(att), terrain, mob, lvl: killLv });
      this.broadcast({ t: "lurker", ev: "dead", x: pos[0], y: pos[1], lvl: killLv }, null, terrain);
      await this.rewardLurkerKill(terrain, killLv);   // Registry 的 XP 獎勵（30 秒內的參與者；訪客由客戶端本機補）
      return;
    }
    this.broadcast({ t: "lurker", ev: "hp", hp: L.hp, lvl: L.lvl || 1, max: lurkerMaxHp(L) }, null, terrain);
  }
  // 推進一步（鬧鐘）：沒人看／太久沒人打／目標死了又沒人可換 → 原地消失；否則追殺、貼近就每秒爪擊。回傳下一個要醒的時間
  async stepLurker(terrain, now) {
    const L = this.lurkers.get(terrain);
    if (!L) return null;
    if (!this.hasPlayers(terrain)) { this.lurkers.delete(terrain); return null; }   // 沒人在這個地形：直接消失（不用廣播）
    const pos = this.lurkerPos(L, now);
    const gone = () => {
      this.lurkers.delete(terrain);
      this.log("island", "lurker_gone", { terrain, mob: L.mob, lvl: L.lvl || 1 });
      this.broadcast({ t: "lurker", ev: "gone", x: pos[0], y: pos[1] }, null, terrain);
      return null;
    };
    if (now - L.lastHitAt > L_DROPOUT) return gone();
    const ag = L.aggro;
    let att = this.aggroTarget(ag.id, terrain);
    if (!att || now >= ag.rotateAt) {   // 目標死了／離開，或 5 秒到：從最近打過牠的人裡隨機換一個
      const cands = this.aggroCandidates(now, terrain, L_DROPOUT, this.lurkHits).filter(v => v.id !== ag.id);
      if (cands.length) {
        att = cands[Math.floor(Math.random() * cands.length)];
        ag.id = att.id; ag.rotateAt = now + D_AGGRO_MS;
        this.broadcast({ t: "lurker", ev: "aggro", id: att.id, name: (att.state && att.state.name) || "玩家" }, null, terrain);
      } else if (!att) return gone();   // 仇恨對象沒了又沒人可換：仇恨消失 → 原地消失
      else ag.rotateAt = now + D_AGGRO_MS;
    }
    const dist = Math.hypot(att.state.x - pos[0], att.state.y - pos[1]);
    if (dist <= L_CLAW_RANGE) {   // 貼近：站定每秒一抓（受害者自判，與島主爪擊同一套）
      L.pos = [pos[0], pos[1]]; L.wander = null;
      if (now >= ag.clawAt) {
        ag.clawAt = now + L_CLAW_MS;
        this.broadcast({ t: "lurker", ev: "claw", x: pos[0], y: pos[1], tx: att.state.x, ty: att.state.y, lvl: L.lvl || 1, id: att.id }, null, terrain);
      }
    } else {
      const w = L.wander;
      if (!w || now >= w.t0 + w.tms || now >= w.t0 + 600) {   // 每 0.6 秒重新瞄準目標目前的位置
        const map = await this.getDragonMap(terrain);
        const [tx, ty] = chaseDest(map, pos, att.state.x, att.state.y);
        const tms = Math.max(80, Math.round(Math.hypot(tx - pos[0], ty - pos[1]) / L_CHASE * 1000));
        L.pos = [pos[0], pos[1]];
        L.wander = { fx: pos[0], fy: pos[1], tx, ty, tms, t0: now };
        this.broadcast({ t: "lurker", ev: "wander", fx: pos[0], fy: pos[1], tx, ty, tms }, null, terrain);
      }
    }
    const ends = [ag.rotateAt, L.lastHitAt + L_DROPOUT, ag.clawAt, now + 600];
    if (L.wander) ends.push(L.wander.t0 + L.wander.tms + 60);
    return Math.max(now + 60, Math.min(...ends) + 25);
  }

  // 家具編輯：伺服器是唯一權威。裝飾模式的變動是「草稿」，客戶端按保存才送 commit（一批操作）；
  // 每個操作各自驗證（不合法的跳過，不影響其他），「清空」只有管理員能做。改完把整份清單廣播給同地形的人
  async commitFurn(ws, att, ops) {
    if (!Array.isArray(ops) || !att.terrain) return;
    const now = Date.now();
    let b = this.commitBucket.get(ws) || { n: COMMIT_BURST, t: now };
    b = { n: Math.min(COMMIT_BURST, b.n + (now - b.t) / COMMIT_REFILL_MS), t: now };
    if (b.n < 1) {   // 保存太頻繁：整批不處理，回報給客戶端（畫面會退回伺服器版本）
      this.commitBucket.set(ws, b);
      try { ws.send(JSON.stringify({ t: "commit_result", applied: 0, rejected: Math.min(ops.length, MAX_OPS), denied: false, limited: true })); } catch { /* 對方已斷線 */ }
      return;
    }
    b.n -= 1;
    this.commitBucket.set(ws, b);
    const terrain = att.terrain, defs = await this.getFurnDefs();
    const items = await this.getFurn(terrain);
    // 水邊：家具在水上的格子要有地板；水上有家具的地板不能拆。還沒收到島形時不檢查（退回只靠客戶端擋）
    const floor = await this.getFloor(terrain), floorDefs = await this.getFloorDefs(), land = await this.getDragonMap(terrain);
    const ground = land ? (x, y) => !!land[y * COLS + x] || floorAt(floor, floorDefs, x, y) >= 0 : null;
    const wall = await this.getWall(terrain);
    let furnApplied = 0, floorApplied = 0;
    let placed = 0, removed = 0, cleared = 0;
    let applied = 0, rejected = 0, denied = false;
    for (const op of ops.slice(0, MAX_OPS)) {
      if (!op || typeof op !== "object") { rejected++; continue; }
      if (op.t === "floor") {      // 地板層：不看身分；水上有家具的地板不能拆
        if (applyFloorOp(floor, floorDefs, op, items, defs, land)) { applied++; floorApplied++; } else rejected++;
        continue;
      }
      if (op.t === "clear" && !att.admin) { denied = true; continue; }
      if (applyFurnOp(items, defs, op, ground, wall)) {
        applied++; furnApplied++;
        if (op.t === "place") placed++;
        else if (op.t === "remove") removed++;
        else if (op.t === "clear") cleared++;
      } else rejected++;
    }
    if (furnApplied) {
      await this.state.storage.put("furn:" + terrain, items);
      this.broadcast({ t: "furn", items }, null, terrain);
    }
    if (floorApplied) {
      await this.state.storage.put("floor:" + terrain, floorToList(floor));
      this.broadcast({ t: "floor", items: floorToList(floor) }, null, terrain);
    }
    if (applied > 0 || denied) {
      this.log("island", "furn", { cid: att.id, ...attActor(att), terrain, placed, removed, cleared, floor: floorApplied, applied, rejected, denied });
    }
    try { ws.send(JSON.stringify({ t: "commit_result", applied, rejected, denied })); } catch { /* 對方已斷線 */ }
  }

  // 看板改字：所有人都能改（與一般家具同樣開放）。只接受 manifest 標了 text 的家具、文字最多 SIGN_MAX 字，改完廣播整份擺設
  async editSign(ws, att, msg) {
    const cell = msg.cell;
    if (!isHalfCell(cell)) return;
    const now = Date.now();
    if (now - (this.lastSign.get(ws) || 0) < SIGN_CD_MS) return;
    this.lastSign.set(ws, now);
    const defs = await this.getFurnDefs(), items = await this.getFurn(att.terrain);
    const it = items.find(o => {
      const d = defs.get(o.type);
      return d && d.text && cell[0] >= o.cell[0] && cell[0] < o.cell[0] + d.w && cell[1] >= o.cell[1] && cell[1] < o.cell[1] + d.h;
    });
    if (!it) return;
    const text = String(msg.text ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, SIGN_MAX).trim();
    if (text) it.text = text; else delete it.text;
    await this.state.storage.put("furn:" + att.terrain, items);
    this.log("island", "sign", { cid: att.id, ...attActor(att), terrain: att.terrain, cell, len: text.length });
    this.broadcast({ t: "furn", items }, null, att.terrain);
  }

  // 開關衣櫃／櫃子：所有人都能開關。只接受 manifest 有 open 的家具，指定要開還是要關（重送不會反轉），有變動才寫入並廣播整份擺設
  async openFurn(ws, att, msg) {
    const cell = msg.cell;
    if (!isHalfCell(cell) || typeof msg.open !== "boolean") return;
    const now = Date.now();
    if (now - (this.lastFurnOpen.get(ws) || 0) < FURN_OPEN_CD_MS) return;
    this.lastFurnOpen.set(ws, now);
    const defs = await this.getFurnDefs(), items = await this.getFurn(att.terrain);
    const hits = items.filter(o => {
      const d = furnDim(defs.get(o.type), o.dir || 0);
      return d && d.open && cell[0] >= o.cell[0] && cell[0] < o.cell[0] + d.w && cell[1] >= o.cell[1] && cell[1] < o.cell[1] + d.h;
    });
    // msg.small＝要切換的是小物品（疊在櫃子上時才分得出來）；沒帶的先找家具、沒有家具才是小物品
    const it = msg.small === true ? hits.find(o => isSmall(defs, o.type)) : hits.find(o => !isSmall(defs, o.type)) || hits[0];
    if (!it || !!it.open === msg.open) return;
    if (msg.open) it.open = true; else delete it.open;
    await this.state.storage.put("furn:" + att.terrain, items);
    this.broadcast({ t: "furn", items }, null, att.terrain);
  }

  async webSocketClose(ws) { await this.phDrop((ws.deserializeAttachment() || {}).id); await this.tableLeave(ws, true); this.leave(ws); await this.flushDragons(true); }   // 有人離線就把節流中的島主狀態全部寫掉（之後可能沒人了，DO 隨時會休眠）
  async webSocketError(ws, error) {
    const att = ws.deserializeAttachment() || {};
    this.log("err", "ws_error", { cid: att.id, ...attActor(att), terrain: att.terrain || null, err: String(error || "ws_error") });
    await this.phDrop(att.id);
    await this.tableLeave(ws, true); this.leave(ws); await this.flushDragons(true);
  }

  leave(ws) {
    this.rate.delete(ws);
    this.lastHit.delete(ws);
    this.lastSign.delete(ws);
    this.lastFurnOpen.delete(ws);
    this.commitBucket.delete(ws);
    this.dragonHits.delete(ws);
    this.debuffs.delete(ws);
    this.skillHits.delete(ws);
    this.lastFish.delete(ws); this.fishPend.delete(ws);
    this.lastXpMob.delete(ws);
    this.lastBk.delete(ws); this.lastOb.delete(ws);
    this.lastDeathCredit.delete(ws);
    this.lastTbl.delete(ws);
    this.lastTblPos.delete(ws);
    this.lastTblTyp.delete(ws);
    const att = ws.deserializeAttachment() || {};
    this.log("conn", "disconnect", { cid: att.id, ...attActor(att), terrain: att.terrain || null, online: Math.max(0, this.state.getWebSockets().length - 1) });
    if (att.terrain) this.broadcast({ t: "leave", id: att.id }, ws, att.terrain);
  }
}

// ============ 全域 Registry（跨島的玩家資料；魚類圖鑑、腳色等級 XP、合成解鎖、擊倒島主紀錄、暱稱）============
// 全站只有一個實例（idFromName("global")），只由 Island 透過 REGISTRY 綁定呼叫，沒有對外的路由。
// 資料：dex:<Discord 使用者 ID> → { 地形: { 魚id: { max（最大尺寸 cm）, n（釣到次數）, first（第一次釣到的時間） } } }
//       xp:<Discord 使用者 ID> → 總 XP（整數；2026-11-07 腳色等級第 2 步）
//       craft:<Discord 使用者 ID> → { mat: {素材id: 解鎖時間}, furn: {家具id: 時間}, rec: {配方id: 時間} }（合成：素材圖鑑／配方筆記）
//       kills:<Discord 使用者 ID> → { 有島主的地形: 時間 }（擊倒島主紀錄，稱號用）
//       nick:<Discord 使用者 ID> → 暱稱（2026-11-13）
// 讀寫在同一個請求裡只 await storage，DO 的 input gate 會擋住其他請求插隊，所以同一人同時送兩筆也不會互相覆蓋
const UID_RE = /^[0-9A-Za-z_-]{1,40}$/;
export class Registry {
  constructor(state) {
    this.state = state;
  }

  // 籌碼餘額（chips:<uid>）：沒有紀錄時按現有 XP 一次性補發（老玩家遷移：籌碼＝經驗值×100；沒有 XP 紀錄就是 0）
  async chipsOf(uid) {
    const ck = "chips:" + uid, cur = await this.state.storage.get(ck);
    if (cur !== undefined) return cur;
    const xp = await this.state.storage.get("xp:" + uid);
    const nv = xp === undefined ? 0 : Math.min(CHIPS_MAX, Math.floor(xp) * CHIPS_PER_XP);
    if (nv > 0) await this.state.storage.put(ck, nv);
    return nv;
  }

  async fetch(request) {
    const url = new URL(request.url);
    let body = {};
    try { body = await request.json(); } catch { /* 空 body */ }
    const uid = String(body.uid || "");
    if (!UID_RE.test(uid)) return json({ error: "uid" }, 400);
    const key = "dex:" + uid;
    if (url.pathname === "/dex") return json({ dex: (await this.state.storage.get(key)) || {} });
    if (url.pathname === "/catch") {
      const terrain = String(body.terrain), id = String(body.id), size = Number(body.size);
      if (!TERRAIN_RE.test(terrain) || !ID_RE.test(id) || !(size > 0 && size < 100000)) return json({ error: "bad" }, 400);
      const dex = (await this.state.storage.get(key)) || {};
      const t = dex[terrain] || (dex[terrain] = {});
      const e = t[id];
      const isNew = !e, isRecord = !e || size > e.max;
      t[id] = { max: e ? Math.max(e.max, size) : size, n: (e ? e.n : 0) + 1, first: e ? e.first : Date.now() };
      await this.state.storage.put(key, dex);
      return json({ entry: t[id], isNew, isRecord });
    }
    if (url.pathname === "/craft") {   // 合成解鎖：add＝{mat:[id…], furn:[…], rec:[…]} 併進去（已有的不動；每類上限 CRAFT_MAX），回整份；add 空＝只讀
      const ck = "craft:" + uid, craft = (await this.state.storage.get(ck)) || {};
      let changed = false;
      const add = body.add && typeof body.add === "object" ? body.add : {};
      for (const k of CRAFT_KINDS) {
        const m = craft[k] || (craft[k] = {});
        for (const id of Array.isArray(add[k]) ? add[k] : []) {
          if (!ID_RE.test(String(id)) || m[id] || Object.keys(m).length >= CRAFT_MAX) continue;
          m[id] = Date.now(); changed = true;
        }
      }
      if (changed) await this.state.storage.put(ck, craft);
      return json({ craft });
    }
    if (url.pathname === "/nick") {   // 暱稱（跟著帳號）：set 是字串就寫入（空字串＝清除、恢復 Discord 名稱）；回目前暱稱
      const nk = "nick:" + uid;
      if (typeof body.set === "string") { const v = nickClean(body.set); if (v) await this.state.storage.put(nk, v); else await this.state.storage.delete(nk); }
      return json({ nick: nickClean(await this.state.storage.get(nk)) });
    }
    if (url.pathname === "/gstats") {   // 遊戲戰績：有 game 就把 add（累加）／max（取大）／min（取小）併進去，回整份；沒有 game＝只讀
      const gk = "gstats:" + uid, all = (await this.state.storage.get(gk)) || {};
      if (typeof body.game === "string" && GS_GAMES.has(body.game)) {
        const m = all[body.game] || (all[body.game] = {}), val = v => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(GS_CAP, Math.floor(v))) : null);
        for (const [mode, src] of [["add", body.add], ["max", body.max], ["min", body.min]]) {
          for (const [k, raw] of Object.entries(src && typeof src === "object" ? src : {})) {
            const v = val(raw);
            if (v === null || !GS_KEY_RE.test(k) || (m[k] === undefined && Object.keys(m).length >= GS_KEYS_MAX)) continue;
            if (mode === "add") m[k] = Math.min(GS_CAP, (m[k] || 0) + v);
            else if (mode === "max") m[k] = Math.max(m[k] || 0, v);
            else m[k] = m[k] === undefined ? v : Math.min(m[k], v);
          }
        }
        await this.state.storage.put(gk, all);
      }
      return json({ gstats: all });
    }
    if (url.pathname === "/kills") {   // 擊倒島主紀錄：add＝[地形…] 併進去（已有的不動），回整份；add 空＝只讀
      const kk = "kills:" + uid, kills = (await this.state.storage.get(kk)) || {};
      let changed = false;
      for (const t of Array.isArray(body.add) ? body.add : []) {
        if (!isOwnerTerrain(t) || kills[t]) continue;
        kills[t] = Date.now(); changed = true;
      }
      if (changed) await this.state.storage.put(kk, kills);
      return json({ kills });
    }
    if (url.pathname === "/inbox") {   // 酒吧委託通知收件匣（inbox:<uid>，最多 OB_INBOX_MAX 則，舊的先丟）：push＝加一則；clear＝清空；回整份
      const ik = "inbox:" + uid;
      let items = (await this.state.storage.get(ik)) || [];
      if (body.push && typeof body.push === "object") {
        const it = {};
        for (const k of ["k", "terr", "name", "by", "msg"]) if (typeof body.push[k] === "string") it[k] = body.push[k].slice(0, 80);
        for (const k of ["n", "amt", "pen", "ts"]) if (Number.isFinite(body.push[k])) it[k] = Math.floor(body.push[k]);
        items = [...items, it].slice(-OB_INBOX_MAX);
        await this.state.storage.put(ik, items);
      } else if (body.clear) { items = []; await this.state.storage.delete(ik); }
      return json({ items });
    }
    // ---- 腳色等級 XP（與 Island 的 grantXp／hello／xpsync 搭配）----
    if (url.pathname === "/profile") {
      const xk = "xp:" + uid, xp = await this.state.storage.get(xk);
      return json({ xp: xp === undefined ? 0 : xp, has: xp !== undefined, chips: await this.chipsOf(uid) });
    }
    if (url.pathname === "/deposit") {   // 舊存檔一次性上繳：已經有紀錄就不覆蓋（冪等；兩台裝置同時上繳也不會疊加）
      const v = Math.max(0, Math.min(XP_MAX, Math.floor(Number(body.v) || 0)));
      const xk = "xp:" + uid, cur = await this.state.storage.get(xk);
      if (cur === undefined) {
        await this.state.storage.put(xk, v);
        await this.chipsOf(uid);   // 第一次有 XP 紀錄：籌碼也按它一次性補發
        return json({ xp: v, chips: Math.min(CHIPS_MAX, v * CHIPS_PER_XP), created: true });
      }
      return json({ xp: cur, chips: await this.chipsOf(uid), created: false });
    }
    if (url.pathname === "/addxp") {     // 累加（可負＝死亡扣款）：夾在 0..XP_MAX；d>0 時同步加碼籌碼（加到多少送多少；負的不追溯扣）。
      const d = Math.max(-100000, Math.min(100000, Math.floor(Number(body.d) || 0)));
      const nochips = body.nochips === 1 || body.nochips === true;   // 小瑪莉「兌換」用：這筆 XP 不回饋籌碼（真把籌碼換成 XP）
      const xk = "xp:" + uid, ck = "chips:" + uid;
      let chips = await this.chipsOf(uid);   // 先取餘額（老玩家的遷移用的是「舊」XP，不然會跟下面的 gain 算兩次）
      const chipsBefore = chips;
      const cur = await this.state.storage.get(xk);
      const xpBefore = cur === undefined ? 0 : cur;
      const nv = Math.max(0, Math.min(XP_MAX, xpBefore + d));
      if (nv !== cur) await this.state.storage.put(xk, nv);
      const gain = d > 0 && !nochips ? nv - xpBefore : 0;   // 實際加到的 XP（已被 XP_MAX 夾住就不送籌碼）
      if (gain > 0) {
        chips = Math.min(CHIPS_MAX, chips + gain * CHIPS_PER_XP);
        await this.state.storage.put(ck, chips);
      }
      const chipsDelta = chips - chipsBefore;
      return json(nochips ? { xp: nv, xpBefore } : { xp: nv, xpBefore, chips, chipsBefore, chipsDelta });
    }
    if (url.pathname === "/chips") {     // 籌碼記帳（賭博遊戲用）：add＝入帳（領出／離座退回）、spend＝原子扣款（下注；餘額不足回 ok:false 且不寫入）
      const add = Math.max(0, Math.min(CHIPS_MAX, Math.floor(Number(body.add) || 0)));
      const spend = Math.max(0, Math.min(CHIPS_MAX, Math.floor(Number(body.spend) || 0)));
      const before = await this.chipsOf(uid);
      let chips = before;
      if (spend > 0) {
        if (chips < spend) return json({ chips, before, delta: 0, ok: false });
        chips -= spend;
      }
      chips = Math.min(CHIPS_MAX, chips + add);
      if (spend > 0 || add > 0) await this.state.storage.put("chips:" + uid, chips);
      return json({ chips, before, delta: chips - before, ok: true });
    }
    return json({ error: "not found" }, 404);
  }
}
