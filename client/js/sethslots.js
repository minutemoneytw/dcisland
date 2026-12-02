// ── 戰神賽特・沙漠秘境（t94，2026-12-02，第三台老虎機：古埃及 6×5 全盤消除＋連鎖掉落＋靈魂之火最高 ×500＋免費倍數永久累積＋100× 買免費＋全螢幕天雷破框演出）──
// 規則與結算全在伺服器（worker/src/index.js 的 st*、tools/dev_server.py 的 st_*）；動畫用 setInterval + performance.now()，不靠 rAF（相容 Discord iframe）。

let D = null;
export function initSethSlots(deps) { D = deps; }

const ST_NM = {
  blue_gem: '藍寶石', green_gem: '綠翡翠', purple_gem: '紫水晶', red_gem: '紅瑪瑙', amber_gem: '琥珀金石',
  ankh: '生命之符', eye: '荷魯斯之眼', anubis: '阿努比斯權杖', pharaoh: '法老黃金面具',
  scarab: '聖甲蟲 Scatter', orb: '靈魂之火',
};
const ST_ORDER = ['pharaoh', 'anubis', 'eye', 'ankh', 'amber_gem', 'red_gem', 'purple_gem', 'green_gem', 'blue_gem'];
const ST_TICK = 22, ST_GAP = 4, ST_PAD = 7;

function stCell() {
  const h = window.innerHeight || 800, w = window.innerWidth || 1200;
  const maxW = Math.min(440, w * 0.56);
  const maxH = h * 0.88 - 320;
  return Math.max(46, Math.min(62, Math.floor((maxW - ST_GAP * 5 - ST_PAD * 2) / 6), Math.floor((maxH - ST_GAP * 4 - ST_PAD * 2) / 5)));
}
function stPickBet(bets) {
  const S = D.S;
  if ((bets || []).includes(S.stBet)) return S.stBet;
  if ((bets || []).includes(200)) return 200;
  return (bets || [])[0] || 200;
}
function stFitBet(chips, bets) {
  const list = (bets || []).filter(n => n <= chips);
  if (!list.length) return null;
  return list.includes(D.S.stBet) ? D.S.stBet : list[list.length - 1];
}
function stClearSpin(M) {
  if (!M) return;
  clearInterval(M.iv); M.iv = 0;
  clearTimeout(M.to); M.to = 0;
  clearTimeout(M.guard); M.guard = 0;
  clearTimeout(M.autoTo); M.autoTo = 0;
}
export function stStop() {
  stFxClear();
  if (!D?.S?.st) return;
  stClearSpin(D.S.st);
  D.S.st.anim = null; D.S.st.pending = false; D.S.st.auto = 0; D.S.st.fsAuto = false; D.S.st.payOpen = false; D.S.st.buyOpen = false;
}
export function stOnErr() {
  const M = D?.S?.st; if (!M) return;
  M.pending = false; M.auto = 0; M.fsAuto = false; stClearSpin(M);
  if (D.S.tableOpen && D.S.tableView?.game === 'sethslots' && !M.anim) D.buildTable();
}

// ── 古埃及雷暴 WebAudio 音效（連消遞增音階、靈魂之火雷擊、戰神號角、天雷轟鳴）──
let _stNoise = null;
function ac() { return D?.marySfxCtx ? D.marySfxCtx() : null; }
function stNoise(c) {
  if (_stNoise && _stNoise.sampleRate === c.sampleRate) return _stNoise;
  const len = Math.floor(c.sampleRate * 0.45), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.14));
  return (_stNoise = buf);
}
function stSfxDrop() {
  const c = ac(); if (!c) return;
  const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(75, t + 0.14);
  g.gain.setValueAtTime(0.24, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.17);
}
function stSfxPop(chainIdx = 0) {
  // 埃及弗里吉亞音階遞增（連消越多次音越高越爽！）
  const scale = [440, 466, 554, 587, 659, 698, 830, 880, 932, 1108, 1175, 1318];
  const f = scale[Math.min(scale.length - 1, chainIdx)];
  const c = ac(); if (!c) return;
  const t = c.currentTime;
  [f, f * 1.5].forEach((hz, k) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = k === 0 ? 'triangle' : 'sine';
    o.frequency.setValueAtTime(hz, t + k * 0.03);
    g.gain.setValueAtTime(0.18 - k * 0.05, t + k * 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + k * 0.03 + 0.24);
    o.connect(g); g.connect(c.destination); o.start(t + k * 0.03); o.stop(t + k * 0.03 + 0.25);
  });
}
function stSfxThunder(vol = 0.36) {
  const c = ac(); if (!c) return;
  const t = c.currentTime;
  const ns = c.createBufferSource(); ns.buffer = stNoise(c);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(1600, t); lp.frequency.exponentialRampToValueAtTime(180, t + 0.42);
  const ng = c.createGain(); ng.gain.setValueAtTime(vol, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.44);
  ns.connect(lp); lp.connect(ng); ng.connect(c.destination); ns.start(t); ns.stop(t + 0.45);
  const o = c.createOscillator(), g = c.createGain();
  o.type = 'sawtooth'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.32);
  g.gain.setValueAtTime(vol * 0.65, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.36);
}
function stSfxFanfare() {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime;
  [[440, 0, .12], [554, .1, .12], [659, .2, .14], [880, .34, .34], [830, .52, .12], [880, .66, .45]].forEach(([f, d, l]) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t0 + d);
    g.gain.setValueAtTime(0.09, t0 + d); g.gain.exponentialRampToValueAtTime(0.001, t0 + d + l);
    o.connect(g); g.connect(c.destination); o.start(t0 + d); o.stop(t0 + d + l + 0.02);
  });
}
function stSfxCoin() {
  const c = ac(); if (!c) return;
  const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(1380 + Math.random() * 280, t);
  g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.065);
}

// ── 商業級古埃及高畫質 PNG 符號與立繪資產預載（支援 window.__ST_ASSETS 給獨立預覽頁離線注入）──
const ST_IMG = {};
const ST_ASSET_KEYS = [
  'blue_gem', 'green_gem', 'purple_gem', 'red_gem', 'amber_gem',
  'ankh', 'eye', 'anubis', 'pharaoh', 'scarab',
  'orb_1', 'orb_2', 'orb_3', 'orb_4', 'seth_burst',
];
let _stAssetsStarted = false;
function stEnsureAssets() {
  if (_stAssetsStarted) return;
  _stAssetsStarted = true;
  const map = (typeof window !== 'undefined' && window.__ST_ASSETS) || null;
  for (const k of ST_ASSET_KEYS) {
    const im = new Image();
    im.onload = () => {
      if (document.querySelector('canvas.st-board')) stDrawBoard();
    };
    im.src = (map && map[k]) ? map[k] : `assets/games/sethslots/${k}.png`;
    ST_IMG[k] = im;
  }
}
function stImgReady(k) {
  const im = ST_IMG[k];
  return (im && im.complete && im.naturalWidth > 0) ? im : null;
}

function stDrawGem(g, cx, cy, r, c1, c2, sides = 6) {
  g.save(); g.translate(cx, cy);
  const gr = g.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.28, c1); gr.addColorStop(1, c2);
  g.fillStyle = gr; g.strokeStyle = '#fff5cc'; g.lineWidth = Math.max(1.5, r * 0.08);
  g.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = -Math.PI / 2 + (i / sides) * Math.PI * 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.closePath(); g.fill(); g.stroke();
  g.restore();
}

function stDrawSym(g, sym, orbVal, cx, cy, s, t = 0) {
  stEnsureAssets();
  g.save();
  g.translate(cx, cy);

  if (sym === 'orb') {
    const v = orbVal || 2;
    const tierKey = v >= 250 ? 'orb_4' : v >= 50 ? 'orb_3' : v >= 10 ? 'orb_2' : 'orb_1';
    const im = stImgReady(tierKey);
    const pulse = 1 + Math.sin(t * 7.5 + v) * 0.055;
    g.scale(pulse, pulse);
    const glowCol = v >= 250 ? 'rgba(255,140,20,0.75)' : v >= 50 ? 'rgba(192,80,255,0.72)' : v >= 10 ? 'rgba(56,189,248,0.68)' : 'rgba(52,211,153,0.62)';
    const gl = g.createRadialGradient(0, 0, s * 0.12, 0, 0, s * 0.56);
    gl.addColorStop(0, glowCol); gl.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gl; g.beginPath(); g.arc(0, 0, s * 0.56, 0, Math.PI * 2); g.fill();
    if (im) {
      g.drawImage(im, -s * 0.52, -s * 0.52, s * 1.04, s * 1.04);
    } else {
      g.fillStyle = '#9333ea'; g.strokeStyle = '#ffe259'; g.lineWidth = 2.5;
      g.beginPath(); g.arc(0, 0, s * 0.36, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    // 商業級鍛金立體數字（多層深黑陰影＋拉絲金白漸層）
    const fs = Math.max(13, Math.round(s * (v >= 100 ? 0.28 : 0.33)));
    g.font = `900 ${fs}px "Noto Sans TC", Impact, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const txt = `${v}×`;
    g.lineJoin = 'round';
    g.lineWidth = Math.max(4, fs * 0.28);
    g.strokeStyle = '#120500';
    g.strokeText(txt, 0, 2);
    const tg = g.createLinearGradient(0, -fs * 0.55, 0, fs * 0.55);
    if (v >= 250) { tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.45, '#fff08a'); tg.addColorStop(1, '#ff7a18'); }
    else if (v >= 50) { tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.48, '#f5d0fe'); tg.addColorStop(1, '#ffd54f'); }
    else { tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.55, '#e0f7ff'); tg.addColorStop(1, '#ffe47a'); }
    g.fillStyle = tg;
    g.fillText(txt, 0, 1);
    g.restore();
    return;
  }

  if (sym === 'scarab') {
    const pulse = 1 + Math.sin(t * 6.5) * 0.05;
    g.scale(pulse, pulse);
    const gl = g.createRadialGradient(0, 0, s * 0.08, 0, 0, s * 0.58);
    gl.addColorStop(0, 'rgba(56,232,255,0.65)'); gl.addColorStop(0.6, 'rgba(245,194,66,0.28)'); gl.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gl; g.beginPath(); g.arc(0, 0, s * 0.58, 0, Math.PI * 2); g.fill();
    const im = stImgReady('scarab');
    if (im) {
      g.shadowColor = 'rgba(0,0,0,0.85)'; g.shadowBlur = 8; g.shadowOffsetY = 3;
      g.drawImage(im, -s * 0.50, -s * 0.52, s * 1.00, s * 1.00);
      g.shadowBlur = 0; g.shadowOffsetY = 0;
    } else {
      stDrawGem(g, 0, 0, s * 0.36, '#38e8ff', '#0e7490', 6);
    }
    // 鍛金 SCATTER 小銘牌
    const pw = s * 0.78, ph = Math.max(12, s * 0.21), py = s * 0.28;
    const mg = g.createLinearGradient(0, py, 0, py + ph);
    mg.addColorStop(0, '#451a03'); mg.addColorStop(1, '#120704');
    g.fillStyle = mg; g.strokeStyle = '#f5c242'; g.lineWidth = 1.4;
    g.beginPath(); g.roundRect(-pw / 2, py, pw, ph, 4); g.fill(); g.stroke();
    g.font = `900 ${Math.max(8, Math.round(s * 0.145))}px "Noto Sans TC", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#fff0a8';
    g.fillText('SCATTER', 0, py + ph / 2 + 0.5);
    g.restore();
    return;
  }

  // 9 種古埃及寶石與黃金聖物：使用高畫質商業美術 PNG + 立體投影
  const im = stImgReady(sym);
  if (im) {
    g.shadowColor = 'rgba(0,0,0,0.82)'; g.shadowBlur = 9; g.shadowOffsetY = 3;
    const sz = s * 0.98;
    g.drawImage(im, -sz / 2, -sz / 2, sz, sz);
    g.shadowBlur = 0; g.shadowOffsetY = 0;
  } else {
    const fb = {
      blue_gem: ['#38bdf8', '#0c4a6e', 4], green_gem: ['#4ade80', '#14532d', 6],
      purple_gem: ['#c084fc', '#4c1d95', 5], red_gem: ['#fb7185', '#881337', 8],
      amber_gem: ['#fde047', '#92400e', 6], ankh: ['#ffe259', '#92400e', 4],
      eye: ['#38bdf8', '#b45309', 6], anubis: ['#38e8ff', '#1e1b4b', 5], pharaoh: ['#fde047', '#b45309', 8],
    }[sym] || ['#ffe259', '#78350f', 6];
    stDrawGem(g, 0, 0, s * 0.36, fb[0], fb[1], fb[2]);
  }
  g.restore();
}

// ── 全螢幕破框衝擊特效層（商業級戰神賽特立繪破屏＋3D 翻轉金幣雨＋分形天雷＋高畫質寶石神器噴飛）──
const STFX = { cv: null, iv: 0, lastT: 0, bolts: [], shards: [], coins: [], slash: null, seth: null, rings: [], flash: null, rays: null, shakeEnd: 0, shakeAmp: 0 };

function stFxEnsure() {
  if (!STFX.cv || !STFX.cv.isConnected) {
    const cv = document.createElement('canvas');
    cv.id = 'stFxLayer';
    cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:999;';
    document.body.appendChild(cv);
    STFX.cv = cv;
  }
  const w = window.innerWidth || 1200, h = window.innerHeight || 800;
  if (STFX.cv.width !== w || STFX.cv.height !== h) { STFX.cv.width = w; STFX.cv.height = h; }
  return STFX.cv;
}
function stFxClear() {
  clearInterval(STFX.iv); STFX.iv = 0;
  STFX.bolts.length = 0; STFX.shards.length = 0; STFX.coins.length = 0; STFX.rings.length = 0;
  STFX.slash = null; STFX.seth = null; STFX.flash = null; STFX.rays = null; STFX.shakeEnd = 0;
  const cab = document.querySelector('.st-cab'); if (cab) cab.style.transform = '';
  if (STFX.cv && STFX.cv.isConnected) STFX.cv.remove();
  STFX.cv = null;
}

function stMakeBolt(x0, y0, x1, y1, jitter = 75) {
  const pts = [[x0, y0]];
  const segs = 10;
  for (let i = 1; i < segs; i++) {
    const f = i / segs;
    pts.push([
      x0 + (x1 - x0) * f + (Math.random() - 0.5) * jitter,
      y0 + (y1 - y0) * f + (Math.random() - 0.5) * jitter * 0.25,
    ]);
  }
  pts.push([x1, y1]);
  const branches = [];
  for (let b = 0; b < 2; b++) {
    const k = 2 + Math.floor(Math.random() * (segs - 4));
    const [bx, by] = pts[k];
    const dir = Math.random() < 0.5 ? -1 : 1;
    branches.push([
      [bx, by],
      [bx + dir * (40 + Math.random() * 55), by + 35 + Math.random() * 50],
      [bx + dir * (70 + Math.random() * 75), by + 85 + Math.random() * 70],
    ]);
  }
  return { pts, branches };
}

function stBurstFx(level = 1, opts = {}) {
  stEnsureAssets();
  const cv = stFxEnsure(), W = cv.width, H = cv.height, now = performance.now();
  const board = document.querySelector('canvas.st-board');
  const rc = board ? board.getBoundingClientRect() : { left: W * 0.25, top: H * 0.2, width: W * 0.5, height: H * 0.5 };
  const ox = rc.left + rc.width / 2, oy = rc.top + rc.height / 2;
  const pool = (opts.syms && opts.syms.length) ? opts.syms : ['pharaoh', 'anubis', 'eye', 'ankh', 'amber_gem', 'red_gem'];

  if (level >= 2) {
    STFX.shakeEnd = Math.max(STFX.shakeEnd, now + (level >= 4 ? 800 : level >= 3 ? 520 : 320));
    STFX.shakeAmp = Math.max(STFX.shakeAmp, level >= 4 ? 14 : level >= 3 ? 8 : 5);
  }
  const rcN = level >= 4 ? 3 : level >= 2 ? 2 : 1;
  for (let i = 0; i < rcN; i++) {
    STFX.rings.push({
      x: ox, y: oy, t0: now + i * 75, dur: 520 + i * 110,
      maxR: Math.max(W, H) * (level >= 3 ? 0.65 : level >= 2 ? 0.45 : 0.28) + i * 60,
      col: i % 2 === 0 ? '#ffd54f' : '#38e8ff', lw: level >= 3 ? 10 : 6,
    });
  }
  const bN = level >= 4 ? 7 : level >= 3 ? 4 : level >= 2 ? 2 : 0;
  for (let i = 0; i < bN; i++) {
    const x0 = W * (0.10 + 0.80 * Math.random());
    const { pts, branches } = stMakeBolt(x0, 0, x0 + (Math.random() - 0.5) * 220, H, 95);
    STFX.bolts.push({ pts, branches, t0: now + i * 70, dur: 420, col: i % 2 === 0 ? '#38e8ff' : '#ffd54f' });
  }
  if (level >= 3) {
    STFX.rays = { t0: now, dur: level >= 4 ? 1650 : 1050, ox, oy, col: level >= 4 ? '#f5c242' : '#38e8ff' };
    STFX.flash = { t0: now, dur: level >= 4 ? 420 : 280, col: level >= 4 ? 'rgba(255,235,160,0.45)' : 'rgba(56,232,255,0.32)' };
    STFX.slash = { t0: now, dur: 820, ox, oy, level };
  }
  if (level >= 4) {
    STFX.seth = { t0: now + 180, dur: 1950, ox, oy, hitDone: false };
  }
  const sN = level >= 4 ? 22 : level >= 3 ? 14 : level >= 2 ? 9 : 5;
  for (let i = 0; i < sN; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * (level >= 3 ? 2.6 : 2.0);
    const spd = (level >= 3 ? 460 : 320) + Math.random() * 420;
    STFX.shards.push({
      sym: pool[i % pool.length], x: ox + (Math.random() - 0.5) * rc.width * 0.65, y: oy + (Math.random() - 0.5) * rc.height * 0.45,
      vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 130,
      size: (level >= 3 ? 64 : 48) + Math.random() * 30, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 9,
      life: 0, maxLife: 1.05 + Math.random() * 0.65,
    });
  }
  if (level >= 2) {
    const cN = level >= 4 ? 75 : level >= 3 ? 44 : 22;
    for (let i = 0; i < cN; i++) {
      const fromCenter = i < cN * 0.6;
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const spd = 340 + Math.random() * 520;
      STFX.coins.push({
        x: fromCenter ? ox + (Math.random() - 0.5) * 160 : W * Math.random(),
        y: fromCenter ? oy + (Math.random() - 0.5) * 80 : -30 - Math.random() * 140,
        vx: fromCenter ? Math.cos(ang) * spd : (Math.random() - 0.5) * 120,
        vy: fromCenter ? Math.sin(ang) * spd - 160 : 120 + Math.random() * 240,
        r: 12 + Math.random() * 10,
        spin: Math.random() * Math.PI * 2, vspin: 9 + Math.random() * 10,
        tilt: (Math.random() - 0.5) * 0.6,
        life: 0, maxLife: 1.45 + Math.random() * 0.9,
      });
    }
  }
  STFX.lastT = now;
  if (!STFX.iv) STFX.iv = setInterval(stFxTick, ST_TICK);
}

function stDrawMetalText(g, txt, x, y, fontPx, cTop, cMid, cBot, strokeCol = '#1c0a02') {
  g.save();
  g.font = `900 ${fontPx}px "Noto Sans TC", Impact, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.fillStyle = '#090300';
  for (let d = 5; d >= 1; d--) g.fillText(txt, x, y + d);
  g.lineWidth = Math.max(7, fontPx * 0.20);
  g.strokeStyle = strokeCol;
  g.strokeText(txt, x, y);
  const gr = g.createLinearGradient(0, y - fontPx * 0.55, 0, y + fontPx * 0.55);
  gr.addColorStop(0, cTop); gr.addColorStop(0.48, cMid); gr.addColorStop(1, cBot);
  g.fillStyle = gr;
  g.fillText(txt, x, y);
  g.restore();
}

function stDrawFrontSeth(g, cx, cy, r, p, sway) {
  const im = stImgReady('seth_burst');
  g.save(); g.translate(cx, cy); g.rotate(sway);
  const aura = g.createRadialGradient(0, 0, r * 0.25, 0, 0, r * 1.9);
  aura.addColorStop(0, 'rgba(124, 244, 255, 0.85)');
  aura.addColorStop(0.38, 'rgba(245, 194, 66, 0.52)');
  aura.addColorStop(0.72, 'rgba(126, 34, 206, 0.28)');
  aura.addColorStop(1, 'rgba(10, 4, 20, 0)');
  g.fillStyle = aura; g.beginPath(); g.arc(0, 0, r * 1.9, 0, Math.PI * 2); g.fill();
  if (im) {
    const sz = r * 2.55;
    g.shadowColor = 'rgba(56, 232, 255, 0.85)'; g.shadowBlur = 28;
    g.drawImage(im, -sz / 2, -sz / 2, sz, sz);
    g.shadowBlur = 0;
  } else {
    g.fillStyle = '#f5c242'; g.beginPath(); g.arc(0, 0, r * 0.8, 0, Math.PI * 2); g.fill();
  }
  g.restore();
}

function stFxTick() {
  const cv = STFX.cv;
  if (!cv || !cv.isConnected) { stFxClear(); return; }
  const now = performance.now(), dt = Math.min(0.05, (now - STFX.lastT) / 1000);
  STFX.lastT = now;
  const W = cv.width, H = cv.height, g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);

  const cab = document.querySelector('.st-cab');
  if (cab) {
    if (now < STFX.shakeEnd) {
      const amp = STFX.shakeAmp * ((STFX.shakeEnd - now) / 550);
      cab.style.transform = `translate(${((Math.random() - 0.5) * amp * 2).toFixed(1)}px, ${((Math.random() - 0.5) * amp * 2).toFixed(1)}px)`;
    } else { cab.style.transform = ''; STFX.shakeAmp = 0; }
  }

  if (STFX.seth && now >= STFX.seth.t0) {
    const p = Math.min(1, (now - STFX.seth.t0) / STFX.seth.dur);
    const va = Math.sin(p * Math.PI) * 0.62;
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.18, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(4,2,10,${va.toFixed(3)})`);
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
  }

  if (STFX.rays) {
    const p = (now - STFX.rays.t0) / STFX.rays.dur;
    if (p >= 1) STFX.rays = null;
    else {
      g.save(); g.globalAlpha = Math.sin(p * Math.PI) * 0.34;
      g.translate(STFX.rays.ox, STFX.rays.oy); g.rotate(p * 0.85);
      const R = Math.hypot(W, H);
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        g.fillStyle = i % 2 === 0 ? STFX.rays.col : '#38e8ff';
        g.beginPath(); g.moveTo(Math.cos(a) * 110, Math.sin(a) * 110);
        g.lineTo(Math.cos(a - 0.032) * R, Math.sin(a - 0.032) * R);
        g.lineTo(Math.cos(a + 0.032) * R, Math.sin(a + 0.032) * R);
        g.closePath(); g.fill();
      }
      g.restore();
    }
  }

  for (let i = STFX.bolts.length - 1; i >= 0; i--) {
    const b = STFX.bolts[i], p = (now - b.t0) / b.dur;
    if (p < 0) continue;
    if (p >= 1) { STFX.bolts.splice(i, 1); continue; }
    g.save(); g.globalAlpha = 1 - p;
    g.strokeStyle = b.col; g.lineWidth = 9 * (1 - p * 0.45); g.shadowColor = b.col; g.shadowBlur = 20;
    g.beginPath(); b.pts.forEach(([x, y], k) => k === 0 ? g.moveTo(x, y) : g.lineTo(x, y)); g.stroke();
    g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.stroke();
    for (const br of b.branches || []) {
      g.strokeStyle = b.col; g.lineWidth = 4 * (1 - p * 0.5);
      g.beginPath(); br.forEach(([x, y], k) => k === 0 ? g.moveTo(x, y) : g.lineTo(x, y)); g.stroke();
    }
    g.restore();
  }

  for (let i = STFX.rings.length - 1; i >= 0; i--) {
    const rg = STFX.rings[i], p = (now - rg.t0) / rg.dur;
    if (p < 0) continue;
    if (p >= 1) { STFX.rings.splice(i, 1); continue; }
    const rad = rg.maxR * (1 - Math.pow(1 - p, 3));
    g.save(); g.globalAlpha = (1 - p) * 0.85; g.strokeStyle = rg.col; g.lineWidth = rg.lw * (1 - p * 0.65);
    g.beginPath(); g.arc(rg.x, rg.y, rad, 0, Math.PI * 2); g.stroke(); g.restore();
  }

  if (STFX.slash) {
    const sl = STFX.slash, p = (now - sl.t0) / sl.dur;
    if (p >= 1) STFX.slash = null;
    else {
      g.save(); g.globalAlpha = Math.sin(p * Math.PI);
      const x1 = W * (0.05 + p * 0.9), y1 = H * (0.85 - p * 0.7);
      const gr = g.createLinearGradient(0, H, W, 0);
      gr.addColorStop(0, 'rgba(245,194,66,0)'); gr.addColorStop(0.5, '#38e8ff'); gr.addColorStop(1, '#fff3b0');
      g.strokeStyle = gr; g.lineWidth = 16 * Math.sin(p * Math.PI);
      g.beginPath(); g.moveTo(x1 - 240, y1 + 180); g.lineTo(x1 + 240, y1 - 180); g.stroke();
      g.restore();
    }
  }

  for (let i = STFX.shards.length - 1; i >= 0; i--) {
    const sh = STFX.shards[i];
    sh.life += dt;
    if (sh.life >= sh.maxLife || sh.y > H + 100) { STFX.shards.splice(i, 1); continue; }
    sh.vy += 980 * dt; sh.x += sh.vx * dt; sh.y += sh.vy * dt; sh.rot += sh.vr * dt;
    const al = Math.min(1, (sh.maxLife - sh.life) * 2.5);
    g.save(); g.globalAlpha = al; g.translate(sh.x, sh.y); g.rotate(sh.rot);
    stDrawSym(g, sh.sym, 0, 0, 0, sh.size, now * 0.001);
    g.restore();
  }

  for (let i = STFX.coins.length - 1; i >= 0; i--) {
    const c = STFX.coins[i];
    c.life += dt;
    if (c.life >= c.maxLife || c.y > H + 50) { STFX.coins.splice(i, 1); continue; }
    c.vy += 920 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.spin += c.vspin * dt;
    const flip = Math.cos(c.spin);
    const rx = Math.max(2.2, Math.abs(flip) * c.r);
    const al = Math.min(1, (c.maxLife - c.life) * 3);
    g.save(); g.globalAlpha = al; g.translate(c.x, c.y); g.rotate(c.tilt);
    g.fillStyle = '#8c5306';
    g.beginPath(); g.ellipse(flip >= 0 ? -2 : 2, 0, rx, c.r, 0, 0, Math.PI * 2); g.fill();
    const cg = g.createLinearGradient(-rx, -c.r, rx, c.r);
    cg.addColorStop(0, '#fff9c4'); cg.addColorStop(0.45, '#f5be36'); cg.addColorStop(1, '#a16207');
    g.fillStyle = cg; g.strokeStyle = '#fff5b8'; g.lineWidth = 1.5;
    g.beginPath(); g.ellipse(0, 0, rx, c.r, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    if (rx > c.r * 0.45) {
      g.strokeStyle = 'rgba(120, 62, 4, 0.55)'; g.lineWidth = 1.2;
      g.beginPath(); g.ellipse(0, 0, rx * 0.68, c.r * 0.68, 0, 0, Math.PI * 2); g.stroke();
    }
    g.restore();
  }

  if (STFX.seth) {
    const se = STFX.seth, p = (now - se.t0) / se.dur;
    if (p >= 1) STFX.seth = null;
    else if (p >= 0) {
      let sc, al;
      if (p < 0.28) { const k = p / 0.28; sc = 0.22 + 0.98 * (1 - Math.pow(1 - k, 3)); al = Math.min(1, k * 3); }
      else if (p < 0.78) {
        if (!se.hitDone) {
          se.hitDone = true;
          STFX.shakeEnd = Math.max(STFX.shakeEnd, now + 450); STFX.shakeAmp = Math.max(STFX.shakeAmp, 15);
          STFX.flash = { t0: now, dur: 240, col: 'rgba(190,248,255,0.48)' };
          STFX.rings.push({ x: se.ox, y: se.oy, t0: now, dur: 460, maxR: Math.max(W, H) * 0.78, col: '#ffffff', lw: 14 });
          stSfxThunder(0.42);
        }
        sc = 1.20 + Math.sin((p - 0.28) * 26) * 0.04; al = 1;
      } else {
        const k = (p - 0.78) / 0.22; sc = 1.20 + k * 0.45; al = 1 - k;
      }
      const r = Math.min(W, H) * 0.23 * sc;
      g.save(); g.globalAlpha = al;
      stDrawFrontSeth(g, se.ox, se.oy, r, p, Math.sin(p * 12) * 0.035);
      if (p >= 0.24 && p < 0.90) {
        const ba = p < 0.36 ? (p - 0.24) / 0.12 : p > 0.74 ? (0.90 - p) / 0.16 : 1;
        g.globalAlpha = al * Math.max(0, Math.min(1, ba));
        const ty = Math.max(62, H * 0.12);
        stDrawMetalText(g, '⚡ 戰神賽特・天雷神諭直擊 ⚡', W / 2, ty, Math.round(Math.min(48, W * 0.046)), '#ffffff', '#ffe57a', '#d97706', '#210900');
      }
      g.restore();
    }
  }

  if (STFX.flash) {
    const p = (now - STFX.flash.t0) / STFX.flash.dur;
    if (p >= 1) STFX.flash = null;
    else { g.save(); g.globalAlpha = 1 - p; g.fillStyle = STFX.flash.col; g.fillRect(0, 0, W, H); g.restore(); }
  }
  if (!STFX.bolts.length && !STFX.shards.length && !STFX.coins.length && !STFX.rings.length && !STFX.slash && !STFX.seth && !STFX.flash && !STFX.rays && now >= STFX.shakeEnd) {
    stFxClear();
  }
}

// ── 6×5 連鎖掉落動畫控制器 ──
function stMakeAnim(last, turbo) {
  const now = performance.now();
  const steps = last?.steps || [];
  const mult = last?.bet ? (last.pay || 0) / last.bet : 0;
  const tier = mult >= 150 ? '傳說神諭！！' : mult >= 50 ? 'SUPER 神蹟！' : mult >= 20 ? 'MEGA 雷暴！' : mult >= 5 ? 'BIG 豐收！' : null;
  const winDur = tier === '傳說神諭！！' ? 2800 : tier === 'SUPER 神蹟！' ? 2200 : tier === 'MEGA 雷暴！' ? 1700 : tier ? 1200 : (last?.fsAward || last?.fsEnded ? 1400 : 0);
  const dropDur = turbo ? 260 : 480;
  const stepShowDur = turbo ? 260 : 480;
  const stepPopDur = turbo ? 200 : 340;
  const hasOrbZap = (last?.tumblePay || 0) > 0 && ((last?.orbCells?.length || 0) > 0 || (last?.effMult || 1) > 1);
  const orbDur = hasOrbZap ? (turbo ? 420 : 820) : 0;
  const maxMs = dropDur + steps.length * (stepShowDur + stepPopDur) + orbDur + winDur + 1200;
  return {
    t0: now, phase: 'drop', phaseT0: now, stepIdx: 0,
    dropDur, stepShowDur, stepPopDur, orbDur, hasOrbZap,
    tier, winDur, runningWin: 0, shownWin: 0, lastCoinSfx: 0, maxMs,
    popSoundPlayed: -1, orbSoundPlayed: false,
  };
}

function stDrawBoard() {
  stEnsureAssets();
  const cv = document.querySelector('canvas.st-board'), M = D?.S?.st;
  if (!cv || !M) return;
  const g = cv.getContext('2d'), w = cv.width, h = cv.height, cell = M.cell || 58;
  const a = M.anim, last = M.last, now = performance.now(), t = now * 0.001;
  g.clearRect(0, 0, w, h);

  // 深邃古埃及黑曜石神殿石板底（無塑膠表格線，讓立體寶石直接浮於石殿之上）
  const bg = g.createRadialGradient(w * 0.5, h * 0.42, cell * 0.6, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  bg.addColorStop(0, '#1e1320');
  bg.addColorStop(0.55, '#110a15');
  bg.addColorStop(1, '#07040a');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);

  // 極淡神殿石磚縫線（純氛圍暗紋，不搶符號焦點）
  g.save();
  g.strokeStyle = 'rgba(217, 161, 50, 0.08)'; g.lineWidth = 1;
  for (let c = 1; c < 6; c++) {
    const gx = ST_PAD + c * (cell + ST_GAP) - ST_GAP / 2;
    g.beginPath(); g.moveTo(gx, ST_PAD); g.lineTo(gx, h - ST_PAD); g.stroke();
  }
  g.restore();

  // 決定目前顯示哪一個 6×5 盤面
  let grid = last?.finalGrid, orbs = last?.finalOrbs, winSet = null, popProg = 0;
  if (a) {
    if (a.phase === 'drop') {
      const s0 = last?.steps?.[0];
      grid = s0 ? s0.grid : last?.finalGrid;
      orbs = s0 ? s0.orbs : last?.finalOrbs;
    } else if (a.phase === 'step_show' || a.phase === 'step_pop') {
      const stp = last.steps[a.stepIdx];
      grid = stp.grid; orbs = stp.orbs;
      winSet = new Set();
      for (const wn of stp.wins) for (const [c, r] of wn.cells) winSet.add(`${c},${r}`);
      if (a.phase === 'step_pop') popProg = Math.min(1, (now - a.phaseT0) / a.stepPopDur);
    }
  }
  if (!grid) {
    grid = Array.from({ length: 6 }, (_, c) => Array.from({ length: 5 }, (__, r) => ST_ORDER[(c * 3 + r * 2) % ST_ORDER.length]));
    orbs = Array.from({ length: 6 }, () => Array(5).fill(0));
  }

  for (let c = 0; c < 6; c++) {
    const x = ST_PAD + c * (cell + ST_GAP);
    for (let r = 0; r < 5; r++) {
      let y = ST_PAD + r * (cell + ST_GAP);
      if (a?.phase === 'drop') {
        const dp = Math.max(0, Math.min(1, (now - a.phaseT0 - c * 42) / (a.dropDur * 0.72)));
        // 帶微幅落地回彈的物理曲線
        const ease = dp < 0.85 ? (1 - Math.pow(1 - dp / 0.85, 3)) : (1 + Math.sin((dp - 0.85) / 0.15 * Math.PI) * 0.045);
        y = y - (1 - ease) * (h * 0.85);
      }
      const key = `${c},${r}`, isWin = !!(winSet && winSet.has(key));
      const sym = grid[c][r], ov = orbs?.[c]?.[r] || 0;
      const cx = x + cell / 2, cy = y + cell / 2;
      g.save();
      if (isWin) {
        // 中獎符號黃金能量光暈＋旋轉光環（無死板方框）
        const wg = g.createRadialGradient(cx, cy, cell * 0.08, cx, cy, cell * 0.62);
        wg.addColorStop(0, 'rgba(255, 240, 150, 0.78)');
        wg.addColorStop(0.55, 'rgba(245, 158, 11, 0.35)');
        wg.addColorStop(1, 'rgba(245, 158, 11, 0)');
        g.fillStyle = wg; g.beginPath(); g.arc(cx, cy, cell * 0.62, 0, Math.PI * 2); g.fill();
      }
      if (isWin && popProg > 0) {
        const sc = Math.max(0.05, 1.15 - popProg * 1.1);
        g.globalAlpha = 1 - popProg;
        g.translate(cx, cy); g.scale(sc, sc);
        stDrawSym(g, sym, ov, 0, 0, cell * 0.96, t);
        // 爆裂金光環
        g.strokeStyle = '#fff0a8'; g.lineWidth = Math.max(1.5, 4 * (1 - popProg));
        g.beginPath(); g.arc(0, 0, cell * (0.25 + popProg * 0.55), 0, Math.PI * 2); g.stroke();
      } else if (isWin) {
        const pulse = 1.04 + Math.sin(t * 22) * 0.06;
        g.translate(cx, cy); g.scale(pulse, pulse);
        stDrawSym(g, sym, ov, 0, 0, cell * 0.96, t);
      } else {
        stDrawSym(g, sym, ov, cx, cy, cell * 0.96, t);
      }
      g.restore();
    }
  }

  // 內側細微暗角框，讓石室更有深邃層次
  const vig = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.38, w / 2, h / 2, Math.max(w, h) * 0.65);
  vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,0.42)');
  g.fillStyle = vig; g.fillRect(0, 0, w, h);

  // 連消單步加分浮字（鍛金立體字）
  if (a && (a.phase === 'step_show' || a.phase === 'step_pop')) {
    const stp = last.steps[a.stepIdx];
    const txt = `連消 #${a.stepIdx + 1}  +${stp.stepPay.toLocaleString()}`;
    stDrawMetalText(g, txt, w / 2, h * 0.14, 24, '#ffffff', '#ffe57a', '#d97706', '#1c0a02');
  }

  // 靈魂之火倍數球：左右男/女戰神權杖發射青藍/赤金分形閃電轟擊倍數球並匯聚至中央神諭銘牌！
  if (a?.phase === 'orb_zap' && ((last?.orbCells?.length || 0) > 0 || (last?.effMult || 1) > 1)) {
    const zp = Math.min(1, (now - a.phaseT0) / a.orbDur);
    g.save();
    for (const [c, r, val] of (last.orbCells || [])) {
      const sx = ST_PAD + c * (cell + ST_GAP) + cell / 2;
      const sy = ST_PAD + r * (cell + ST_GAP) + cell / 2;
      // 雙側神杖射入倍數球
      const godX = c < 3 ? 0 : w, godY = h * 0.22;
      const beamCol = c < 3 ? '#38e8ff' : '#ffaa22';
      g.strokeStyle = beamCol; g.lineWidth = 4; g.shadowColor = beamCol; g.shadowBlur = 14;
      g.beginPath(); g.moveTo(godX, godY);
      g.lineTo((godX + sx) / 2 + (Math.random() - 0.5) * 24, (godY + sy) / 2 + (Math.random() - 0.5) * 24);
      g.lineTo(sx, sy); g.stroke();
      // 倍數球匯聚至中心
      const tx = w / 2, ty = h / 2;
      g.strokeStyle = val >= 50 ? '#ffe57a' : '#38e8ff'; g.lineWidth = 5; g.shadowColor = '#f59e0b'; g.shadowBlur = 16;
      g.beginPath(); g.moveTo(sx, sy);
      g.lineTo((sx + tx) / 2 + (Math.random() - 0.5) * 24, (sy + ty) / 2 + (Math.random() - 0.5) * 24);
      g.lineTo(tx, ty); g.stroke();
    }
    g.shadowBlur = 0;
    const pg = g.createLinearGradient(0, h * 0.34, 0, h * 0.66);
    pg.addColorStop(0, 'rgba(36, 18, 8, 0.92)'); pg.addColorStop(1, 'rgba(14, 7, 22, 0.94)');
    g.fillStyle = pg; g.strokeStyle = '#f5c242'; g.lineWidth = 3;
    g.beginPath(); g.roundRect(w * 0.14, h * 0.34, w * 0.72, h * 0.32, 12); g.fill(); g.stroke();
    stDrawMetalText(g, `🔥 靈魂之火總倍數 ×${last.effMult}！`, w / 2, h * 0.44, 20, '#ffffff', '#7ce6ff', '#0284c7', '#081828');
    const curPay = Math.round((last.tumblePay || 0) + ((last.pay || 0) - (last.tumblePay || 0)) * zp);
    a.runningWin = curPay;
    const led = document.getElementById('stWinLed'); if (led) led.textContent = curPay.toLocaleString();
    stDrawMetalText(g, `+${curPay.toLocaleString()}`, w / 2, h * 0.57, 30, '#ffffff', '#ffe878', '#d97706', '#210a00');
    g.restore();
  }

  // 大獎 / 免費遊戲觸發橫幅（商業級金屬 3D 擠出字）
  if (a?.phase === 'win') {
    const wp = Math.min(1, (now - a.phaseT0) / Math.max(1, a.winDur));
    const bigAmt = last?.fsEnded ? (last.fsTotalWin || 0) : (last?.pay || 0);
    const shown = Math.round(bigAmt * Math.min(1, wp * 1.15));
    a.shownWin = shown;
    const led = document.getElementById('stWinLed'); if (led) led.textContent = shown.toLocaleString();
    g.save();
    const bg2 = g.createLinearGradient(0, h * 0.24, 0, h * 0.76);
    bg2.addColorStop(0, 'rgba(12, 6, 18, 0.86)'); bg2.addColorStop(0.5, 'rgba(32, 16, 10, 0.88)'); bg2.addColorStop(1, 'rgba(12, 6, 18, 0.86)');
    g.fillStyle = bg2; g.fillRect(0, h * 0.24, w, h * 0.52);
    g.strokeStyle = '#f5c242'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, h * 0.24); g.lineTo(w, h * 0.24); g.moveTo(0, h * 0.76); g.lineTo(w, h * 0.76); g.stroke();
    const title = last?.fsAward && !last.isFs ? `聖甲蟲 ×${last.scCount}・戰神免費 ${last.fsAward} 轉`
      : last?.fsEnded ? `免費遊戲結束・最終 ×${last.fsMultAfter}`
      : a.tier === '傳說神諭！！' ? 'LEGENDARY WIN'
      : a.tier === 'SUPER 神蹟！' ? 'SUPER WIN'
      : a.tier === 'MEGA 雷暴！' ? 'MEGA WIN'
      : 'BIG WIN';
    stDrawMetalText(g, title, w / 2, h * 0.39, 28, '#ffffff', '#ffe680', '#ea580c', '#1e0900');
    stDrawMetalText(g, `+${shown.toLocaleString()}`, w / 2, h * 0.58, 40, '#ffffff', '#fff099', '#d97706', '#210a00');
    g.restore();
  }
}

function stEnterWin(M, now) {
  const a = M.anim, last = M.last; if (!a) return;
  a.phase = 'win'; a.phaseT0 = now; if (!a.winDur) a.winDur = 1300;
  const hitSyms = (last?.steps || []).flatMap(s => s.wins.map(w => w.sym));
  const fxLv = (a.tier === '傳說神諭！！' || a.tier === 'SUPER 神蹟！') ? 4
    : (a.tier === 'MEGA 雷暴！' || last?.fsAward) ? 3 : 2;
  stBurstFx(fxLv, { syms: hitSyms });
  stSfxFanfare();
  clearTimeout(M.to); M.to = setTimeout(stFinish, a.winDur + 400);
}

function stStep() {
  const M = D?.S?.st; if (!M) return;
  const a = M.anim, now = performance.now(), last = M.last;
  if (!a) { stDrawBoard(); return; }
  const dt = now - a.phaseT0;
  if (a.phase === 'drop' && dt >= a.dropDur) {
    if (last?.steps?.length > 0) { a.phase = 'step_show'; a.phaseT0 = now; a.stepIdx = 0; }
    else if (last?.fsAward || last?.fsEnded) stEnterWin(M, now);
    else { stFinish(); return; }
  } else if (a.phase === 'step_show' && dt >= a.stepShowDur) {
    a.phase = 'step_pop'; a.phaseT0 = now;
    if (a.popSoundPlayed !== a.stepIdx) {
      a.popSoundPlayed = a.stepIdx;
      stSfxPop(a.stepIdx);
      const stp = last.steps[a.stepIdx];
      a.runningWin += stp.stepPay;
      const led = document.getElementById('stWinLed'); if (led) led.textContent = a.runningWin.toLocaleString();
      stBurstFx(a.stepIdx >= 2 ? 2 : 1, { syms: stp.wins.map(w => w.sym) });
    }
  } else if (a.phase === 'step_pop' && dt >= a.stepPopDur) {
    if (a.stepIdx + 1 < last.steps.length) {
      a.stepIdx++; a.phase = 'step_show'; a.phaseT0 = now;
    } else if (a.hasOrbZap) {
      a.phase = 'orb_zap'; a.phaseT0 = now;
      if (!a.orbSoundPlayed) {
        a.orbSoundPlayed = true;
        stSfxThunder(0.36);
        const maxOrb = Math.max(0, ...(last.orbCells || []).map(o => o[2]));
        stBurstFx(maxOrb >= 50 ? 3 : 2, { syms: ['pharaoh', 'anubis', 'eye'] });
      }
    } else if (a.tier || last?.fsAward || last?.fsEnded) {
      stEnterWin(M, now);
    } else {
      stFinish(); return;
    }
  } else if (a.phase === 'orb_zap' && dt >= a.orbDur) {
    if (a.tier || last?.fsAward || last?.fsEnded) stEnterWin(M, now);
    else { stFinish(); return; }
  } else if (a.phase === 'win' && now - a.lastCoinSfx > 85 && dt < a.winDur) {
    a.lastCoinSfx = now; stSfxCoin();
  }
  stDrawBoard();
}

function stFinish() {
  const M = D?.S?.st; if (!M) return;
  const wasBig = !!(M.anim?.tier || M.last?.fsAward || M.last?.fsEnded);
  M.anim = null; M.pending = false;
  clearInterval(M.iv); M.iv = 0; clearTimeout(M.to); M.to = 0; clearTimeout(M.guard); M.guard = 0;
  if (M.last?.fsAward && !M.last?.isFs) { M.auto = 0; M.fsAuto = false; }
  if (M.last?.fsEnded || !(M.fs?.left > 0)) M.fsAuto = false;
  if (D.S.tableOpen && D.S.tableView?.game === 'sethslots') D.buildTable();
  const v = D.S.tableView;
  if (D.S.tableOpen && v?.game === 'sethslots' && v.role === 'seat' && v.phase === 'playing') {
    const inFs = (M.fs?.left || 0) > 0;
    if (inFs && M.fsAuto) {
      clearTimeout(M.autoTo);
      M.autoTo = setTimeout(() => { if (D.S.tableOpen && D.S.tableView?.game === 'sethslots' && !M.anim && !M.pending && M.fsAuto && M.fs?.left > 0) stTriggerSpin(); }, M.turbo ? 300 : (wasBig ? 850 : 580));
    } else if (!inFs && M.auto > 0) {
      const chipsNow = Math.floor(v.st?.chips || 0);
      if (chipsNow >= D.S.stBet) {
        clearTimeout(M.autoTo);
        M.autoTo = setTimeout(() => { if (D.S.tableOpen && D.S.tableView?.game === 'sethslots' && !M.anim && !M.pending && M.auto > 0) { M.auto--; stTriggerSpin(); } }, M.turbo ? 300 : (wasBig ? 850 : 580));
      } else { M.auto = 0; D.buildTable(); }
    }
  }
}

function stGiveUp() {
  const M = D?.S?.st; if (!M || M.anim || !M.pending) return;
  M.pending = false; M.auto = 0; M.fsAuto = false; stClearSpin(M);
  if (D.S.tableOpen && D.S.tableView?.game === 'sethslots') D.buildTable();
  D.toast('沒有回應，可以再試', 1800);
}

function stTriggerSpin(action = 'stspin') {
  const S = D.S, v = S.tableView, M = S.st;
  if (!v || v.game !== 'sethslots' || v.phase !== 'playing' || v.role !== 'seat' || !M) return;
  if (M.anim) { stFinish(); return; }
  if (M.pending) return;
  const inFs = (M.fs?.left || 0) > 0, chipsNow = Math.floor(v.st?.chips || 0);
  const need = action === 'stbuy' ? S.stBet * (v.st?.buyMult || 100) : S.stBet;
  if (!inFs && chipsNow < need) { M.auto = 0; D.toast('籌碼不足', 1600); D.buildTable(); return; }
  M.pending = true; M.buyOpen = false; clearTimeout(M.autoTo); M.autoTo = 0;
  D.sfxWake(); stSfxDrop();
  S.net?.tbl?.({ a: action, bet: S.stBet });
  clearTimeout(M.guard); M.guard = setTimeout(stGiveUp, 6500);
  D.buildTable();
}

export function stKey(e) {
  if (e.code !== 'Space' && e.key !== ' ' && e.key !== 'Escape') return false;
  if (D.S.st?.payOpen) { D.S.st.payOpen = false; D.buildTable(); e.preventDefault(); return true; }
  if (D.S.st?.buyOpen) { D.S.st.buyOpen = false; D.buildTable(); e.preventDefault(); return true; }
  if (e.key === 'Escape') return false;
  e.preventDefault(); stTriggerSpin(); return true;
}

export function buildSethSlots(box, v, mk) {
  const S = D.S, st = v.st, playing = v.phase === 'playing', seat = v.role === 'seat';
  const M = (S.st ||= { seq: st ? st.seq : 0, anim: null, pending: false, turbo: false, auto: 0, fsAuto: false, payOpen: false, buyOpen: false });
  if (st) { M.owner = st.owner; M.last = st.last; M.fs = st.fs; }
  if (st && st.seq !== M.seq) {
    M.seq = st.seq; M.pending = false; clearTimeout(M.guard); M.guard = 0;
    if (st.last) {
      stClearSpin(M);
      M.anim = stMakeAnim(st.last, M.turbo);
      M.iv = setInterval(stStep, ST_TICK);
      M.to = setTimeout(stFinish, M.anim.maxMs);
    }
  }
  if (seat && typeof st?.chips === 'number' && st.chips !== S.chips && !D.xpServer()) {
    S.chips = Math.floor(st.chips); D.chipsSave();
    if (!D.$('avatarPanel').classList.contains('hidden')) D.buildAvatarPanel();
  }
  const spinning = !!M.anim, my = st?.last, pay = my?.pay || 0;
  const inFs = (st?.fs?.left || 0) > 0, chipsNow = Math.floor(seat ? (st?.chips || 0) : S.chips);
  if (seat && !inFs) {
    S.stBet = stPickBet(st?.bets);
    if (S.stBet > chipsNow) { const fit = stFitBet(chipsNow, st?.bets); if (fit != null) S.stBet = fit; }
  } else if (!inFs) S.stBet = stPickBet(st?.bets);
  const activeBet = inFs ? (st.fs.bet || S.stBet) : S.stBet;
  const buyMult = st?.buyMult || 100, buyCost = activeBet * buyMult;
  const fmt = n => Math.floor(n).toLocaleString('en-US');
  const fsMult = st?.fs?.mult || 0;

  stEnsureAssets();
  const cab = mk('div', 'st-cab' + (inFs || my?.isFs ? ' fs-mode' : '') + (fsMult >= 20 ? ' high-mult' : ''));

  // 頂部神殿招牌＋總倍數神壇＋操作鈕
  const mq = mk('div', 'st-marquee');
  const mb = mk('div', 'st-mult-badge' + (fsMult > 0 ? ' hot' : ''));
  mb.appendChild(mk('div', 'lbl', inFs ? '累積總倍數' : '靈魂之火'));
  mb.appendChild(mk('div', 'val', inFs ? `×${Math.max(1, fsMult)}` : '最高×500'));
  mq.appendChild(mb);

  const tw = mk('div', 'sl-title-wrap');
  tw.appendChild(mk('div', 'sl-title', inFs ? `⚡ 戰神免費遊戲・累積 ×${Math.max(1, fsMult)} ⚡` : '⚡ 戰神賽特・沙漠秘境 ⚡'));
  let ticker = '6×5 無賠付線・8 顆同符號即消除連鎖掉落・靈魂之火最高 ×500！';
  if (!playing) ticker = v.seats.length < v.min ? '等待玩家入座（單人機台）' : '按「準備」開始（籌碼下注）';
  else if (!seat) ticker = spinning ? `觀戰中：${v.seats[0]?.name || '玩家'} 召喚天雷中…` : (pay > 0 ? `觀戰中：${v.seats[0]?.name || '玩家'} 獲得 +${fmt(pay)}！` : `觀戰中：${v.seats[0]?.name || '玩家'} 遊玩中`);
  else if (spinning) ticker = '寶石連鎖掉落中…（再按一次可跳過）';
  else if (my?.fsAward && !my.isFs) ticker = `🪲 聖甲蟲 ×${my.scCount}！突入 ${my.fsAward} 次免費遊戲（倍數永久累積）！`;
  else if (my?.fsEnded) ticker = `🏆 免費遊戲結束！累計贏得 +${fmt(my.fsTotalWin)}（最終倍數 ×${my.fsMultAfter}）！`;
  else if (inFs) ticker = `免費剩餘 ${st.fs.left}/${st.fs.total} 轉・累計獎金 +${fmt(st.fs.win)}・再開 3 聖甲蟲 +5 轉！`;
  else if (pay > 0) ticker = `神諭得分 +${fmt(pay)}！（連消 ${my.steps?.length || 0} 次${my.effMult > 1 ? ` × ${my.effMult} 倍` : ''}）`;
  tw.appendChild(mk('div', 'sl-ticker' + (!spinning && pay > 0 ? ' win' : ''), ticker));
  mq.appendChild(tw);

  const tools = mk('div', 'sl-top-tools');
  const pb = mk('button', 'sl-tool-btn' + (M.payOpen ? ' on' : ''), '賠率表'); pb.type = 'button'; pb.onclick = () => { M.payOpen = !M.payOpen; M.buyOpen = false; D.buildTable(); }; tools.appendChild(pb);
  if (seat) {
    const tb = mk('button', 'sl-tool-btn' + (M.turbo ? ' on' : ''), '⚡極速'); tb.type = 'button'; tb.onclick = () => { M.turbo = !M.turbo; D.buildTable(); }; tools.appendChild(tb);
    const bb = mk('button', 'st-buy-btn', `⚡買免費`); bb.type = 'button';
    bb.disabled = spinning || inFs || M.pending || chipsNow < buyCost;
    bb.title = `花費 ${fmt(buyCost)} 籌碼（100× 總注）直接進 15 次免費遊戲`;
    bb.onclick = () => { M.buyOpen = !M.buyOpen; M.payOpen = false; D.buildTable(); };
    tools.appendChild(bb);
  }
  mq.appendChild(tools);
  cab.appendChild(mq);

  // 6×5 全盤消除畫布
  const cell = stCell(); M.cell = cell;
  const bw = mk('div', 'st-board-wrap');
  const cv = document.createElement('canvas'); cv.className = 'st-board';
  cv.width = cell * 6 + ST_GAP * 5 + ST_PAD * 2; cv.height = cell * 5 + ST_GAP * 4 + ST_PAD * 2;
  cv.onclick = () => { if (seat && playing && M.anim) stFinish(); };
  bw.appendChild(cv); cab.appendChild(bw);

  // LED 儀表與控台
  if (playing && seat) {
    const meters = mk('div', 'sl-meters');
    const shownChips = chipsNow - (spinning ? pay : 0);
    const finalWin = my?.fsEnded ? (my.fsTotalWin || 0) : pay;
    const shownWin = M.anim ? (M.anim.phase === 'win' ? (M.anim.shownWin || 0) : (M.anim.runningWin || 0)) : finalWin;
    const addLed = (lbl, val, cls, id) => {
      const d = mk('div', 'sl-led' + (cls ? ' ' + cls : ''));
      d.appendChild(mk('div', 'sl-led-lbl', lbl));
      const vv = mk('div', 'sl-led-val', val); if (id) vv.id = id;
      d.appendChild(vv); meters.appendChild(d);
    };
    addLed('CREDIT 餘額', fmt(shownChips));
    addLed('TOTAL BET 總注', fmt(activeBet));
    addLed((my?.fsEnded && !spinning) ? 'TOTAL WIN 總獎金' : 'WIN 得分', fmt(shownWin), shownWin > 0 ? 'win' : '', 'stWinLed');
    if (inFs) addLed('FREE SPINS', `${st.fs.left}/${st.fs.total}  (+${fmt(st.fs.win)})`, 'fs');
    cab.appendChild(meters);

    const con = mk('div', 'sl-console');
    const betsWrap = mk('div', 'sl-bets');
    for (const a of st.bets || []) {
      const b = mk('button', 'sl-bet-btn' + (activeBet === a ? ' active' : ''), a >= 1000 ? `${a / 1000}k` : String(a));
      b.type = 'button'; b.disabled = spinning || inFs || a > chipsNow;
      b.onclick = () => { if (spinning || inFs || a > chipsNow) return; S.stBet = a; D.buildTable(); };
      betsWrap.appendChild(b);
    }
    con.appendChild(betsWrap);

    const mid = mk('div', 'sl-mid-ctrls');
    const autoOn = inFs ? !!M.fsAuto : M.auto > 0;
    const ab = mk('button', 'sl-ctrl-btn' + (autoOn ? ' on' : ''), inFs ? (M.fsAuto ? `AUTO (${st.fs.left})` : 'AUTO') : (M.auto > 0 ? `AUTO (${M.auto})` : 'AUTO'));
    ab.type = 'button'; ab.disabled = !inFs && !M.auto && chipsNow < S.stBet;
    ab.onclick = () => {
      if (inFs) { M.fsAuto = !M.fsAuto; if (!M.fsAuto) { clearTimeout(M.autoTo); D.buildTable(); return; } if (!M.anim && !M.pending) stTriggerSpin(); else D.buildTable(); return; }
      if (M.auto > 0) { M.auto = 0; clearTimeout(M.autoTo); D.buildTable(); return; }
      M.auto = 25; if (!M.anim && !M.pending) { M.auto--; stTriggerSpin(); } else D.buildTable();
    };
    mid.appendChild(ab);
    const mb2 = mk('button', 'sl-ctrl-btn', 'MAX'); mb2.type = 'button'; mb2.disabled = spinning || inFs || !st?.bets?.length;
    mb2.onclick = () => { if (spinning || inFs) return; const fit = stFitBet(chipsNow, st.bets); if (fit != null) { S.stBet = fit; D.buildTable(); } };
    mid.appendChild(mb2);
    con.appendChild(mid);

    const broke = !inFs && chipsNow < S.stBet;
    const goLabel = M.anim ? 'SKIP' : inFs ? `FREE\n${st.fs.left}` : 'SPIN';
    const go = mk('button', 'st-spin-btn' + (M.anim ? ' stop' : inFs ? ' fs' : ''), goLabel);
    go.type = 'button'; go.style.whiteSpace = 'pre-line';
    go.disabled = M.pending || (!M.anim && broke);
    go.title = M.anim ? '跳過動畫（Space）' : '開始旋轉（Space）';
    go.onclick = () => stTriggerSpin('stspin');
    con.appendChild(go);
    cab.appendChild(con);
  }

  // 購買免費遊戲二次確認彈窗
  if (M.buyOpen && seat && !inFs) {
    const bm = mk('div', 'st-buy-modal');
    const card = mk('div', 'st-buy-card');
    card.appendChild(mk('h4', '', '⚡ 購買戰神免費遊戲'));
    card.appendChild(mk('p', '', `確定花費 ${fmt(buyCost)} 籌碼（目前總注 ${fmt(activeBet)} × ${buyMult}）\n直接強制開出 4 顆聖甲蟲進入 15 次免費遊戲？\n（免費期間靈魂之火倍數永久累積，最高 51,000×！）`));
    const acts = mk('div', 'st-buy-actions');
    const okBtn = mk('button', 'st-buy-btn', `確定購買（-${fmt(buyCost)}）`);
    okBtn.disabled = chipsNow < buyCost;
    okBtn.onclick = () => stTriggerSpin('stbuy');
    const noBtn = mk('button', 'ff-btn small', '取消');
    noBtn.onclick = () => { M.buyOpen = false; D.buildTable(); };
    acts.appendChild(okBtn); acts.appendChild(noBtn);
    card.appendChild(acts); bm.appendChild(card); cab.appendChild(bm);
  }

  // 內建即時換算賠率表
  if (M.payOpen && st?.pay) {
    const pm = mk('div', 'sl-pay-modal');
    const hd = mk('div', 'sl-pay-head'); hd.appendChild(mk('h4', '', `戰神賽特賠率表（目前總注 ${fmt(activeBet)}）`));
    const cb = mk('button', 'ff-btn small', '關閉'); cb.onclick = () => { M.payOpen = false; D.buildTable(); };
    hd.appendChild(cb); pm.appendChild(hd);
    const grid = mk('div', 'sl-pay-grid');
    for (const sym of ST_ORDER) {
      const card = mk('div', 'sl-pay-card' + (sym === 'pharaoh' ? ' hi' : ''));
      const ic = document.createElement('canvas'); ic.className = 'sl-pay-ico'; ic.width = 38; ic.height = 38;
      stDrawSym(ic.getContext('2d'), sym, 0, 19, 19, 36, 0);
      card.appendChild(ic);
      const info = mk('div', ''); info.appendChild(mk('div', 'sl-pay-nm', ST_NM[sym] || sym));
      const p = st.pay[sym] || [0, 0, 0];
      info.appendChild(mk('div', 'sl-pay-nums', `8-9：${fmt(Math.round(p[0] * activeBet))} ／ 10-11：${fmt(Math.round(p[1] * activeBet))} ／ 12+：${fmt(Math.round(p[2] * activeBet))}`));
      card.appendChild(info); grid.appendChild(card);
    }
    pm.appendChild(grid);
    pm.appendChild(mk('div', 'sl-pay-note',
      `🔥 靈魂之火（最高 ×500）：2×／3×／4×／5×／6×／8×／10×／12×／15×／20×／25×／50×／100×／250×／500×！\n` +
      `🪲 聖甲蟲 Scatter：任意 4／5／6 顆賠 3×／5×／100× 並送 15 次免費遊戲（倍數永久累積；再開 3+ 顆 +5 轉，上限 50 轉）。`));
    cab.appendChild(pm);
  }

  box.appendChild(cab);
  stDrawBoard();

  const btns = mk('div', 'table-btns');
  if (!playing) {
    if (seat) {
      const me = v.seats[v.me], b = mk('button', 'ff-btn', me.ready ? '取消準備' : '準備');
      b.onclick = () => S.net?.tbl?.({ a: 'ready', v: !me.ready }); btns.appendChild(b);
      const stBtn = mk('button', 'ff-btn small', '改為觀戰'); stBtn.onclick = () => S.net?.tbl?.({ a: 'stand' }); btns.appendChild(stBtn);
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
