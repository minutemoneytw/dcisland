// 推幣機（コインプッシャー）：上層推板前後移動，投下的幣落在推板上、被後牆刮下去，再把下層的幣推向前緣。
// 推過前緣＝到手；從兩側掉進溝裡＝沒了。純 canvas；物理是「推了才動」的圓形（沒有慣性），長度單位＝世界像素。
// 世界座標：x 左右（中間 0）、y 前後（0＝後牆，FRONT＝前緣）。deck＝在推板上；layer 1＝疊在別的幣上面。
// 圖表由 tools/gen_pusher.py 產生。模擬的部分（createField／stepField／dropCoin）不碰 DOM，node 可以直接跑。

export const CFG = {
  HW: 72, FRONT: 200, P0: 50, P1: 80, PERIOD: 3.6,   // 場地半寬、前緣、推板的前端位置範圍、一次來回秒數
  GUTTER: 161,          // y 超過這裡兩側就是開口（掉進溝＝沒了）
  R: 7, GIFT_R: 11,
  PRICE: 10,            // 投一枚幣的籌碼
  CD: .35,              // 兩次投幣的最短間隔（秒）
  RED_P: .03,           // 投下的幣變成紅幣的機率
  GIFT_EVERY: [70, 130],// 每投這麼多枚（範圍內隨機）台上多一個禮物盒
};
export const VALUE = [1, 1, 5, 15];   // 金、銀、紅、禮物盒：值幾枚幣
const GIFT = 3, DROP_Y = 12, AIR = 34, DT = 1 / 60, ITER = 8, SQUEEZE = .9, WARM = 60;

const rad = kind => (kind === GIFT ? CFG.GIFT_R : CFG.R);
const piece = (kind, x, y, deck) => ({ kind, x, y, r: rad(kind), deck, layer: 0, air: 0, px: x, py: y });
export const pusherY = t => CFG.P0 + (CFG.P1 - CFG.P0) * (1 - Math.cos(t / CFG.PERIOD * Math.PI * 2)) / 2;
const giftGap = rng => Math.round(CFG.GIFT_EVERY[0] + rng() * (CFG.GIFT_EVERY[1] - CFG.GIFT_EVERY[0]));

function relax(list, rng) {
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j], min = (a.r + b.r) * SQUEEZE, dx = b.x - a.x, dy = b.y - a.y;
      if (dx >= min || dx <= -min || dy >= min || dy <= -min) continue;
      let d2 = dx * dx + dy * dy;
      if (d2 >= min * min) continue;
      const d = Math.sqrt(d2) || .01, k = (min - d) / d;
      const wa = b.r * b.r / (a.r * a.r + b.r * b.r), wb = 1 - wa;   // 大的（禮物盒）比較推不動
      const side = d2 < .01 ? rng() - .5 : (rng() - .5) * .08;       // 一點左右抖動：排得整齊的幣才會慢慢散開
      a.x -= dx * k * wa + side; a.y -= dy * k * wa;
      b.x += dx * k * wb + side; b.y += dy * k * wb;
    }
  }
}

// 前進一格（固定 1/60 秒）。回傳這一格掉出去的：[{ kind, x, y, side }]（side＝true 是掉進兩側的溝）
export function stepField(F, rng = Math.random) {
  const p0 = pusherY(F.t);
  F.t += DT;
  const p = pusherY(F.t), dp = p - p0, out = [];
  for (const c of F.coins) {
    c.px = c.x; c.py = c.y;
    if (c.deck && !c.air) c.y += dp;   // 推板上的幣跟著推板走，被後牆擋住時就相對往前滑
  }
  const deck = [], low = [], top = [];
  for (const c of F.coins) {
    if (c.air) {
      c.air = Math.max(0, c.air - 130 * DT);
      if (c.air) continue;
      if (!c.deck && F.coins.some(o => o !== c && !o.deck && !o.air && o.layer === 0 && Math.hypot(o.x - c.x, o.y - c.y) < c.r)) c.layer = 1;
    }
    (c.deck ? deck : c.layer ? top : low).push(c);
  }
  // 疊在上面的幣跟著下面托它的幣移動；下面空了就落到檯面
  for (const c of top) {
    let n = 0, sx = 0, sy = 0;
    for (const o of low) if (Math.hypot(o.x - c.x, o.y - c.y) < (o.r + c.r) * .95) { n++; sx += o.x - o.px; sy += o.y - o.py; }
    if (n) { c.x += sx / n; c.y += sy / n; } else c.layer = 0;
  }
  const bounds = c => {
    if (c.deck) {
      if (c.y < c.r) c.y = c.r;
      c.x = Math.max(-CFG.HW + c.r, Math.min(CFG.HW - c.r, c.x));
      return;
    }
    if (c.y < p + c.r) c.y = p + c.r;   // 推板的前面
    if (c.y < CFG.GUTTER) c.x = Math.max(-CFG.HW + c.r * .6, Math.min(CFG.HW - c.r * .6, c.x));
  };
  for (const list of [deck, low, top]) {
    for (let it = 0; it < ITER; it++) {
      relax(list, rng);
      for (const c of list) bounds(c);
    }
  }
  for (let i = F.coins.length - 1; i >= 0; i--) {
    const c = F.coins[i];
    if (c.deck) {
      if (c.y > p) { c.deck = false; c.y = p + c.r; c.air = 12; c.layer = 0; }   // 從推板前端掉到下層
      continue;
    }
    const side = c.y >= CFG.GUTTER && Math.abs(c.x) > CFG.HW;
    if (side || c.y > CFG.FRONT) { F.coins.splice(i, 1); out.push({ kind: c.kind, x: c.x, y: c.y, side }); }
  }
  return out;
}

// 單機空跑用：這次投的是什麼（正式場上由伺服器決定）。回 [kind, 要不要多掉一個禮物盒]
function rollDrop(F, rng) {
  const kind = rng() < CFG.RED_P ? 2 : rng() < .7 ? 0 : 1, gift = ++F.drops >= F.giftAt;
  if (gift) F.giftAt = F.drops + giftGap(rng);
  return [kind, gift];
}
// 在 x 投一枚 kind（0 金／1 銀／2 紅）；gift＝台上多掉一個禮物盒
export function dropCoin(F, x, kind, gift, rng = Math.random) {
  const c = piece(kind, Math.max(-CFG.HW + 10, Math.min(CFG.HW - 10, x + (rng() - .5) * 3)), DROP_Y, true);
  c.air = AIR;
  F.coins.push(c);
  if (!gift) return;
  const g = piece(GIFT, (rng() - .5) * 80, DROP_Y + 6, true);
  g.air = AIR + 20;
  F.coins.push(g);
}

// 新的一台：下層鋪到前緣、推板上放滿，再空投一輪（掉出去的不算），開局就是「推一推就會掉」的狀態
export function createField(rng = Math.random) {
  const F = { t: 0, coins: [], drops: 0, giftAt: giftGap(rng) };
  const fill = (y0, y1, deck, skip) => {
    for (let row = 0, y = y0; y <= y1; row++, y += 12) {
      for (let x = -CFG.HW + 8 + (row % 2) * 6; x <= CFG.HW - 8; x += 13.5) {
        if (rng() < skip) continue;
        F.coins.push(piece(rng() < .7 ? 0 : 1, x + (rng() - .5) * 2, y + (rng() - .5) * 2, deck));
      }
    }
  };
  fill(CFG.P1 + CFG.R, CFG.FRONT, false, .02);
  fill(CFG.R, CFG.P0 - 2, true, .08);
  for (const x of [-30, 26]) {
    const y = 120 + rng() * 40;
    F.coins = F.coins.filter(c => c.deck || Math.hypot(c.x - x, c.y - y) > CFG.GIFT_R + 3);
    F.coins.push(piece(GIFT, x, y, false));
  }
  for (let n = 0; n < WARM; n++) {
    dropCoin(F, (rng() - .5) * 120, ...rollDrop(F, rng), rng);
    for (let i = 0; i < 30; i++) stepField(F, rng);
  }
  for (let i = 0; i < 60 * CFG.PERIOD * 2; i++) stepField(F, rng);
  F.drops = 0; F.giftAt = giftGap(rng);
  return F;
}

// 存檔與快照（伺服器照存、轉給觀戰者）：每枚 3 個整數＝kind + 4×在推板上 + 8×疊著、x×10、y×10
export const packField = F => F.coins.flatMap(c => [c.kind + (c.deck ? 4 : 0) + (c.layer ? 8 : 0), Math.round(c.x * 10), Math.round(c.y * 10)]);
export const unpackField = (f, tm = 0) => {
  const F = { t: tm / 1000, coins: [], drops: 0, giftAt: Infinity };
  for (let i = 0; i + 2 < f.length; i += 3) F.coins.push({ ...piece(f[i] & 3, f[i + 1] / 10, f[i + 2] / 10, !!(f[i] & 4)), layer: f[i] & 8 ? 1 : 0 });
  return F;
};
export const phaseMs = F => Math.round((F.t % CFG.PERIOD) * 1000);

// ---- 畫面 ----
const VW = 176, VH = 208, SCALE = 3, Y0 = 52, KY = .6, DECK_H = 12;
const CELL = 22, ANCHOR = [[11, 9], [11, 9], [11, 9], [11, 16]];
const persp = y => .9 + .1 * Math.max(0, Math.min(1, y / CFG.FRONT));
const sx = (x, y) => VW / 2 + x * persp(y);
const sy = y => Y0 + y * KY;

function quad(g, pts, fill) {
  g.beginPath();
  pts.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x, y));
  g.closePath(); g.fillStyle = fill; g.fill();
}
function stamp(g, img, kind, x, y) {
  if (img?.complete && img.naturalWidth) g.drawImage(img, kind * CELL, 0, CELL, CELL, Math.round(x - ANCHOR[kind][0]), Math.round(y - ANCHOR[kind][1]), CELL, CELL);
}
export function paint(g, img, sc) {   // sc＝{ F, aim, fx, tray }
  const { F } = sc, p = pusherY(F.t), F0 = CFG.FRONT, HW = CFG.HW;
  g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#1c2030'; g.fillRect(0, 0, VW, VH);
  g.fillStyle = '#242b44'; g.fillRect(16, 0, VW - 32, Y0 - DECK_H);
  // 下層檯面與兩側的溝
  quad(g, [[sx(-HW, 0), sy(0)], [sx(HW, 0), sy(0)], [sx(HW, F0), sy(F0)], [sx(-HW, F0), sy(F0)]], '#3b3150');
  for (const s of [-1, 1]) quad(g, [[sx(s * HW, CFG.GUTTER), sy(CFG.GUTTER)], [sx(s * HW, F0), sy(F0)], [VW / 2 + s * 86, sy(F0)], [VW / 2 + s * 86, sy(CFG.GUTTER)]], '#0b0b10');
  // 上層（推板）與它的前面
  quad(g, [[sx(-HW, 0), sy(0) - DECK_H], [sx(HW, 0), sy(0) - DECK_H], [sx(HW, p), sy(p) - DECK_H], [sx(-HW, p), sy(p) - DECK_H]], '#5c4d86');
  const w = sx(HW, p) - sx(-HW, p), left = Math.round(sx(-HW, p)), face = Math.round(sy(p) - DECK_H);
  g.fillStyle = '#c9d2e4'; g.fillRect(left, face, w, 6);
  g.fillStyle = '#8d97ac'; g.fillRect(left, face + 6, w, DECK_H - 6);
  g.fillStyle = '#f4f7ff'; for (let x = left + 4; x < left + w - 6; x += 12) g.fillRect(x, face + 2, 6, 2);
  g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(left, face + DECK_H, w, 3);
  // 前緣、出幣盤：先畫，幣再蓋上去（快掉下去的幣要壓在線與黑底上面，不能被切掉下半）
  const front = sy(F0);
  g.fillStyle = '#cfe6ff'; g.fillRect(sx(-HW, F0), front, sx(HW, F0) - sx(-HW, F0), 2);
  g.fillStyle = '#0b0b10'; g.fillRect(8, front + 2, VW - 16, VH - front - 2);
  // 幣：下層 → 推板上，各自由後往前
  const draw = c => stamp(g, img, c.kind, sx(c.x, c.y), sy(c.y) - (c.deck ? DECK_H : 0) - c.layer * 3 - c.air);
  const order = (a, b) => a.layer - b.layer || a.y - b.y;
  for (const c of F.coins.filter(c => !c.deck && !c.air).sort(order)) draw(c);
  for (const c of F.coins.filter(c => c.deck && !c.air).sort(order)) draw(c);
  for (const c of F.coins.filter(c => c.air)) draw(c);
  // 投幣口
  g.fillStyle = '#8d97ac'; g.fillRect(14, 7, VW - 28, 3);
  g.fillStyle = '#5a606c'; g.fillRect(14, 10, VW - 28, 1);
  const ax = Math.round(sx(sc.aim, DROP_Y));
  g.fillStyle = '#12141c'; g.fillRect(ax - 9, 3, 18, 12);
  g.fillStyle = '#c9d2e4'; g.fillRect(ax - 7, 5, 14, 8);
  g.fillStyle = '#12141c'; g.fillRect(ax - 5, 13, 10, 2);
  g.fillStyle = 'rgba(255,229,138,.25)'; for (let y = 18; y < sy(DROP_Y) - DECK_H; y += 5) g.fillRect(ax, y, 1, 2);
  for (const t of sc.tray) stamp(g, img, t.kind, t.x, t.y);
  for (const f of sc.fx) stamp(g, img, f.kind, f.x, f.y);
}

// ---- 對外（牌桌面板裡的機台）----
// main.js 傳進來的 deps：role（'seat'／'spec'）、t0（換了＝換人坐下）、field（伺服器存的台面，沒有＝新機台）、tm（推板相位毫秒）、
// chips() 目前籌碼、specs（觀戰人數）、send(msg) 送給伺服器、sfx(list) 提示音（可省略）
// 伺服器訊息（onMsg）：{k:'drop', kind, gift} 投幣成功、{k:'pay', pay} 入帳、{k:'no', text} 被拒絕、{k:'snap', f, tm} 觀戰快照；
// drop／pay／snap 都帶 sp／pd＝這一局（入座到離開）投入、賺回的籌碼（伺服器記的，觀戰者與大螢幕也看得到）。deps 另有 sp／pd 當起始值
let ui = null, deps = null, F = null, key = '', raf = 0;
let aim = 0, last = 0, acc = 0, cdUntil = 0, sentAt = 0, savedAt = 0, msgUntil = 0, pending = null;
const keys = { l: false, r: false, drop: false }, fx = [], tray = [];
let won = [0, 0, 0, 0], lost = [0, 0, 0, 0];
let stat = { sp: 0, pd: 0 };   // 這一局投入／賺回的籌碼
const statText = s => `本局　投入 ${s.sp}　賺取 ${s.pd}　（${s.pd - s.sp >= 0 ? '+' : ''}${s.pd - s.sp}）`;
const takeStat = m => { if (Number.isFinite(m.sp) && Number.isFinite(m.pd)) stat = { sp: m.sp, pd: m.pd }; };
const seat = () => deps?.role === 'seat';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clampAim = x => Math.max(-CFG.HW + 10, Math.min(CFG.HW - 10, x));
const say = (t, sec = 2.5) => { if (ui) { ui.msg.textContent = t; msgUntil = performance.now() + sec * 1000; } };

function tryDrop() {   // 冷卻算物理時間：畫面卡頓時物理跑得慢，投幣也要跟著慢，不然幣會堆成一坨推不動
  if (!seat() || !F || pending != null || F.t < cdUntil) return;
  if (deps.chips() < CFG.PRICE) { say('籌碼不夠了'); return; }
  cdUntil = F.t + CFG.CD;
  pending = { x: aim, at: performance.now() };
  deps.send({ a: 'pdrop' });
}
// 把掉出去的數量和目前台面回報給伺服器（台面與帳本存在那邊）
function sync() {
  if (!seat() || !F) return;
  deps.send({ a: 'psync', w: won, l: lost, f: packField(F), tm: phaseMs(F) });
  won = [0, 0, 0, 0]; lost = [0, 0, 0, 0];
  savedAt = performance.now();
}
function collect(e) {
  const x = sx(e.x, e.y), y = sy(e.y);
  if (seat()) (e.side ? lost : won)[e.kind]++;
  if (e.side) { fx.push({ kind: e.kind, x, y, vy: 0, end: y + 22, keep: false }); return; }
  fx.push({ kind: e.kind, x, y, vy: 0, end: sy(CFG.FRONT) + 12 + Math.random() * 18, keep: true });
}
function loop(ts) {
  if (!ui?.wrap.isConnected) { raf = 0; return; }
  raf = requestAnimationFrame(loop);
  const dt = Math.min(.1, (ts - (last || ts)) / 1000); last = ts;
  if (!F) return;
  if (seat()) {
    aim = clampAim(aim + ((keys.r ? 1 : 0) - (keys.l ? 1 : 0)) * 90 * dt);
    if (pending && ts - pending.at > 4000) pending = null;   // 伺服器沒回（斷線、被限流）：放掉，不然再也投不了
  }
  for (acc += dt; acc >= DT; acc -= DT) {
    if (seat()) {
      if (keys.drop) tryDrop();
      for (const e of stepField(F)) collect(e);
    } else F.t += DT;   // 觀戰：幣照快照擺，只讓推板繼續動
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i]; f.vy += 300 * DT; f.y += f.vy * DT;
      if (f.y < f.end) continue;
      fx.splice(i, 1);
      if (f.keep) { tray.push({ kind: f.kind, x: f.x, y: f.end }); if (tray.length > 24) tray.shift(); }
    }
  }
  paint(ui.g, ui.img, { F, aim, fx, tray });
  if (msgUntil && ts > msgUntil) { msgUntil = 0; ui.msg.textContent = ''; }
  ui.chips.textContent = seat() ? `籌碼 ${deps.chips()}` : '';
  ui.stat.textContent = statText(stat);
  if (seat() && ts - sentAt >= 250) { sentAt = ts; sync(); }   // 觀戰者與大螢幕靠這個快照看台面（2026-12-16 起大螢幕也轉播，所以不再省）
}
function build() {
  ui = {};
  ui.img = new Image(); ui.img.src = 'assets/pusher/pieces.png';
  ui.wrap = el('div', 'ps-wrap'); const cv = el('canvas', 'ps-cv'); cv.width = VW * SCALE; cv.height = VH * SCALE; ui.g = cv.getContext('2d'); ui.wrap.append(cv);
  ui.msg = el('div', 'ps-msg'); ui.chips = el('div', 'ps-chips'); ui.stat = el('div', 'ps-stat'); ui.ctl = el('div', 'ps-ctl');
  const bl = el('button', 'ff-btn ps-mv', '◀'), go = el('button', 'ff-btn ps-go', `投幣（${CFG.PRICE} 籌碼）`), br = el('button', 'ff-btn ps-mv', '▶');
  ui.ctl.append(bl, go, br);
  ui.hint = el('div', 'ps-hint');
  const hold = (b, k) => {
    b.addEventListener('pointerdown', e => { e.preventDefault(); keys[k] = true; if (k === 'drop') tryDrop(); });   // 點一下馬上投（不等下一幀，快點不會漏）
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(t, () => { keys[k] = false; });
  };
  const point = e => { if (!seat()) return; const r = cv.getBoundingClientRect(); aim = clampAim(((e.clientX - r.left) / r.width * VW - VW / 2) / persp(DROP_Y)); };
  cv.addEventListener('pointermove', point); cv.addEventListener('pointerdown', point);   // 要排在 hold 前面：先移投幣口再投
  hold(bl, 'l'); hold(br, 'r'); hold(go, 'drop'); hold(cv, 'drop');
  const keyOf = e => ({ arrowleft: 'l', a: 'l', arrowright: 'r', d: 'r', ' ': 'drop', arrowdown: 'drop', s: 'drop', enter: 'drop' })[e.key.toLowerCase()];
  addEventListener('keydown', e => {   // Esc（離開）由 main.js 的牌桌處理
    const k = keyOf(e);
    if (!k || !ui.wrap.isConnected || !ui.wrap.getClientRects().length || !seat()) return;
    keys[k] = true; e.preventDefault(); if (k === 'drop' && !e.repeat) tryDrop();
  });
  addEventListener('keyup', e => { const k = keyOf(e); if (k) keys[k] = false; });
  addEventListener('blur', () => { keys.l = keys.r = keys.drop = false; });
}
// 把畫面放進牌桌面板（box）。牌桌每次更新都會重呼叫；同一個 t0＋身分不會重擺台面
export function mount(box, d) {
  deps = d;
  if (!ui) build();
  const k = `${d.t0}:${d.role}`;
  if (k !== key) {
    key = k; stat = { sp: d.sp || 0, pd: d.pd || 0 }; pending = null; fx.length = 0; tray.length = 0; won = [0, 0, 0, 0]; lost = [0, 0, 0, 0];
    cdUntil = 0; last = 0; acc = 0; sentAt = 0; aim = 0; keys.l = keys.r = keys.drop = false;
    F = d.field?.length ? unpackField(d.field, d.tm) : d.role === 'seat' ? createField() : null;
    say(d.role === 'seat' ? '按「投幣」開始' : '觀戰中');
    ui.hint.textContent = d.role === 'seat' ? `← → 或滑鼠移動投幣口，空白／↓／點畫面投幣（按住連投）。推過前緣就到手，掉進兩側的溝就沒了；紅幣算 ${VALUE[2]} 枚、禮物盒算 ${VALUE[3]} 枚。` : '';
    if (d.role === 'seat' && !d.field?.length) sync();   // 新機台：先把鋪好的台面交給伺服器
  }
  ui.ctl.classList.toggle('hidden', d.role !== 'seat');
  box.append(ui.wrap, ui.msg, ui.chips, ui.stat, ui.ctl, ui.hint);
  if (!raf) raf = requestAnimationFrame(loop);
}
export function onMsg(m) {
  if (!ui || !F && m.k !== 'snap') return;
  takeStat(m);
  if (m.k === 'snap') { if (!seat()) F = unpackField(m.f, m.tm); return; }
  if (m.k === 'drop' && seat()) {
    dropCoin(F, pending ? pending.x : aim, m.kind, m.gift);
    pending = null;
    deps.sfx?.([[880, 0, .04]]);
    if (m.gift) say('台上多了一個禮物盒！', 3);
  } else if (m.k === 'pay') { say(`+${m.pay} 籌碼`); deps.sfx?.([[660, 0, .05], [990, .05, .08]]); }
  else if (m.k === 'no') { pending = null; keys.drop = false; say(m.text || '現在不能投幣'); }
}
export function flush() { if (key && (won.some(n => n) || lost.some(n => n))) sync(); }   // 離座前把還沒回報的送出去
export function stop() { key = ''; F = null; pending = null; keys.l = keys.r = keys.drop = false; ui?.wrap.remove(); }
// 大螢幕轉播：m＝最新的 tps 快照（{f, tm, sp, pd}），沒收到快照時用螢幕上這桌的 view.ps（欄位同名）。推板用本地時鐘接著走
let scr = null;
export function drawScreen(m, vps) {
  const s = m || vps; if (!s) return null;
  if (!scr) { const cv = el('canvas'); cv.width = VW * SCALE; cv.height = VH * SCALE; scr = { cv, g: cv.getContext('2d'), img: new Image(), src: null, F: null, at: 0 }; scr.img.src = 'assets/pusher/pieces.png'; }
  if (scr.src !== s) { scr.src = s; scr.F = unpackField(s.f || [], s.tm || 0); scr.at = performance.now() - (s.tm || 0); }
  scr.F.t = (performance.now() - scr.at) / 1000;
  paint(scr.g, scr.img, { F: scr.F, aim: 0, fx: [], tray: [] });
  scr.g.fillStyle = '#ffe58a'; scr.g.font = '9px sans-serif'; scr.g.textAlign = 'center'; scr.g.textBaseline = 'middle';
  scr.g.fillText(statText({ sp: s.sp || 0, pd: s.pd || 0 }), VW / 2, VH - 9);
  return scr.cv;
}
export const _debug = () => ({ F, pending, won, lost });   // 測試用
