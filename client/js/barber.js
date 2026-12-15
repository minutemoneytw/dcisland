// バーバーカット（剪繩子機台）：超大鯊魚布偶用一條繩子吊著，兩顆按鈕各按一次把剪刀移到繩子上——剪斷了鯊魚掉下來。
// 照實機：先「→」橫移、放開定住，再「↑」往裡、放開就剪（各一次）。左右與前後都對準才剪得斷；只擦到＝沒中，繩子起毛但不累積。
// 實機常見的「確率機」（沒到天井就故意滑過頭）刻意不模仿：放開停在哪就剪哪。
// 純 DOM＋canvas，版面沿用夾娃娃機的 .cl-* 樣式。掛鉤同 claw.js（main.js 傳進來）：
//   deps.canPlay() → { ok, reason }／deps.grant(prize) → { note }／deps.sfx(list)／deps.exit()／deps.report(win)
//   deps.send(snap)  玩的人每 0.1 秒送一次畫面快照 bbs（伺服器轉給觀戰者與大螢幕）；deps.role＝'seat' 以外只照快照畫
// 座標：x＝畫面像素（左右）、z＝深度（0＝最靠玻璃、越大越裡面）。剪中與否目前在客戶端決定（沒有任何東西會被帶走）。
const VW = 128, VH = 176, SCALE = 3, FLOOR = 160;
const ROUND_S = 20, X0 = 21, XMAX = 107, ZMAX = 30, VX = 18, VZ = 14;
const HIT = 3, GRAZE = 7;            // 左右／前後各差幾以內算剪斷、算擦到
const PEG_Y = 25, RING_Y = 46;       // 掛鉤下緣、鯊魚掛繩環（圖的上緣）
const PRIZE = { id: 'shark_giant', name: '超大鯊魚', sheet: 'assets/barber/shark.png' };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

let deps = null, ui = null, img = null, loading = null, raf = 0, last = 0, acc = 0, sentAt = 0, key = '';
const newState = () => ({
  st: 'idle',          // idle｜aim｜snip｜fall｜after｜back
  t: 0, time: 0, axis: 0, pressing: false,
  x: X0, z: 0, open: 1,
  sx: 64, sz: 18,      // 繩子位置（剪中換一隻新的才重抽）
  y: RING_Y, vy: 0, squash: 0, cut: false, fray: false, sway: 0, hit: '', wins: 0, clock: 0,
});
const S = newState(), spec = newState();   // 自己玩的／觀戰照快照畫的
const seat = () => deps?.role === 'seat';
const say = t => { if (ui) ui.msg.textContent = t || ''; };
const sfx = list => { deps?.sfx?.(list); };
const cutY = z => 35 - z * .2;

function rehang() {
  Object.assign(S, { sx: 60 + Math.random() * 8, sz: 12 + Math.random() * 12, y: RING_Y, vy: 0, squash: 0, cut: false, fray: false, sway: 0 });
}

// ---- 玩法 ----
function insertCoin() {
  if (S.st !== 'idle' || !ui.result.classList.contains('hidden')) return;
  const c = deps?.canPlay ? deps.canPlay() : { ok: true };
  if (!c?.ok) { say(c?.reason || '現在不能玩'); return; }
  if (S.cut) rehang();
  Object.assign(S, { st: 'aim', time: ROUND_S, axis: 0, pressing: false, x: X0, z: 0, open: 1, fray: false, hit: '' });
  say('按住「→」把剪刀往右移，放開就定住');
  sfx([[520, 0, .05], [780, .06, .08]]);
}
function press(n) { if (S.st === 'aim' && S.axis === n) S.pressing = true; }
function release(n) {
  if (S.st !== 'aim' || S.axis !== n || !S.pressing) return;
  S.pressing = false;
  if (n === 0) { S.axis = 1; say('按住「↑」往裡移（看右上角的側面），放開就剪'); sfx([[660, 0, .05]]); }
  else snip();
}
function snip() {
  if (S.st !== 'aim') return;
  S.st = 'snip'; S.t = 0; S.pressing = false; say('');
  sfx([[300, 0, .05]]);
}
function judge() {
  const dx = Math.abs(S.x - S.sx), dz = Math.abs(S.z - S.sz);
  S.hit = dx <= HIT && dz <= HIT ? 'cut' : dx <= GRAZE && dz <= GRAZE ? 'graze' : 'miss';
  try { deps?.report?.(S.hit === 'cut'); } catch (e) { console.warn('barber report:', e); }
  if (S.hit === 'cut') {
    S.cut = true; S.st = 'fall'; S.t = 0; say('剪斷了！'); sfx([[1175, 0, .05], [880, .1, .08]]);
  } else {
    S.st = 'after'; S.t = 0;
    if (S.hit === 'graze') { S.fray = true; S.sway = 1; say('只擦到繩子，沒剪斷…'); sfx([[330, 0, .05], [220, .05, .1]]); }
    else { say('沒剪到…'); sfx([[220, 0, .1]]); }
  }
}
function win() {
  S.wins++;
  let note = '';
  try { note = deps?.grant?.(PRIZE)?.note || ''; } catch (e) { console.warn('barber grant:', e); }
  showResult(note);
}
function tick(dt) {
  S.clock += dt;
  if (S.st === 'aim') {
    if (S.pressing && S.axis === 0) S.x = Math.min(XMAX, S.x + VX * dt);
    else if (S.pressing) S.z = Math.min(ZMAX, S.z + VZ * dt);
    S.time -= dt;
    if (S.time <= 0) snip();
  } else if (S.st === 'snip') {
    S.t += dt;
    S.open = Math.max(0, 1 - S.t / .35);
    if (S.t >= .45) judge();
  } else if (S.st === 'fall') {
    S.t += dt;
    const floor = RING_Y + (FLOOR - RING_Y - img.naturalHeight);
    S.vy += 300 * dt; S.y += S.vy * dt;
    if (S.y >= floor) {
      S.y = floor;
      if (S.vy > 20) { S.squash = Math.min(.14, S.vy / 600); sfx([[110, 0, .12]]); S.vy = -S.vy * .28; } else S.vy = 0;
    }
    S.squash = Math.max(0, S.squash - dt * .5);
    if (S.t > 1.8) { S.st = 'idle'; win(); }
  } else if (S.st === 'after') {
    S.t += dt; S.sway = Math.max(0, S.sway - dt * .7);
    if (S.t >= 1.1) { S.st = 'back'; S.open = 1; }
  } else if (S.st === 'back') {
    S.x = Math.max(X0, S.x - 70 * dt); S.z = Math.max(0, S.z - 45 * dt);
    if (S.x === X0 && S.z === 0) { S.st = 'idle'; S.sway = 0; say('再按一次「投幣」挑戰'); }
  }
}

// ---- 畫面 ----
function line(g, x0, y0, x1, y1, c, w) { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
function dot(g, x, y, r, c) { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
function box(g, x, y, w, h, c) { g.fillStyle = c; g.fillRect(x, y, w, h); }
function rope(g, x0, y0, x1, y1) {
  line(g, x0, y0, x1, y1, '#e0b446', 1);
  g.setLineDash([2, 2]); line(g, x0, y0, x1, y1, '#ffec96', 1); g.setLineDash([]);
}
function fray(g, x, y) {
  for (const [dx, dy] of [[-2.5, -1.5], [2.5, -1], [-2, 1.5], [2, 2], [-1.5, -3]]) line(g, x, y + dy * .4, x + dx, y + dy, '#ffec96', .5);
}
function scissors(g, s) {   // 前視：握把靠玩家（下）、刀尖往裡（上）；越裡面越小越高
  const y = cutY(s.z), k = 1 - s.z * .007, spread = (1 + 8 * s.open) * k, px = s.x, py = y + 8 * k;
  line(g, px, 22, px, py, '#464c68', 2.5);
  box(g, px - 6, 22, 12, 4, '#3c405a');
  for (const d of [-1, 1]) {
    line(g, px, py, px + d * spread, y - 6 * k, '#606a86', 3 * k);
    line(g, px, py, px + d * spread, y - 6 * k, '#e2eaf8', 1.6 * k);
    const hx = px + d * 8 * k, hy = y + 15 * k;
    line(g, px, py, hx, hy, '#3c405a', 2 * k);
    dot(g, hx, hy, 4.4 * k, '#5a101e'); dot(g, hx, hy, 3.6 * k, '#e24250'); dot(g, hx, hy, 1.6 * k, '#3c285a');
  }
  dot(g, px, py, 2 * k, '#f8c840');
}
function sideView(g, s) {   // 右上角側面小窗：左＝裡面、右＝玻璃
  const x0 = 81, y0 = 26, w = 38, h = 22, at = z => x0 + 28 - z, cy = y0 + 13;
  box(g, x0 - 1, y0 - 1, w + 2, h + 2, '#ffd060');
  box(g, x0, y0, w, h, '#221e3e');
  g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
  box(g, x0, y0 + 3, w, 2, '#969eb4');
  const rx = at(s.sz);
  if (s.cut) { rope(g, rx, y0 + 5, rx, cy - 2); rope(g, rx - 1, cy + 3, rx - 1, y0 + h); } else rope(g, rx, y0 + 5, rx, y0 + h);
  if (s.fray) fray(g, rx, cy);
  const mx = at(s.z), o = 3.5 * s.open;
  for (const d of [-1, 1]) {
    line(g, mx - 6, cy + d * o, mx + 4, cy, '#e2eaf8', 1);
    line(g, mx + 4, cy, mx + 9, cy + d * 3, '#e24250', 1.6);
  }
  dot(g, mx + 4, cy, 1, '#f8c840');
  g.restore();
  g.fillStyle = '#ffd76a'; g.font = '5px sans-serif'; g.textAlign = 'right'; g.textBaseline = 'bottom';
  g.fillText('側面', x0 + w - 1, y0 + h);
}
function cabinet(g) {
  box(g, 0, 0, VW, VH, '#2c1a34');
  const grd = g.createLinearGradient(0, 16, 0, FLOOR);
  grd.addColorStop(0, '#3a2c5c'); grd.addColorStop(1, '#62427a');
  g.fillStyle = grd; g.fillRect(0, 16, VW, FLOOR - 16);
  for (let x = 13; x < 121; x += 14) for (let y = 22 + (x % 28) / 2; y < FLOOR - 6; y += 16) box(g, x, y, 1, 1, '#9682c8');
  box(g, 7, 19, 114, 4, '#b8c0d2'); box(g, 7, 19, 114, 1, '#e8eefa'); box(g, 7, 22, 114, 1, '#6e748c');
  box(g, 0, FLOOR - 8, VW, 8, '#46345e'); box(g, 0, FLOOR - 8, VW, 1, '#967ebe');
}
function frame(g, s) {   // 三色柱、招牌、底座：蓋在獎品上面
  const cols = ['#e24250', '#f5f5fa', '#406cd6', '#f5f5fa'], shift = Math.floor(s.clock * 8);
  for (const x0 of [0, VW - 7]) for (let y = 16; y < FLOOR; y++) for (let x = 0; x < 7; x++) {
    box(g, x0 + x, y, 1, 1, cols[Math.floor((y + x + shift) / 4) % 4]);
    if (x === 0 || x === 6) box(g, x0 + x, y, 1, 1, 'rgba(0,0,0,.35)');
  }
  box(g, 0, 0, VW, 15, '#b0283e'); box(g, 0, 14, VW, 2, '#ffd060');
  g.font = 'bold 10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#460a1e'; g.fillText('BARBER CUT', VW / 2 + 1, 8.5);
  g.fillStyle = '#fff4d6'; g.fillText('BARBER CUT', VW / 2, 7.5);
  for (const [i, x] of [6, 16, 109, 119].entries()) box(g, x, 6, 3, 3, (Math.floor(s.clock * 3) + i) % 2 ? '#ffe678' : '#a06030');
  box(g, 0, FLOOR, VW, VH - FLOOR, '#b0283e'); box(g, 0, FLOOR, VW, 1, '#ffd060');
  box(g, 8, FLOOR + 4, 40, 9, '#280e1c');
  for (const [i, x, c] of [[0, 82, '#ffd040'], [1, 104, '#50beff']]) {
    const lit = s.st === 'aim' && s.axis === i;
    dot(g, x, FLOOR + 8, 6, '#3c141e'); dot(g, x, FLOOR + 8, 5, lit && Math.floor(s.clock * 4) % 2 ? '#ffffff' : c);
    g.fillStyle = '#3c2008'; g.fillText(i ? '↑' : '→', x, FLOOR + 8);
  }
  if (s.st === 'aim') { g.fillStyle = '#ffd76a'; g.font = '6px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(`剩 ${Math.ceil(s.time)} 秒`, 10, 27); }
}
function paint(g, s) {
  g.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  g.imageSmoothingEnabled = false;
  cabinet(g);
  // 掛鉤
  const sx = Math.round(s.sx) + .5;
  box(g, sx - 5.5, 17, 11, 8, '#f8c840'); box(g, sx - 5.5, 24, 11, 1, '#8c5a14');
  dot(g, sx, 21, 2.6, '#464a60'); dot(g, sx, 21, 1.8, '#d0d6e8');
  const swing = Math.sin(s.clock * 11) * 3 * s.sway, cy = cutY(s.sz);
  // 獎品
  if (img?.naturalWidth) {
    const w = img.naturalWidth, h = img.naturalHeight, sq = s.squash;
    g.drawImage(img, Math.round(sx - .5 + swing - w * (1 + sq) / 2), Math.round(s.y + h * sq), w * (1 + sq), h * (1 - sq));
  }
  // 繩子：剪刀伸過頭時，繩子畫在剪刀前面
  const behind = s.z - s.sz > HIT;
  const string = () => {
    if (s.cut) {
      rope(g, sx, PEG_Y, sx, cy - 3);
      rope(g, sx + swing, s.y - (RING_Y - cy - 3), sx + swing, s.y + 1);
    } else {
      rope(g, sx, PEG_Y, sx + swing * .5, cy); rope(g, sx + swing * .5, cy, sx + swing, RING_Y + 1);
      if (s.fray) fray(g, sx + swing * .5, cy);
    }
  };
  if (!behind) string();
  scissors(g, s);
  if (behind) string();
  if (s.st === 'fall' && s.t < .25) for (const [dx, dy] of [[-13, -6], [13, -6], [-15, 2], [15, 2], [-8, -12], [8, -12]]) line(g, sx + dx * .6, cy + dy * .6, sx + dx, cy + dy, '#fff4a0', 1);
  sideView(g, s);
  frame(g, s);
}

// ---- 快照（玩的人送出、觀戰者與大螢幕照著畫）----
// d＝[狀態, 第幾顆鈕, 剪刀 x, 深度 z, 張開, 繩子 x, 繩子 z, 鯊魚 y, 壓扁, 晃動, 剪斷, 起毛, 剩幾秒]，座標類 ×10、比例類 ×100。改欄位要一起改兩份伺服器的範圍檢查
const ST = ['idle', 'aim', 'snip', 'fall', 'after', 'back'];
const snapshot = () => ({ a: 'bbs', d: [ST.indexOf(S.st), S.axis, ...[S.x, S.z].map(n => Math.round(n * 10)), Math.round(S.open * 100), ...[S.sx, S.sz, S.y].map(n => Math.round(n * 10)), Math.round(S.squash * 100), Math.round(S.sway * 100), S.cut ? 1 : 0, S.fray ? 1 : 0, Math.ceil(Math.max(0, S.time))] });
function applySnap(sc, m) {
  const [st, axis, x, z, open, sx, sz, y, sq, sw, cut, fr, tm] = m.d;
  Object.assign(sc, { st: ST[st] || 'idle', axis, x: x / 10, z: z / 10, open: open / 100, sx: sx / 10, sz: sz / 10, y: y / 10, squash: sq / 100, sway: sw / 100, cut: !!cut, fray: !!fr, time: tm, t: 1 });
}

function showResult(note) {
  ui.result.innerHTML = '';
  const card = el('div', 'cl-card'), pic = el('img');
  pic.src = PRIZE.sheet; pic.alt = PRIZE.name; pic.style.cssText = 'width:224px;image-rendering:pixelated';
  card.append(el('div', 'cl-get', '剪下來了！'), pic, el('div', 'cl-name', PRIZE.name));
  if (note) card.appendChild(el('div', 'cl-note', note));
  const again = el('button', 'ff-btn', '再玩一次'); again.onclick = () => { ui.result.classList.add('hidden'); rehang(); say('按「投幣」開始'); };
  const close_ = el('button', 'ff-btn', '離開'); close_.onclick = () => deps.exit?.();
  const btns = el('div', 'cl-btns'); btns.append(again, close_); card.appendChild(btns);
  ui.result.appendChild(card); ui.result.classList.remove('hidden');
}
function syncButtons() {
  const aim = S.st === 'aim';
  ui.bx.disabled = !(aim && S.axis === 0); ui.bz.disabled = !(aim && S.axis === 1);
  ui.go.disabled = S.st !== 'idle';
}
function loop(ts) {
  if (!ui?.wrap.isConnected) { raf = 0; last = 0; return; }
  raf = requestAnimationFrame(loop);
  const dt = Math.min(.1, (ts - (last || ts)) / 1000); last = ts;
  if (!seat()) { spec.clock += dt; paint(ui.g, spec); return; }   // 觀戰：照快照畫
  acc += dt;
  while (acc >= 1 / 60) { tick(1 / 60); acc -= 1 / 60; }
  paint(ui.g, S);
  syncButtons();
  if (ts - sentAt >= 100) { sentAt = ts; deps.send?.(snapshot()); }
}

function build() {
  ui = {};
  ui.wrap = el('div', 'pb-wrap cl-wrap');
  ui.cv = el('canvas', 'cl-cv'); ui.cv.width = VW * SCALE; ui.cv.height = VH * SCALE; ui.cv.style.setProperty('--ar', String(VW / VH)); ui.g = ui.cv.getContext('2d');
  ui.result = el('div', 'cl-result hidden'); ui.wrap.append(ui.cv, ui.result);
  ui.msg = el('div', 'cl-msg');
  ui.ctl = el('div', 'cl-ctl');
  ui.go = el('button', 'ff-btn cl-go', '投幣'); ui.go.onclick = () => { ui.go.blur(); insertCoin(); };
  ui.bx = el('button', 'ff-btn cl-mv', '→'); ui.bz = el('button', 'ff-btn cl-mv', '↑');
  [ui.bx, ui.bz].forEach((b, n) => {   // 按住移動、放開定住（手指滑出按鈕也算放開）
    b.addEventListener('pointerdown', e => { e.preventDefault(); press(n); });
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(t, () => release(n));
  });
  ui.ctl.append(ui.go, ui.bx, ui.bz);
  ui.hint = el('div', 'cl-hint', `投幣後按住「→」往右、放開定住，再按住「↑」往裡、放開就剪（各一次，限 ${ROUND_S} 秒）。左右和前後都對準繩子才剪得斷。　→／D、↑／W　空白 投幣`);
  addEventListener('blur', () => { release(0); release(1); });
  const axisOf = k => (k === 'arrowright' || k === 'd' ? 0 : k === 'arrowup' || k === 'w' ? 1 : -1);
  addEventListener('keydown', e => {   // Esc（離開）由牌桌處理
    if (!ui.wrap.isConnected || !ui.wrap.getClientRects().length || !seat()) return;
    const k = e.key.toLowerCase(), n = axisOf(k);
    if (n >= 0) { if (!e.repeat) press(n); }
    else if (k === ' ' || k === 'enter') { if (!e.repeat) insertCoin(); }
    else return;
    e.preventDefault();
  });
  addEventListener('keyup', e => { const n = axisOf(e.key.toLowerCase()); if (n >= 0) release(n); });
}

// ---- 對外 ----
export function load() {   // 讀鯊魚圖（只讀一次）；回 true＝可以畫了
  loading ||= (async () => {
    const i = new Image(); i.src = PRIZE.sheet;
    await i.decode();
    img = i;
    return true;
  })().catch(err => { console.warn('barber:', err); loading = null; return false; });
  return loading;
}
export const ready = () => !!img;
// 把畫面放進 box。重複呼叫不會重置；換了 d.t0（重新入座）才重掛一隻。要先 load()
export function mount(target, d) {
  deps = d;
  if (!ui) build();
  const k = `${d.t0 ?? 0}:${d.role ?? 'seat'}`;
  if (k !== key) {
    key = k; ui.result.classList.add('hidden'); last = 0; acc = 0;
    Object.assign(spec, newState()); rehang();
    Object.assign(S, { st: 'idle', x: X0, z: 0, open: 1, time: 0, axis: 0, pressing: false, wins: 0 });
    say(d.role === 'spec' ? '觀戰中' : '按「投幣」開始');
  }
  ui.ctl.classList.toggle('hidden', d.role === 'spec');
  ui.hint.classList.toggle('hidden', d.role === 'spec');
  target.append(ui.wrap, ui.msg, ui.ctl, ui.hint);
  if (!raf) raf = requestAnimationFrame(loop);
}
export function stop() { key = ''; S.st = 'idle'; S.pressing = false; ui?.wrap.remove(); }
export function onSnap(m) { if (!seat()) applySnap(spec, m); }
// 大螢幕轉播：畫在離屏畫布上
let scr = null;
export function drawScreen(m) {
  if (!scr) { const cv = el('canvas'); cv.width = VW * SCALE; cv.height = VH * SCALE; scr = { cv, g: cv.getContext('2d'), s: newState() }; }
  if (m) applySnap(scr.s, m);
  scr.s.clock = performance.now() / 1000;
  paint(scr.g, scr.s);
  return scr.cv;
}
export const _debug = () => ({ S, spec, tick, paint: () => paint(ui.g, seat() ? S : spec), snapshot, insertCoin, press, release, judge });   // 測試用
