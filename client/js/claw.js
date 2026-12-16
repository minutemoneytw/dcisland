// 夾娃娃機（2026-11-19 先做框架；2026-12-11 改成 2.5D，使用者要求「更接近現實」）
// 是和平島的一台單人機台（牌桌 t28、game 'claw'）：畫在牌桌面板裡，同其他機台可以觀戰、上大螢幕。資料在 assets/claw/claw.json；main.js 傳進來的掛鉤：
//   deps.canPlay(M)            → { ok, reason }   能不能玩一次（按「投幣」時問；之後接貨幣／次數）
//   deps.grant(M, prize)       夾到獎品（發放：寫進背包／衣櫥、同步伺服器）；回 { note } 可顯示在結果卡
//   deps.sfx(list)             提示音（可省略）
//   deps.send(snap)            玩的人每 0.1 秒送一次畫面快照（伺服器轉給觀戰者與大螢幕）
//   deps.exit()                結果卡的「離開」
//   deps.report(n, clear, m, coins)   這一次投幣夾到 n 隻、clear＝1 表示整台夾光（稱號戰績）
// 想法：娃娃在 3D 座標裡做物理，畫面只用 2D 圖——正面畫 (x, y)、左右兩側畫 (z, y)，依娃娃朝向挑四面圖其中一張。
// 世界座標：X 右、Y 上、Z 朝正面玩家（z=0 最裡面、z=D 最靠玻璃）。長度單位＝娃娃圖的 1 像素。
// 每隻熊＝一組球形質點（頭、耳、身體、手、腳），質點兩兩固定距離（剛體），用 Verlet 積分：所以會堆疊、滾落、被抓住時繞著抓點擺盪。
// 觀戰者與大螢幕不跑物理，只畫收到的快照。目前夾不夾得到在客戶端決定（沒有任何東西會被帶走）；獎品有價值之後要搬到伺服器（Worker＋dev_server 兩份），不然改封包就能指定結果。
// 兩種機台（claw.json 的 style）：預設＝泰迪熊、搖桿式（限時內隨意移動）；'jp'＝日式兩段按鈕（按住往右、放開定住，再按住往裡、放開就下爪，各一次）、
// 「橋渡し」：兩根橫竿架著一個禮盒。日式機的物理、爪子流程與畫面在 bridge.js，這裡只接操作、快照與發獎。
// 純 DOM＋canvas；同步訊息（cms／tcl）由 main.js 收送。
import * as bridge from './bridge.js';

let DB = null, M = null, deps = null, ui = null, raf = 0, sheet = null, spec = null, key = '';
const loading = {}, sheets = {}, textures = {};
let current = '';   // 現在用的機台 id
let sim = null;   // 日式機的盒子與爪臂（bridge.js）

const W = 84, D = 50, TOP = 84, CHUTE = 26, LIP = 23;   // 箱子寬、深、爪子最高點、洞口邊長、洞口擋板高度
const SUB = 3, ITER = 3, G = 420, CW = 16, CH = 22, SCALE = 4;
const ROUND_S = 20, PITY = 5, GRAB_R = 6.5, IDLE_OPEN = .3;   // 一次投幣的秒數、連續失敗幾次後爪力加強、抓取範圍、移動時爪子半收著
const HOME = { x: CHUTE / 2, z: D - CHUTE / 2 };   // 洞口在正面左下角
const VIEW_NAMES = { left: '左側', front: '正面', right: '右側' };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
// 娃娃的形狀：[x, y, z, 半徑, 部位]（自己的座標：x 右、y 上、z 臉朝向）。第 0、4、7、8 個固定是 頂／中心／左／右，畫圖算朝向與快照只用這四個。
// cw×ch＝圖表一格；lift＝圖的中心從第 4 點往第 0 點移多少；ox／oy＝圖左上角相對中心；reach＝兩隻超過這個距離就不用算碰撞
const geo = def => {
  const n = def.parts.length, links = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++)
    links.push([i, j, Math.hypot(def.parts[i][0] - def.parts[j][0], def.parts[i][1] - def.parts[j][1], def.parts[i][2] - def.parts[j][2])]);
  return { ...def, n, links };
};
const BEAR = geo({
  cw: CW, ch: CH, lift: 2.5 / 7, ox: -8, oy: -12, reach: 19,
  parts: [
    [0, 4.6, 0, 4.2, '頭'], [0, 3.6, 2.6, 2, '頭'],
    [-4.2, 7.6, 0, 1.8, '耳朵'], [4.2, 7.6, 0, 1.8, '耳朵'],
    [0, -2.4, 0, 3.8, '身體'], [0, -2.4, 2.2, 2.2, '身體'], [0, -1, -2.4, 2.2, '身體'],
    [-5, -2.2, 0, 2, '手'], [5, -2.2, 0, 2, '手'],
    [-3.4, -7.4, .8, 2.2, '腳'], [3.4, -7.4, .8, 2.2, '腳'],
  ],
});
const HOLDS = new Set(['頭', '身體']);
const jp = () => M?.style === 'jp';

let bears = [], view = 'front', fails = 0, got = [], total = 0, coins = 0;   // coins：這一局（入座到離開）投了幾次幣
const claw = { x: HOME.x, z: HOME.z, y: TOP, open: IDLE_OPEN, st: 'idle', t: 0, time: 0, held: null, slipAt: null, strong: false };
const keys = { l: false, r: false, u: false };
const say = t => { if (ui) ui.msg.textContent = t || ''; };
const seat = () => deps?.role === 'seat';
const sfx = list => { deps?.sfx?.(list); };

// ---- 熊 ----
function pickPrize() {   // 依 weight 抽一種
  const sum = M.prizes.reduce((s, p) => s + (p.weight ?? 1), 0);
  let t = Math.random() * sum;
  for (const p of M.prizes) { t -= p.weight ?? 1; if (t < 0) return p; }
  return M.prizes[M.prizes.length - 1];
}
function makeBear(x, y, z) {
  // 隨機朝向（三軸旋轉），讓堆疊東倒西歪
  const a = Math.random() * Math.PI * 2, b = (Math.random() - .5) * 2.4, c = (Math.random() - .5) * 2.4;
  const rot = (px, py, pz) => {
    [px, py] = [px * Math.cos(c) - py * Math.sin(c), px * Math.sin(c) + py * Math.cos(c)];
    [py, pz] = [py * Math.cos(b) - pz * Math.sin(b), py * Math.sin(b) + pz * Math.cos(b)];
    [px, pz] = [px * Math.cos(a) + pz * Math.sin(a), -px * Math.sin(a) + pz * Math.cos(a)];
    return [px, py, pz];
  };
  const p = BEAR.parts.map(([px, py, pz, r, part]) => {
    const [rx, ry, rz] = rot(px, py, pz);
    return { x: x + rx, y: y + ry, z: z + rz, ox: x + rx, oy: y + ry, oz: z + rz, r, part };
  });
  return { p, prize: pickPrize(), angle: 0, cx: x, cy: y, cz: z };
}
function spawn(n) {   // 從上面丟 n 隻下來（洞口上方不丟）
  for (let i = 0; i < n; i++) {
    let x, z;
    do { x = 6 + Math.random() * (W - 12); z = 6 + Math.random() * (D - 12); } while (x < CHUTE + 7 && z > D - CHUTE - 7);
    bears.push(makeBear(x, 12 + i * 4, z));
  }
}
function newPile() {   // 重新擺一堆（剛打開機台時）
  bears = [];
  if (jp()) { sim = bridge.makeSim(pickPrize().row || 0); return; }   // 日式機：只架一盒
  spawn(M.slots || 11);
  for (let i = 0; i < 260; i++) step(1 / 60);   // 先讓牠們掉下來堆好
}

// ---- 物理 ----
const inChute = (x, z) => x < CHUTE && z > D - CHUTE;
function walls(q) {
  const r = q.r;
  if (q.x < r) q.x = r; else if (q.x > W - r) q.x = W - r;
  if (q.z < r) q.z = r; else if (q.z > D - r) q.z = D - r;
  // 洞口四周的擋板（高 LIP）：低於擋板高度時，不能從外面穿進去、也不能從裡面穿出來
  if (q.y < LIP) {
    const was = inChute(q.ox, q.oz), is = inChute(q.x, q.z);
    if (was !== is) {
      if (inChute(q.x, q.oz) !== was) q.x = q.ox;
      if (inChute(q.ox, q.z) !== was) q.z = q.oz;
    }
  }
  if (!inChute(q.x, q.z) && q.y < r) {
    q.y = r;
    q.ox += (q.x - q.ox) * .35; q.oz += (q.z - q.oz) * .35;   // 地板摩擦
  }
}
function step(dt) {
  const h = dt / SUB;
  for (let s = 0; s < SUB; s++) {
    for (const b of bears) {
      let sx = 0, sy = 0, sz = 0;
      for (const q of b.p) {
        let vx = (q.x - q.ox) * .996, vy = (q.y - q.oy) * .996, vz = (q.z - q.oz) * .996;
        const v = Math.hypot(vx, vy, vz);
        if (v > 1.2) { const k = 1.2 / v; vx *= k; vy *= k; vz *= k; }
        q.ox = q.x; q.oy = q.y; q.oz = q.z;
        q.x += vx; q.y += vy - G * h * h; q.z += vz;
        sx += q.x; sy += q.y; sz += q.z;
      }
      b.cx = sx / BEAR.n; b.cy = sy / BEAR.n; b.cz = sz / BEAR.n;
    }
    // 熊與熊之間
    for (let i = 0; i < bears.length; i++) {
      const A = bears[i];
      for (let j = i + 1; j < bears.length; j++) {
        const B = bears[j];
        const bx = A.cx - B.cx, by = A.cy - B.cy, bz = A.cz - B.cz;
        if (bx * bx + by * by + bz * bz > BEAR.reach * BEAR.reach) continue;   // 兩隻的外接球不相交
        for (const a of A.p) for (const q of B.p) {
          const dx = q.x - a.x, dy = q.y - a.y, dz = q.z - a.z, min = (a.r + q.r) * .88, d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= min * min || d2 < 1e-6) continue;
          const d = Math.sqrt(d2), k = (min - d) / d * .4;
          a.x -= dx * k; a.y -= dy * k; a.z -= dz * k;
          q.x += dx * k; q.y += dy * k; q.z += dz * k;
          // 接觸摩擦：吃掉一點相對速度，堆起來才不會一直滑
          const rx = ((q.x - q.ox) - (a.x - a.ox)) * .06, ry = ((q.y - q.oy) - (a.y - a.oy)) * .06, rz = ((q.z - q.oz) - (a.z - a.oz)) * .06;
          a.ox -= rx; a.oy -= ry; a.oz -= rz; q.ox += rx; q.oy += ry; q.oz += rz;
        }
      }
    }
    // 爪子本體會把熊擠開
    if (claw.st !== 'idle' && claw.y < TOP - 2) {
      for (const b of bears) {
        if (claw.held?.bear === b) continue;
        for (const q of b.p) {
          const dx = q.x - claw.x, dy = q.y - (claw.y + 1), dz = q.z - claw.z, min = q.r + 2.6, d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= min * min || d2 < 1e-6) continue;
          const d = Math.sqrt(d2), k = (min - d) / d * .5;
          q.x += dx * k; q.y += dy * k; q.z += dz * k;
        }
      }
    }
    for (let it = 0; it < ITER; it++) {
      if (claw.held) { const q = claw.held.bear.p[claw.held.i]; q.x = claw.x; q.y = claw.y - 5; q.z = claw.z; }   // 抓點固定在爪子裡，其他部位自然垂下
      for (const b of bears) {
        for (const [i, j, len] of BEAR.links) {
          const a = b.p[i], q = b.p[j], dx = q.x - a.x, dy = q.y - a.y, dz = q.z - a.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, k = (d - len) / d * .5;
          a.x += dx * k; a.y += dy * k; a.z += dz * k;
          q.x -= dx * k; q.y -= dy * k; q.z -= dz * k;
        }
        for (const q of b.p) walls(q);
      }
    }
  }
  // 掉進洞裡：這一次投幣期間掉進去的才算夾到
  for (let i = bears.length - 1; i >= 0; i--) {
    if (bears[i].p.every(q => q.y < -10)) {
      const [b] = bears.splice(i, 1);
      if (claw.st !== 'idle') { got.push(b.prize); say(`夾到${b.prize.name}了！`); sfx([[660, 0, .08], [880, .08, .08], [1175, .16, .2]]); }
    }
  }
}

// ---- 爪子 ----
const showCoins = () => { if (ui?.coins) ui.coins.textContent = `這局已投 ${coins} 幣`; };
function insertCoin() {
  if (claw.st !== 'idle') return;
  const c = deps?.canPlay ? deps.canPlay(M) : { ok: true };
  if (!c?.ok) { say(c?.reason || '現在不能玩'); return; }
  if (empty()) { say(emptyMsg()); return; }   // 玩家離開前不補（使用者定 2026-12-12）：夾光就是清台
  claw.st = 'aim'; claw.time = ROUND_S; got = []; claw.axis = 0; claw.pressing = false;
  coins++; showCoins();
  claw.strong = !jp() && fails >= PITY;   // 日式機沒有保底
  say(claw.strong ? '這次爪力特別強！' : jp() ? '按住「→」決定左右，放開就定住' : '移動爪子，切到左側或右側對準前後');
  sfx([[520, 0, .05], [780, .06, .08]]);
}
function drop() { if (claw.st === 'aim') { claw.st = 'spread'; claw.t = 0; say(''); sfx([[300, 0, .05]]); } }
// 日式機：第 n 顆鈕（0＝往右、1＝往裡）按住移動、放開定住；兩顆各只有一次，第二次放開就下爪
function press(n) { if (claw.st === 'aim' && claw.axis === n) claw.pressing = true; }
function release(n) {
  if (claw.st !== 'aim' || claw.axis !== n || !claw.pressing) return;
  claw.pressing = false;
  if (n === 0) { claw.axis = 1; say('再按住「↑」決定前後，放開就下爪'); sfx([[660, 0, .05]]); }
  else drop();
}
function topUnderClaw() {
  let top = 0;
  for (const b of bears) for (const q of b.p) if (Math.hypot(q.x - claw.x, q.z - claw.z) < q.r + 2.5) top = Math.max(top, q.y + q.r);
  return top;
}
function grab() {   // 爪子合起來：找爪心附近最靠近的部位
  let best = null, bs = Infinity;
  for (const bear of bears) bear.p.forEach((q, i) => {
    const dh = Math.hypot(q.x - claw.x, q.z - claw.z), dv = claw.y - 5 - q.y;
    if (dh > GRAB_R || dv < -7 || dv > 9) return;
    const score = dh + Math.abs(dv) * .55;
    if (score < bs) { bs = score; best = { bear, i, part: q.part }; }
  });
  if (!best) { say('什麼都沒抓到'); return; }
  claw.held = best;
  claw.slipAt = claw.strong || HOLDS.has(best.part) ? null : claw.y + 7 + Math.random() * 12;   // 抓到耳朵／手腳：抬起一點就滑掉
  say(`抓到${best.part}了`);
}
const approach = (v, to, d) => (Math.abs(to - v) <= d ? to : v + Math.sign(to - v) * d);
function clawTick(dt) {
  const c = claw;
  if (c.st === 'aim') {
    if (jp()) {
      if (c.pressing && c.axis === 0) c.x = Math.min(bridge.AIM.xMax, c.x + bridge.AIM.vx * dt);
      else if (c.pressing) c.z = Math.max(bridge.AIM.zMin, c.z - bridge.AIM.vz * dt);
    } else {
      const dir = (keys.r ? 1 : 0) - (keys.l ? 1 : 0), v = 26 * dt * dir;
      if (view === 'front') c.x = Math.max(6, Math.min(W - 6, c.x + v));
      else c.z = Math.max(6, Math.min(D - 6, c.z + (view === 'left' ? v : -v)));   // 左側看：畫面右邊＝往玻璃；右側看：畫面右邊＝往裡面
    }
    c.time -= dt;
    if (c.time <= 0) drop();
  } else if (jp()) {
    if (c.st !== 'idle') bridge.tick(sim, c, dt, finish);
  } else if (c.st === 'spread') {   // 先把爪子張開再下去
    c.t += dt; c.open = Math.min(1, IDLE_OPEN + (1 - IDLE_OPEN) * c.t / .45);
    if (c.t >= .65) { c.st = 'down'; c.t = 0; }
  } else if (c.st === 'down') {
    c.y -= 34 * dt;
    const stop = Math.max(9, topUnderClaw() - 1);
    if (c.y <= stop) { c.st = 'close'; c.t = 0; }
  } else if (c.st === 'close') {
    c.t += dt; c.open = Math.max(0, 1 - c.t / .8);   // 慢慢合起來
    if (c.t >= 1) { grab(); c.st = 'up'; }
  } else if (c.st === 'up') {
    c.y = approach(c.y, TOP, 24 * dt);
    if (c.held && c.slipAt != null && c.y >= c.slipAt) { say(`${c.held.part}太滑，掉下去了…`); sfx([[330, 0, .05], [220, .05, .1]]); c.held = null; c.open = .35; }
    if (c.y === TOP) { c.st = 'carry'; c.t = 0; }
  } else if (c.st === 'carry') {
    c.t += dt;
    if (c.t < .5) return;
    c.x = approach(c.x, HOME.x, 22 * dt); c.z = approach(c.z, HOME.z, 22 * dt);
    if (c.x === HOME.x && c.z === HOME.z) { c.st = 'release'; c.t = 0; }
  } else if (c.st === 'release') {
    c.t += dt; c.open = Math.min(1, c.t / .4);
    if (c.t > .1) c.held = null;
    if (c.t > 2.2) finish();
  }
}

const homeOf = () => jp() ? bridge.HOME : HOME;
const empty = () => jp() ? !sim || sim.box.gone : !bears.length;
const emptyMsg = () => jp() ? '禮盒已經拿到了！離開再入座就會重擺' : '娃娃全被夾光了！離開再入座就會補滿';
function boxFell() {   // 日式機：禮盒掉下去。投幣結束後才滑下去的也算
  const prize = M.prizes.find(p => (p.row || 0) === sim.box.row) || M.prizes[0];
  got.push(prize); say(`拿到${prize.name}了！`); sfx([[660, 0, .08], [880, .08, .08], [1175, .16, .2]]);
  if (claw.st === 'idle') finish();
}
function finish() {
  claw.st = 'idle'; claw.open = IDLE_OPEN;
  if (!got.length && jp()) { say('盒子還撐著，再投一次繼續挪'); return; }
  if (!got.length) {
    fails++;
    say(`沒夾到（連續 ${fails} 次${fails >= PITY ? '，下次爪力加強' : ''}）`);
    return;
  }
  fails = 0; total += got.length;
  const notes = [], clear = !jp() && !bears.length ? 1 : 0;   // 日式機只有一盒，不算「清台」
  try { deps?.report?.(got.length, clear, jp() ? 'bridge' : undefined, coins); } catch (e) { console.warn('claw report:', e); }   // 日式機一局只有一盒，coins＝這盒花了幾幣
  if (clear) notes.push('清台成功！');
  for (const prize of got) {
    try { const info = deps?.grant?.(M, prize) || {}; if (info.note) notes.push(info.note); } catch (e) { console.warn('claw grant:', e); }
  }
  showResult(got, notes);
}

// ---- 畫面 ----
const VW = 96, VH = 120, GROUND = 105;
// 場景 sc＝{ bears, claw:{x,y,z,open}, view, aim, time, total }：自己玩的、觀戰的、大螢幕的都畫這一份
// 回 { sx, sy, s, depth }：depth 越大越遠（遠的略小、略高）
function project(view, x, y, z) {
  const u = view === 'front' ? x : view === 'left' ? z : D - z;
  const span = view === 'front' ? W : D, depth = view === 'front' ? D - z : view === 'left' ? x : W - x;
  const s = 1 - depth * .0022;
  return { sx: VW / 2 + (u - span / 2) * s, sy: GROUND - y * s - depth * .2, s, depth };
}
function quad(g, view, pts, fill, stroke) {
  g.beginPath();
  pts.forEach(([x, y, z], i) => { const p = project(view, x, y, z); g[i ? 'lineTo' : 'moveTo'](p.sx, p.sy); });
  g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = .6; g.stroke(); }
}
function drawBear(g, view, b) {
  const head = b.p[0], body = b.p[4], L = b.p[7], R = b.p[8];
  let ux = head.x - body.x, uy = head.y - body.y, uz = head.z - body.z;
  let rx = R.x - L.x, ry = R.y - L.y, rz = R.z - L.z;
  const ul = Math.hypot(ux, uy, uz) || 1, rl = Math.hypot(rx, ry, rz) || 1;
  ux /= ul; uy /= ul; uz /= ul; rx /= rl; ry /= rl; rz /= rl;
  const fx = ry * uz - rz * uy, fz = rx * uy - ry * ux;   // 臉朝向＝右×上
  const toCam = view === 'front' ? fz : view === 'left' ? -fx : fx;
  const toRight = view === 'front' ? fx : view === 'left' ? fz : -fz;
  const col = Math.abs(toCam) >= Math.abs(toRight) ? (toCam > 0 ? 0 : 2) : (toRight < 0 ? 1 : 3);
  const upR = view === 'front' ? ux : view === 'left' ? uz : -uz, proj = Math.hypot(upR, uy);
  if (proj > .3) b.angle = Math.atan2(upR, uy);   // 頭正對或背對鏡頭時角度不穩，沿用上一個
  const k = BEAR.lift, p = project(view, body.x + (head.x - body.x) * k, body.y + (head.y - body.y) * k, body.z + (head.z - body.z) * k);
  g.save();
  g.translate(p.sx, p.sy);
  g.rotate(b.angle);
  g.scale(p.s * 1.08, p.s * 1.08 * Math.max(.72, Math.min(1, proj)));
  if (sheet.complete && sheet.naturalWidth) g.drawImage(sheet, col * CW, (b.prize.row || 0) * CH, CW, CH, BEAR.ox, BEAR.oy, CW, CH);
  g.restore();
}
function drawClaw(g, view, c) {
  const top = project(view, c.x, TOP + 12, c.z), hub = project(view, c.x, c.y, c.z), s = hub.s;
  g.strokeStyle = '#8d97ac'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(top.sx, top.sy); g.lineTo(hub.sx, hub.sy - 2); g.stroke();
  g.fillStyle = '#c9d2e4'; g.fillRect(hub.sx - 3 * s, hub.sy - 4 * s, 6 * s, 4 * s);
  // 張開：關節外撇、爪尖寬；合起：爪尖幾乎碰在一起
  const elbow = 4.5 + c.open * 5.5, tip = .7 + c.open * 7.3, low = 11 - c.open * 1.5;
  g.strokeStyle = '#e8eef8'; g.lineWidth = 1.5; g.lineJoin = 'round';
  for (const side of [-1, 1]) {
    g.beginPath();
    g.moveTo(hub.sx + side * 2 * s, hub.sy);
    g.lineTo(hub.sx + side * elbow * s, hub.sy + 5 * s);
    g.lineTo(hub.sx + side * tip * s, hub.sy + low * s);
    g.stroke();
  }
}
function paint(g, sc) {
  const { view, claw: c } = sc;
  if (jp()) { bridge.paint(g, sc, textures[current], SCALE, VIEW_NAMES[view]); return; }
  g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, VW, VH);
  g.fillStyle = '#1c2030'; g.fillRect(0, 0, VW, VH);
  // 箱子：後牆、地板、洞口
  const sideWall = x => [[x, 0, D], [x, 0, 0], [x, TOP, 0], [x, TOP, D]];
  const back = view === 'front' ? [[0, 0, 0], [W, 0, 0], [W, TOP, 0], [0, TOP, 0]] : sideWall(view === 'left' ? W : 0);
  quad(g, view, back, '#242b44', '#3a4466');
  quad(g, view, [[0, 0, 0], [W, 0, 0], [W, 0, D], [0, 0, D]], '#3b3150', '#5a4c78');
  quad(g, view, [[0, 0, D - CHUTE], [CHUTE, 0, D - CHUTE], [CHUTE, 0, D], [0, 0, D]], '#0b0b10', '#ffd76a');
  // 爪子在地上的影子（對位置用）
  const sh = project(view, c.x, 0, c.z);
  g.fillStyle = 'rgba(0,0,0,.4)'; g.beginPath(); g.ellipse(sh.sx, sh.sy, 5 * sh.s, 1.6 * sh.s, 0, 0, Math.PI * 2); g.fill();
  // 熊與爪子依深度由遠到近畫
  const items = sc.bears.map(b => ({ d: project(view, b.cx, b.cy, b.cz).depth, f: () => drawBear(g, view, b) }));
  items.push({ d: project(view, c.x, c.y, c.z).depth - 3, f: () => drawClaw(g, view, c) });
  items.sort((a, b) => b.d - a.d).forEach(it => it.f());
  // 洞口擋板（玻璃）
  const glass = 'rgba(160,210,255,.16)', edge = 'rgba(190,225,255,.7)';
  quad(g, view, [[CHUTE, 0, D - CHUTE], [CHUTE, 0, D], [CHUTE, LIP, D], [CHUTE, LIP, D - CHUTE]], glass, edge);
  quad(g, view, [[0, 0, D - CHUTE], [CHUTE, 0, D - CHUTE], [CHUTE, LIP, D - CHUTE], [0, LIP, D - CHUTE]], glass, edge);
  g.fillStyle = '#ffd76a'; g.font = '6px sans-serif'; g.textBaseline = 'top';
  g.textAlign = 'left'; g.fillText(VIEW_NAMES[view], 3, 3);
  g.textAlign = 'right'; g.fillText(sc.aim ? `剩 ${sc.time} 秒` : `夾到 ${sc.total} 隻`, VW - 3, 3);
}
// ---- 快照（玩的人送出、觀戰者與大螢幕照著畫）----
const SNAP_PARTS = [0, 4, 7, 8], VIEW_KEYS = Object.keys(VIEW_NAMES);   // 畫熊只需要頭、身體、左右手
const q10 = n => Math.max(-2000, Math.min(9999, Math.round(n * 10)));
function snapshot() {
  const st = claw.st === 'idle' ? 0 : claw.st === 'aim' ? 1 : 2, tm = Math.max(0, Math.min(60, Math.ceil(claw.time))), v = VIEW_KEYS.indexOf(view), n = Math.min(9999, total);
  const pos = [q10(claw.x), q10(claw.y), q10(claw.z)];
  if (jp()) return { a: 'cms', b: bridge.snapItem(sim), c: [...pos, bridge.packArms(sim)], v, st, tm, n };
  const b = [];
  for (const bear of bears) { b.push(bear.prize.row || 0); for (const i of SNAP_PARTS) { const p = bear.p[i]; b.push(q10(p.x), q10(p.y), q10(p.z)); } }
  return { a: 'cms', b, c: [...pos, q10(claw.open)], v, st, tm, n };
}
const emptyScene = () => ({ bears: [], box: null, row: 0, claw: { x: homeOf().x, y: TOP, z: homeOf().z, open: IDLE_OPEN }, view: 'front', aim: false, time: 0, total: 0 });
function applySnap(sc, m) {
  const [x, y, z, open] = m.c;
  sc.view = VIEW_KEYS[m.v] || 'front'; sc.aim = m.st === 1; sc.time = m.tm; sc.total = m.n;
  if (jp()) {
    sc.box = bridge.boxFromSnap(m.b); sc.row = sc.box?.row ?? sc.row;
    sc.claw = { x: x / 10, y: y / 10, z: z / 10, arms: bridge.unpackArms(open) };
    return;
  }
  const old = sc.bears;
  sc.bears = [];
  for (let k = 0; k + 12 < m.b.length; k += 13) {
    const p = [];
    SNAP_PARTS.forEach((i, j) => { const o = k + 1 + j * 3; p[i] = { x: m.b[o] / 10, y: m.b[o + 1] / 10, z: m.b[o + 2] / 10 }; });
    sc.bears.push({ prize: { row: m.b[k] }, angle: old[k / 13]?.angle || 0, p, cx: p[4].x, cy: p[4].y, cz: p[4].z });
  }
  sc.claw = { x: x / 10, y: y / 10, z: z / 10, open: open / 10 };
}
function setView(v) {
  view = v;
  for (const [k, b] of Object.entries(ui.views)) b.classList.toggle('on', k === v);
}
function toggleView() { const list = Object.keys(VIEW_NAMES); setView(list[(list.indexOf(view) + 1) % list.length]); }
function main() { if (!seat() || !ui.result.classList.contains('hidden')) return; if (claw.st === 'idle') insertCoin(); else drop(); }
function syncButtons() {
  if (!seat()) return;
  const aim = claw.st === 'aim', idle = claw.st === 'idle';
  if (jp()) {   // 輪到哪顆鈕才能按哪顆
    ui.bx.disabled = !(aim && claw.axis === 0); ui.bz.disabled = !(aim && claw.axis === 1);
    ui.go.disabled = !idle;
    return;
  }
  const label = idle ? '投幣' : '下爪';
  if (ui.go.textContent !== label) ui.go.textContent = label;
  ui.go.disabled = !(aim || idle);
  ui.bl.disabled = ui.br.disabled = !aim;
}

function showResult(prizes, notes) {
  ui.result.innerHTML = '';
  const card = el('div', 'cl-card'), row = el('div', 'cl-got');
  const [iw, ih] = jp() ? [14, 19] : [CW, CH];   // 圖表一格
  const rows = sheet.naturalHeight ? Math.round(sheet.naturalHeight / ih) : 1;
  for (const p of prizes) {
    const item = el('div', 'cl-item'), im = el('div', 'cl-ico');
    im.style.cssText = `width:${iw * 4}px;height:${ih * 4}px;background:url(${p.sheet}) no-repeat;background-size:400% ${rows * 100}%;background-position:0% ${rows > 1 ? (p.row || 0) / (rows - 1) * 100 : 0}%;image-rendering:pixelated`;
    item.append(im, el('div', 'cl-name', p.name));
    row.appendChild(item);
  }
  card.append(el('div', 'cl-get', jp() ? '掉下來了！' : '夾到了！'), row);
  for (const n of notes) card.appendChild(el('div', 'cl-note', n));
  const again = el('button', 'ff-btn', '再玩一次'); again.onclick = () => { ui.result.classList.add('hidden'); say(empty() ? emptyMsg() : '按「投幣」開始'); };
  const close_ = el('button', 'ff-btn', '離開'); close_.onclick = () => deps.exit?.();
  const btns = el('div', 'cl-btns'); btns.append(again, close_); card.appendChild(btns);
  ui.result.appendChild(card); ui.result.classList.remove('hidden');
}

let last = 0, acc = 0, sentAt = 0;
function loop(ts) {
  if (!ui?.wrap.isConnected) { raf = 0; return; }
  raf = requestAnimationFrame(loop);
  const dt = Math.min(.1, (ts - (last || ts)) / 1000); last = ts;
  if (!seat()) {   // 觀戰：照快照畫，視角自己選
    paint(ui.g, { ...spec, view });
    return;
  }
  acc += dt;
  while (acc >= 1 / 60) { clawTick(1 / 60); if (!jp()) step(1 / 60); else if (bridge.step(sim, claw, 1 / 60)) boxFell(); acc -= 1 / 60; }
  const common = { view, aim: claw.st === 'aim', time: Math.ceil(claw.time), total };
  paint(ui.g, jp() ? { ...common, box: sim.box.gone ? null : sim.box, row: sim.box.row, claw: { x: claw.x, y: claw.y, z: claw.z, arms: sim.beta } } : { ...common, bears, claw });
  syncButtons();
  if (ts - sentAt >= 100) { sentAt = ts; deps.send?.(snapshot()); }
}

function build() {
  ui = { views: {} };
  ui.wrap = el('div', 'pb-wrap cl-wrap');
  ui.cv = el('canvas', 'cl-cv'); ui.cv.width = VW * SCALE; ui.cv.height = VH * SCALE; ui.cv.style.setProperty('--ar', String(VW / VH)); ui.g = ui.cv.getContext('2d');
  ui.result = el('div', 'cl-result hidden'); ui.wrap.append(ui.cv, ui.result);
  ui.msg = el('div', 'cl-msg');
  ui.coins = el('div', 'cl-coins');
  ui.viewRow = el('div', 'cl-views');
  Object.entries(VIEW_NAMES).forEach(([k, name], i) => { const b = el('button', 'ff-btn small', `${name}（${i + 1}）`); b.onclick = () => { b.blur(); setView(k); }; ui.views[k] = b; ui.viewRow.appendChild(b); });
  ui.ctl = el('div', 'cl-ctl');
  const hold = (b, k) => { const on = e => { e.preventDefault(); keys[k] = true; }, off = () => { keys[k] = false; }; b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off); };
  ui.bl = el('button', 'ff-btn cl-mv', '◀'); ui.br = el('button', 'ff-btn cl-mv', '▶'); ui.go = el('button', 'ff-btn cl-go', '投幣');
  hold(ui.bl, 'l'); hold(ui.br, 'r'); ui.go.onclick = () => { ui.go.blur(); main(); };
  ui.ctl.append(ui.bl, ui.go, ui.br);
  // 日式機的兩顆鈕：按住移動、放開定住（手指滑出按鈕也算放開）
  const push = (b, n) => {
    b.addEventListener('pointerdown', e => { e.preventDefault(); press(n); });
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(t, () => release(n));
  };
  ui.bx = el('button', 'ff-btn cl-mv cl-jp', '→'); ui.bz = el('button', 'ff-btn cl-mv cl-jp', '↑');
  push(ui.bx, 0); push(ui.bz, 1);
  addEventListener('blur', () => { release(0); release(1); });
  ui.hint = el('div', 'cl-hint');
  addEventListener('keydown', e => {   // Esc（離開）由 main.js 的牌桌處理
    if (!ui.wrap.isConnected || !ui.wrap.getClientRects().length) return;
    const k = e.key.toLowerCase();
    if (k === 'v') toggleView();
    else if (k === '1') setView('left');
    else if (k === '2') setView('front');
    else if (k === '3') setView('right');
    else if (!seat()) return;
    else if (jp() && (k === 'arrowright' || k === 'd')) { if (!e.repeat) press(0); }
    else if (jp() && (k === 'arrowup' || k === 'w')) { if (!e.repeat) press(1); }
    else if (jp() && (k === 'arrowleft' || k === 'a')) return;
    else if (k === 'arrowleft' || k === 'a') keys.l = true;
    else if (k === 'arrowright' || k === 'd') keys.r = true;
    else if (k === ' ' || k === 'arrowdown' || k === 's' || k === 'enter') { if (!e.repeat && !(jp() && claw.st !== 'idle')) main(); }
    else return;
    e.preventDefault();
  });
  addEventListener('keyup', e => { const k = e.key.toLowerCase(); if (jp()) { if (k === 'arrowright' || k === 'd') release(0); else if (k === 'arrowup' || k === 'w') release(1); } if (k === 'arrowleft' || k === 'a') keys.l = false; if (k === 'arrowright' || k === 'd') keys.r = false; });
}

// ---- 對外 ----
function use(id) {   // 換機台：規格與圖表一起換
  current = id; M = DB.machines[id]; sheet = sheets[id];
}
export const ready = (id = 'claw') => !!sheets[id];
export function load(id = 'claw') {   // 讀機台資料與娃娃圖（各讀一次）；回 true＝可以畫了
  loading[id] ||= (async () => {
    DB ||= await fetch('assets/claw/claw.json').then(r => r.json());
    const img = new Image(); img.src = DB.machines[id].prizes[0].sheet;
    await img.decode();
    if (DB.machines[id].faces) {   // 立體盒子的貼圖表（日式機）
      const t = new Image(); t.src = DB.machines[id].faces;
      await t.decode();
      textures[id] = t;
    }
    sheets[id] = img;
    if (!M) use(id);
    return true;
  })().catch(err => { console.warn('claw:', err); delete loading[id]; return false; });
  return loading[id];
}
// 把畫面放進牌桌面板（box）。牌桌每次更新都會重呼叫；同一個 t0＋身分不會重擺娃娃。要先 load()
export function mount(box, d) {
  deps = d;
  const id = d.machine || 'claw';
  use(id);
  if (!ui) build();
  const k = `${id}:${d.t0}:${d.role}`;
  if (k !== key) {
    key = k; ui.result.classList.add('hidden');
    Object.assign(claw, { x: homeOf().x, z: homeOf().z, y: TOP, open: IDLE_OPEN, st: 'idle', held: null, time: 0, axis: 0, pressing: false });
    keys.l = keys.r = false; fails = 0; total = 0; coins = 0; got = []; last = 0; acc = 0; showCoins();
    spec = emptyScene();
    if (seat()) { newPile(); say('按「投幣」開始'); } else say('觀戰中');
    setView('front');
    ui.ctl.replaceChildren(...(jp() ? [ui.go, ui.bx, ui.bz] : [ui.bl, ui.go, ui.br]));
    if (jp()) ui.go.textContent = '投幣';
    ui.hint.textContent = !seat() ? '1／2／3 或 V 換視角' : jp() ? `投幣後按住「→」往右、放開定住，再按住「↑」往裡、放開就下爪（各一次，限 ${ROUND_S} 秒）。爪子抬不起整盒：抬一端、轉、推，讓它從竿子間掉下去。　→／D、↑／W　1／2／3 或 V 換視角　空白 投幣` : `投幣後 ${ROUND_S} 秒內可以隨意換視角、移動爪子；要抓到頭或身體才夾得起來。← → 移動　1／2／3 或 V 換視角　空白／↓ 投幣、下爪`;
  }
  ui.ctl.classList.toggle('hidden', !seat());
  ui.coins.classList.toggle('hidden', !seat());
  box.append(ui.wrap, ui.msg, ui.coins, ui.viewRow, ui.ctl, ui.hint);
  if (!raf) raf = requestAnimationFrame(loop);
}
export function stop() { key = ''; keys.l = keys.r = false; claw.st = 'idle'; claw.held = null; ui?.wrap.remove(); }
export function onSnap(m) { if (spec && !seat()) applySnap(spec, m); }
// 大螢幕轉播：跟著玩的人的視角畫在離屏畫布上
let scr = null;
export function drawScreen(m, id = 'claw') {
  if (!scr) { const cv = el('canvas'); cv.width = VW * SCALE; cv.height = VH * SCALE; scr = { cv, g: cv.getContext('2d'), scene: emptyScene() }; }
  if (m) applySnap(scr.scene, m);
  const prev = [M, sheet, current];   // 自己可能正開著另一台：畫完換回來
  use(id);
  paint(scr.g, scr.scene);
  [M, sheet, current] = prev;
  return scr.cv;
}
export const _debug = () => ({ sim, claw, bears, view, got, fails, spec, step, clawTick, paint, main, setView, press, release });   // 測試用
