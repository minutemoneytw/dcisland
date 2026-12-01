// ── 大漁滿載・豐收祭（t95，2026-12-01，第二台老虎機：和風漁港祭典風 5×4、20 線、賞金收集＋漁夫升階＋5 大和風柏青哥演出）──
// 規則與結算全在伺服器（worker/src/index.js 的 fsl*、tools/dev_server.py 的 fsl_*）；動畫用 setInterval + performance.now()，不靠 rAF（相容 Discord iframe）。

let D = null; // 外部依賴（由 main.js initFishSlots 注入）
export function initFishSlots(deps) { D = deps; }

const FSL_NM = {
  pearl_starfish: '珍珠海星', conch: '海螺', octopus: '章魚', pufferfish: '河豚',
  money_fish: '賞金魚群', lobster: '大龍蝦', king_crab: '帝王蟹',
  golden_turtle: '黃金龜', starlight_whale: '星光巨鯨', flag: '大漁旗', fisherman: '大漁漁夫',
};
const FSL_LINE_COLORS = [
  '#ff4d4d', '#ff9f1c', '#2ec4b6', '#38bdf8', '#c084fc',
  '#f43f5e', '#facc15', '#34d399', '#60a5fa', '#fb7185',
  '#a78bfa', '#fb923c', '#22d3ee', '#4ade80', '#f472b6',
  '#fde047', '#818cf8', '#f97316', '#2dd4bf', '#e879f9',
];
const FSL_TIER_BG = {
  pearl_starfish: ['#e8f3fb', '#7aa7cc'], conch: ['#e8f3fb', '#7aa7cc'],
  octopus: ['#e5effa', '#6a96c4'], pufferfish: ['#e2f2ee', '#5aa89a'],
  money_fish: ['#0f3b62', '#38d2ff'], lobster: ['#3a1822', '#f26a4b'],
  king_crab: ['#3d1a16', '#ff8248'], golden_turtle: ['#2e260c', '#f2c848'],
  starlight_whale: ['#121848', '#8ad2ff'], flag: ['#5e1210', '#ffd84d'],
  fisherman: ['#462408', '#ffe259'],
};
const FSL_TICK = 22, FSL_GAP = 5, FSL_PAD = 7;

// 魚類精靈圖懶載入快取（取自 client/assets/fish/*.png）
const FISH_IMGS = {};
const FISH_IDS = [
  'pearl_starfish', 'conch', 'octopus', 'pufferfish', 'lobster', 'king_crab',
  'golden_turtle', 'starlight_whale', 'clownfish', 'rainbow_koi', 'sailfish', 'goldfish_king',
];
function ensureFishImgs() {
  for (const id of FISH_IDS) {
    if (FISH_IMGS[id]) continue;
    const im = new Image();
    im.src = `assets/fish/${id}.png`;
    im.onload = () => fslDrawBoard();
    FISH_IMGS[id] = im;
  }
}
function drawFishImg(g, id, cx, cy, size) {
  const im = FISH_IMGS[id];
  if (!im || !im.complete || !im.naturalWidth) return;
  const sc = Math.min(size / im.naturalWidth, size / im.naturalHeight);
  const dw = im.naturalWidth * sc, dh = im.naturalHeight * sc;
  g.save(); g.imageSmoothingEnabled = false;
  g.drawImage(im, Math.round(cx - dw / 2), Math.round(cy - dh / 2), Math.round(dw), Math.round(dh));
  g.restore();
}

function fslCell() {
  const h = window.innerHeight || 800, w = window.innerWidth || 1200;
  const maxW = Math.min(820, w * 0.94) - 110;
  const maxH = h * 0.90 - 360;
  return Math.max(58, Math.min(88, Math.floor((maxW - FSL_GAP * 4 - FSL_PAD * 2) / 5), Math.floor((maxH - FSL_PAD * 2) / 4)));
}
function fslPickBet(bets) {
  const S = D.S;
  if ((bets || []).includes(S.fslBet)) return S.fslBet;
  if ((bets || []).includes(200)) return 200;
  return (bets || [])[0] || 200;
}
function fslFitBet(chips, bets) {
  const list = (bets || []).filter(n => n <= chips);
  if (!list.length) return null;
  return list.includes(D.S.fslBet) ? D.S.fslBet : list[list.length - 1];
}
function fslClearSpin(M) {
  if (!M) return;
  clearInterval(M.iv); M.iv = 0;
  clearTimeout(M.to); M.to = 0;
  clearTimeout(M.guard); M.guard = 0;
  clearTimeout(M.autoTo); M.autoTo = 0;
}
export function fslStop() {
  fslFxClear();
  if (!D?.S?.fsl) return;
  fslClearSpin(D.S.fsl);
  D.S.fsl.anim = null; D.S.fsl.pending = false; D.S.fsl.auto = 0; D.S.fsl.fsAuto = false; D.S.fsl.payOpen = false;
}
export function fslOnErr() {
  const M = D?.S?.fsl; if (!M) return;
  M.pending = false; M.auto = 0; M.fsAuto = false; fslClearSpin(M);
  if (D.S.tableOpen && D.S.tableView?.game === 'fishslots' && !M.anim) D.buildTable();
}

// ── 和風祭典 WebAudio 音效（三層和太鼓、竹笛、海浪、撒網、釣鉤、水雷）──
let _fslNoiseBuf = null;
function ac() { return D?.marySfxCtx ? D.marySfxCtx() : null; }
function fslNoise(c) {
  if (_fslNoiseBuf && _fslNoiseBuf.sampleRate === c.sampleRate) return _fslNoiseBuf;
  const len = Math.floor(c.sampleRate * 0.12), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.028));
  return (_fslNoiseBuf = buf);
}
function fslSfxTaiko(pitch = 165, vol = 0.42, dur = 0.28, delay = 0) {
  const play = (c) => {
    const t = c.currentTime + delay;
    // 1) 鼓棒擊面瞬態（濾波白噪音「咚/カッ」，讓筆電／手機喇叭也清晰響亮）
    const ns = c.createBufferSource(); ns.buffer = fslNoise(c);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(1150 + pitch * 2.5, t); bp.Q.value = 1.3;
    const ng = c.createGain(); ng.gain.setValueAtTime(vol * 0.72, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    ns.connect(bp); bp.connect(ng); ng.connect(c.destination); ns.start(t); ns.stop(t + 0.065);
    // 2) 鼓皮主共振（三角波帶奇次泛音，溫厚有力）
    const o1 = c.createOscillator(), g1 = c.createGain();
    o1.type = 'triangle'; o1.frequency.setValueAtTime(pitch * 1.45, t); o1.frequency.exponentialRampToValueAtTime(Math.max(58, pitch * 0.46), t + dur);
    g1.gain.setValueAtTime(vol, t); g1.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.02);
    o1.connect(g1); g1.connect(c.destination); o1.start(t); o1.stop(t + dur + 0.03);
    // 3) 鼓身低頻與非整數倍泛音（真實和太鼓共鳴）
    const o2 = c.createOscillator(), g2 = c.createGain();
    o2.type = 'sine'; o2.frequency.setValueAtTime(pitch * 0.95, t); o2.frequency.exponentialRampToValueAtTime(48, t + dur * 1.15);
    g2.gain.setValueAtTime(vol * 0.85, t); g2.gain.exponentialRampToValueAtTime(0.001, t + dur * 1.18);
    o2.connect(g2); g2.connect(c.destination); o2.start(t); o2.stop(t + dur * 1.2);
    const o3 = c.createOscillator(), g3 = c.createGain();
    o3.type = 'triangle'; o3.frequency.setValueAtTime(pitch * 2.35, t); o3.frequency.exponentialRampToValueAtTime(pitch * 1.1, t + 0.06);
    g3.gain.setValueAtTime(vol * 0.35, t); g3.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    o3.connect(g3); g3.connect(c.destination); o3.start(t); o3.stop(t + 0.07);
  };
  const c = ac();
  if (c) play(c);
  else if (D?.S?.profile?.sfx !== false) setTimeout(() => { const c2 = ac(); if (c2) play(c2); }, 30);
}
function fslSfxTaikoRim(vol = 0.28, delay = 0) {
  const c = ac(); if (!c) return;
  const t = c.currentTime + delay;
  const ns = c.createBufferSource(); ns.buffer = fslNoise(c);
  const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.setValueAtTime(2400, t); hp.Q.value = 2.2;
  const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
  ns.connect(hp); hp.connect(g); g.connect(c.destination); ns.start(t); ns.stop(t + 0.045);
}
function fslSfxTaikoPush() {
  // 大太鼓爆發「ドン・カッ・ドドンッ！」
  fslSfxTaiko(175, 0.50, 0.30, 0);
  fslSfxTaikoRim(0.32, 0.075);
  fslSfxTaiko(150, 0.58, 0.42, 0.13);
}
function fslSfxFlute(notes) {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime;
  notes.forEach(([f, d, l]) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(f, t0 + d);
    g.gain.setValueAtTime(0.001, t0 + d); g.gain.linearRampToValueAtTime(0.13, t0 + d + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + d + l);
    o.connect(g); g.connect(c.destination); o.start(t0 + d); o.stop(t0 + d + l + 0.02);
  });
}
function fslSfxStop(reel, sp) {
  fslSfxTaiko(145 + reel * 14, 0.30, 0.20);
  if (sp) fslSfxFlute([[sp === 'flag' ? 988 + reel * 90 : 784 + reel * 60, 0, 0.22]]);
}
function fslSfxPre(lv) {
  fslSfxTaiko(lv >= 3 ? 185 : 160, 0.44, 0.30);
  if (lv >= 3) { fslSfxTaikoRim(0.28, 0.08); fslSfxFlute([[659, 0.04, 0.14], [880, 0.12, 0.16], [1175, 0.22, 0.28], [1318, 0.34, 0.32]]); }
  else if (lv === 2) fslSfxFlute([[587, 0.05, 0.16], [880, 0.16, 0.24]]);
  else fslSfxFlute([[523, 0.04, 0.14], [659, 0.14, 0.16]]);
}
function fslSfxWave() {
  fslSfxTaiko(170, 0.48, 0.34);
  fslSfxTaikoRim(0.26, 0.09);
  fslSfxFlute([[587, 0, 0.12], [784, 0.09, 0.12], [988, 0.18, 0.18], [1175, 0.3, 0.35]]);
}
function fslSfxNet() {
  fslSfxTaiko(165, 0.40, 0.28);
  fslSfxFlute([[784, 0.05, 0.12], [1046, 0.14, 0.16], [1318, 0.24, 0.25]]);
}
function fslSfxRevive(kind) {
  fslSfxTaiko(190, 0.50, 0.34);
  fslSfxFlute(kind === 'hook' ? [[440, 0, 0.1], [659, 0.08, 0.12], [988, 0.16, 0.22], [1480, 0.28, 0.3]] : [[220, 0, 0.16], [523, 0.12, 0.14], [784, 0.22, 0.2], [1175, 0.34, 0.28]]);
}
function fslSfxCoin() {
  const c = ac(); if (!c) return;
  const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(1420 + Math.random() * 260, t);
  g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.065);
}
let _fslWaveNoise = null;
function fslSfxSplash(level = 2) {
  const c = ac(); if (!c) return;
  if (!_fslWaveNoise || _fslWaveNoise.sampleRate !== c.sampleRate) {
    const len = Math.floor(c.sampleRate * 0.9), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = last * 0.65 + (Math.random() * 2 - 1) * 0.35; d[i] = last * 1.8; }
    _fslWaveNoise = buf;
  }
  const t = c.currentTime, dur = level >= 3 ? 0.85 : level >= 2 ? 0.6 : 0.38;
  const src = c.createBufferSource(); src.buffer = _fslWaveNoise;
  const flt = c.createBiquadFilter(); flt.type = 'bandpass'; flt.Q.value = 0.85;
  flt.frequency.setValueAtTime(320, t); flt.frequency.exponentialRampToValueAtTime(level >= 3 ? 1900 : 1250, t + dur * 0.35);
  flt.frequency.exponentialRampToValueAtTime(280, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(level >= 3 ? 0.34 : level >= 2 ? 0.24 : 0.14, t + 0.06);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(flt); flt.connect(g); g.connect(c.destination);
  src.start(t); src.stop(t + dur + 0.03);
}

// ── 破框全螢幕特效層（海浪拍擊＋超大魚群飛躍噴出 5×4 框外＋衝擊水環＋機台震動）──
const FX = { cv: null, iv: 0, lastT: 0, waves: [], fish: [], titans: [], drops: [], rings: [], flash: null, rays: null, tuna: null, shakeEnd: 0, shakeAmp: 0 };
const FX_BIG_FISH = ['starlight_whale', 'goldfish_king', 'sailfish', 'rainbow_koi', 'golden_turtle', 'king_crab', 'lobster'];

function fslFxEnsure() {
  if (!FX.cv || !FX.cv.isConnected) {
    const cv = document.createElement('canvas');
    cv.id = 'fslFxLayer';
    cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:999;';
    document.body.appendChild(cv);
    FX.cv = cv;
  }
  const w = window.innerWidth || 1200, h = window.innerHeight || 800;
  if (FX.cv.width !== w || FX.cv.height !== h) { FX.cv.width = w; FX.cv.height = h; }
  return FX.cv;
}

function fslFxClear() {
  clearInterval(FX.iv); FX.iv = 0;
  FX.waves.length = 0; FX.fish.length = 0; FX.titans.length = 0; FX.drops.length = 0; FX.rings.length = 0;
  FX.flash = null; FX.rays = null; FX.tuna = null; FX.shakeEnd = 0;
  const cab = document.querySelector('.fsl-cab'); if (cab) cab.style.transform = '';
  if (FX.cv && FX.cv.isConnected) FX.cv.remove();
  FX.cv = null;
}

function fslBurstFx(level = 1, opts = {}) {
  ensureFishImgs();
  const cv = fslFxEnsure(), W = cv.width, H = cv.height, now = performance.now();
  const board = document.querySelector('canvas.fsl-board');
  const rc = board ? board.getBoundingClientRect() : { left: W * 0.25, top: H * 0.2, width: W * 0.5, height: H * 0.5 };
  const ox = rc.left + rc.width / 2, oy = rc.top + rc.height / 2;
  const pool = (opts.syms && opts.syms.length) ? opts.syms : FX_BIG_FISH;

  fslSfxSplash(level);

  // 1) 機台整體震動
  if (level >= 2) {
    FX.shakeEnd = Math.max(FX.shakeEnd, now + (level >= 4 ? 650 : level >= 3 ? 480 : 300));
    FX.shakeAmp = Math.max(FX.shakeAmp, level >= 4 ? 11 : level >= 3 ? 7 : 4);
  }

  // 2) 衝擊水環（由 5×4 中心炸出全螢幕）
  const ringCount = level >= 4 ? 3 : level >= 2 ? 2 : 1;
  for (let i = 0; i < ringCount; i++) {
    FX.rings.push({
      x: ox, y: oy, t0: now + i * 75, dur: 520 + i * 110,
      maxR: Math.max(W, H) * (level >= 3 ? 0.68 : level >= 2 ? 0.48 : 0.30) + i * 60,
      col: i % 2 === 0 ? '#5ce1ff' : '#ffe259', lw: level >= 3 ? 12 : 7,
    });
  }

  // 3) 破框浮世繪巨浪（左右雙浪夾擊＋底部巨浪翻湧）
  FX.waves.push({ t0: now, dur: level >= 4 ? 1450 : level >= 3 ? 1200 : level >= 2 ? 950 : 680, level, ox, oy });

  // 4) 全螢幕集中線與閃光（Level 3+）
  if (level >= 3) {
    FX.rays = { t0: now, dur: level >= 4 ? 1250 : 900, ox, oy, col: level >= 4 ? '#ffe259' : '#6be3ff' };
    FX.flash = { t0: now, dur: level >= 4 ? 420 : 280, col: level >= 4 ? 'rgba(255,224,90,0.52)' : 'rgba(110,235,255,0.38)' };
  }

  // 5) 大魚破框噴泉（直接躍出 5×4 框體飛過整個螢幕！）
  const fCount = level >= 4 ? 26 : level >= 3 ? 18 : level >= 2 ? 12 : 6;
  for (let i = 0; i < fCount; i++) {
    const spread = level >= 3 ? 2.6 : level >= 2 ? 2.2 : 1.7;
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * spread;
    const spd = (level >= 3 ? 520 : level >= 2 ? 420 : 320) + Math.random() * 440;
    const id = pool[i % pool.length];
    const baseSize = level >= 4 ? 95 : level >= 3 ? 82 : level >= 2 ? 68 : 56;
    FX.fish.push({
      id: FISH_IDS.includes(id) ? id : FX_BIG_FISH[i % FX_BIG_FISH.length],
      x: ox + (Math.random() - 0.5) * rc.width * 0.65,
      y: oy + (Math.random() - 0.5) * rc.height * 0.45,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd - (level >= 3 ? 160 : 90),
      size: baseSize + Math.random() * (level >= 3 ? 65 : 36),
      rot: 0, life: 0, maxLife: (level >= 3 ? 1.55 : 1.15) + Math.random() * 0.45,
      trail: [], glow: level >= 3 || id === 'starlight_whale' || id === 'goldfish_king',
    });
  }

  // 6) 超巨型破浪海獸（星光巨鯨／金魚王橫越整個螢幕！）
  if (level >= 3) {
    FX.titans.push({
      id: opts.titan || 'starlight_whale', dir: 1, t0: now, dur: level >= 4 ? 1350 : 1100,
      size: level >= 4 ? 380 : 290, y0: H * 0.78, y1: H * 0.20,
    });
  }
  if (level >= 4) {
    FX.titans.push({
      id: 'goldfish_king', dir: -1, t0: now + 140, dur: 1250,
      size: 320, y0: H * 0.80, y1: H * 0.26,
    });
    // 🐟 最大獎專屬：超大黑鮪魚面向螢幕 Z 軸暴衝破屏！！
    FX.tuna = { t0: now, dur: 1650, ox, oy, hitDone: false };
  }

  // 7) 飛濺水珠、金幣、櫻花瓣（滿螢幕噴散）
  const dCount = level >= 4 ? 130 : level >= 3 ? 85 : level >= 2 ? 52 : 24;
  for (let i = 0; i < dCount; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.9;
    const spd = 280 + Math.random() * (level >= 3 ? 720 : 460);
    FX.drops.push({
      x: ox + (Math.random() - 0.5) * rc.width * 0.85,
      y: oy + (Math.random() - 0.5) * rc.height * 0.5,
      vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 110,
      r: 4 + Math.random() * (level >= 3 ? 9 : 6),
      kind: i % 5 === 0 ? 'sakura' : i % 4 === 0 ? 'coin' : 'water',
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 14,
      life: 0, maxLife: 0.9 + Math.random() * 0.9,
    });
  }

  FX.lastT = now;
  if (!FX.iv) FX.iv = setInterval(fslFxTick, FSL_TICK);
}

function drawUkiyoWave(g, W, H, p, side, level) {
  // side: -1 左側巨浪, 1 右側巨浪, 0 底部巨浪
  const reach = level >= 4 ? 0.54 : level >= 3 ? 0.44 : level >= 2 ? 0.34 : 0.22;
  const env = p < 0.25 ? p / 0.25 : Math.max(0, 1 - (p - 0.25) / 0.75);
  const ease = Math.sin(env * Math.PI / 2);
  if (ease <= 0.01) return;
  g.save();
  if (side === 0) {
    const hWave = H * (level >= 4 ? 0.42 : level >= 3 ? 0.34 : level >= 2 ? 0.25 : 0.16) * ease;
    const yBase = H - hWave;
    const gr = g.createLinearGradient(0, yBase - 40, 0, H);
    gr.addColorStop(0, 'rgba(56, 200, 255, 0.90)');
    gr.addColorStop(0.35, 'rgba(14, 92, 168, 0.92)');
    gr.addColorStop(1, 'rgba(6, 30, 74, 0.96)');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 28) {
      const crest = Math.sin(x * 0.014 + p * 11) * 26 * ease + Math.cos(x * 0.032 - p * 15) * 14 * ease;
      g.lineTo(x, yBase + crest);
    }
    g.lineTo(W, H); g.closePath(); g.fill();
    // 浮世繪雪白＋金色浪花頂
    g.strokeStyle = level >= 4 ? '#ffe875' : '#e8fbff';
    g.lineWidth = level >= 3 ? 9 : 6;
    g.beginPath();
    for (let x = 0; x <= W; x += 28) {
      const crest = Math.sin(x * 0.014 + p * 11) * 26 * ease + Math.cos(x * 0.032 - p * 15) * 14 * ease;
      if (x === 0) g.moveTo(x, yBase + crest); else g.lineTo(x, yBase + crest);
    }
    g.stroke();
    // 捲曲浪爪泡沫圓點
    g.fillStyle = 'rgba(255, 255, 255, 0.92)';
    for (let x = 20; x < W; x += 58) {
      const crest = Math.sin(x * 0.014 + p * 11) * 26 * ease + Math.cos(x * 0.032 - p * 15) * 14 * ease;
      g.beginPath(); g.arc(x, yBase + crest - 6, (7 + (x % 9)) * ease, 0, Math.PI * 2); g.fill();
    }
  } else {
    const ext = W * reach * ease;
    const x0 = side < 0 ? 0 : W;
    const xTip = side < 0 ? ext : W - ext;
    const gr = g.createLinearGradient(x0, 0, xTip, 0);
    gr.addColorStop(0, 'rgba(8, 36, 86, 0.95)');
    gr.addColorStop(0.6, 'rgba(18, 120, 200, 0.88)');
    gr.addColorStop(1, 'rgba(130, 238, 255, 0.92)');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(x0, H); g.lineTo(x0, H * 0.12);
    for (let y = H * 0.12; y <= H; y += 34) {
      const bulge = Math.sin((y / H) * Math.PI) * ext;
      const curl = Math.sin(y * 0.025 + p * 14) * 24 * ease;
      g.lineTo(x0 + side * (bulge + curl), y);
    }
    g.closePath(); g.fill();
    // 白色泡沫浪爪
    g.strokeStyle = level >= 4 ? '#fff2a8' : '#ffffff';
    g.lineWidth = level >= 3 ? 8 : 5;
    g.beginPath();
    for (let y = H * 0.14; y <= H * 0.96; y += 34) {
      const bulge = Math.sin((y / H) * Math.PI) * ext;
      const curl = Math.sin(y * 0.025 + p * 14) * 24 * ease;
      const px = x0 + side * (bulge + curl);
      if (y <= H * 0.15) g.moveTo(px, y); else g.lineTo(px, y);
    }
    g.stroke();
  }
  g.restore();
}

function fslFxTick() {
  const cv = FX.cv;
  if (!cv || !cv.isConnected) { fslFxClear(); return; }
  const now = performance.now(), dt = Math.min(0.05, (now - FX.lastT) / 1000);
  FX.lastT = now;
  const W = cv.width, H = cv.height, g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);

  // 機台震動
  const cab = document.querySelector('.fsl-cab');
  if (cab) {
    if (now < FX.shakeEnd) {
      const amp = FX.shakeAmp * ((FX.shakeEnd - now) / 500);
      cab.style.transform = `translate(${((Math.random() - 0.5) * amp * 2).toFixed(1)}px, ${((Math.random() - 0.5) * amp * 2).toFixed(1)}px)`;
    } else { cab.style.transform = ''; FX.shakeAmp = 0; }
  }

  // 全螢幕集中線
  if (FX.rays) {
    const p = (now - FX.rays.t0) / FX.rays.dur;
    if (p >= 1) FX.rays = null;
    else {
      g.save(); g.globalAlpha = Math.sin(p * Math.PI) * 0.42;
      g.translate(FX.rays.ox, FX.rays.oy); g.rotate(p * 0.9);
      const R = Math.hypot(W, H);
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        g.fillStyle = i % 2 === 0 ? FX.rays.col : '#ffffff';
        g.beginPath(); g.moveTo(Math.cos(a) * 140, Math.sin(a) * 140);
        g.lineTo(Math.cos(a - 0.032) * R, Math.sin(a - 0.032) * R);
        g.lineTo(Math.cos(a + 0.032) * R, Math.sin(a + 0.032) * R);
        g.closePath(); g.fill();
      }
      g.restore();
    }
  }

  // 浮世繪破框巨浪
  for (let i = FX.waves.length - 1; i >= 0; i--) {
    const wv = FX.waves[i], p = (now - wv.t0) / wv.dur;
    if (p >= 1) { FX.waves.splice(i, 1); continue; }
    drawUkiyoWave(g, W, H, p, 0, wv.level);
    if (wv.level >= 2) {
      drawUkiyoWave(g, W, H, p, -1, wv.level);
      drawUkiyoWave(g, W, H, p, 1, wv.level);
    }
  }

  // 衝擊水環
  for (let i = FX.rings.length - 1; i >= 0; i--) {
    const rg = FX.rings[i], p = (now - rg.t0) / rg.dur;
    if (p < 0) continue;
    if (p >= 1) { FX.rings.splice(i, 1); continue; }
    const rad = rg.maxR * (1 - Math.pow(1 - p, 3));
    g.save(); g.globalAlpha = (1 - p) * 0.85;
    g.strokeStyle = rg.col; g.lineWidth = rg.lw * (1 - p * 0.65);
    g.beginPath(); g.arc(rg.x, rg.y, rad, 0, Math.PI * 2); g.stroke();
    g.restore();
  }

  // 超巨型破浪海獸（橫越全螢幕）
  for (let i = FX.titans.length - 1; i >= 0; i--) {
    const tt = FX.titans[i], p = (now - tt.t0) / tt.dur;
    if (p < 0) continue;
    if (p >= 1) { FX.titans.splice(i, 1); continue; }
    const x = tt.dir > 0 ? -tt.size * 0.6 + (W + tt.size * 1.2) * p : W + tt.size * 0.6 - (W + tt.size * 1.2) * p;
    const arc = Math.sin(p * Math.PI) * 140;
    const y = tt.y0 + (tt.y1 - tt.y0) * p - arc;
    const ang = (tt.dir > 0 ? -0.35 : 0.35) + (p - 0.5) * (tt.dir > 0 ? 0.65 : -0.65);
    g.save(); g.translate(x, y); g.rotate(ang);
    if (tt.dir < 0) g.scale(-1, 1);
    // 背後金藍水浪光暈
    const gl = g.createRadialGradient(0, 0, tt.size * 0.08, 0, 0, tt.size * 0.72);
    gl.addColorStop(0, 'rgba(255, 240, 140, 0.78)');
    gl.addColorStop(0.5, 'rgba(56, 210, 255, 0.45)');
    gl.addColorStop(1, 'rgba(56, 210, 255, 0)');
    g.fillStyle = gl; g.beginPath(); g.arc(0, 0, tt.size * 0.72, 0, Math.PI * 2); g.fill();
    drawFishImg(g, tt.id, 0, 0, tt.size);
    g.restore();
  }

  // 破框大魚群噴泉
  for (let i = FX.fish.length - 1; i >= 0; i--) {
    const f = FX.fish[i];
    f.life += dt;
    if (f.life >= f.maxLife || f.y > H + 160) { FX.fish.splice(i, 1); continue; }
    f.trail.push([f.x, f.y]); if (f.trail.length > 6) f.trail.shift();
    f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 880 * dt;
    const alpha = f.life > f.maxLife * 0.72 ? Math.max(0, 1 - (f.life - f.maxLife * 0.72) / (f.maxLife * 0.28)) : 1;
    // 水花拖尾
    g.save();
    for (let k = 0; k < f.trail.length; k++) {
      const [tx, ty] = f.trail[k], frac = (k + 1) / f.trail.length;
      g.globalAlpha = alpha * frac * 0.42;
      g.fillStyle = f.glow ? '#ffe878' : '#7ae8ff';
      g.beginPath(); g.arc(tx, ty, f.size * 0.20 * frac, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = alpha;
    g.translate(f.x, f.y);
    const ang = Math.atan2(f.vy, f.vx);
    if (f.vx < 0) { g.rotate(ang + Math.PI); g.scale(-1, 1); } else g.rotate(ang);
    if (f.glow) {
      const gl = g.createRadialGradient(0, 0, 4, 0, 0, f.size * 0.65);
      gl.addColorStop(0, 'rgba(255, 232, 110, 0.65)'); gl.addColorStop(1, 'rgba(255, 232, 110, 0)');
      g.fillStyle = gl; g.beginPath(); g.arc(0, 0, f.size * 0.65, 0, Math.PI * 2); g.fill();
    }
    drawFishImg(g, f.id, 0, 0, f.size);
    g.restore();
  }

  // 飛濺水珠、金幣、櫻花瓣
  for (let i = FX.drops.length - 1; i >= 0; i--) {
    const d = FX.drops[i];
    d.life += dt;
    if (d.life >= d.maxLife || d.y > H + 40) { FX.drops.splice(i, 1); continue; }
    d.x += d.vx * dt; d.y += d.vy * dt; d.vy += (d.kind === 'sakura' ? 240 : 760) * dt; d.rot += d.vr * dt;
    const al = Math.max(0, 1 - d.life / d.maxLife);
    g.save(); g.globalAlpha = al; g.translate(d.x, d.y); g.rotate(d.rot);
    if (d.kind === 'water') {
      g.fillStyle = '#b8f4ff'; g.strokeStyle = '#ffffff'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(0, 0, d.r, 0, Math.PI * 2); g.fill(); g.stroke();
    } else if (d.kind === 'coin') {
      g.fillStyle = '#ffe259'; g.strokeStyle = '#c87000'; g.lineWidth = 1.5;
      g.beginPath(); g.ellipse(0, 0, d.r, d.r * 0.65, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    } else {
      g.fillStyle = '#ffb7d5';
      g.beginPath(); g.ellipse(0, 0, d.r * 1.15, d.r * 0.55, 0, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  // 🐟 最大獎專屬：超大黑鮪魚面向螢幕正面暴衝！！
  if (FX.tuna) {
    const tu = FX.tuna, p = (now - tu.t0) / tu.dur;
    if (p >= 1) FX.tuna = null;
    else {
      // Z 軸透視縮放：0.16 → 1.48（撞屏瞬間！）→ 2.35（衝過鏡頭）
      let sc, al = 1;
      if (p < 0.42) {
        const k = p / 0.42;
        sc = 0.16 + 1.32 * (k * k * (2.2 - 1.2 * k));
      } else if (p < 0.62) {
        if (!tu.hitDone) {
          tu.hitDone = true;
          FX.shakeEnd = Math.max(FX.shakeEnd, now + 520); FX.shakeAmp = 16;
          FX.flash = { t0: now, dur: 320, col: 'rgba(255, 246, 175, 0.65)' };
          FX.rings.push({ x: tu.ox, y: tu.oy, t0: now, dur: 460, maxR: Math.max(W, H) * 0.78, col: '#ffffff', lw: 16 });
          FX.rings.push({ x: tu.ox, y: tu.oy, t0: now + 50, dur: 540, maxR: Math.max(W, H) * 0.65, col: '#ffe259', lw: 12 });
          fslSfxTaiko(125, 0.62, 0.45);
          fslSfxSplash(4);
        }
        const k = (p - 0.42) / 0.20;
        sc = 1.48 + 0.18 * Math.sin(k * Math.PI * 0.5);
      } else {
        const k = (p - 0.62) / 0.38;
        sc = 1.66 + 0.72 * k;
        al = Math.max(0, 1 - k * 1.15);
      }
      const r = Math.min(W, H) * 0.24 * sc;
      const sway = Math.sin(p * 22) * (p < 0.42 ? 0.11 : 0.04);
      const cx = tu.ox + Math.sin(p * 18) * 14 * (1 - p);
      const cy = tu.oy + (p < 0.42 ? (1 - p / 0.42) * 35 : -10);
      g.save();
      g.globalAlpha = al;
      drawFrontTuna(g, cx, cy, r, p, sway);
      // 撞屏瞬間上方浮出豪邁書法印章
      if (p >= 0.32 && p < 0.88) {
        const ba = p < 0.42 ? (p - 0.32) / 0.10 : p > 0.72 ? (0.88 - p) / 0.16 : 1;
        g.globalAlpha = al * Math.max(0, Math.min(1, ba));
        g.font = `900 ${Math.round(Math.min(54, W * 0.052))}px "Noto Sans TC", sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        const ty = Math.max(58, H * 0.12);
        g.lineWidth = 10; g.strokeStyle = '#6e0a00';
        g.strokeText('🐟 特大黑鮪魚・破浪直擊！！ 🐟', W / 2, ty);
        const tg = g.createLinearGradient(0, ty - 28, 0, ty + 28);
        tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.5, '#ffe866'); tg.addColorStop(1, '#ff7b1a');
        g.fillStyle = tg;
        g.fillText('🐟 特大黑鮪魚・破浪直擊！！ 🐟', W / 2, ty);
      }
      g.restore();
    }
  }

  // 爆發閃光
  if (FX.flash) {
    const p = (now - FX.flash.t0) / FX.flash.dur;
    if (p >= 1) FX.flash = null;
    else { g.save(); g.globalAlpha = 1 - p; g.fillStyle = FX.flash.col; g.fillRect(0, 0, W, H); g.restore(); }
  }

  if (!FX.waves.length && !FX.fish.length && !FX.titans.length && !FX.drops.length && !FX.rings.length && !FX.flash && !FX.rays && !FX.tuna && now >= FX.shakeEnd) {
    fslFxClear();
  }
}

// 繪製「正面面向螢幕暴衝」的特大黑鮪魚（金屬靛藍背＋閃耀銀腹＋張口衝擊＋鐮刀胸鰭＋黃金水霧氣場）
function drawFrontTuna(g, cx, cy, r, p, sway) {
  g.save();
  g.translate(cx, cy);
  g.rotate(sway);

  // 背後破浪水渦與金光氣場
  const aura = g.createRadialGradient(0, 0, r * 0.25, 0, 0, r * 1.65);
  aura.addColorStop(0, 'rgba(255, 244, 170, 0.82)');
  aura.addColorStop(0.45, 'rgba(56, 214, 255, 0.55)');
  aura.addColorStop(1, 'rgba(10, 60, 140, 0)');
  g.fillStyle = aura;
  g.beginPath(); g.arc(0, 0, r * 1.65, 0, Math.PI * 2); g.fill();

  // 遠端擺動的彎月尾鰭（透視在後方左右閃現）
  const tailX = Math.sin(p * 32) * r * 0.42;
  g.fillStyle = '#0c2d62'; g.strokeStyle = '#7ce6ff'; g.lineWidth = Math.max(2, r * 0.025);
  g.beginPath();
  g.moveTo(tailX * 0.4, -r * 0.15);
  g.quadraticCurveTo(tailX - r * 0.55, -r * 0.95, tailX - r * 0.28, -r * 1.18);
  g.quadraticCurveTo(tailX, -r * 0.55, tailX + r * 0.28, -r * 1.18);
  g.quadraticCurveTo(tailX + r * 0.55, -r * 0.95, tailX * 0.4, -r * 0.15);
  g.closePath(); g.fill(); g.stroke();

  // 高聳銳利的背鰭（正面透視朝上刺出）
  const df = g.createLinearGradient(0, -r * 1.48, 0, -r * 0.5);
  df.addColorStop(0, '#ffe259'); df.addColorStop(0.4, '#1c6ed8'); df.addColorStop(1, '#08214a');
  g.fillStyle = df; g.strokeStyle = '#fff2a8'; g.lineWidth = Math.max(2, r * 0.03);
  g.beginPath();
  g.moveTo(-r * 0.18, -r * 0.65);
  g.quadraticCurveTo(-r * 0.06, -r * 1.35, 0, -r * 1.52);
  g.quadraticCurveTo(r * 0.06, -r * 1.35, r * 0.18, -r * 0.65);
  g.closePath(); g.fill(); g.stroke();

  // 左右張開的鐮刀形巨型胸鰭（隨衝刺拍打）
  const flap = Math.sin(p * 26) * 0.16;
  for (const s of [-1, 1]) {
    g.save();
    g.scale(s, 1);
    g.rotate(flap);
    const pf = g.createLinearGradient(r * 0.55, 0, r * 1.65, r * 0.45);
    pf.addColorStop(0, '#0f3f88'); pf.addColorStop(0.7, '#38bdf8'); pf.addColorStop(1, '#e8fbff');
    g.fillStyle = pf; g.strokeStyle = '#9ceeff'; g.lineWidth = Math.max(2, r * 0.028);
    g.beginPath();
    g.moveTo(r * 0.68, r * 0.02);
    g.quadraticCurveTo(r * 1.38, -r * 0.08, r * 1.72, r * 0.34);
    g.quadraticCurveTo(r * 1.25, r * 0.42, r * 0.66, r * 0.34);
    g.closePath(); g.fill(); g.stroke();
    // 黃色鮪魚標誌小鰭（Finlets）
    g.fillStyle = '#ffd84d';
    g.beginPath();
    g.moveTo(r * 0.72, -r * 0.42); g.lineTo(r * 1.02, -r * 0.58); g.lineTo(r * 0.86, -r * 0.22);
    g.closePath(); g.fill();
    g.restore();
  }

  // 飽滿流線的鮪魚正面身軀（寬橢圓＋金屬藍背漸層到銀白腹）
  const bodyGr = g.createLinearGradient(0, -r * 0.88, 0, r * 0.92);
  bodyGr.addColorStop(0, '#071d45');
  bodyGr.addColorStop(0.26, '#1455a8');
  bodyGr.addColorStop(0.46, '#48c8ff');
  bodyGr.addColorStop(0.56, '#e8f9ff');
  bodyGr.addColorStop(0.85, '#ffffff');
  bodyGr.addColorStop(1, '#b8d6ea');
  g.fillStyle = bodyGr;
  g.strokeStyle = '#d8f6ff'; g.lineWidth = Math.max(2.5, r * 0.032);
  g.beginPath();
  g.ellipse(0, 0, r * 0.84, r * 0.90, 0, 0, Math.PI * 2);
  g.fill(); g.stroke();

  // 背部反光金屬亮帶＋金色側線光澤
  g.fillStyle = 'rgba(255, 255, 255, 0.32)';
  g.beginPath(); g.ellipse(0, -r * 0.46, r * 0.48, r * 0.22, 0, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(255, 226, 89, 0.75)'; g.lineWidth = Math.max(2, r * 0.035);
  for (const s of [-1, 1]) {
    g.beginPath(); g.arc(0, 0, r * 0.76, s < 0 ? Math.PI * 0.82 : -Math.PI * 0.14, s < 0 ? Math.PI * 1.14 : Math.PI * 0.18); g.stroke();
  }

  // 兩側鰓蓋線條（衝刺張開）
  g.strokeStyle = 'rgba(10, 42, 92, 0.7)'; g.lineWidth = Math.max(2, r * 0.03);
  for (const s of [-1, 1]) {
    g.beginPath();
    g.arc(s * r * 0.36, r * 0.08, r * 0.46, s > 0 ? -0.55 : Math.PI - 0.85, s > 0 ? 0.85 : Math.PI + 0.55);
    g.stroke();
  }

  // 銳利炯炯有神的雙眼（金虹膜＋黑瞳＋白高光）
  for (const s of [-1, 1]) {
    const ex = s * r * 0.54, ey = -r * 0.14, er = r * 0.16;
    g.fillStyle = '#ffe259'; g.strokeStyle = '#08214a'; g.lineWidth = Math.max(2, r * 0.025);
    g.beginPath(); g.arc(ex, ey, er, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#050c1a';
    g.beginPath(); g.arc(ex - s * er * 0.12, ey, er * 0.58, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(ex - s * er * 0.28, ey - er * 0.28, er * 0.26, 0, Math.PI * 2); g.fill();
  }

  // 霸氣張開的正面大嘴（直衝鏡頭！）
  const mouthOpen = 0.26 + Math.sin(p * 14) * 0.04;
  const mGr = g.createRadialGradient(0, r * 0.22, r * 0.05, 0, r * 0.24, r * 0.44);
  mGr.addColorStop(0, '#120416'); mGr.addColorStop(0.65, '#4c0d24'); mGr.addColorStop(1, '#8c2238');
  g.fillStyle = mGr; g.strokeStyle = '#e8f6ff'; g.lineWidth = Math.max(3, r * 0.045);
  g.beginPath();
  g.moveTo(-r * 0.46, r * 0.16);
  g.quadraticCurveTo(0, -r * 0.04, r * 0.46, r * 0.16);
  g.quadraticCurveTo(r * 0.34, r * (0.28 + mouthOpen), 0, r * (0.34 + mouthOpen));
  g.quadraticCurveTo(-r * 0.34, r * (0.28 + mouthOpen), -r * 0.46, r * 0.16);
  g.closePath(); g.fill(); g.stroke();

  // 下顎銀光反光＋兩道破浪白水花鬍鬚
  g.strokeStyle = 'rgba(255, 255, 255, 0.88)'; g.lineWidth = Math.max(2, r * 0.035);
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(s * r * 0.52, r * 0.18);
    g.quadraticCurveTo(s * r * 1.15, r * 0.05, s * r * 1.48, -r * 0.25);
    g.stroke();
  }

  g.restore();
}

// ── 特殊符號繪製（大漁旗 Scatter、大漁漁夫 Wild+Collect、賞金魚群）──
function drawFlag(g, cx, cy, s, t) {
  const r = s * 0.44, wave = Math.sin(t * 7) * 2.5;
  g.save(); g.translate(cx, cy);
  const gr = g.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.15);
  gr.addColorStop(0, '#ffe878'); gr.addColorStop(0.6, '#d82818'); gr.addColorStop(1, 'rgba(180,20,0,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r * 1.05, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#c82018'; g.strokeStyle = '#ffd84d'; g.lineWidth = 2;
  g.beginPath();
  g.moveTo(-r * 0.78, -r * 0.65); g.quadraticCurveTo(0, -r * 0.75 + wave, r * 0.82, -r * 0.58);
  g.lineTo(r * 0.76, r * 0.45); g.quadraticCurveTo(0, r * 0.55 + wave, -r * 0.78, r * 0.42);
  g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#fff4b8'; g.font = `900 ${Math.max(12, Math.round(s * 0.25))}px sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('大漁', 0, -r * 0.1);
  g.fillStyle = '#0e3c78'; g.fillRect(-r * 0.8, r * 0.34, r * 1.6, r * 0.38);
  g.strokeStyle = '#ffe066'; g.lineWidth = 1.4; g.strokeRect(-r * 0.8, r * 0.34, r * 1.6, r * 0.38);
  g.fillStyle = '#fff5b8'; g.font = `900 ${Math.max(9, Math.round(s * 0.15))}px sans-serif`;
  g.fillText('RUSH', 0, r * 0.54);
  g.restore();
}
function drawFisherman(g, cx, cy, s, t) {
  const r = s * 0.44;
  g.save(); g.translate(cx, cy);
  const gr = g.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.15);
  gr.addColorStop(0, '#fff4a8'); gr.addColorStop(0.55, '#f59e0b'); gr.addColorStop(1, 'rgba(180,80,0,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r * 1.08, 0, Math.PI * 2); g.fill();
  // 斗笠
  g.fillStyle = '#f2cc68'; g.strokeStyle = '#6e3608'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(-r * 0.78, -r * 0.08); g.lineTo(0, -r * 0.68); g.lineTo(r * 0.78, -r * 0.08); g.closePath();
  g.fill(); g.stroke();
  // 釣竿＋金鉤
  g.strokeStyle = '#ffe878'; g.lineWidth = 2.4;
  g.beginPath(); g.moveTo(-r * 0.5, r * 0.26); g.lineTo(r * 0.55, -r * 0.42); g.stroke();
  g.strokeStyle = '#ffffff'; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(r * 0.55, -r * 0.42); g.lineTo(r * 0.55, r * 0.16); g.arc(r * 0.44, r * 0.16, r * 0.11, 0, Math.PI); g.stroke();
  g.fillStyle = '#7a160c'; g.fillRect(-r * 0.84, r * 0.3, r * 1.68, r * 0.44);
  g.strokeStyle = '#ffe878'; g.lineWidth = 1.6; g.strokeRect(-r * 0.84, r * 0.3, r * 1.68, r * 0.44);
  g.fillStyle = '#fff5b8'; g.font = `900 ${Math.max(9, Math.round(s * 0.16))}px sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('漁夫收網', 0, r * 0.52);
  if (Math.sin(t * 8) > 0.2) { g.fillStyle = '#fff'; g.beginPath(); g.arc(r * 0.55, -r * 0.42, 3, 0, Math.PI * 2); g.fill(); }
  g.restore();
}
function drawCellSym(g, sym, x, y, cell, opts = {}) {
  const [bg, bd] = FSL_TIER_BG[sym] || ['#e8f3fb', '#7aa7cc'], pad = 2, r = 6;
  g.save(); g.beginPath(); g.roundRect(x + pad, y + pad, cell - pad * 2, cell - pad * 2, r);
  g.fillStyle = opts.hot ? '#fff0b2' : bg; g.fill();
  g.lineWidth = opts.hot ? 3 : (opts.net ? 3 : 1.5);
  g.strokeStyle = opts.net ? '#ffe04c' : opts.hot ? '#ff3b3b' : bd; g.stroke();
  if (sym === 'flag') drawFlag(g, x + cell / 2, y + cell / 2, cell, opts.t || 0);
  else if (sym === 'fisherman') drawFisherman(g, x + cell / 2, y + cell / 2, cell, opts.t || 0);
  else if (sym === 'money_fish') {
    const imgId = opts.fimg || 'rainbow_koi';
    drawFishImg(g, imgId, x + cell / 2, y + cell * 0.42, Math.round(cell * 0.68));
    if (opts.fval > 0) {
      const lbl = opts.bet ? `+${Math.floor(opts.fval * opts.bet).toLocaleString('en-US')}` : `${opts.fval}×`;
      g.fillStyle = 'rgba(10, 22, 46, .9)'; g.strokeStyle = '#ffd84d'; g.lineWidth = 1.4;
      g.beginPath(); g.roundRect(x + 4, y + cell - 20, cell - 8, 16, 4); g.fill(); g.stroke();
      g.fillStyle = '#ffe566'; g.font = `900 ${Math.max(9, Math.round(cell * 0.145))}px sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(lbl, x + cell / 2, y + cell - 12);
    }
  } else if (sym) {
    if (sym === 'starlight_whale') {
      const gr = g.createRadialGradient(x + cell / 2, y + cell / 2, cell * 0.08, x + cell / 2, y + cell / 2, cell * 0.48);
      gr.addColorStop(0, 'rgba(120,210,255,.45)'); gr.addColorStop(1, 'rgba(30,90,220,0)');
      g.fillStyle = gr; g.fillRect(x + pad, y + pad, cell - pad * 2, cell - pad * 2);
    }
    const sc = opts.hot ? 1 + Math.sin((opts.t || 0) * 11) * 0.06 : 1;
    g.save(); g.translate(x + cell / 2, y + cell / 2); g.scale(sc, sc);
    drawFishImg(g, sym, 0, 0, Math.round(cell * 0.78));
    g.restore();
  }
  if (opts.dim) {
    g.fillStyle = 'rgba(6, 12, 26, .54)';
    g.beginPath(); g.roundRect(x + pad, y + pad, cell - pad * 2, cell - pad * 2, r); g.fill();
  }
  g.restore();
}

// ── 動畫排程（提燈先讀、巨浪魚群 Cut-in、雙重神釣/水雷逆轉、金網收割、大太鼓 PUSH!!）──
function fslPlanAnim(last, turbo) {
  const now = performance.now();
  const baseStop = turbo ? [420, 520, 620, 720, 820] : [900, 1180, 1460, 1740, 2020];
  const stopAt = [...baseStop], tease = [false, false, false, false, false];
  let hasTease = false;
  if (!turbo && last?.grid && !last.isFs) {
    let scSoFar = 0, extra = 0;
    for (let r = 0; r < 5; r++) {
      if (scSoFar >= 2) { tease[r] = true; hasTease = true; extra += 760; }
      stopAt[r] += extra;
      if (last.grid[r].includes('flag')) scSoFar++;
    }
  }
  const mult = last?.bet ? (last.pay || 0) / last.bet : 0;
  const triggerFs = !!(last?.fsAward && !last?.isFs);
  const hasRevive = !turbo && !!last?.revive;
  const hasCollect = (last?.collectPay || 0) > 0;
  let tier = null, winDur = 0;
  if (mult >= 150) { tier = '傳說大漁！！'; winDur = 2600; }
  else if (mult >= 50) { tier = 'SUPER 大漁！'; winDur = 2100; }
  else if (mult >= 20) { tier = 'MEGA 豐收！'; winDur = 1700; }
  else if (mult >= 5) { tier = 'BIG 豐收！'; winDur = 1250; }

  // ① 提燈先讀預告
  let pre = null;
  if (!hasRevive) {
    const dur = turbo ? 260 : 700;
    if ((triggerFs || mult >= 20 || last?.stageUp) && Math.random() < 0.78) pre = { lv: 3, text: '✦ 大漁確定！！ ✦', lantern: 'gold', color: 'gold', dur, played: false };
    else if ((mult >= 5 || hasTease || hasCollect) && Math.random() < 0.78) pre = { lv: 2, text: '🔥 熱魚群襲來！！', lantern: 'red', color: '#e63946', dur, played: false };
    else if ((mult >= 1.5 && Math.random() < 0.55) || (mult === 0 && Math.random() < 0.12)) pre = { lv: 1, text: '🌊 起浪！好機！', lantern: 'blue', color: '#22b8ff', dur, played: false };
  }

  // ② 巨浪魚群 Cut-in（10x+ 或 大漁旗聽牌觸發免費遊戲）
  let wave = null;
  if (!turbo && !hasRevive && (mult >= 10 || triggerFs)) {
    const triggerAt = stopAt[4] - 200; stopAt[4] += 920;
    wave = { triggerAt, dur: 900, played: false, title: triggerFs ? '大漁魚群襲來！！' : '巨鯨破浪！！' };
  }

  // ⑤ 祭典大太鼓一擊（PUSH!!）
  const wantPush = !turbo && (mult >= 20 || triggerFs || !!last?.stageUp);
  const maxMs = stopAt[4] + (hasRevive ? 1300 : 0) + (hasCollect ? 1150 : 0) + (wantPush ? 1900 : 0) + (winDur || 0) + 1400;

  return {
    t0: now, stopAt, tease, hasTease, landed: [false, false, false, false, false],
    teasePlayed: [false, false, false, false, false], quickStopped: false,
    phase: 'spin', winT0: 0, winDur, tier, pre, wave,
    hasRevive, reviveT0: 0, hasCollect, netT0: 0, wantPush, pushT0: 0,
    flashUntil: 0, shakeUntil: 0, lastCoinSfx: 0, shownWin: 0, maxMs, particles: [],
  };
}

function fslSpawnSakura(a, w, h, count) {
  for (let i = 0; i < count; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.5, spd = 200 + Math.random() * 340;
    a.particles.push({
      x: w / 2 + (Math.random() - 0.5) * w * 0.5, y: h * 0.58 + (Math.random() - 0.5) * 40,
      vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 70,
      r: 5 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 12,
      kind: i % 3 === 0 ? 'sakura' : 'coin', life: 1.1 + Math.random() * 1.1,
    });
  }
}

function fslEnterWin(M, now) {
  const a = M.anim, last = M.last; if (!a) return;
  a.phase = 'win'; a.winT0 = now; if (!a.winDur) a.winDur = 1400;
  const cv = document.querySelector('canvas.fsl-board');
  if (cv) fslSpawnSakura(a, cv.width, cv.height, a.tier === '傳說大漁！！' ? 120 : a.tier === 'SUPER 大漁！' ? 85 : a.tier === 'MEGA 豐收！' ? 55 : 34);
  const hitSyms = (last?.hits || []).map(h => h.sym === 'money_fish' ? 'goldfish_king' : h.sym).filter(s => FISH_IDS.includes(s));
  const fxLv = (a.tier === '傳說大漁！！' || a.tier === 'SUPER 大漁！') ? 4
    : (a.tier === 'MEGA 豐收！' || last?.fsAward || last?.stageUp) ? 3 : 2;
  fslBurstFx(fxLv, { syms: hitSyms.length ? hitSyms : FX_BIG_FISH, titan: last?.collectPay ? 'goldfish_king' : 'starlight_whale' });
  fslSfxTaiko(165, 0.44, 0.30);
  fslSfxFlute([[587, 0.04, 0.14], [784, 0.16, 0.14], [988, 0.28, 0.16], [1175, 0.42, 0.4]]);
  a.shakeUntil = now + 420; a.flashUntil = now + 240;
  clearTimeout(M.to); M.to = setTimeout(fslFinish, a.winDur + 450);
}

function fslQuickStop() {
  const M = D.S.fsl; if (!M?.anim) return false;
  const a = M.anim, now = performance.now(), dt = now - a.t0;
  if (a.phase === 'push') { D.sfxWake(); fslSfxTaikoPush(); fslEnterWin(M, now); fslDrawBoard(); return true; }
  if (a.phase === 'spin' && !a.quickStopped) {
    a.quickStopped = true; a.wave = null; let k = 0;
    for (let r = 0; r < 5; r++) if (dt < a.stopAt[r] - 90) { a.stopAt[r] = dt + 90 + k * 75; a.tease[r] = false; k++; }
    clearTimeout(M.to); M.to = setTimeout(fslFinish, Math.max(200, a.stopAt[4] - dt + (a.hasCollect ? 1200 : 0) + (a.wantPush ? 2000 : 300) + (a.winDur || 0)));
    return true;
  }
  if (a.phase === 'revive' || a.phase === 'net') {
    if (a.wantPush) { a.phase = 'push'; a.pushT0 = now; } else if (a.tier || M.last?.fsAward || M.last?.fsEnded) fslEnterWin(M, now); else fslFinish();
    fslDrawBoard(); return true;
  }
  if (a.phase === 'win') { a.shownWin = M.last?.fsEnded ? (M.last.fsTotalWin || 0) : (M.last?.pay || 0); fslFinish(); return true; }
  return false;
}

function fslDrawBoard() {
  const cv = document.querySelector('canvas.fsl-board'), M = D?.S?.fsl; if (!cv || !M) return;
  const g = cv.getContext('2d'), w = cv.width, h = cv.height;
  const cell = M.cell || 76, now = performance.now(), t = now / 1000;
  const a = M.anim, last = M.last, lines = M.lines || [], strips = M.strips || [];

  g.save(); g.clearRect(0, 0, w, h);
  if (a && a.shakeUntil > now) { const amp = (a.phase === 'revive' || a.phase === 'push' || a.tier) ? 5 : 2.5; g.translate((Math.random() - 0.5) * amp * 2, (Math.random() - 0.5) * amp * 2); }
  g.fillStyle = '#071426'; g.fillRect(0, 0, w, h);

  const dt = a ? now - a.t0 : 0;
  const revealed = !a || a.phase === 'win' || a.phase === 'net';
  const hits = revealed && last ? (last.hits || []) : [];
  let activeHitIdx = -1;
  if (revealed && hits.length > 1 && M.hoverLine == null && a?.phase !== 'net') {
    const since = now - (M.revealAt || now);
    if (since > 850) activeHitIdx = Math.floor((since - 850) / 1050) % hits.length;
  }
  const focusHits = M.hoverLine != null ? [] : (activeHitIdx >= 0 ? [hits[activeHitIdx]] : hits);
  const hotCells = new Set();
  for (const ht of focusHits) { const rows = lines[ht.i]?.rows; if (!rows) continue; for (let r = 0; r < ht.cnt; r++) hotCells.add(`${r},${rows[r]}`); }
  if (revealed && (last?.scCount || 0) >= 3) for (const [r, rw] of (last.scCells || [])) hotCells.add(`${r},${rw}`);
  if (revealed && (last?.collectPay || 0) > 0) {
    for (const [r, rw] of (last.menCells || [])) hotCells.add(`${r},${rw}`);
    for (const [r, rw] of (last.fishCells || [])) hotCells.add(`${r},${rw}`);
  }
  const hasAnyWin = revealed && (hits.length > 0 || (last?.scCount || 0) >= 3 || (last?.collectPay || 0) > 0);
  if (a?.pre && !a.pre.played) { a.pre.played = true; fslSfxPre(a.pre.lv); }

  // 更新兩側祭典提燈色階
  const lcls = a?.phase === 'spin' && a.pre && dt < a.pre.dur ? a.pre.lantern : (M.fs?.left > 0 ? 'gold' : '');
  document.querySelectorAll('.fsl-lantern').forEach(el => { el.className = 'fsl-lantern' + (lcls && lcls !== 'red' ? ' ' + lcls : ''); });

  // 繪製 5 輪 × 4 列
  for (let reel = 0; reel < 5; reel++) {
    const rx = FSL_PAD + reel * (cell + FSL_GAP), ry = FSL_PAD, rh = cell * 4;
    const strip = strips[reel] || [], n = strip.length || 1;
    const spinning = a && a.phase === 'spin' && dt < a.stopAt[reel];
    const targetStop = last?.stops?.[reel] ?? 0;

    if (a && a.phase === 'spin') {
      if (a.tease[reel] && !a.teasePlayed[reel] && (reel === 0 || dt >= a.stopAt[reel - 1])) { a.teasePlayed[reel] = true; fslSfxWave(); }
      if (!spinning && !a.landed[reel]) {
        a.landed[reel] = true;
        const col = last?.grid?.[reel] || [];
        fslSfxStop(reel, col.includes('flag') ? 'flag' : col.includes('fisherman') ? 'man' : null);
        a.shakeUntil = Math.max(a.shakeUntil, now + 85);
      }
    }

    g.save(); g.beginPath(); g.roundRect(rx, ry, cell, rh, 6); g.clip();
    g.fillStyle = '#0c223c'; g.fillRect(rx, ry, cell, rh);
    if (spinning) {
      const rem = a.stopAt[reel] - dt; let shift = 0, blur = false;
      if (dt < 80) shift = -Math.sin(dt / 80 * Math.PI) * 0.2;
      else if (rem > 165) { shift = -((dt - 80) / 1000 * (a.tease[reel] ? 26 : 20)); blur = true; }
      else { const p = 1 - rem / 165; shift = -(1 - p) * 2.2 + Math.sin(p * Math.PI) * 0.26 * (1 - p * 0.45); }
      const baseIdx = Math.floor(-shift), frac = -shift - baseIdx;
      for (let k = -1; k <= 4; k++) {
        const sym = strip[((targetStop + baseIdx + k) % n + n) % n];
        drawCellSym(g, sym, rx, ry + (k - frac) * cell, cell, { t });
      }
      if (blur) { g.fillStyle = 'rgba(180,235,255,.10)'; g.fillRect(rx, ry, cell, rh); }
    } else {
      for (let row = 0; row < 4; row++) {
        const sym = last?.grid ? last.grid[reel][row] : (strip[row % n] || null);
        const key = `${reel},${row}`, hot = hotCells.has(key);
        const fval = last?.fvals?.[reel]?.[row] || 0, fimg = last?.fimgs?.[reel]?.[row] || null;
        drawCellSym(g, sym, rx, ry + row * cell, cell, {
          t, hot, dim: hasAnyWin && M.hoverLine == null && !hot,
          fval, fimg, bet: last?.bet || D.S.fslBet || 200,
          net: a?.phase === 'net' && (sym === 'money_fish' || sym === 'fisherman'),
        });
      }
    }
    const topSh = g.createLinearGradient(0, ry, 0, ry + cell * 0.4); topSh.addColorStop(0, 'rgba(0,0,0,.45)'); topSh.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = topSh; g.fillRect(rx, ry, cell, cell * 0.4);
    const botSh = g.createLinearGradient(0, ry + rh - cell * 0.4, 0, ry + rh); botSh.addColorStop(0, 'rgba(0,0,0,0)'); botSh.addColorStop(1, 'rgba(0,0,0,.45)');
    g.fillStyle = botSh; g.fillRect(rx, ry + rh - cell * 0.4, cell, cell * 0.4);
    g.restore();

    if (spinning && a.tease[reel] && (reel === 0 || dt >= a.stopAt[reel - 1])) {
      g.save(); g.strokeStyle = Math.sin(t * 22) > 0 ? '#ffe066' : '#38d2ff'; g.lineWidth = 4; g.shadowColor = '#38d2ff'; g.shadowBlur = 16;
      g.strokeRect(rx + 2, ry + 2, cell - 4, rh - 4); g.restore();
    }
  }

  // 繪製連線
  const drawLine = (idx, cnt, label) => {
    const ln = lines[idx]; if (!ln) return;
    const col = FSL_LINE_COLORS[idx % FSL_LINE_COLORS.length];
    const pts = ln.rows.map((rw, r) => [FSL_PAD + r * (cell + FSL_GAP) + cell / 2, FSL_PAD + rw * cell + cell / 2]);
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); pts.forEach((p, k) => k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]));
    g.strokeStyle = 'rgba(0,0,0,.78)'; g.lineWidth = 9; g.stroke();
    g.strokeStyle = col; g.lineWidth = 4.5; g.shadowColor = col; g.shadowBlur = 10; g.stroke();
    for (let r = 0; r < (cnt || 5); r++) { g.fillStyle = '#fff'; g.beginPath(); g.arc(pts[r][0], pts[r][1], 4.5, 0, Math.PI * 2); g.fill(); }
    if (label) {
      const mid = pts[Math.min(cnt - 1, 2)];
      g.shadowBlur = 0; g.font = '900 13px sans-serif'; const tw = g.measureText(label).width + 14;
      g.fillStyle = 'rgba(8,22,42,.94)'; g.strokeStyle = '#ffe066'; g.lineWidth = 2;
      g.beginPath(); g.roundRect(mid[0] - tw / 2, mid[1] - 13, tw, 26, 13); g.fill(); g.stroke();
      g.fillStyle = '#ffe566'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, mid[0], mid[1]);
    }
    g.restore();
  };
  if (M.hoverLine != null) drawLine(M.hoverLine, 5, `#${M.hoverLine + 1} ${lines[M.hoverLine]?.name || ''}`);
  else if (revealed && a?.phase !== 'net' && focusHits.length) {
    for (const ht of focusHits) drawLine(ht.i, ht.cnt, focusHits.length === 1 ? `+${Math.floor(ht.pay).toLocaleString('en-US')}` : null);
  }

  // ① 提燈先讀光幕
  if (a?.phase === 'spin' && a.pre && dt < a.pre.dur) {
    const p = dt / a.pre.dur, alpha = Math.sin(p * Math.PI);
    g.save(); g.globalAlpha = alpha * 0.92;
    const gr = g.createLinearGradient(0, h * 0.36, w, h * 0.64);
    if (a.pre.color === 'gold') { gr.addColorStop(0, '#c42818'); gr.addColorStop(0.5, '#ffe066'); gr.addColorStop(1, '#c42818'); }
    else { gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.25, a.pre.color); gr.addColorStop(0.75, a.pre.color); gr.addColorStop(1, 'rgba(0,0,0,0)'); }
    g.fillStyle = gr; g.fillRect(0, h * 0.39, w, h * 0.22);
    g.font = '900 26px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#fff'; g.shadowColor = '#000'; g.shadowBlur = 10;
    g.fillText(a.pre.text, w / 2 + (0.5 - p) * 56, h * 0.5);
    g.restore();
  }

  // ② 巨浪魚群橫切 Cut-in（海物語致敬）
  if (a?.phase === 'spin' && a.wave && dt >= a.wave.triggerAt && dt < a.wave.triggerAt + a.wave.dur) {
    if (!a.wave.played) { a.wave.played = true; fslSfxWave(); fslBurstFx(3, { titan: 'starlight_whale' }); a.shakeUntil = Math.max(a.shakeUntil, now + 420); }
    const wp = (dt - a.wave.triggerAt) / a.wave.dur;
    g.save();
    g.fillStyle = 'rgba(4, 20, 48, .86)'; g.fillRect(0, h * 0.16, w, h * 0.68);
    // 多層蔚藍波浪＋魚群游過
    for (let k = 0; k < 3; k++) {
      g.fillStyle = k === 0 ? 'rgba(20,105,195,.55)' : k === 1 ? 'rgba(45,165,240,.45)' : 'rgba(130,225,255,.35)';
      g.beginPath(); g.moveTo(0, h * 0.84);
      for (let x = 0; x <= w; x += 24) g.lineTo(x, h * (0.36 + k * 0.14) + Math.sin(x * 0.025 + t * 14 + k * 2) * 14);
      g.lineTo(w, h * 0.84); g.closePath(); g.fill();
    }
    const fishList = ['clownfish', 'rainbow_koi', 'sailfish', 'goldfish_king'];
    for (let i = 0; i < 12; i++) {
      const fx = ((wp * (w + 260) + i * 75) % (w + 200)) - 100;
      const fy = h * 0.24 + ((i * 53) % Math.floor(h * 0.52));
      drawFishImg(g, fishList[i % 4], fx, fy, 42);
    }
    drawFishImg(g, 'starlight_whale', w * (0.25 + wp * 0.5), h * 0.48 - Math.sin(wp * Math.PI) * 32, 130);
    g.font = '900 32px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.strokeStyle = '#082040'; g.lineWidth = 6; g.fillStyle = '#ffe866';
    g.strokeText(a.wave.title, w / 2, h * 0.72); g.fillText(a.wave.title, w / 2, h * 0.72);
    g.restore();
  }

  // ④ 雙重神釣／水雷逆轉復活演出
  if (a?.phase === 'revive' && last?.revive) {
    const rp = Math.min(1, (now - a.reviveT0) / 1150);
    g.save();
    g.fillStyle = `rgba(6, 18, 38, ${0.55 * (1 - rp * 0.4)})`; g.fillRect(0, 0, w, h);
    if (last.revive.kind === 'hook') {
      const [r, rw] = last.revive.cell;
      const cx = FSL_PAD + r * (cell + FSL_GAP) + cell / 2, cy = FSL_PAD + rw * cell + cell / 2;
      const hookY = cy * Math.min(1, rp * 1.8);
      g.strokeStyle = '#ffe266'; g.lineWidth = 4; g.shadowColor = '#ffd84d'; g.shadowBlur = 14;
      g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, hookY); g.arc(cx - 10, hookY, 10, 0, Math.PI); g.stroke();
      g.font = '900 30px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.strokeStyle = '#4a0c04'; g.lineWidth = 6; g.fillStyle = '#ffe866';
      g.strokeText('🪝 神釣逆轉！漁夫登場！', w / 2, h * 0.22); g.fillText('🪝 神釣逆轉！漁夫登場！', w / 2, h * 0.22);
    } else {
      for (const [r, rw] of last.revive.cells) {
        const cx = FSL_PAD + r * (cell + FSL_GAP) + cell / 2, cy = FSL_PAD + rw * cell + cell / 2;
        g.strokeStyle = `rgba(255,220,90,${1 - rp})`; g.lineWidth = 5;
        g.beginPath(); g.arc(cx, cy, cell * (0.2 + rp * 0.7), 0, Math.PI * 2); g.stroke();
      }
      g.font = '900 30px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.strokeStyle = '#4a0c04'; g.lineWidth = 6; g.fillStyle = '#ffe866';
      g.strokeText('💣 水雷爆魚！滿網召喚！', w / 2, h * 0.22); g.fillText('💣 水雷爆魚！滿網召喚！', w / 2, h * 0.22);
    }
    g.restore();
  }

  // ③ 金網撒網收割演出＋朱紅倍率印章
  if (a?.phase === 'net' && last?.collectPay > 0) {
    const np = Math.min(1, (now - a.netT0) / 1050);
    g.save();
    // 金色漁網格線罩住所有賞金魚
    g.strokeStyle = `rgba(255, 224, 90, ${0.85 * Math.sin(np * Math.PI)})`; g.lineWidth = 2;
    for (const [r, rw] of (last.fishCells || [])) {
      const x0 = FSL_PAD + r * (cell + FSL_GAP), y0 = FSL_PAD + rw * cell;
      for (let d = 12; d < cell; d += 14) {
        g.beginPath(); g.moveTo(x0 + d, y0); g.lineTo(x0 + d, y0 + cell); g.moveTo(x0, y0 + d); g.lineTo(x0 + cell, y0 + d); g.stroke();
      }
    }
    g.fillStyle = 'rgba(10, 20, 42, .84)';
    g.beginPath(); g.roundRect(w * 0.18, h * 0.34, w * 0.64, h * 0.32, 14); g.fill();
    g.strokeStyle = '#ffd84d'; g.lineWidth = 3; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 22px sans-serif'; g.fillStyle = '#ffe878';
    g.fillText(`🎣 大漁收網${last.collectMult > 1 ? ` ×${last.collectMult} 倍！` : '！'}`, w / 2, h * 0.44);
    g.font = '900 32px sans-serif'; g.fillStyle = '#7fffb0';
    g.fillText(`+${Math.floor(last.collectPay * np).toLocaleString('en-US')}`, w / 2, h * 0.57);
    if (last.collectMult > 1) {
      g.save(); g.translate(w * 0.76, h * 0.38); g.rotate(-0.18);
      g.fillStyle = '#c81e14'; g.strokeStyle = '#ffe878'; g.lineWidth = 3;
      g.beginPath(); g.arc(0, 0, 28, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#fff5b8'; g.font = '900 18px sans-serif'; g.fillText(`×${last.collectMult}`, 0, 1);
      g.restore();
    }
    g.restore();
  }

  // ⑤ 祭典大太鼓一擊（PUSH!!）
  if (a?.phase === 'push') {
    const pp = Math.min(1, (now - a.pushT0) / 1800), pulse = 1 + Math.sin(t * 24) * 0.08;
    g.save(); g.fillStyle = 'rgba(6, 14, 30, .64)'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffde59'; g.lineWidth = 7; g.shadowColor = '#ff7b00'; g.shadowBlur = 18;
    g.beginPath(); g.arc(w / 2, h / 2, 76, -Math.PI / 2, -Math.PI / 2 + (1 - pp) * Math.PI * 2); g.stroke();
    g.translate(w / 2 + (Math.random() - 0.5) * 4, h / 2 + (Math.random() - 0.5) * 4); g.scale(pulse, pulse);
    const bg = g.createRadialGradient(-12, -16, 8, 0, 0, 62);
    bg.addColorStop(0, '#fff9e0'); bg.addColorStop(0.55, '#f2d088'); bg.addColorStop(1, '#c48632');
    g.fillStyle = bg; g.beginPath(); g.arc(0, 0, 60, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#c42218'; g.lineWidth = 7; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 22px sans-serif'; g.fillStyle = '#5a0e04'; g.fillText('🥁 敲響太鼓!', 0, -6);
    g.font = 'bold 12px sans-serif'; g.fillStyle = '#8e1c10'; g.fillText('點擊 / Space', 0, 18);
    g.restore();
  }

  // 櫻花＋金幣粒子
  if (a?.particles?.length) {
    for (let i = a.particles.length - 1; i >= 0; i--) {
      const p = a.particles[i];
      p.x += p.vx * (FSL_TICK / 1000); p.y += p.vy * (FSL_TICK / 1000); p.vy += 640 * (FSL_TICK / 1000);
      p.rot += p.vr * (FSL_TICK / 1000); p.life -= FSL_TICK / 1000;
      if (p.life <= 0) { a.particles.splice(i, 1); continue; }
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot);
      if (p.kind === 'sakura') {
        g.fillStyle = '#ffb3d9'; g.beginPath(); g.ellipse(0, 0, p.r * 1.1, p.r * 0.6, 0, 0, Math.PI * 2); g.fill();
      } else {
        g.scale(Math.cos(p.rot), 1); g.fillStyle = '#ffd84d'; g.strokeStyle = '#a86400'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(0, 0, p.r, 0, Math.PI * 2); g.fill(); g.stroke();
      }
      g.restore();
    }
  }

  // 大獎／進免費遊戲／升階／結算橫幅
  if (revealed && a?.phase === 'win' && (a.tier || last?.fsAward || last?.fsEnded || last?.stageUp)) {
    const prog = Math.min(1, (now - a.winT0) / Math.max(400, a.winDur || 1200));
    const shown = Math.floor((last?.fsEnded ? last.fsTotalWin : (last?.pay || 0)) * prog);
    a.shownWin = shown;
    const fmt = n => Math.floor(n).toLocaleString('en-US');
    const title = last?.fsAward && !last?.isFs ? `🚩 大漁祭 RUSH ×${last.fsAward}！`
      : last?.stageUp ? `🔥 豐收升階 ×${[1, 2, 3, 10][last.stageUp]}！+10 轉！`
      : last?.fsEnded ? '🏆 大漁祭總漁獲結算'
      : a.tier;
    g.save(); g.fillStyle = 'rgba(10, 20, 42, .82)';
    g.beginPath(); g.roundRect(w * 0.1, h * 0.25, w * 0.8, h * 0.5, 16); g.fill();
    g.strokeStyle = '#ffe066'; g.lineWidth = 4; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 26px sans-serif'; g.fillStyle = '#ffe866'; g.shadowColor = '#000'; g.shadowBlur = 8;
    g.fillText(title, w / 2, h * 0.42);
    if (shown > 0) { g.font = '900 34px sans-serif'; g.fillStyle = '#ffffff'; g.fillText(`+${fmt(shown)}`, w / 2, h * 0.61); }
    g.restore();
    const el = document.getElementById('fslWinLed'); if (el) el.textContent = fmt(shown);
  }
  if (a && a.flashUntil > now) { g.fillStyle = `rgba(255,250,220,${(a.flashUntil - now) / 240 * 0.7})`; g.fillRect(0, 0, w, h); }
  g.restore();
}

function fslTick() {
  const M = D?.S?.fsl; if (!M) return;
  const a = M.anim, now = performance.now(), last = M.last;
  if (a && a.phase === 'spin' && now - a.t0 >= a.stopAt[4] + 120) {
    M.revealAt = now;
    if (a.hasRevive) { a.phase = 'revive'; a.reviveT0 = now; fslSfxRevive(last.revive.kind); fslBurstFx(2, { syms: ['goldfish_king', 'sailfish', 'rainbow_koi'] }); a.shakeUntil = now + 450; }
    else if (a.hasCollect) { a.phase = 'net'; a.netT0 = now; fslSfxNet(); fslBurstFx(2, { syms: ['goldfish_king', 'sailfish', 'rainbow_koi', 'clownfish'] }); }
    else if (a.wantPush) { a.phase = 'push'; a.pushT0 = now; const go = document.querySelector('.fsl-taiko'); if (go) go.textContent = '敲太鼓!'; }
    else if (a.tier || last?.fsAward || last?.fsEnded || last?.stageUp) fslEnterWin(M, now);
    else {
      if ((last?.pay || 0) > 0) {
        const hs = (last.hits || []).map(h => h.sym === 'money_fish' ? 'goldfish_king' : h.sym).filter(s => FISH_IDS.includes(s));
        fslBurstFx(1, { syms: hs.length ? hs : FX_BIG_FISH });
        fslSfxFlute([[587, 0, 0.14], [784, 0.1, 0.18]]);
      }
      fslFinish(); return;
    }
  } else if (a && a.phase === 'revive' && now - a.reviveT0 >= 1150) {
    if (a.hasCollect) { a.phase = 'net'; a.netT0 = now; fslSfxNet(); fslBurstFx(2, { syms: ['goldfish_king', 'sailfish', 'rainbow_koi', 'clownfish'] }); }
    else if (a.wantPush) { a.phase = 'push'; a.pushT0 = now; }
    else fslEnterWin(M, now);
  } else if (a && a.phase === 'net' && now - a.netT0 >= 1050) {
    if (a.wantPush) { a.phase = 'push'; a.pushT0 = now; const go = document.querySelector('.fsl-taiko'); if (go) go.textContent = '敲太鼓!'; }
    else if (a.tier || last?.fsAward || last?.fsEnded || last?.stageUp) fslEnterWin(M, now);
    else { fslFinish(); return; }
  } else if (a && a.phase === 'push' && now - a.pushT0 >= 1800) {
    fslSfxTaikoPush(); fslEnterWin(M, now);
  } else if (a && a.phase === 'win' && now - a.lastCoinSfx > 85 && now - a.winT0 < a.winDur) {
    a.lastCoinSfx = now; fslSfxCoin();
  }
  fslDrawBoard();
}

function fslFinish() {
  const M = D?.S?.fsl; if (!M) return;
  const wasBig = !!(M.anim?.tier || M.last?.fsAward || M.last?.fsEnded || M.last?.stageUp);
  M.anim = null; M.pending = false; clearTimeout(M.to); M.to = 0; clearTimeout(M.guard); M.guard = 0;
  if ((M.last?.hits?.length || 0) > 1) { if (!M.iv) M.iv = setInterval(fslDrawBoard, 120); }
  else { clearInterval(M.iv); M.iv = 0; }
  if (M.last?.fsAward && !M.last?.isFs) { M.auto = 0; M.fsAuto = false; }
  if (M.last?.fsEnded || !(M.fs?.left > 0)) M.fsAuto = false;
  if (D.S.tableOpen && D.S.tableView?.game === 'fishslots') D.buildTable();
  const v = D.S.tableView;
  if (D.S.tableOpen && v?.game === 'fishslots' && v.role === 'seat' && v.phase === 'playing') {
    const inFs = (M.fs?.left || 0) > 0;
    if (inFs && M.fsAuto) {
      clearTimeout(M.autoTo);
      M.autoTo = setTimeout(() => { if (D.S.tableOpen && D.S.tableView?.game === 'fishslots' && !M.anim && !M.pending && M.fsAuto && M.fs?.left > 0) fslTriggerSpin(); }, M.turbo ? 320 : (wasBig ? 900 : 620));
    } else if (!inFs && M.auto > 0) {
      const chipsNow = Math.floor(v.fsl?.chips || 0);
      if (chipsNow >= D.S.fslBet) {
        clearTimeout(M.autoTo);
        M.autoTo = setTimeout(() => { if (D.S.tableOpen && D.S.tableView?.game === 'fishslots' && !M.anim && !M.pending && M.auto > 0) { M.auto--; fslTriggerSpin(); } }, M.turbo ? 320 : (wasBig ? 900 : 620));
      } else { M.auto = 0; D.buildTable(); }
    }
  }
}

function fslGiveUp() {
  const M = D?.S?.fsl; if (!M || M.anim || !M.pending) return;
  M.pending = false; M.auto = 0; M.fsAuto = false; fslClearSpin(M);
  if (D.S.tableOpen && D.S.tableView?.game === 'fishslots') D.buildTable();
  D.toast('沒有回應，可以再拉', 1800);
}

function fslTriggerSpin() {
  const S = D.S, v = S.tableView, M = S.fsl;
  if (!v || v.game !== 'fishslots' || v.phase !== 'playing' || v.role !== 'seat' || !M) return;
  if (M.anim) { fslQuickStop(); return; }
  if (M.pending) return;
  const inFs = (M.fs?.left || 0) > 0, chipsNow = Math.floor(v.fsl?.chips || 0);
  if (!inFs && chipsNow < S.fslBet) { M.auto = 0; D.toast('籌碼不足', 1600); D.buildTable(); return; }
  M.pending = true; M.hoverLine = null; clearTimeout(M.autoTo); M.autoTo = 0;
  D.sfxWake(); fslSfxTaiko(165, 0.44, 0.28);
  S.net?.tbl?.({ a: 'fspin', bet: S.fslBet });
  clearTimeout(M.guard); M.guard = setTimeout(fslGiveUp, 6500);
  D.buildTable();
}

export function fslKey(e) {
  if (e.code !== 'Space' && e.key !== ' ') return false;
  if (D.S.tableView?.phase !== 'playing' || D.S.tableView?.role !== 'seat') return false;
  if (D.S.fsl?.payOpen) { D.S.fsl.payOpen = false; D.buildTable(); e.preventDefault(); return true; }
  e.preventDefault(); fslTriggerSpin(); return true;
}

export function buildFishSlots(box, v, mk) {
  ensureFishImgs();
  const S = D.S, fsl = v.fsl, seat = v.role === 'seat', playing = v.phase === 'playing';
  const M = (S.fsl ||= { seq: fsl ? fsl.seq : 0, anim: null, pending: false, turbo: false, auto: 0, fsAuto: false, hoverLine: null, payOpen: false });
  M.strips = fsl?.strips; M.lines = fsl?.lines; M.last = fsl?.last || null; M.fs = fsl?.fs || null; M.owner = fsl?.owner || null;
  const inFs = (fsl?.fs?.left || 0) > 0;

  if (playing && fsl && fsl.seq !== M.seq) {
    M.seq = fsl.seq; M.pending = false; clearTimeout(M.guard); M.guard = 0; clearInterval(M.iv); M.iv = 0; clearTimeout(M.to); M.to = 0;
    if (fsl.last) {
      M.anim = fslPlanAnim(fsl.last, M.turbo);
      M.iv = setInterval(fslTick, FSL_TICK);
      M.to = setTimeout(fslFinish, M.anim.maxMs);
    }
  }

  const spinning = !!(M.anim || M.pending), my = fsl?.last, pay = my ? (my.pay || 0) : 0;
  const chipsNow = Math.floor(fsl?.chips || 0);
  if (seat && typeof fsl?.chips === 'number' && fsl.chips !== S.chips && !D.xpServer()) {
    S.chips = Math.floor(fsl.chips); D.chipsSave();
    if (!D.$('avatarPanel').classList.contains('hidden')) D.buildAvatarPanel();
  }
  if (playing && seat && !spinning && !inFs) {
    S.fslBet = fslPickBet(fsl?.bets);
    if (S.fslBet > chipsNow) { const fit = fslFitBet(chipsNow, fsl?.bets); if (fit != null) S.fslBet = fit; }
  } else if (!inFs) S.fslBet = fslPickBet(fsl?.bets);
  const activeBet = inFs ? (fsl.fs.bet || S.fslBet) : S.fslBet;
  const fmt = n => Math.floor(n).toLocaleString('en-US');
  const legend = (inFs || my?.isFs) && (fsl?.fs?.stage || 0) >= 3;

  const cab = mk('div', 'fsl-cab' + (inFs || my?.isFs ? ' fs-mode' : '') + (legend ? ' legend' : ''));

  // 機台頂部役物：斜插飄揚大漁旗 ＋ 中央「特大黑鮪魚躍浪」立牌 ＋ 注連繩
  const crown = mk('div', 'fsl-crown');
  const flagEl = mk('div', 'fsl-flag-wrap');
  flagEl.innerHTML = `<svg viewBox="0 0 120 84" width="112" height="78" xmlns="http://www.w3.org/2000/svg">
    <line x1="16" y1="80" x2="26" y2="8" stroke="#c89238" stroke-width="5" stroke-linecap="round"/>
    <line x1="16" y1="80" x2="26" y2="8" stroke="#ffe49c" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="26" cy="7" r="5" fill="#ffd84d" stroke="#8a4c00" stroke-width="1.5"/>
    <path d="M26,13 Q68,4 114,16 Q106,36 112,56 Q68,46 21,54 Z" fill="#c92218" stroke="#ffd84d" stroke-width="2.5"/>
    <path d="M25,15 L110,18 L108,29 L24,25 Z" fill="#ffd84d" opacity=".28"/>
    <path d="M22,42 Q44,34 66,42 T110,44 L112,56 Q68,46 21,54 Z" fill="#0d4b8c"/>
    <path d="M22,42 Q44,34 66,42 T110,44" fill="none" stroke="#e8fbff" stroke-width="2.4"/>
    <circle cx="67" cy="29" r="13" fill="#ffdf4d" opacity=".92"/>
    <text x="67" y="34" text-anchor="middle" font-size="16" font-weight="900" fill="#8f0d06" stroke="#fff6cc" stroke-width=".6" font-family="Noto Sans TC,sans-serif">大漁</text>
    <g stroke="#ffd84d" stroke-width="2.2" stroke-linecap="round">
      <line x1="112" y1="20" x2="118" y2="23"/><line x1="111" y1="31" x2="117" y2="34"/><line x1="111" y1="42" x2="117" y2="45"/><line x1="112" y1="53" x2="118" y2="56"/>
    </g>
  </svg>`;
  crown.appendChild(flagEl);
  const crest = mk('div', 'fsl-tuna-crest');
  crest.innerHTML = `<svg viewBox="0 0 240 62" width="220" height="54" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="fslTunaG" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#092252"/><stop offset="45%" stop-color="#228be6"/><stop offset="72%" stop-color="#e8f9ff"/><stop offset="100%" stop-color="#ffffff"/>
      </linearGradient>
    </defs>
    <path d="M22,52 Q72,18 120,26 Q168,18 218,52 Z" fill="#0e4f96" stroke="#7ce6ff" stroke-width="2"/>
    <path d="M36,52 Q84,30 120,38 Q156,30 204,52" fill="none" stroke="#e8fbff" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M44,34 L64,22 L60,34 L66,44 Z" fill="#0c2d62" stroke="#7ce6ff" stroke-width="1.6"/>
    <path d="M60,32 Q108,4 166,18 Q194,26 202,34 Q188,46 156,48 Q104,50 60,32 Z" fill="url(#fslTunaG)" stroke="#ffe259" stroke-width="2.2"/>
    <path d="M110,12 L124,2 L134,13 Z" fill="#ffd84d" stroke="#8a4c00" stroke-width="1.2"/>
    <path d="M136,36 Q152,50 172,46 Q154,36 144,32 Z" fill="#1864ab" stroke="#9ceeff" stroke-width="1.4"/>
    <circle cx="178" cy="28" r="4.5" fill="#ffe259" stroke="#08214a" stroke-width="1.5"/>
    <circle cx="179" cy="28" r="2.2" fill="#050c1a"/>
    <circle cx="177.5" cy="26.8" r="1" fill="#ffffff"/>
    <path d="M188,36 Q196,34 202,34" stroke="#8f0d06" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="28" cy="44" r="4" fill="#fff"/><circle cx="212" cy="44" r="4" fill="#fff"/>
  </svg>`;
  crown.appendChild(crest);
  cab.appendChild(crown);
  cab.appendChild(mk('div', 'fsl-rope'));

  // 頂部祭典招牌（左右紅白提燈＋標題＋賠率表／⚡極速）
  const mq = mk('div', 'fsl-marquee');
  mq.appendChild(mk('div', 'fsl-lantern', '大'));
  const tw = mk('div', 'sl-title-wrap');
  tw.appendChild(mk('div', 'sl-title', legend ? '🌊 傳說大漁・賞金 ×10 狂潮 🌊' : inFs ? `🚩 大漁祭 RUSH・賞金 ×${fsl.fs.mult} 🚩` : '⚓ 大漁滿載・豐收祭 ⚓'));
  let ticker = '5×4 大魚網 20 線・3 面大漁旗進《大漁祭 RUSH》最高 ×10 倍狂撈！';
  if (!playing) ticker = v.seats.length < v.min ? '等待玩家入座（單人機台）' : '按「準備」開始（籌碼下注）';
  else if (!seat) ticker = spinning ? `觀戰中：${v.seats[0]?.name || '玩家'} 出海捕魚中…` : (pay > 0 ? `觀戰中：${v.seats[0]?.name || '玩家'} 大漁 +${fmt(pay)}！` : `觀戰中：${v.seats[0]?.name || '玩家'} 遊玩中`);
  else if (spinning) ticker = M.anim?.phase === 'push' ? '🥁 快敲大漁太鼓（點擊／Space）引爆豐收！' : M.anim?.tease?.some(Boolean) ? '🌊 大漁旗聽牌！巨浪襲來！' : '大魚網轉動中…（再按一次可快停）';
  else if (my?.fsAward && !my.isFs) ticker = `🚩 大漁旗 ×${my.scCount}！突入 ${my.fsAward} 次《大漁祭 RUSH》！`;
  else if (my?.fsEnded) ticker = `🏆 大漁祭結束！本次總漁獲 +${fmt(my.fsTotalWin)}！`;
  else if (inFs) ticker = `大漁祭剩餘 ${fsl.fs.left}/${fsl.fs.total} 轉・漁夫進度 ${fsl.fs.men}/12・目前賞金倍率 ×${fsl.fs.mult}`;
  else if (pay > 0) ticker = `滿載漁獲 +${fmt(pay)}！（${my.collectPay ? `收網 +${fmt(my.collectPay)}` : `中 ${my.hits.length} 線`}）`;
  tw.appendChild(mk('div', 'sl-ticker' + (!spinning && pay > 0 ? ' win' : ''), ticker));
  mq.appendChild(tw);
  const tools = mk('div', 'sl-top-tools');
  const pb = mk('button', 'sl-tool-btn' + (M.payOpen ? ' on' : ''), '賠率表'); pb.type = 'button'; pb.onclick = () => { M.payOpen = !M.payOpen; D.buildTable(); }; tools.appendChild(pb);
  if (seat) { const tb = mk('button', 'sl-tool-btn' + (M.turbo ? ' on' : ''), '⚡極速'); tb.type = 'button'; tb.onclick = () => { M.turbo = !M.turbo; D.buildTable(); }; tools.appendChild(tb); }
  mq.appendChild(tools);
  mq.appendChild(mk('div', 'fsl-lantern', '漁'));
  cab.appendChild(mq);

  // 12 格漁夫豐收升階進度條（大漁祭常駐顯示，一般模式簡潔顯示）
  const trail = mk('div', 'fsl-trail');
  trail.appendChild(mk('span', '', '🎣 升階：'));
  const slots = mk('div', 'fsl-trail-slots');
  const menNow = fsl?.fs?.men || 0;
  for (let k = 1; k <= 12; k++) {
    const lbl = k === 4 ? '×2' : k === 8 ? '×3' : k === 12 ? '×10' : String(k);
    slots.appendChild(mk('div', 'fsl-slot' + (menNow >= k ? ' on' : '') + (k % 4 === 0 ? ' mile' : ''), lbl));
  }
  trail.appendChild(slots);
  cab.appendChild(trail);

  // 主舞台：左 10 線燈 ＋ 5×4 Canvas ＋ 右 10 線燈
  const stage = mk('div', 'sl-stage');
  const cell = fslCell(); M.cell = cell;
  const hitSet = new Set((!spinning && my?.hits ? my.hits : []).map(h => h.i));
  const makeLcol = (from, to) => {
    const col = mk('div', 'sl-lcol');
    for (let idx = from; idx < to; idx++) {
      const b = mk('button', 'sl-lnum' + (hitSet.has(idx) ? ' hit' : '') + (M.hoverLine === idx ? ' preview' : ''), String(idx + 1));
      b.type = 'button'; b.style.setProperty('--lc', FSL_LINE_COLORS[idx % FSL_LINE_COLORS.length]);
      b.title = `第 ${idx + 1} 線：${fsl?.lines?.[idx]?.name || ''}`;
      b.onmouseenter = () => { M.hoverLine = idx; fslDrawBoard(); };
      b.onmouseleave = () => { if (M.hoverLine === idx) { M.hoverLine = null; fslDrawBoard(); } };
      b.onclick = () => { M.hoverLine = M.hoverLine === idx ? null : idx; fslDrawBoard(); };
      col.appendChild(b);
    }
    return col;
  };
  stage.appendChild(makeLcol(0, 10));
  const bw = mk('div', 'fsl-board-wrap');
  const cv = document.createElement('canvas'); cv.className = 'sl-board fsl-board';
  cv.width = cell * 5 + FSL_GAP * 4 + FSL_PAD * 2; cv.height = cell * 4 + FSL_PAD * 2;
  cv.onclick = () => { if (seat && playing && M.anim) fslQuickStop(); };
  bw.appendChild(cv); stage.appendChild(bw);
  stage.appendChild(makeLcol(10, 20));
  cab.appendChild(stage);

  // LED 儀表與和風控台
  if (playing && seat) {
    const meters = mk('div', 'sl-meters');
    const shownChips = chipsNow - (spinning ? pay : 0);
    const shownWin = M.anim?.phase === 'win' ? (M.anim.shownWin || 0) : (spinning ? 0 : pay);
    const addLed = (lbl, val, cls, id) => {
      const d = mk('div', 'sl-led' + (cls ? ' ' + cls : ''));
      d.appendChild(mk('div', 'sl-led-lbl', lbl));
      const vv = mk('div', 'sl-led-val', val); if (id) vv.id = id;
      d.appendChild(vv); meters.appendChild(d);
    };
    addLed('CREDIT 餘額', fmt(shownChips));
    addLed('TOTAL BET 總注', fmt(activeBet));
    addLed('WIN 漁獲', fmt(shownWin), shownWin > 0 ? 'win' : '', 'fslWinLed');
    if (inFs) addLed('大漁祭 RUSH', `${fsl.fs.left}/${fsl.fs.total}  (+${fmt(fsl.fs.win)})`, 'fs');
    cab.appendChild(meters);

    const con = mk('div', 'sl-console');
    const betsWrap = mk('div', 'sl-bets');
    for (const a of fsl.bets || []) {
      const b = mk('button', 'sl-bet-btn' + (activeBet === a ? ' active' : ''), a >= 1000 ? `${a / 1000}k` : String(a));
      b.type = 'button'; b.disabled = spinning || inFs || a > chipsNow;
      b.onclick = () => { if (spinning || inFs || a > chipsNow) return; S.fslBet = a; D.buildTable(); };
      betsWrap.appendChild(b);
    }
    con.appendChild(betsWrap);

    const mid = mk('div', 'sl-mid-ctrls');
    const autoOn = inFs ? !!M.fsAuto : M.auto > 0;
    const ab = mk('button', 'sl-ctrl-btn' + (autoOn ? ' on' : ''), inFs ? (M.fsAuto ? `AUTO (${fsl.fs.left})` : 'AUTO') : (M.auto > 0 ? `AUTO (${M.auto})` : 'AUTO'));
    ab.type = 'button'; ab.disabled = !inFs && !M.auto && chipsNow < S.fslBet;
    ab.onclick = () => {
      if (inFs) { M.fsAuto = !M.fsAuto; if (!M.fsAuto) { clearTimeout(M.autoTo); D.buildTable(); return; } if (!M.anim && !M.pending) fslTriggerSpin(); else D.buildTable(); return; }
      if (M.auto > 0) { M.auto = 0; clearTimeout(M.autoTo); D.buildTable(); return; }
      M.auto = 25; if (!M.anim && !M.pending) { M.auto--; fslTriggerSpin(); } else D.buildTable();
    };
    mid.appendChild(ab);
    const mb = mk('button', 'sl-ctrl-btn', 'MAX'); mb.type = 'button'; mb.disabled = spinning || inFs || !fsl?.bets?.length;
    mb.onclick = () => { if (spinning || inFs) return; const fit = fslFitBet(chipsNow, fsl.bets); if (fit != null) { S.fslBet = fit; D.buildTable(); } };
    mid.appendChild(mb);
    con.appendChild(mid);

    const broke = !inFs && chipsNow < S.fslBet;
    const goLabel = M.anim?.phase === 'push' ? '敲太鼓!' : M.anim ? 'STOP' : inFs ? `大漁\n${fsl.fs.left}` : '出航!';
    const go = mk('button', 'fsl-taiko' + (M.anim ? ' stop' : inFs ? ' fs' : ''), goLabel);
    go.type = 'button'; go.style.whiteSpace = 'pre-line';
    go.disabled = M.pending || (!M.anim && broke);
    go.title = M.anim ? '快停（Space）' : '敲響太鼓拉霸（Space）';
    go.onclick = fslTriggerSpin;
    con.appendChild(go);
    cab.appendChild(con);
  }

  // 內建即時換算賠率表
  if (M.payOpen && fsl?.pay) {
    const pm = mk('div', 'sl-pay-modal'), lb = Math.floor(activeBet / 20);
    const hd = mk('div', 'sl-pay-head'); hd.appendChild(mk('h4', '', `大漁賠率表（目前總注 ${fmt(activeBet)}・線注 ${fmt(lb)}）`));
    const cb = mk('button', 'ff-btn small', '關閉'); cb.onclick = () => { M.payOpen = false; D.buildTable(); };
    hd.appendChild(cb); pm.appendChild(hd);
    const grid = mk('div', 'sl-pay-grid');
    for (const sym of ['starlight_whale', 'golden_turtle', 'king_crab', 'lobster', 'pufferfish', 'octopus', 'money_fish', 'conch', 'pearl_starfish']) {
      const card = mk('div', 'sl-pay-card' + (sym === 'starlight_whale' ? ' hi' : ''));
      const ic = document.createElement('canvas'); ic.className = 'sl-pay-ico'; ic.width = 38; ic.height = 38;
      drawFishImg(ic.getContext('2d'), sym === 'money_fish' ? 'goldfish_king' : sym, 19, 19, 34);
      card.appendChild(ic);
      const info = mk('div', ''); info.appendChild(mk('div', 'sl-pay-nm', FSL_NM[sym] || sym));
      const p = fsl.pay[sym] || {};
      info.appendChild(mk('div', 'sl-pay-nums', [5, 4, 3, 2].filter(k => p[k]).map(k => `${k}連：${fmt(p[k] * lb)}`).join(' ／ ')));
      card.appendChild(info); grid.appendChild(card);
    }
    pm.appendChild(grid);
    pm.appendChild(mk('div', 'sl-pay-note',
      `🐟 賞金魚群：每隻魚附帶 1×～100× 總注賞金（目前 ${fmt(activeBet)}～${fmt(activeBet * 100)}），於《大漁祭 RUSH》中由漁夫一次全收！\n` +
      `🚩 大漁旗（Scatter）：任意 3／4／5 面送 10／15／20 次免費遊戲；每收滿 4 位漁夫升階並 +10 轉（×1 → ×2 → ×3 → 傳說 ×10）！\n` +
      `🪝 雙重逆轉：免費遊戲中有魚無漁夫有機會「神釣漁夫」，有漁夫無魚有機會「水雷爆魚」！`));
    cab.appendChild(pm);
  }

  box.appendChild(cab);
  fslDrawBoard();

  const btns = mk('div', 'table-btns');
  if (!playing) {
    if (seat) {
      const me = v.seats[v.me], b = mk('button', 'ff-btn', me.ready ? '取消準備' : '準備');
      b.onclick = () => S.net?.tbl?.({ a: 'ready', v: !me.ready }); btns.appendChild(b);
      const st = mk('button', 'ff-btn small', '改為觀戰'); st.onclick = () => S.net?.tbl?.({ a: 'stand' }); btns.appendChild(st);
    } else if (v.role === 'spec' && v.seats.length < v.max) {
      const b = mk('button', 'ff-btn', '入座'); b.onclick = () => S.net?.tbl?.({ a: 'sit', chips: S.chips }); btns.appendChild(b);
    }
  }
  box.appendChild(btns);
  if (v.specs) box.appendChild(mk('div', 'table-tag', `${v.specs} 人觀戰中`));
  const log = mk('div', 'table-log');
  for (const l of D.tableLogLines(v)) log.appendChild(mk('div', l.startsWith('你獲得') ? 'table-xp' : null, l));
  box.appendChild(log);
}
