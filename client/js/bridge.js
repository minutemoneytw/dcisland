// 渡橋台（原日式夾娃娃機）的「橋渡し」（2026-12-15 使用者要求）：兩根橫竿（左右走向、前後平行、同高）上架著一個長方形禮盒，竿子下面是空的落下口。
// 用兩爪把盒子抬一端、拖、推、轉，挪到從兩竿之間（或竿外）掉下去才算拿到。爪力有限（提不起整個盒子），沒有保底。
// 由 claw.js 呼叫（claw.json 的 style 'jp'）；這裡是物理、爪子流程與畫面，不碰 DOM 與網路。
// 世界座標同 claw.js：X 右、Y 上、Z 朝正面玩家。盒子是剛體（位置式解算 XPBD，重力、摩擦）；爪子左右各一支爪臂，繞爪座的軸轉。
export const W = 84, D = 50, TOP = 84;
export const HALF = [9, 6, 17];                 // 盒子半寬（左右）、半高、半長（前後）
export const ROD_Y = 26, ROD_R = 1.2, ROD_GAP = 24;
export const RODS = [D / 2 - ROD_GAP / 2, D / 2 + ROD_GAP / 2];   // 兩根竿子的 z（後、前）
export const HOME = { x: 13, z: D - 7 };        // 爪子起點（左前方）：→ 往右、↑ 往裡
export const AIM = { vx: 18, vz: 14, xMax: W - 8, zMin: 9 };

const G = 420, SUB = 16, FELL_Y = -22;
const ARM_R = 1.1, HINGE = 3;
const ARM = [[0, 0], [10, -9], [8, -20], [1, -23]];   // 右爪臂（相對軸心、合起時）：軸→肘→膝→尖（往內勾）。左爪臂左右鏡射
const OPEN = .6, CLOSED = -.14, REST = .06, SPLAY = 1.2;   // 爪臂角度（弧度，正＝張開）；SPLAY＝爪尖壓到盒頂時最多被撐到多開
const HUB_M = .42;                              // 爪子的重量（盒子＝1）：下降時靠自重壓在盒子上
export const HOLD = .28;                        // 一支爪臂撐得住的力（盒子重量的幾倍）：超過就被撐開 → 抬得起一端、提不起整盒
const DOWN_V = 20, UP_V = 14, LOW_Y = ROD_Y + 18;
const MU_ROD = .9, MU_CLAW = .68, MU_WALL = .2;   // 2026-12-15 使用者要求稍微加大磨擦（原 .75／.55）

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
export const rot = (q, v) => { const [x, y, z, w] = q, t = mul(cross([x, y, z], v), 2); return add(add(v, mul(t, w)), cross([x, y, z], t)); };
const inv = (q, v) => rot([-q[0], -q[1], -q[2], q[3]], v);
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const norm = q => { const l = Math.hypot(...q) || 1; return q.map(n => n / l); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const approach = (v, to, d) => (Math.abs(to - v) <= d ? to : v + Math.sign(to - v) * d);

// 爪臂上的一點（相對爪座）。side＝-1 左、1 右
export function armPoint(side, beta, [rx, ry]) {
  const c = Math.cos(beta), s = Math.sin(beta);
  return [side * (HINGE + rx * c - ry * s), rx * s + ry * c];
}
const REACH = Math.hypot(...HALF);
const ARM_SAMPLES = [];
for (let i = 0; i + 1 < ARM.length; i++) {
  const [a, b] = [ARM[i], ARM[i + 1]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.6);
  for (let k = i ? 1 : 0; k <= n; k++) ARM_SAMPLES.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
}
const HUB_SAMPLES = [[0, -2.5], [-2.4, -1.5], [2.4, -1.5]];

// ---- 盒子與爪子 ----
export function makeSim(row, rnd = Math.random) {
  const yaw = (rnd() - .5) * .1, x = W / 2 + (rnd() - .5) * 4;
  const q = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
  return {
    box: { x: [x, ROD_Y + ROD_R + HALF[1], D / 2 + (rnd() - .5)], q, v: [0, 0, 0], w: [0, 0, 0], px: null, pq: null, row, gone: false },
    asleep: false, still: 0, mode: 'rest', beta: [REST, REST], load: [0, 0], winch: TOP, winchTo: TOP, vy: 0, prev: null,
  };
}
const invI = [3 / (HALF[1] ** 2 + HALF[2] ** 2), 3 / (HALF[0] ** 2 + HALF[2] ** 2), 3 / (HALF[0] ** 2 + HALF[1] ** 2)];   // 質量 1
const invMass = (b, r, n) => { const rn = inv(b.q, cross(r, n)); return 1 + rn[0] * rn[0] * invI[0] + rn[1] * rn[1] * invI[1] + rn[2] * rn[2] * invI[2]; };
function push(b, r, p) {   // 在離重心 r 的地方施一個位置衝量 p
  b.x = add(b.x, p);
  const t = inv(b.q, cross(r, p)), w = rot(b.q, [t[0] * invI[0], t[1] * invI[1], t[2] * invI[2]]);
  const d = qmul([w[0], w[1], w[2], 0], b.q);
  b.q = norm(b.q.map((n, i) => n + .5 * d[i]));
}
// 半徑 r 的球（中心 p）戳進盒子多深：回 { m: 盒子往外指向球的方向, depth, at: 盒子表面接觸點 }
function hit(b, p, r) {
  const R = REACH + r, ex = p[0] - b.x[0], ey = p[1] - b.x[1], ez = p[2] - b.x[2];
  if (ex * ex + ey * ey + ez * ez > R * R) return null;   // 外接球外：一定沒碰到
  const l = inv(b.q, sub(p, b.x)), c = l.map((n, i) => clamp(n, -HALF[i], HALF[i]));
  let m, depth;
  const d = sub(l, c), dist = len(d);
  if (dist > 1e-6) {
    if (dist >= r) return null;
    m = mul(d, 1 / dist); depth = r - dist;
  } else {
    let k = 0, best = Infinity;
    for (let i = 0; i < 3; i++) { const e = HALF[i] - Math.abs(l[i]); if (e < best) { best = e; k = i; } }
    m = [0, 0, 0]; m[k] = Math.sign(l[k]) || 1; c[k] = m[k] * HALF[k]; depth = r + best;
  }
  return { m: rot(b.q, m), depth, at: add(b.x, rot(b.q, c)) };
}
// 盒子沿 n 推開 depth；other＝對方的反質量（0＝推不動），moved＝對方表面這一小步移動了多少（摩擦用）。回位置衝量大小
function contact(b, at, n, depth, mu, other = 0, moved = null) {
  const r = sub(at, b.x), lam = depth / (invMass(b, r, n) + other) * .9;
  let slide = sub(add(b.x, r), add(b.px, rot(b.pq, inv(b.q, r))));
  if (moved) slide = sub(slide, moved);
  push(b, r, mul(n, lam));
  slide = sub(slide, mul(n, dot(slide, n)));
  const s = len(slide);
  if (s > 1e-6) { const t = mul(slide, 1 / s), r2 = sub(at, b.x); push(b, r2, mul(t, -Math.min(s / invMass(b, r2, t), mu * lam))); }
  return lam;
}
function rodContacts(b) {
  for (const z of RODS) {   // 竿子＝左右貫穿的圓柱：先把線段裁到盒子附近，再取兩端與中點
    const a = inv(b.q, sub([0, ROD_Y, z], b.x)), d = inv(b.q, [W, 0, 0]);
    let t0 = 0, t1 = 1;
    for (let i = 0; i < 3; i++) {
      const h = HALF[i] + ROD_R;
      if (Math.abs(d[i]) < 1e-9) { if (Math.abs(a[i]) > h) { t1 = -1; break; } continue; }
      const u = (-h - a[i]) / d[i], v = (h - a[i]) / d[i];
      t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
    }
    if (t1 <= t0) continue;
    const inset = Math.min(ROD_R * 1.3 / W, (t1 - t0) / 2);
    for (const t of [t0 + inset, (t0 + t1) / 2, t1 - inset]) {
      const c = hit(b, [W * t, ROD_Y, z], ROD_R);
      if (c) contact(b, c.at, mul(c.m, -1), c.depth, MU_ROD);
    }
  }
}
function wallContacts(b) {
  for (let i = 0; i < 8; i++) {
    const p = add(b.x, rot(b.q, [i & 1 ? HALF[0] : -HALF[0], i & 2 ? HALF[1] : -HALF[1], i & 4 ? HALF[2] : -HALF[2]]));
    if (p[0] < 0) contact(b, p, [1, 0, 0], -p[0], MU_WALL); else if (p[0] > W) contact(b, p, [-1, 0, 0], p[0] - W, MU_WALL);
    if (p[2] < 0) contact(b, p, [0, 0, 1], -p[2], MU_WALL); else if (p[2] > D) contact(b, p, [0, 0, -1], p[2] - D, MU_WALL);
  }
}
// 爪座與爪臂上的取樣點（世界座標）：[x, y, z, 半徑, 哪一支爪臂（-1＝爪座）]
function clawPoints(sim, c) {
  const out = HUB_SAMPLES.map(([x, y]) => [c.x + x, c.y + y, c.z, 1.8, -1]);
  [-1, 1].forEach((side, k) => {
    for (const s of ARM_SAMPLES) { const [x, y] = armPoint(side, sim.beta[k], s); out.push([c.x + x, c.y + y, c.z, ARM_R, k]); }
  });
  return out;
}
// 走 dt 秒。c＝claw.js 的爪子（x、y、z）。盒子掉下去的那一次回 true
export function step(sim, c, dt) {
  const b = sim.box, h = dt / SUB;
  let fell = false;
  for (let s = 0; s < SUB; s++) {
    // 捲線機：往下放時爪子靠自重跟著（碰到東西就停住、線鬆掉），往上拉一定拉得動
    const up = sim.winchTo > sim.winch;
    sim.winch = approach(sim.winch, sim.winchTo, (up ? UP_V : DOWN_V) * h);
    const y0 = c.y;
    sim.vy -= G * h;
    c.y += sim.vy * h;
    if (c.y <= sim.winch) c.y = sim.winch;
    // 爪臂：朝目標角度轉；合爪時受力超過 HOLD 就被撐開
    for (let k = 0; k < 2; k++) {
      if (sim.mode === 'close') {
        const over = sim.load[k] / (HOLD * G) - 1;
        sim.beta[k] += over > 0 ? Math.min(1, over) * 3 * h : -Math.min(1, -over) * .9 * h;
        sim.beta[k] = clamp(sim.beta[k], CLOSED, SPLAY);
      } else if (sim.mode === 'open' && sim.load[k] > HOLD * G * .5) sim.beta[k] = Math.min(SPLAY, sim.beta[k] + 3 * h);   // 活動關節：爪尖碰到東西就被撐開，爪座繼續往下
      else sim.beta[k] = approach(sim.beta[k], sim.mode === 'open' ? OPEN : REST, 1.3 * h);
    }
    let touched = false;
    if (!b.gone) { b.px = b.x; b.pq = b.q; }
    if (!b.gone && !sim.asleep) {
      b.v[1] -= G * h;
      b.x = add(b.x, mul(b.v, h));
      const d = qmul([b.w[0], b.w[1], b.w[2], 0], b.q);
      b.q = norm(b.q.map((n, i) => n + .5 * h * d[i]));
    }
    const pts = clawPoints(sim, c), load = [0, 0];
    let lift = 0;
    if (!b.gone && Math.hypot(c.x - b.x[0], c.y - 14 - b.x[1], c.z - b.x[2]) < 50) {
      for (let i = 0; i < pts.length; i++) {
        const [x, y, z, r, arm] = pts[i], p = [x, y + lift, z], t = hit(b, p, r);
        if (!t) continue;
        const yields = t.m[1] > 0 ? t.m[1] / HUB_M : 0;   // 從上面壓下去時爪子可以被頂起來，其他方向由馬達撐住
        const moved = sim.prev ? sub([x, y, z], sim.prev[i]) : null;
        const lam = contact(b, t.at, mul(t.m, -1), t.depth, MU_CLAW, yields * t.m[1], moved);
        if (yields) lift += lam * yields;
        touched = true;
        if (arm >= 0) load[arm] += lam;
      }
    }
    for (const [, y, z, r] of pts) {   // 爪子碰到竿子：只會被往上頂
      for (const rz of RODS) {
        const dz = z - rz, min = r + ROD_R;
        if (Math.abs(dz) >= min) continue;
        const top = ROD_Y + Math.sqrt(min * min - dz * dz), py = y + lift;
        if (py < top && py > ROD_Y - .5) lift += (top - py) * .5;
      }
    }
    c.y = Math.min(TOP, c.y + lift);
    sim.vy = clamp((c.y - y0) / h, -UP_V - 40, UP_V);
    sim.prev = pts.map(p => [p[0], p[1], p[2]]);
    for (let k = 0; k < 2; k++) sim.load[k] += (load[k] / (h * h) - sim.load[k]) * Math.min(1, h / .03);
    if (b.gone) continue;
    if (touched) { sim.asleep = false; sim.still = 0; } else if (sim.asleep) continue;
    rodContacts(b);
    wallContacts(b);
    b.v = mul(sub(b.x, b.px), 1 / h);
    const d = qmul(b.q, [-b.pq[0], -b.pq[1], -b.pq[2], b.pq[3]]), k = (d[3] < 0 ? -2 : 2) / h;
    b.w = [d[0] * k, d[1] * k, d[2] * k];
    const v = len(b.v), w = len(b.w);
    b.v = mul(b.v, (v > 90 ? 90 / v : 1) * .9996); b.w = mul(b.w, (w > 7 ? 7 / w : 1) * .998);
    if (b.x[1] < FELL_Y) { b.gone = true; fell = true; }
    // 靜止一段時間就定住（解算的殘餘抖動會讓盒子自己慢慢滑）；爪子一碰到就醒
    sim.still = !touched && v < .25 && w < .03 ? sim.still + h : 0;
    if (sim.still > .5) { sim.asleep = true; b.v = [0, 0, 0]; b.w = [0, 0, 0]; }
  }
  return fell;
}

// ---- 爪子流程：投幣定位後 → 張開 → 下降 → 合起 → 上升 → 回起點放開。c＝claw.js 的爪子物件 ----
export function tick(sim, c, dt, done) {
  if (c.st === 'spread') {
    c.t += dt; sim.mode = 'open';
    if (c.t >= .5) { c.st = 'down'; c.t = 0; sim.winchTo = LOW_Y; }
  } else if (c.st === 'down') {
    c.t += dt;
    if (c.y - sim.winch > .5 || c.y <= LOW_Y + .01 || c.t > 4) { sim.winch = sim.winchTo = c.y; c.st = 'close'; c.t = 0; }   // 被盒子或竿子頂住（線放下去爪子沒跟上）就算碰到了；差一點點頂住也不能卡在這（2026-12-15 實測卡過）
  } else if (c.st === 'close') {
    c.t += dt; sim.mode = 'close';
    if (c.t >= 1.5) { c.st = 'up'; c.t = 0; sim.winch = sim.winchTo = c.y; sim.winchTo = TOP; }
  } else if (c.st === 'up') {
    if (c.y >= TOP - .01) { c.st = 'carry'; c.t = 0; }
  } else if (c.st === 'carry') {
    c.t += dt;
    if (c.t < .4) return;
    c.x = approach(c.x, HOME.x, 20 * dt); c.z = approach(c.z, HOME.z, 20 * dt);
    if (c.x === HOME.x && c.z === HOME.z) { c.st = 'release'; c.t = 0; sim.mode = 'open'; }
  } else if (c.st === 'release') {
    c.t += dt;
    if (c.t > 1) { sim.mode = 'rest'; done(); }
  }
}

// ---- 快照（沿用 cms 的格式：b＝13 個數〔圖列號＋頂、中心、左、右四點〕、c＝爪子 x、y、z、兩爪角度）----
const q10 = n => clamp(Math.round(n * 10), -2000, 9999);
export function snapItem(sim) {
  const b = sim.box;
  if (b.gone) return [];
  const out = [b.row];
  for (const p of [[0, HALF[1], 0], [0, 0, 0], [-HALF[0], 0, 0], [HALF[0], 0, 0]]) out.push(...add(b.x, rot(b.q, p)).map(q10));
  return out;
}
const packAngle = a => clamp(Math.round((a - CLOSED) / (SPLAY - CLOSED) * 98), 0, 98);
export const packArms = sim => packAngle(sim.beta[0]) * 100 + packAngle(sim.beta[1]);
export const unpackArms = n => [Math.floor(n / 100), n % 100].map(v => CLOSED + clamp(v, 0, 98) / 98 * (SPLAY - CLOSED));
function quatFrom(x, y, z) {   // 三根互相垂直的單位軸 → 四元數
  const m00 = x[0], m11 = y[1], m22 = z[2];
  const q = [
    Math.sqrt(Math.max(0, 1 + m00 - m11 - m22)) / 2, Math.sqrt(Math.max(0, 1 - m00 + m11 - m22)) / 2,
    Math.sqrt(Math.max(0, 1 - m00 - m11 + m22)) / 2, Math.sqrt(Math.max(0, 1 + m00 + m11 + m22)) / 2,
  ];
  q[0] = Math.sign(y[2] - z[1] || 1) * q[0]; q[1] = Math.sign(z[0] - x[2] || 1) * q[1]; q[2] = Math.sign(x[1] - y[0] || 1) * q[2];
  return norm(q);
}
export function boxFromSnap(b) {   // b＝13 個數 → 畫圖用的盒子；空的回 null
  if (b.length < 13) return null;
  const at = i => [b[i] / 10, b[i + 1] / 10, b[i + 2] / 10];
  const top = at(1), mid = at(4), up = sub(top, mid), side = sub(at(10), at(7));
  const uy = mul(up, 1 / (len(up) || 1));
  let ux = sub(side, mul(uy, dot(side, uy)));
  ux = mul(ux, 1 / (len(ux) || 1));
  return { x: mid, q: quatFrom(ux, uy, cross(ux, uy)), row: b[0], gone: false };
}

// ---- 畫面 ----
const VW = 96, VH = 120, GROUND = 104, TILT = .42;   // 比熊機俯視多一點，才看得出兩根竿子的前後
export function project(view, x, y, z) {
  const u = view === 'front' ? x : view === 'left' ? z : D - z;
  const span = view === 'front' ? W : D, depth = view === 'front' ? D - z : view === 'left' ? x : W - x;
  const s = 1 - depth * .0022;
  return { sx: VW / 2 + (u - span / 2) * s, sy: GROUND - y * s - depth * TILT, s, depth };
}
function poly(g, view, pts, fill, stroke) {
  g.beginPath();
  pts.forEach(([x, y, z], i) => { const p = project(view, x, y, z); g[i ? 'lineTo' : 'moveTo'](p.sx, p.sy); });
  g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = .6; g.stroke(); }
}
function line(g, view, a, b, w, color) {
  const p = project(view, ...a), q = project(view, ...b);
  g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(p.sx, p.sy); g.lineTo(q.sx, q.sy); g.stroke();
}
// 貼圖（tools/gen_claw_gifts.py 的 giftbox.png）：每列一種配色，依序是 頂面 18×34、側面 34×12、端面 18×12
const TEX = { top: [0, 18, 34], side: [18, 34, 12], end: [52, 18, 12] }, TEX_H = 34;
const [hx, hy, hz] = HALF;
// [貼圖, 明暗, 法線, 貼圖左上角, 右上角, 左下角]（盒子自己的座標）
const FACES = [
  ['top', 0, [0, 1, 0], [-hx, hy, -hz], [hx, hy, -hz], [-hx, hy, hz]],
  ['top', .45, [0, -1, 0], [-hx, -hy, hz], [hx, -hy, hz], [-hx, -hy, -hz]],
  ['end', .14, [0, 0, 1], [-hx, hy, hz], [hx, hy, hz], [-hx, -hy, hz]],
  ['end', .3, [0, 0, -1], [hx, hy, -hz], [-hx, hy, -hz], [hx, -hy, -hz]],
  ['side', .24, [1, 0, 0], [hx, hy, hz], [hx, hy, -hz], [hx, -hy, hz]],
  ['side', .24, [-1, 0, 0], [-hx, hy, -hz], [-hx, hy, hz], [-hx, -hy, -hz]],
];
// part：'back'＝世界座標 z 比 zCut 小（離鏡頭遠）的面、'front'＝比 zCut 大的面（正面看爪子夾在盒子中間時，盒子要被爪子的平面切成前後兩半）
function drawBox(g, view, box, tex, part, zCut) {
  const cam = view === 'front' ? [0, TILT, 1] : view === 'left' ? [-1, TILT, 0] : [1, TILT, 0];
  const at = p => add(box.x, rot(box.q, p));
  for (const [kind, shade, n, a, b, c] of FACES) {
    if (dot(rot(box.q, n), cam) <= .02) continue;
    if (part) { const fz = add(box.x, rot(box.q, [n[0] * hx, n[1] * hy, n[2] * hz]))[2]; if ((part === 'back') !== (fz < zCut + .001)) continue; }
    const [u, tw, th] = TEX[kind], wa = at(a), wb = at(b), wc = at(c), wd = add(wb, sub(wc, wa));
    const p0 = project(view, ...wa), p1 = project(view, ...wb), p2 = project(view, ...wc);
    g.save();
    g.transform((p1.sx - p0.sx) / tw, (p1.sy - p0.sy) / tw, (p2.sx - p0.sx) / th, (p2.sy - p0.sy) / th, p0.sx, p0.sy);
    if (tex.complete && tex.naturalWidth) g.drawImage(tex, u, box.row * TEX_H, tw, th, 0, 0, tw, th);
    g.restore();
    poly(g, view, [wa, wb, wd, wc], shade ? `rgba(14,10,30,${shade})` : null, '#1b1424');
  }
}
// only：'hub'＝吊線與爪座、0／1＝只畫那一支爪臂（側面看要分開排圖層）；不給就整支畫
function drawClaw(g, view, c, only) {
  const hub = project(view, c.x, c.y, c.z), top = project(view, c.x, TOP + 12, c.z), s = hub.s;
  g.lineJoin = 'round'; g.lineCap = 'round';
  if (only === undefined || only === 'hub') {
    g.strokeStyle = '#8d97ac'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(top.sx, top.sy); g.lineTo(hub.sx, hub.sy - 3); g.stroke();
  }
  [-1, 1].forEach((side, k) => {
    if (only !== undefined && only !== k) return;
    // 側面看時兩支爪臂重疊：遠的那支畫暗一點
    const pts = ARM.map(p => { const [x, y] = armPoint(side, c.arms[k], p); return project(view, c.x + x, c.y + y, c.z); });
    const wide = view === 'front' ? 1 : 1.7;   // 側面看到的是爪臂的寬面
    for (const [w, color] of [[2.6 * wide, '#3a4150'], [1.4 * wide, view !== 'front' && (view === 'left') === (side > 0) ? '#aab3c6' : '#eef3fb']]) {
      g.strokeStyle = color; g.lineWidth = w; g.beginPath();
      pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p.sx, p.sy));
      g.stroke();
    }
  });
  if (only !== undefined && only !== 'hub') return;
  g.fillStyle = '#c9d2e4'; g.fillRect(hub.sx - 4 * s, hub.sy - 4 * s, 8 * s, 5 * s);
  g.fillStyle = '#e07a68'; g.fillRect(hub.sx - 4 * s, hub.sy - 2 * s, 8 * s, 1.2 * s);
}
// 後面展示用的同款盒子（裝飾，夾不到）
const SHOW = [];
for (const y of [44, 57]) for (let i = 0; i < 4; i++) SHOW.push({ x: [W / 2 + (i - 1.5) * 19, y, 3], q: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], row: 0 });
// 盒子立起來：原本的頂面（兩條緞帶＋蝴蝶結）朝玩家
function drawShow(g, view, tex, row) {
  g.save();
  if (view === 'front') {
    for (const y of [38, 57]) line(g, view, [4, y - 9.5, 4], [W - 4, y - 9.5, 4], 1.5, '#8d97ac');
    for (let i = 0; i < 4; i++) for (const y of [38, 57]) {
      const x = W / 2 + (i - 1.5) * 19, a = project(view, x - 8, y + 9, 2), b = project(view, x + 8, y - 9, 2);
      if (tex.complete && tex.naturalWidth) g.drawImage(tex, 0, row * TEX_H + 8, 18, 18, a.sx, a.sy, b.sx - a.sx, b.sy - a.sy);
      g.strokeStyle = '#1b1424'; g.lineWidth = .6; g.strokeRect(a.sx, a.sy, b.sx - a.sx, b.sy - a.sy);
    }
  } else {   // 側面看：只看得到層板與盒子的厚度
    for (const y of [38, 57]) {
      poly(g, view, [[view === 'left' ? 4 : W - 4, y - 9, 0], [view === 'left' ? 4 : W - 4, y - 9, 6], [view === 'left' ? 4 : W - 4, y + 9, 6], [view === 'left' ? 4 : W - 4, y + 9, 0]], '#4a2a34', '#1b1424');
    }
  }
  g.fillStyle = 'rgba(20,24,44,.38)';   // 壓暗一點，跟台上那一盒分開
  if (view === 'front') { const a = project(view, 0, 68, 2), b = project(view, W, 28, 2); g.fillRect(a.sx, a.sy, b.sx - a.sx, b.sy - a.sy); }
  g.restore();
}
function rodPart(g, view, z, from, to) {
  line(g, view, [from, ROD_Y, z], [to, ROD_Y, z], 2.4, '#5d667f');
  line(g, view, [from, ROD_Y + .5, z], [to, ROD_Y + .5, z], 1.1, '#e3e9f6');
}
// sc＝{ box（null＝已經掉下去）, claw:{x,y,z,arms}, view, row, aim, time, total }
export function paint(g, sc, tex, scale, label) {
  const { view, claw: c, box } = sc;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.imageSmoothingEnabled = false;
  g.lineCap = 'butt';
  g.clearRect(0, 0, VW, VH);
  g.fillStyle = '#1c2030'; g.fillRect(0, 0, VW, VH);
  const side = x => [[x, 0, D], [x, 0, 0], [x, TOP, 0], [x, TOP, D]];
  const back = view === 'front' ? [[0, 0, 0], [W, 0, 0], [W, TOP, 0], [0, TOP, 0]] : side(view === 'left' ? W : 0);
  poly(g, view, back, '#242b44', '#3a4466');
  drawShow(g, view, tex, sc.row);
  // 落下口：整個台面是空的，只有邊框
  poly(g, view, [[0, 0, 0], [W, 0, 0], [W, 0, D], [0, 0, D]], '#0b0b10', '#ffd76a');
  poly(g, view, [[4, 0, 4], [W - 4, 0, 4], [W - 4, 0, D - 4], [4, 0, D - 4]], '#050508');
  for (const z of RODS) for (const x of [1.5, W - 1.5]) line(g, view, [x, 0, z], [x, ROD_Y, z], 1.6, '#6b7490');   // 竿子兩端的支架
  // 爪子的影子：落在盒子上面或竿子的高度，用來對位置
  const under = box && Math.abs(c.x - box.x[0]) < 11 && Math.abs(c.z - box.x[2]) < 17 ? box.x[1] + HALF[1] : ROD_Y;
  const floor = project(view, c.x, 0, c.z);
  g.fillStyle = 'rgba(255,215,106,.35)'; g.beginPath(); g.ellipse(floor.sx, floor.sy, 5 * floor.s, 1.6 * floor.s, 0, 0, Math.PI * 2); g.fill();
  // 爪子與盒子、竿子的前後：照深度（離鏡頭遠的先畫）。爪子在盒子中心後面就被盒子擋住，伸進兩根竿子之間時會被前面那根竿子擋住
  const shadow = () => { const p = project(view, c.x, under, c.z); g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(p.sx, p.sy, 4 * p.s, 1.5 * p.s, 0, 0, Math.PI * 2); g.fill(); };
  if (view === 'front') {
    const sunk = box && box.x[1] < ROD_Y + 3, bz = box ? box.x[2] : 0;
    const ops = [{ z: RODS[0], f: () => rodPart(g, view, RODS[0], 0, W) }, { z: sunk ? RODS[1] : bz - .1, f: () => rodPart(g, view, RODS[1], 0, W) }, { z: c.z, f: () => drawClaw(g, view, c) }];
    if (sc.aim) ops.push({ z: c.z - .01, f: shadow });   // 影子貼在爪子正後面
    const mid = box && !sunk && Math.abs(c.z - bz) < HALF[2] + 4 && Math.abs(c.x - box.x[0]) < HALF[0] + 14;   // 爪子在盒子上面：爪子的平面把盒子切成前後兩半
    if (mid) { ops.push({ z: c.z - .02, f: () => drawBox(g, view, box, tex, 'back', c.z) }); ops.push({ z: c.z + .02, f: () => drawBox(g, view, box, tex, 'front', c.z) }); }
    else if (box) ops.push({ z: sunk ? bz - .2 : bz, f: () => drawBox(g, view, box, tex) });
    ops.sort((p, q) => p.z - q.z).forEach(o => o.f());
  } else {   // 側面看：沿視線（x）由遠到近排——遠的爪臂＜盒子＜近的爪臂；兩根竿子是沿視線的長條，在每個物件的位置切開，各段跟著物件排前後
    const dep = x => (view === 'left' ? x : W - x), unDep = d => (view === 'left' ? d : W - d);
    const items = [];
    if (box) items.push({ d: dep(box.x[0]), f: () => drawBox(g, view, box, tex) });
    items.push({ d: dep(c.x), f: () => drawClaw(g, view, c, 'hub') });
    [-1, 1].forEach((sd, k) => {   // 爪臂的位置用實際各點的平均（張開時離爪座遠得多），才排得出「左爪臂＜盒子＜右爪臂」
      const ax = ARM.reduce((n, p) => n + armPoint(sd, c.arms[k], p)[0], 0) / ARM.length;
      items.push({ d: dep(c.x + ax), f: () => drawClaw(g, view, c, k) });
    });
    if (sc.aim) items.push({ d: dep(c.x) + .1, f: shadow });
    const cuts = [...new Set([0, W, ...items.map(o => clamp(unDep(o.d), 0, W))])].sort((p, q) => p - q);
    for (const z of RODS) for (let i = 0; i + 1 < cuts.length; i++) items.push({ d: dep((cuts[i] + cuts[i + 1]) / 2), f: () => rodPart(g, view, z, cuts[i], cuts[i + 1]) });
    items.push({ d: -1, f: () => { for (const z of RODS) { const p = project(view, view === 'left' ? 0 : W, ROD_Y, z); g.fillStyle = '#e3e9f6'; g.beginPath(); g.arc(p.sx, p.sy, 1.7, 0, Math.PI * 2); g.fill(); } } });
    items.sort((p, q) => q.d - p.d).forEach(o => o.f());
  }
  g.fillStyle = '#ffd76a'; g.font = '6px sans-serif'; g.textBaseline = 'top';
  g.textAlign = 'left'; g.fillText(label, 3, 3);
  g.textAlign = 'right'; g.fillText(sc.aim ? `剩 ${sc.time} 秒` : `拿到 ${sc.total} 個`, VW - 3, 3);
}
