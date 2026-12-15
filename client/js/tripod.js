// 轉燈收竿機（トライポッド，2026-12-15 使用者要求）：燈繞著圓圈一顆顆亮，亮到某根竿子那顆的瞬間按下去，竿子收起來；
// 托盤少了支撐就往那邊傾，上面的禮盒滑落掉進洞裡＝拿到。資料在 assets/claw/claw.json 的 machines.tripod（共用夾娃娃機的樣式 .cl-*）。
// deps：canPlay(M) → {ok, reason}（按「投幣」時問）、grant(M, prize)（掉下去一個呼叫一次）、sfx(list)、exit()、report(n, clear)、t0、role。
// 禮盒與托盤是 3D 剛體（位置式解算 XPBD），畫面只用 2D 圖：世界座標 X 右、Y 上、Z 朝玩家，投影 sx＝64＋x、sy＝105＋z×0.48－y。
// 觀戰與大螢幕轉播（2026-12-16）：玩的人每 0.1 秒送快照 cms（沿用夾娃娃機的訊息，伺服器沒有新東西）：b＝每個禮盒 13 個整數（圖列號、中心×10、右向軸×1000、上向軸×1000、補 3 個 0），
// c＝[傾斜×1000, 托盤下沉×10, 燈位置×10, 狀態碼（狀態×64＋命中的竿子+1 ×8＋三根竿子收起來的位元）]，tm＝剩幾秒、n＝拿到幾個；觀戰端不跑物理，照快照擺。
let M = null, deps = null, ui = null, sheet = null, raf = 0, loading = null, key = '', coins = 0;   // coins：這一局（入座到離開）投了幾次幣

const VW = 128, VH = 150, SCALE = 4, CX = 64, CY = 105, TILT = .48;
const RING = 56, LAMPS = 24, LAMP_HZ = 20, WAIT_S = 20;   // 燈圈半徑、燈數、每秒走幾顆（每收一根再快 20%；2026-12-15 使用者要求加快，原本 8）、不按的話幾秒後算沒中
const RODS = [{ lamp: 6, color: '#ff5a4e', name: '紅' }, { lamp: 14, color: '#4fd06a', name: '綠' }, { lamp: 22, color: '#4fa8ff', name: '藍' }];
const PLATE_R = 30, PLATE_FLAT = 1.9, PIVOT_R = 19, PLATE_Y = 2;   // 托盤是橢圓：前後方向是左右的 1/PLATE_FLAT           // 托盤半徑、竿子頂住托盤的位置（離中心）、托盤頂面高度
const HALF = [7.4, 5.4, 5.2], G = 260, SUB = 14, FALL_Y = -46;
const FRONT_TILT = .14;   // 收掉正前方那根時的傾斜角（盒子排成左右一列，朝前傾斜會讓整排一起滑，所以要比兩側小很多）
const MAX_PUSH = .35, MAX_V = 110, MAX_W = 10, MU_MIN = .5, MU_MAX = 1.5;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const lampAt = (i, k = 1) => { const a = 2 * Math.PI * i / LAMPS; return [Math.cos(a) * RING * k, Math.sin(a) * RING * k]; };

// ---- 向量與四元數 ----
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const rot = (q, v) => { const [x, y, z, w] = q, t = mul(cross([x, y, z], v), 2); return add(add(v, mul(t, w)), cross([x, y, z], t)); };
const inv = (q, v) => rot([-q[0], -q[1], -q[2], q[3]], v);
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const norm = q => { const l = Math.hypot(...q) || 1; return q.map(n => n / l); };

// ---- 剛體 ----
const I_INV = [3 / (HALF[1] ** 2 + HALF[2] ** 2), 3 / (HALF[0] ** 2 + HALF[2] ** 2), 3 / (HALF[0] ** 2 + HALF[1] ** 2)];   // 質量 1
const SAMPLES = [];   // 8 個角＋12 條邊的中點：拿它們去戳別的盒子與托盤
for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) for (const k of [-1, 0, 1]) if (Math.abs(i) + Math.abs(j) + Math.abs(k) >= 2) SAMPLES.push([i * HALF[0], j * HALF[1], k * HALF[2]]);
const makeBox = (x, y, z, row) => ({ x: [x, y, z], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], px: [x, y, z], pq: [0, 0, 0, 1], row, angle: 0, mu: MU_MIN + Math.random() * (MU_MAX - MU_MIN) });   // mu：每個盒子的摩擦不同（包裝袋、貼紙…），同一個斜度有的滑、有的不滑，才不會一收就全倒
const invMass = (b, r, n) => { const rn = inv(b.q, cross(r, n)); return 1 + rn[0] * rn[0] * I_INV[0] + rn[1] * rn[1] * I_INV[1] + rn[2] * rn[2] * I_INV[2]; };
function push(b, r, p) {   // 在離重心 r 的地方施一個位置衝量 p
  b.x = add(b.x, p);
  const t = inv(b.q, cross(r, p)), w = rot(b.q, [t[0] * I_INV[0], t[1] * I_INV[1], t[2] * I_INV[2]]);
  const d = qmul([w[0], w[1], w[2], 0], b.q);
  b.q = norm(b.q.map((n, i) => n + .5 * d[i]));
}
// 接觸：A 的點 pa 要沿 n 推開 depth（B 可以是 null＝托盤，不會動）。順便用摩擦把切線方向的相對位移吃掉
function contact(A, B, pa, n, depth) {
  depth = Math.min(depth, MAX_PUSH);   // 一次推太多會變成超大的速度，把盒子彈飛
  const ra = sub(pa, A.x), rb = B ? sub(pa, B.x) : null, mu = B ? (A.mu + B.mu) / 2 : A.mu;
  const wa = invMass(A, ra, n), wb = B ? invMass(B, rb, n) : 0, lam = depth / (wa + wb) * .9;
  const moved = (b, r) => sub(add(b.x, r), add(b.px, rot(b.pq, inv(b.q, r))));   // 這一小步裡這個點移動了多少
  let slide = moved(A, ra); if (B) slide = sub(slide, moved(B, rb));
  push(A, ra, mul(n, lam)); if (B) push(B, rb, mul(n, -lam));
  slide = sub(slide, mul(n, dot(slide, n)));
  const s = len(slide);
  if (s > 1e-5) {
    const t = mul(slide, 1 / s), mag = Math.min(s, depth * 1.2 * mu), ta = invMass(A, ra, t), tb = B ? invMass(B, rb, t) : 0, l = mag / (ta + tb) * .8;
    push(A, ra, mul(t, -l)); if (B) push(B, rb, mul(t, l));
  }
}

// ---- 場地狀態 ----
let boxes = [], gone = [], tilt = 0, plateDrop = 0, clock = 0;
let state = { st: 'idle', lamp: 0, t: 0, wait: 0, hit: -1, got: [], total: 0 };
const left = () => RODS.filter((_, i) => !gone[i]).length;
const say = t => { if (ui) ui.msg.textContent = t || ''; };
const showCoins = () => { if (ui?.coins) ui.coins.textContent = `這局已投 ${coins} 幣`; };
const sfx = list => deps?.sfx?.(list);

// 托盤的法線與支點：少一根＝繞另外兩個支點的連線往缺口傾；只剩一根＝掛在那根上大幅傾斜
function platePose() {
  const supports = RODS.map((r, i) => gone[i] ? null : [...lampAt(r.lamp, PIVOT_R / RING)]).filter(Boolean);
  const all = [0, PLATE_Y, 0];
  if (supports.length === 3 || !supports.length) return { o: all, n: [0, 1, 0], c: [0, PLATE_Y - plateDrop, 0] };
  const mid = supports.reduce((s, [x, z]) => [s[0] + x / supports.length, s[1] + z / supports.length], [0, 0]);
  const out = Math.hypot(...mid) || 1, dx = -mid[0] / out, dz = -mid[1] / out;   // 傾倒方向＝支點中心的反方向
  const a = tilt * (supports.length === 2 ? (dz > .9 ? FRONT_TILT : .3) : .6), o = [mid[0], PLATE_Y, mid[1]];
  const n = [dx * Math.sin(a), Math.cos(a), dz * Math.sin(a)];
  const u = [dx * Math.cos(a), -Math.sin(a), dz * Math.cos(a)];   // 往缺口方向的盤面
  return { o, n, c: add(o, mul(u, out)) };
}
function stepBoxes(dt) {
  const h = dt / SUB;
  for (let s = 0; s < SUB; s++) {
    if (left() < 3) tilt = Math.min(1, tilt + h / .35);
    if (!left()) plateDrop += h * 90;
    const plate = platePose();
    for (const b of boxes) {
      b.px = b.x; b.pq = b.q;
      b.v[1] -= G * h;
      b.x = add(b.x, mul(b.v, h));
      const d = qmul([b.w[0], b.w[1], b.w[2], 0], b.q);
      b.q = norm(b.q.map((n, i) => n + .5 * h * d[i]));
    }
    for (const b of boxes) {   // 托盤
      for (const p of SAMPLES) {
        const w = add(b.x, rot(b.q, p)), rel = sub(w, plate.c), d = dot(rel, plate.n);
        const flat = sub(rel, mul(plate.n, d));
        if (d >= 0 || d < -7 || Math.hypot(flat[0], flat[1], flat[2] * PLATE_FLAT) > PLATE_R) continue;
        contact(b, null, w, plate.n, -d);
      }
    }
    for (let i = 0; i < boxes.length; i++) for (let j = 0; j < boxes.length; j++) {   // 盒子互撞：A 的取樣點戳進 B 就推開
      const A = boxes[i], B = boxes[j];
      if (i === j || len(sub(A.x, B.x)) > 20) continue;
      for (const p of SAMPLES) {
        const w = add(A.x, rot(A.q, p)), l = inv(B.q, sub(w, B.x));
        const dx = HALF[0] - Math.abs(l[0]), dy = HALF[1] - Math.abs(l[1]), dz = HALF[2] - Math.abs(l[2]);
        if (dx <= 0 || dy <= 0 || dz <= 0) continue;
        const axis = dx < dy && dx < dz ? 0 : dy < dz ? 1 : 2, nl = [0, 0, 0];
        nl[axis] = Math.sign(l[axis]) || 1;
        contact(A, B, w, rot(B.q, nl), [dx, dy, dz][axis] * .5);
      }
    }
    for (const b of boxes) {
      b.v = mul(sub(b.x, b.px), 1 / h);
      const d = qmul(b.q, [-b.pq[0], -b.pq[1], -b.pq[2], b.pq[3]]), k = (d[3] < 0 ? -2 : 2) / h;
      b.w = [d[0] * k, d[1] * k, d[2] * k];
      b.v = mul(b.v, Math.min(.9995, MAX_V / (len(b.v) || 1))); b.w = mul(b.w, Math.min(.998, MAX_W / (len(b.w) || 1)));
    }
  }
  for (let i = boxes.length - 1; i >= 0; i--) {   // 掉進洞裡
    if (boxes[i].x[1] > FALL_Y) continue;
    const [b] = boxes.splice(i, 1);
    const prize = M.prizes[b.row];
    state.got.push(prize); state.total++;
    sfx([[760, 0, .06], [1040, .06, .12]]);
  }
}
function reset() {
  boxes = []; gone = [false, false, false]; tilt = 0; plateDrop = 0;
  const order = [1, 2, 3, 4, 5, 0, 7, 6, 2, 0];
  [4, 3, 2, 1].forEach((n, r) => { for (let k = 0; k < n; k++) boxes.push(makeBox((k - (n - 1) / 2) * 15.2, PLATE_Y + HALF[1] + r * (HALF[1] * 2 + .05), (((k + r * 2) % 3) - 1) * 3, order[boxes.length])); });   // 前後錯開 ±3：往前傾時靠前的先滑，不會整排一起走
  Object.assign(state, { st: 'idle', lamp: 0, t: 0, wait: 0, hit: -1, got: [], total: 0 });
}

// ---- 玩法 ----
function insertCoin() {
  const c = deps?.canPlay ? deps.canPlay(M) : { ok: true };
  if (!c?.ok) { say(c?.reason || '現在不能玩'); return; }
  if (!boxes.length || !left()) { say('獎品拿光了！離開再入座就會重擺'); return; }
  Object.assign(state, { st: 'run', t: 0, wait: WAIT_S, got: [], hit: -1, lamp: Math.floor(Math.random() * LAMPS) });
  coins++; showCoins();
  say('燈走到竿子那顆的瞬間按下去');
  sfx([[520, 0, .05], [780, .06, .08]]);
}
function stopLamp() {
  const lamp = Math.floor(state.lamp) % LAMPS, i = RODS.findIndex((r, k) => r.lamp === lamp && !gone[k]);
  state.lamp = lamp; state.t = 0;
  if (i < 0) { state.st = 'miss'; say('沒中…'); sfx([[300, 0, .08], [200, .08, .14]]); return; }
  gone[i] = true; tilt = left() === 2 ? 0 : .5; state.hit = i; state.st = 'drop';
  say(`${RODS[i].name}色竿子收起來了！`);
  sfx([[660, 0, .06], [880, .07, .06], [1320, .14, .2]]);
}
function main() {
  if (deps?.role !== 'seat' || !ui.result.classList.contains('hidden')) return;
  if (state.st === 'idle') insertCoin(); else if (state.st === 'run') stopLamp();
}
function tick(dt) {
  clock += dt;
  if (state.st === 'run') {
    state.lamp = (state.lamp + dt * LAMP_HZ * (1 + .2 * (3 - left())) * (1 + .16 * Math.sin(clock * 4.4) + .08 * Math.sin(clock * 11.7 + 1))) % LAMPS;   // 速度小幅忽快忽慢（±24% 內）
    state.wait -= dt;
    if (state.wait <= 0) { state.st = 'miss'; state.t = 0; say('時間到'); }
  } else if (state.st === 'miss') { state.t += dt; if (state.t > 1.2) { state.st = 'idle'; say('按「投幣」再玩一次'); } }
  else if (state.st === 'drop') {
    stepBoxes(dt); state.t += dt;
    const moving = left() ? boxes.some(b => len(b.v) > 6) : boxes.length > 0;   // 竿子全收了就等每一個都掉到底
    if (state.t > 1.5 && (!moving || state.t > 6)) finish();
  }
}
function finish() {
  state.st = 'idle';
  const got = state.got;
  if (!got.length) { say('竿子收了，但獎品還撐著…再收一根！'); return; }
  const clear = boxes.length ? 0 : 1, notes = clear ? ['全部拿下！'] : [];
  try { deps?.report?.(got.length, clear, 'rod'); } catch (e) { console.warn('tripod report:', e); }
  for (const prize of got) { try { const info = deps?.grant?.(M, prize) || {}; if (info.note) notes.push(info.note); } catch (e) { console.warn('tripod grant:', e); } }
  say(`拿到 ${got.length} 個禮盒！`);
  showResult(got, notes);
}

// ---- 畫面 ----
const sc = ([x, y, z]) => [CX + x, CY + z * TILT - y];
function ellipse(g, x, y, rx, ry, fill) { g.fillStyle = fill; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill(); }
function line(g, a, b, w, color) { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); }
function drawBox(g, b) {
  const [sx, sy] = sc(b.x), r = b.rv || rot(b.q, [1, 0, 0]), u = b.uv || rot(b.q, [0, 1, 0]);   // 觀戰端沒有四元數，直接給兩根軸
  const rx = r[0], ry = -r[1] + r[2] * TILT, rl = Math.hypot(rx, ry);
  if (rl > .25) b.angle = Math.atan2(ry, rx);
  const [cw, ch] = M.prizes[b.row].cell;
  g.save();
  g.globalAlpha = Math.max(.25, Math.min(1, 1 + b.x[1] / 34));   // 掉進洞裡越深越暗
  g.translate(sx, sy); g.rotate(b.angle);
  g.scale(Math.max(.6, Math.min(1, rl)), Math.max(.6, Math.min(1, Math.hypot(u[0], u[1]))));
  g.drawImage(sheet, 0, b.row * ch, cw, ch, -cw / 2, -ch / 2, cw, ch);
  g.restore();
}
function paint(g) {
  g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#1c2030'; g.fillRect(0, 0, VW, VH);
  g.fillStyle = '#242b44'; g.fillRect(10, 4, VW - 20, 116);
  ellipse(g, CX, CY + 5, RING + 7, RING * TILT + 7, '#2a3152');   // 外框後半（整圈先畫一次），盤面與禮物蓋在它上面；前半最後再畫一次蓋過去
  ellipse(g, CX, CY, RING + 7, RING * TILT + 6, '#3350c8');
  ellipse(g, CX, CY, RING - 5, RING * TILT - 4, '#1a2350');
  ellipse(g, CX, CY, RING - 8, RING * TILT - 6, '#0b0b10');
  const plate = platePose(), inHole = boxes.filter(b => b.x[1] < -9), onTop = boxes.filter(b => b.x[1] >= -9);
  for (const b of inHole) drawBox(g, b);
  // 燈（後半先畫，前半在最後蓋過盤面與禮物）
  const run = Math.floor(state.lamp) % LAMPS, blink = state.st === 'miss' || state.st === 'drop';
  const drawLamps = front => { for (let i = 0; i < LAMPS; i++) {
    const [x, z] = lampAt(i), [sx, sy] = sc([x, 0, z]), k = RODS.findIndex(r => r.lamp === i), trail = (run - i + LAMPS) % LAMPS;
    if ((z > -0.001) !== front) continue;   // 正左右那兩顆（z＝0）歸前半，不然下半會被前半外框切掉
    if (k >= 0) { ellipse(g, sx, sy, 4.4, 3.4, '#14111f'); g.globalAlpha = gone[k] ? .35 : 1; ellipse(g, sx, sy, 3.2, 2.4, RODS[k].color); g.globalAlpha = 1; }
    else { g.fillStyle = '#6f84e0'; g.fillRect(sx - 2, sy - 1, 4, 3); }
    if (state.st !== 'idle' && trail === 0) { if (!blink || Math.floor(clock * 8) % 2 === 0) { ellipse(g, sx, sy, 4, 3, '#ffd76a'); ellipse(g, sx, sy, 2, 1.4, '#ffffff'); } }
    else if (state.st === 'run' && trail < 4) { g.globalAlpha = 1 - trail * .22; g.fillStyle = '#ffd76a'; g.fillRect(sx - 1, sy - 1, 3, 2); g.globalAlpha = 1; }
  } };
  drawLamps(false);
  // 竿子：收起來的只剩圈邊一小截
  const rods = RODS.map((r, i) => {
    const [x, z] = lampAt(r.lamp, .9), from = sc([x, 0, z]), [px, pz] = lampAt(r.lamp, PIVOT_R / RING);
    const end = sc([px, 0, pz]), k = gone[i] ? Math.max(.14, 1 - (state.hit === i && state.st === 'drop' ? state.t / .25 : 1)) : 1;
    return { z, draw: () => {
      const to = [from[0] + (end[0] - from[0]) * k, from[1] + (end[1] - from[1]) * k];
      line(g, from, to, 3.6, '#565f7a'); line(g, [from[0], from[1] - .8], [to[0], to[1] - .8], 1.6, '#dfe6f4');
      g.fillStyle = r.color; g.fillRect(to[0] - 1.5, to[1] - 1.5, 3, 3);
    } };
  });
  rods.sort((a, b) => a.z - b.z).forEach(r => r.draw());   // 竿子都在托盤底下
  if (plateDrop < 40) {   // 托盤：照法線畫一個傾斜的圓盤
    const t1 = cross(plate.n, [0, 0, 1]), a = mul(t1, 1 / len(t1)), b = cross(plate.n, a);   // a 大致左右、b 大致前後
    for (const [drop, color] of [[2, '#8d97ac'], [0, '#c9d2e4']]) {
      g.fillStyle = color; g.beginPath();
      for (let i = 0; i < 24; i++) {
        const t = i / 24 * Math.PI * 2, p = add(plate.c, add(mul(a, Math.cos(t) * (PLATE_R - 1)), mul(b, Math.sin(t) * (PLATE_R - 1) / PLATE_FLAT)));
        const [sx, sy] = sc(p); g[i ? 'lineTo' : 'moveTo'](sx, sy + drop);
      }
      g.closePath(); g.fill();
    }
  }
  onTop.sort((a, b) => a.x[2] - b.x[2] || a.x[1] - b.x[1]).forEach(b => drawBox(g, b));
  // 外框前半：蓋在盤面與禮物上面（只畫圓心以下那一半）
  g.save(); g.beginPath(); g.rect(0, CY, VW, VH - CY); g.clip();
  g.fillStyle = '#2a3152'; g.beginPath(); g.ellipse(CX, CY + 5, RING + 7, RING * TILT + 7, 0, 0, Math.PI * 2); g.ellipse(CX, CY, RING + 7, RING * TILT + 6, 0, 0, Math.PI * 2); g.fill('evenodd');
  g.fillStyle = '#3350c8'; g.beginPath(); g.ellipse(CX, CY, RING + 7, RING * TILT + 6, 0, 0, Math.PI * 2); g.ellipse(CX, CY, RING - 5, RING * TILT - 4, 0, 0, Math.PI * 2); g.fill('evenodd');
  g.fillStyle = '#1a2350'; g.beginPath(); g.ellipse(CX, CY, RING - 5, RING * TILT - 4, 0, 0, Math.PI * 2); g.ellipse(CX, CY, RING - 8, RING * TILT - 6, 0, 0, Math.PI * 2); g.fill('evenodd');
  g.restore();
  drawLamps(true);
  g.fillStyle = '#ffd76a'; g.font = '6px sans-serif'; g.textBaseline = 'top';
  g.textAlign = 'left'; g.fillText(`竿子 ${left()}／3`, 13, 7);
  g.textAlign = 'right'; g.fillText(state.st === 'run' ? `剩 ${Math.ceil(state.wait)} 秒` : `拿到 ${state.total} 個`, VW - 13, 7);
}

// ---- 觀戰與轉播：快照與場景 ----
const newScene = () => ({ boxes: [], gone: [false, false, false], tilt: 0, plateDrop: 0, state: { st: 'idle', lamp: 0, t: 1, wait: 0, hit: -1, got: [], total: 0 }, clock: 0 });
function withScene(s, fn) {   // 暫時把場地變數換成另一份場景來畫（自己可能正在玩，不能弄壞）
  const keep = [boxes, gone, tilt, plateDrop, state, clock];
  [boxes, gone, tilt, plateDrop, state, clock] = [s.boxes, s.gone, s.tilt, s.plateDrop, s.state, s.clock];
  try { return fn(); } finally { [boxes, gone, tilt, plateDrop, state, clock] = keep; }
}
const ST = ['idle', 'run', 'miss', 'drop'], q10 = (n, k = 10) => Math.max(-2000, Math.min(9999, Math.round(n * k)));
function snapshot() {
  const b = [];
  for (const x of boxes) { const r = rot(x.q, [1, 0, 0]), u = rot(x.q, [0, 1, 0]); b.push(x.row, q10(x.x[0]), q10(x.x[1]), q10(x.x[2]), q10(r[0], 1000), q10(r[1], 1000), q10(r[2], 1000), q10(u[0], 1000), q10(u[1], 1000), q10(u[2], 1000), 0, 0, 0); }
  const code = ST.indexOf(state.st) * 64 + (state.hit + 1) * 8 + gone.reduce((s, g, i) => s + (g ? 1 << i : 0), 0);
  return { a: 'cms', b, c: [q10(tilt, 1000), q10(plateDrop), q10(state.lamp), code], v: 0, st: 0, tm: Math.max(0, Math.min(60, Math.ceil(state.wait))), n: Math.min(9999, state.total) };
}
function applySnap(s, m) {
  const [t, pd, lamp, code] = m.c;
  s.tilt = t / 1000; s.plateDrop = pd / 10; s.gone = [0, 1, 2].map(i => !!(code >> i & 1));
  Object.assign(s.state, { st: ST[code >> 6 & 3], hit: (code >> 3 & 7) - 1, lamp: lamp / 10, wait: m.tm, total: m.n, t: 1 });   // t＝1：收起來的竿子直接畫成收好的樣子
  const old = s.boxes; s.boxes = [];
  for (let k = 0; k + 12 < m.b.length; k += 13) s.boxes.push({ row: m.b[k], x: [m.b[k + 1] / 10, m.b[k + 2] / 10, m.b[k + 3] / 10], rv: [m.b[k + 4] / 1000, m.b[k + 5] / 1000, m.b[k + 6] / 1000], uv: [m.b[k + 7] / 1000, m.b[k + 8] / 1000, m.b[k + 9] / 1000], angle: old[k / 13]?.angle || 0 });
}
let spec = null, scr = null, sentAt = 0;

// ---- 介面 ----
function showResult(prizes, notes) {
  if (!ui) return;
  ui.result.innerHTML = '';
  const card = el('div', 'cl-card'), row = el('div', 'cl-got');
  const rows = sheet.naturalHeight / prizes[0].cell[1];
  for (const p of prizes) {
    const item = el('div', 'cl-item'), im = el('div'), [cw, ch] = p.cell;
    im.style.cssText = `width:${cw * 3}px;height:${ch * 3}px;background:url(${p.sheet}) no-repeat;background-size:100% ${rows * 100}%;background-position:0 ${p.row / (rows - 1) * 100}%;image-rendering:pixelated`;
    item.append(im, el('div', 'cl-hint', p.name.replace('扁禮盒・', '')));
    row.appendChild(item);
  }
  card.append(el('div', 'cl-get', '掉下來了！'), row);
  for (const n of notes) card.appendChild(el('div', 'cl-note', n));
  const again = el('button', 'ff-btn', '繼續'); again.onclick = () => { ui.result.classList.add('hidden'); say(boxes.length ? '按「投幣」開始' : '獎品拿光了！離開再入座就會重擺'); };
  const close_ = el('button', 'ff-btn', '離開'); close_.onclick = () => deps.exit?.();
  const btns = el('div', 'cl-btns'); btns.append(again, close_); card.appendChild(btns);
  ui.result.appendChild(card); ui.result.classList.remove('hidden');
}
let last = 0, acc = 0;
function loop(ts) {
  if (!ui?.wrap.isConnected) { raf = 0; return; }
  raf = requestAnimationFrame(loop);
  acc += Math.min(.1, (ts - (last || ts)) / 1000); last = ts;
  if (deps?.role !== 'seat') {   // 觀戰：照快照畫，不跑物理
    spec ||= newScene();
    spec.clock += Math.min(.1, acc); acc = 0;
    withScene(spec, () => paint(ui.g));
    return;
  }
  while (acc >= 1 / 60) { tick(1 / 60); acc -= 1 / 60; }
  paint(ui.g);
  if (ts - sentAt >= 100) { sentAt = ts; deps.send?.(snapshot()); }
  const label = state.st === 'run' ? '按！' : '投幣';
  if (ui.go.textContent !== label) ui.go.textContent = label;
  ui.go.disabled = state.st === 'miss' || state.st === 'drop';
}
function build() {
  ui = {};
  ui.wrap = el('div', 'pb-wrap cl-wrap');
  ui.cv = el('canvas', 'cl-cv'); ui.cv.width = VW * SCALE; ui.cv.height = VH * SCALE; ui.cv.style.setProperty('--ar', String(VW / VH)); ui.g = ui.cv.getContext('2d');
  ui.result = el('div', 'cl-result hidden'); ui.wrap.append(ui.cv, ui.result);
  ui.msg = el('div', 'cl-msg');
  ui.coins = el('div', 'cl-coins');
  ui.ctl = el('div', 'cl-ctl');
  ui.go = el('button', 'ff-btn cl-go', '投幣');
  ui.go.addEventListener('pointerdown', e => { e.preventDefault(); main(); });   // 要準的遊戲：按下去就算，不等放開
  ui.ctl.append(ui.go);
  ui.hint = el('div', 'cl-hint', `投幣後燈開始繞圈，亮到紅／綠／藍那顆的瞬間按下去，那根竿子就收起來（一次投幣按一次）。空白鍵　投幣、按下`);
  addEventListener('keydown', e => {
    if (!ui.wrap.isConnected || !ui.wrap.getClientRects().length || deps?.role !== 'seat') return;
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.repeat) main();
  });
}

// ---- 對外 ----
export function load() {
  loading ||= (async () => {
    M = (await fetch('assets/claw/claw.json').then(r => r.json())).machines.tripod;
    sheet = new Image(); sheet.src = M.prizes[0].sheet;
    await sheet.decode();
    return true;
  })().catch(err => { console.warn('tripod:', err); loading = null; return false; });
  return loading;
}
export function mount(box, d) {
  deps = d;
  if (!ui) build();
  const k = `${d.t0}:${d.role}`;
  if (k !== key) {
    key = k; coins = 0; showCoins(); ui.result.classList.add('hidden'); last = 0; acc = 0;
    if (d.role === 'seat') { reset(); say('按「投幣」開始'); } else { spec = newScene(); say('觀戰中'); }
  }
  ui.ctl.classList.toggle('hidden', d.role !== 'seat'); ui.coins.classList.toggle('hidden', d.role !== 'seat');
  box.append(ui.wrap, ui.msg, ui.coins, ui.ctl, ui.hint);
  if (!raf) raf = requestAnimationFrame(loop);
}
export function stop() { key = ''; state.st = 'idle'; ui?.wrap.remove(); }
export const ready = () => !!M && !!sheet;
export function onSnap(m) { if (deps?.role !== 'seat' && spec) applySnap(spec, m); }
// 大螢幕轉播：照玩的人的快照畫在離屏畫布上
export function drawScreen(m) {
  if (!scr) { const cv = el('canvas'); cv.width = VW * SCALE; cv.height = VH * SCALE; scr = { cv, g: cv.getContext('2d'), scene: newScene() }; }
  if (m) applySnap(scr.scene, m);
  scr.scene.clock = performance.now() / 1000;
  withScene(scr.scene, () => paint(scr.g));
  return scr.cv;
}
export const _debug = () => ({ state, boxes, gone, tick, paint, main, stopLamp, reset, RODS });   // 測試用
