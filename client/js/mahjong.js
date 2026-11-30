// 麻將桌畫面（t25）：大廳設定＋商業級明星三缺一 × 雀魂風對局 UI。
// 規則／狀態在伺服器（tools/mahjong_table.py、worker/src/mahjong_table.js）；
// 這裡負責繪製綠絨牌桌、中央電動羅盤、四家棄牌河、兩層牌牆、精緻牌面、
// 喊聲大字特效、Web Audio 合成麻將音效、同牌高亮、聽牌餘張／無役提醒與全螢幕浮層結算卡。

const WINDS = ['東', '南', '西', '北'];
const DIG = '零一二三四五六七八九';
const FALLBACK_NAMES = {
  m1: '1萬', m2: '2萬', m3: '3萬', m4: '4萬', m5: '5萬', m6: '6萬', m7: '7萬', m8: '8萬', m9: '9萬',
  p1: '1筒', p2: '2筒', p3: '3筒', p4: '4筒', p5: '5筒', p6: '6筒', p7: '7筒', p8: '8筒', p9: '9筒',
  s1: '1索', s2: '2索', s3: '3索', s4: '4索', s5: '5索', s6: '6索', s7: '7索', s8: '8索', s9: '9索',
  z1: '東', z2: '南', z3: '西', z4: '北', z5: '白', z6: '發', z7: '中',
  f1: '春', f2: '夏', f3: '秋', f4: '冬', f5: '梅', f6: '蘭', f7: '竹', f8: '菊',
};
const SEAT_COLS = ['#c45c3e', '#2f7a55', '#c49a3e', '#3a6a8a'];
const ACT_LABEL = { hu: '胡', pong: '碰', kong: '槓', chow: '吃', pass: '過' };
const CALLOUT_INFO = {
  chow: { text: '吃！', cls: 'chow' },
  pong: { text: '碰！', cls: 'pong' },
  kong: { text: '槓！', cls: 'kong' },
  riichi: { text: '立直！', cls: 'riichi' },
  listen: { text: '聽牌！', cls: 'listen' },
  flower: { text: '補花', cls: 'flower' },
  tsumo: { text: '自摸！', cls: 'win' },
  ron: { text: '胡牌！', cls: 'win' },
  draw_end: { text: '流局', cls: 'draw' },
};

let H = {
  tbl: () => {},
  rebuild: () => {},
  leave: () => {},
  rules: () => {},
  toast: () => {},
  logLines: () => [],
  getUI: () => ({}),
  getView: () => null,
  getChips: () => 0,
  getLook: () => null,
  sfxEnabled: () => true,
  setChips: null,
  paintLook: null,
};

let timerIv = 0;
let timeoutAt = 0;
let clockOff = 0;
let lastSeenEventSeq = -1;
let lastWarnSec = -1;
let lastMyTurnKey = '';
let autoActTimer = 0;
let activeCallout = null; // { text, cls, pos, until, shake }
let calloutTimer = 0;

export function mjBind(hooks) { Object.assign(H, hooks || {}); }

export function mjStopTimers() {
  if (timerIv) { clearInterval(timerIv); timerIv = 0; }
  if (autoActTimer) { clearTimeout(autoActTimer); autoActTimer = 0; }
  if (calloutTimer) { clearTimeout(calloutTimer); calloutTimer = 0; }
}

// ---------------------------------------------------------------------------
// Web Audio 純合成麻將音效引擎（零外部音檔，自動連動主遊戲音效開關）
// ---------------------------------------------------------------------------
let _ac = null;
function sfxCtx() {
  if (H.sfxEnabled && !H.sfxEnabled()) return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!_ac) {
    try { _ac = new AC(); } catch (_) { return null; }
  }
  if (_ac.state === 'suspended') {
    try { _ac.resume(); } catch (_) {}
  }
  return _ac;
}

function sfxTone(freq, dur, vol = 0.08, type = 'sine', delay = 0, endFreq = null) {
  const ac = sfxCtx();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq != null) osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function sfxNoiseBurst(dur, vol = 0.14, hpFreq = 900, delay = 0) {
  const ac = sfxCtx();
  if (!ac) return;
  const len = Math.max(64, Math.floor(ac.sampleRate * dur));
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const env = Math.pow(1 - i / len, 2.2);
    data[i] = (Math.random() * 2 - 1) * env;
  }
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filt = ac.createBiquadFilter();
  filt.type = 'bandpass';
  filt.frequency.value = hpFreq;
  filt.Q.value = 1.6;
  const gain = ac.createGain();
  gain.gain.value = vol;
  src.connect(filt);
  filt.connect(gain);
  gain.connect(ac.destination);
  src.start(ac.currentTime + delay);
}

const SFX = {
  select() { sfxTone(920, 0.045, 0.05, 'triangle', 0, 1180); },
  discard() {
    // 清脆麻將「啪」一聲：木質瞬態＋象牙敲擊共鳴
    sfxNoiseBurst(0.036, 0.22, 1600, 0);
    sfxTone(1250, 0.055, 0.09, 'triangle', 0, 320);
    sfxTone(520, 0.06, 0.07, 'sine', 0.005, 190);
  },
  turn() {
    sfxTone(660, 0.07, 0.06, 'sine', 0);
    sfxTone(880, 0.10, 0.06, 'sine', 0.075);
  },
  tick(sec) {
    sfxTone(sec <= 1 ? 1120 : 880, 0.07, 0.07, 'sine', 0);
  },
  call(kind) {
    if (kind === 'riichi') {
      sfxNoiseBurst(0.04, 0.2, 2200, 0);
      sfxTone(523, 0.09, 0.10, 'triangle', 0);
      sfxTone(784, 0.12, 0.10, 'triangle', 0.07);
      sfxTone(1046, 0.22, 0.11, 'sine', 0.15);
    } else if (kind === 'flower') {
      sfxTone(987, 0.08, 0.07, 'sine', 0);
      sfxTone(1318, 0.14, 0.07, 'sine', 0.08);
    } else {
      sfxNoiseBurst(0.035, 0.18, 1400, 0);
      sfxTone(440, 0.09, 0.10, 'triangle', 0, 660);
      sfxTone(660, 0.13, 0.09, 'triangle', 0.07, 740);
    }
  },
  win() {
    [523, 659, 784, 1046].forEach((f, idx) => {
      sfxTone(f, idx === 3 ? 0.42 : 0.14, 0.10, 'triangle', idx * 0.085);
    });
  },
  drawEnd() {
    sfxTone(440, 0.18, 0.07, 'sine', 0, 370);
    sfxTone(330, 0.25, 0.07, 'sine', 0.16, 294);
  },
};

// ---------------------------------------------------------------------------
// DOM 工具與牌面繪製（快取為 dataURL，支援重複牌且高解析度）
// ---------------------------------------------------------------------------
function el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}

function tileSuitClass(t) {
  if (!t || typeof t !== 'string') return 'honors';
  if (t[0] === 'm') return 'man';
  if (t[0] === 'p') return 'pin';
  if (t[0] === 's') return 'sou';
  if (t[0] === 'f') return 'flower';
  return 'honors';
}

function tileLabel(t, names) {
  const raw = (names && names[t]) || FALLBACK_NAMES[t] || t || '?';
  const m = /^([1-9])(.+)$/.exec(raw);
  return m ? DIG[+m[1]] + m[2] : raw;
}

const _tileUrlCache = new Map();

function drawPin(g, n, w, h) {
  const cx = w / 2, cy = h / 2;
  const rx = w * 0.25, ry = h * 0.27;
  const red = '#c83434', blue = '#244e96', green = '#1f7a3e';
  const drawDot = (x, y, r, col) => {
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = col; g.fill();
    g.beginPath(); g.arc(x, y, r * 0.62, 0, Math.PI * 2);
    g.strokeStyle = '#fbf7ec'; g.lineWidth = Math.max(1, r * 0.22); g.stroke();
    g.beginPath(); g.arc(x, y, r * 0.26, 0, Math.PI * 2);
    g.fillStyle = '#fbf7ec'; g.fill();
  };

  if (n === 1) {
    const r = Math.min(w, h) * 0.31;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = green; g.fill();
    g.beginPath(); g.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
    g.strokeStyle = '#fbf7ec'; g.lineWidth = Math.max(1.5, r * 0.14); g.stroke();
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      g.beginPath();
      g.arc(cx + Math.cos(a) * r * 0.52, cy + Math.sin(a) * r * 0.52, r * 0.18, 0, Math.PI * 2);
      g.fillStyle = red; g.fill();
    }
    g.beginPath(); g.arc(cx, cy, r * 0.32, 0, Math.PI * 2);
    g.fillStyle = red; g.fill();
    g.beginPath(); g.arc(cx, cy, r * 0.14, 0, Math.PI * 2);
    g.fillStyle = '#fbf7ec'; g.fill();
    return;
  }

  const layouts = {
    2: [[0, -0.75, green], [0, 0.75, blue]],
    3: [[-0.8, -0.82, blue], [0, 0, red], [0.8, 0.82, green]],
    4: [[-0.75, -0.75, blue], [0.75, -0.75, green], [-0.75, 0.75, green], [0.75, 0.75, blue]],
    5: [[-0.82, -0.82, blue], [0.82, -0.82, green], [0, 0, red], [-0.82, 0.82, green], [0.82, 0.82, blue]],
    6: [[-0.75, -0.92, green], [0.75, -0.92, green], [-0.75, 0.18, red], [0.75, 0.18, red], [-0.75, 0.92, red], [0.75, 0.92, red]],
    7: [[-0.85, -1.0, green], [0, -0.68, green], [0.85, -0.36, green], [-0.75, 0.35, red], [0.75, 0.35, red], [-0.75, 1.0, red], [0.75, 1.0, red]],
    8: [[-0.75, -1.02, blue], [0.75, -1.02, blue], [-0.75, -0.34, blue], [0.75, -0.34, blue], [-0.75, 0.34, blue], [0.75, 0.34, blue], [-0.75, 1.02, blue], [0.75, 1.02, blue]],
    9: [
      [-0.88, -0.95, blue], [0, -0.95, blue], [0.88, -0.95, blue],
      [-0.88, 0, red], [0, 0, red], [0.88, 0, red],
      [-0.88, 0.95, green], [0, 0.95, green], [0.88, 0.95, green],
    ],
  };
  const r = n <= 4 ? Math.min(w, h) * 0.165 : n <= 6 ? Math.min(w, h) * 0.145 : Math.min(w, h) * 0.125;
  for (const [dx, dy, col] of layouts[n] || []) {
    drawDot(cx + dx * rx, cy + dy * ry, r, col);
  }
}

function drawSou(g, n, w, h) {
  const cx = w / 2, cy = h / 2;
  const green = '#1f7a3e', red = '#c83434', blue = '#244e96';
  const drawBamboo = (x, y, bw, bh, col, tilt = 0) => {
    g.save();
    g.translate(x, y);
    if (tilt) g.rotate(tilt);
    g.fillStyle = col;
    g.fillRect(-bw / 2, -bh / 2, bw, bh);
    g.fillStyle = '#fbf7ec';
    g.fillRect(-bw * 0.25, -bh * 0.36, bw * 0.5, bh * 0.24);
    g.fillRect(-bw * 0.25, bh * 0.12, bw * 0.5, bh * 0.24);
    g.fillStyle = col;
    g.fillRect(-bw * 0.65, -bh / 2, bw * 1.3, Math.max(1.5, bh * 0.12));
    g.fillRect(-bw * 0.65, -bh * 0.06, bw * 1.3, Math.max(1.5, bh * 0.12));
    g.fillRect(-bw * 0.65, bh / 2 - Math.max(1.5, bh * 0.12), bw * 1.3, Math.max(1.5, bh * 0.12));
    g.restore();
  };

  if (n === 1) {
    const sc = Math.min(w, h) / 48;
    g.save();
    g.translate(cx, cy);
    g.scale(sc, sc);
    g.fillStyle = green;
    g.fillRect(-10, 6, 6, 10);
    g.fillRect(-4, 8, 8, 10);
    g.fillRect(4, 6, 6, 10);
    g.beginPath(); g.ellipse(0, 2, 10, 9, 0, 0, Math.PI * 2);
    g.fillStyle = green; g.fill();
    g.beginPath(); g.ellipse(0, 4, 5, 5, 0, 0, Math.PI * 2);
    g.fillStyle = red; g.fill();
    g.beginPath(); g.arc(0, -10, 6, 0, Math.PI * 2);
    g.fillStyle = green; g.fill();
    g.fillStyle = red;
    g.fillRect(-3, -18, 6, 4);
    g.fillStyle = '#d49a2a';
    g.beginPath(); g.moveTo(5, -11); g.lineTo(11, -9); g.lineTo(5, -7); g.closePath(); g.fill();
    g.fillStyle = '#fff';
    g.fillRect(1, -12, 2.5, 2.5);
    g.fillStyle = '#111';
    g.fillRect(2, -11.5, 1.4, 1.4);
    g.restore();
    return;
  }

  const bw = Math.max(3, w * 0.14);
  const bh2 = h * 0.33;
  const bh3 = h * 0.24;
  const xL = w * 0.27, xC = w * 0.5, xR = w * 0.73;
  const yT = h * 0.27, yB = h * 0.73;
  const y1 = h * 0.21, y2 = h * 0.5, y3 = h * 0.79;

  if (n === 2) {
    drawBamboo(xC, yT, bw, bh2, blue);
    drawBamboo(xC, yB, bw, bh2, green);
  } else if (n === 3) {
    drawBamboo(xC, yT, bw, bh2, blue);
    drawBamboo(xL, yB, bw, bh2, green);
    drawBamboo(xR, yB, bw, bh2, green);
  } else if (n === 4) {
    drawBamboo(xL, yT, bw, bh2, blue);
    drawBamboo(xR, yT, bw, bh2, green);
    drawBamboo(xL, yB, bw, bh2, green);
    drawBamboo(xR, yB, bw, bh2, blue);
  } else if (n === 5) {
    drawBamboo(xL, yT, bw, bh2, green);
    drawBamboo(xR, yT, bw, bh2, blue);
    drawBamboo(xC, cy, bw, bh2, red);
    drawBamboo(xL, yB, bw, bh2, blue);
    drawBamboo(xR, yB, bw, bh2, green);
  } else if (n === 6) {
    for (const x of [xL, xC, xR]) {
      drawBamboo(x, yT, bw * 0.9, bh2, green);
      drawBamboo(x, yB, bw * 0.9, bh2, blue);
    }
  } else if (n === 7) {
    drawBamboo(xC, y1, bw * 0.9, bh3, red);
    for (const x of [xL, xC, xR]) {
      drawBamboo(x, y2, bw * 0.9, bh3, green);
      drawBamboo(x, y3, bw * 0.9, bh3, blue);
    }
  } else if (n === 8) {
    drawBamboo(xL, yT, bw * 0.85, bh2, green);
    drawBamboo(xR, yT, bw * 0.85, bh2, green);
    drawBamboo(w * 0.41, yT + h * 0.03, bw * 0.75, bh2 * 0.9, green, -0.42);
    drawBamboo(w * 0.59, yT + h * 0.03, bw * 0.75, bh2 * 0.9, green, 0.42);
    drawBamboo(xL, yB, bw * 0.85, bh2, blue);
    drawBamboo(xR, yB, bw * 0.85, bh2, blue);
    drawBamboo(w * 0.41, yB - h * 0.03, bw * 0.75, bh2 * 0.9, blue, 0.42);
    drawBamboo(w * 0.59, yB - h * 0.03, bw * 0.75, bh2 * 0.9, blue, -0.42);
  } else if (n === 9) {
    for (const [y, col] of [[y1, red], [y2, green], [y3, blue]]) {
      drawBamboo(xL, y, bw * 0.85, bh3, col);
      drawBamboo(xC, y, bw * 0.85, bh3, col === green ? red : col);
      drawBamboo(xR, y, bw * 0.85, bh3, col);
    }
  }
}

function tileFaceUrl(tile, w, h) {
  const key = `${tile}|${w}x${h}`;
  let url = _tileUrlCache.get(key);
  if (url) return url;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  // 象牙白微光澤漸層＋上緣高光
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#fffefb');
  grad.addColorStop(0.18, '#fbf7eb');
  grad.addColorStop(0.86, '#f2e8d0');
  grad.addColorStop(1, '#dfd1b0');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#9c8a66';
  g.lineWidth = Math.max(1.5, w * 0.03);
  g.strokeRect(1, 1, w - 2, h - 2);
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.fillRect(2, 2, w - 4, Math.max(2, h * 0.05));

  if (tile && typeof tile === 'string') {
    const suit = tile[0], n = +tile.slice(1);
    const cx = w / 2, cy = h / 2;
    if (suit === 'p') {
      drawPin(g, n, w, h);
    } else if (suit === 's') {
      drawSou(g, n, w, h);
    } else if (suit === 'm') {
      g.fillStyle = '#1c1c22';
      g.font = `900 ${Math.floor(h * 0.34)}px "Noto Serif TC", "Noto Sans TC", serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(DIG[n] || String(n), cx, h * 0.30);
      g.fillStyle = '#c83030';
      g.font = `900 ${Math.floor(h * 0.40)}px "Noto Serif TC", "Noto Sans TC", serif`;
      g.fillText('萬', cx, h * 0.69);
    } else if (suit === 'z') {
      const map = {
        1: ['東', '#1a1a22'], 2: ['南', '#1a1a22'], 3: ['西', '#1a1a22'], 4: ['北', '#1a1a22'],
        5: ['白', '#244e96'], 6: ['發', '#1f7a3e'], 7: ['中', '#c83030'],
      };
      const [ch, col] = map[n] || ['?', '#222'];
      if (n === 5) {
        g.strokeStyle = '#244e96';
        g.lineWidth = Math.max(2, w * 0.055);
        g.strokeRect(w * 0.20, h * 0.16, w * 0.60, h * 0.68);
        g.strokeStyle = '#7ea0d8';
        g.lineWidth = Math.max(1, w * 0.025);
        g.strokeRect(w * 0.28, h * 0.23, w * 0.44, h * 0.54);
      } else {
        g.fillStyle = col;
        g.font = `900 ${Math.floor(h * 0.54)}px "Noto Serif TC", "Noto Sans TC", serif`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(ch, cx, cy + 1);
      }
    } else if (suit === 'f') {
      const map = {
        1: ['春', '#c83030', '1'], 2: ['夏', '#c83030', '2'], 3: ['秋', '#c83030', '3'], 4: ['冬', '#c83030', '4'],
        5: ['梅', '#244e96', '1'], 6: ['蘭', '#244e96', '2'], 7: ['竹', '#1f7a3e', '3'], 8: ['菊', '#b87a18', '4'],
      };
      const [ch, col, num] = map[n] || ['花', '#966', ''];
      g.strokeStyle = '#d4b878';
      g.lineWidth = 1.5;
      g.strokeRect(w * 0.10, h * 0.08, w * 0.80, h * 0.84);
      g.fillStyle = col;
      g.font = `bold ${Math.floor(h * 0.20)}px sans-serif`;
      g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillText(num, w * 0.15, h * 0.11);
      g.font = `900 ${Math.floor(h * 0.44)}px "Noto Serif TC", "Noto Sans TC", serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(ch, cx, cy + h * 0.05);
    }
  }
  url = cv.toDataURL('image/png');
  _tileUrlCache.set(key, url);
  return url;
}

/** 同牌高亮（滑鼠懸停或選牌時，同步點亮場上所有同張明牌，零重建） */
function highlightSameTile(root, tile) {
  if (!root) return;
  for (const n of root.querySelectorAll('.mj-tile.same-hl')) n.classList.remove('same-hl');
  if (!tile) return;
  for (const n of root.querySelectorAll(`.mj-tile[data-tile="${tile}"]`)) {
    n.classList.add('same-hl');
  }
}

function tileEl(t, names, opts = {}) {
  const e = el('div', 'mj-tile ' + tileSuitClass(t)
    + (opts.sel ? ' sel' : '')
    + (opts.last ? ' last' : '')
    + (opts.back ? ' back' : '')
    + (opts.small ? ' small' : '')
    + (opts.mini ? ' mini' : '')
    + (opts.click ? ' click' : '')
    + (opts.drawn ? ' drawn' : '')
    + (opts.dim ? ' dim' : '')
    + (opts.lit ? ' lit' : '')
    + (opts.win ? ' win' : '')
    + (opts.dora ? ' dora-glow' : '')
    + (opts.sideways ? ' sideways' : ''));
  e.title = opts.title || (opts.back ? '' : tileLabel(t, names));
  if (!opts.back && t) {
    e.dataset.tile = t;
    const small = !!(opts.small || opts.mini);
    const w = small ? 48 : 72, h = small ? 64 : 96;
    const img = document.createElement('img');
    img.className = 'mj-face';
    img.alt = tileLabel(t, names);
    img.draggable = false;
    img.src = tileFaceUrl(t, w, h);
    e.appendChild(img);
    e.classList.add('face');
    if (opts.dora) e.appendChild(el('span', 'mj-dora-dot'));
    if (opts.last) e.appendChild(el('span', 'mj-last-arrow', '▼'));
  }
  if (opts.onclick) e.onclick = opts.onclick;
  if (opts.onhover) {
    e.onmouseenter = () => opts.onhover(t);
    e.onmouseleave = () => opts.onhover(null);
  }
  return e;
}

function avatarLetter(look, name) {
  const r = (look && look.race) || '';
  const map = [['human', '人'], ['dwarf', '矮'], ['giant', '巨'], ['cat', '貓'], ['elf', '精']];
  for (const [k, v] of map) if (r.startsWith(k)) return v;
  const n = (name || '?').replace(/^電腦・/, '');
  return n[0] || '?';
}

function paintAvatar(host, look, name, you) {
  host.textContent = '';
  if (typeof H.paintLook === 'function') {
    try {
      H.paintLook(host, look, { you: !!you, name });
      if (host.childNodes.length) return;
    } catch (_) { /* 退回字母 */ }
  }
  host.textContent = avatarLetter(look, name);
}

function seatWind(i, dealer, winds) {
  const W = winds && winds.length === 4 ? winds : WINDS;
  return W[((i - (dealer || 0)) % 4 + 4) % 4];
}

function relMap(me) {
  const m = me >= 0 ? me : 0;
  return { bottom: m, right: (m + 1) % 4, top: (m + 2) % 4, left: (m + 3) % 4 };
}

function posOfSeat(abs, map) {
  if (abs === map.bottom) return 'bottom';
  if (abs === map.right) return 'right';
  if (abs === map.top) return 'top';
  if (abs === map.left) return 'left';
  return 'center';
}

function fmtChips(n) {
  return Math.floor(Number(n) || 0).toLocaleString('en-US');
}

/** 計算全場明牌中某張牌已出現幾張（推算剩餘可胡張數） */
function countVisibleTiles(mj, myHand) {
  const cnt = {};
  const add = t => { if (t) cnt[t] = (cnt[t] || 0) + 1; };
  for (const t of myHand || []) add(t);
  for (const s of mj.seats || []) {
    for (const t of s.discards || []) add(t);
    for (const m of s.melds || []) {
      for (const t of m.tiles || []) add(t);
    }
  }
  for (const t of mj.dora_indicators || []) add(t);
  return cnt;
}

/** 副露繪製：支援依來源座位橫放被鳴的那張牌 */
function renderMelds(box, melds, names, small, seatIdx, doraSet) {
  if (!melds || !melds.length) return;
  const wrap = el('div', 'mj-melds');
  for (const m of melds) {
    const g = el('div', 'mj-meld' + (m.type === 'ankong' ? ' ankong' : ''));
    const tiles = [...(m.tiles || [])];
    // 算出哪一張要橫放：上家=左(0)、對家=中(1)、下家=右(最後)
    let sideIdx = -1;
    if (m.type !== 'ankong' && m.from != null && seatIdx != null) {
      const diff = ((m.from - seatIdx) % 4 + 4) % 4; // 3=上家, 2=對家, 1=下家
      if (m.type === 'chow') {
        // 吃牌一律來自上家，把被吃的那張移到最左並橫放
        const ci = m.called ? tiles.indexOf(m.called) : 0;
        if (ci > 0) {
          const [ct] = tiles.splice(ci, 1);
          tiles.unshift(ct);
        }
        sideIdx = 0;
      } else {
        if (diff === 3) sideIdx = 0;
        else if (diff === 2) sideIdx = 1;
        else if (diff === 1) sideIdx = tiles.length - 1;
      }
    }
    tiles.forEach((t, idx) => {
      const hidden = m.type === 'ankong' && (idx === 0 || idx === tiles.length - 1);
      g.appendChild(tileEl(t, names, {
        small: !!small,
        mini: !!small,
        back: hidden,
        sideways: !hidden && idx === sideIdx,
        dora: !hidden && doraSet?.has(t),
      }));
    });
    wrap.appendChild(g);
  }
  box.appendChild(wrap);
}

/** 棄牌河：6 張一排緊貼羅盤四邊，支援立直宣言牌橫放與最新捨牌跳動箭頭 */
function renderRiver(pos, abs, ms, mj, names, doraSet) {
  const river = el('div', `mj-river mj-river-${pos}`);
  const discards = ms.discards || [];
  const riichiIdx = typeof ms.riichi_discard_idx === 'number' ? ms.riichi_discard_idx : -1;
  const isLastSeat = mj.last_discard_seat === abs;
  discards.forEach((t, i) => {
    const isLast = isLastSeat && mj.last_discard && i === discards.length - 1 && t === mj.last_discard;
    river.appendChild(tileEl(t, names, {
      small: true,
      last: isLast,
      sideways: i === riichiIdx,
      dora: doraSet?.has(t),
    }));
  });
  return river;
}

/** 動態兩層牌牆（保留抓牌缺口，立體呈現牌山消耗） */
function renderWallEdge(side, stacks, maxStacks = 16) {
  const wrap = el('div', `mj-wall mj-wall-${side}`);
  const filled = Math.max(0, Math.min(maxStacks, stacks));
  const empty = maxStacks - filled;
  for (let i = 0; i < maxStacks; i++) {
    const isGone = i < empty;
    wrap.appendChild(el('div', 'mj-stack' + (isGone ? ' gone' : '')));
  }
  return wrap;
}

// ---------------------------------------------------------------------------
// 處理伺服器事件 → 喊聲特效＋音效＋快捷自動操作
// ---------------------------------------------------------------------------
function processEventsAndAuto(v, mj, map, ui) {
  const ev = mj.last_event;
  if (ev && typeof ev.seq === 'number' && ev.seq !== lastSeenEventSeq) {
    const isInit = lastSeenEventSeq === -1;
    lastSeenEventSeq = ev.seq;
    if (!isInit) {
      if (ev.kind === 'discard') {
        SFX.discard();
      } else if (CALLOUT_INFO[ev.kind]) {
        const info = CALLOUT_INFO[ev.kind];
        const pos = ev.kind === 'draw_end' ? 'center' : posOfSeat(ev.seat, map);
        activeCallout = {
          text: info.text,
          cls: info.cls,
          pos,
          until: Date.now() + (ev.kind === 'tsumo' || ev.kind === 'ron' ? 1350 : 950),
          shake: ev.kind === 'tsumo' || ev.kind === 'ron' || ev.kind === 'riichi',
        };
        if (ev.kind === 'tsumo' || ev.kind === 'ron') SFX.win();
        else if (ev.kind === 'draw_end') SFX.drawEnd();
        else SFX.call(ev.kind);

        if (calloutTimer) clearTimeout(calloutTimer);
        calloutTimer = setTimeout(() => {
          activeCallout = null;
          const node = document.getElementById('mjCallout');
          if (node) node.remove();
        }, activeCallout.until - Date.now() + 20);
      }
    }
  }

  // 輪到自己打牌提示音
  if (v.role === 'seat' && mj.phase === 'discard' && mj.turn === v.me) {
    const key = `${mj.wall_left}|${mj.turn}|${(mj.seats?.[v.me]?.discards || []).length}`;
    if (key !== lastMyTurnKey) {
      lastMyTurnKey = key;
      SFX.turn();
    }
  }

  // 快捷開關（自動過／自動摸切）
  if (autoActTimer) { clearTimeout(autoActTimer); autoActTimer = 0; }
  if (v.role !== 'seat') return;
  const me = v.me;
  const opts = mj.options || [];
  if (mj.phase === 'claim' && opts.length > 0 && ui.autoPass) {
    const hasHu = opts.some(o => o.action === 'hu');
    if (!hasHu) {
      autoActTimer = setTimeout(() => {
        const cur = H.getView?.();
        if (cur?.mj?.phase === 'claim' && cur.mj.options?.length && !cur.mj.options.some(o => o.action === 'hu')) {
          H.tbl({ a: 'mjclaim', act: 'pass' });
        }
      }, 260);
    }
  } else if (mj.phase === 'discard' && mj.turn === me && ui.autoTsumogiri) {
    if (mj.can_tsumo) {
      // 能自摸時自動停下並關閉自動摸切，絕不錯過胡牌
      ui.autoTsumogiri = false;
    } else {
      const drawn = mj.seats?.[me]?.drawn;
      if (drawn) {
        autoActTimer = setTimeout(() => {
          const cur = H.getView?.();
          const g = cur?.mj;
          if (g?.phase === 'discard' && g.turn === cur.me && !g.can_tsumo && g.seats?.[cur.me]?.drawn) {
            H.tbl({ a: 'mjdisc', tile: g.seats[cur.me].drawn, riichi: false, listen: false });
          }
        }, 320);
      }
    }
  }
}

function startTimer(v, mj) {
  mjStopTimers();
  if (v.sn) clockOff = v.sn - Date.now();
  else if (mj.sn) clockOff = mj.sn - Date.now();
  timerIv = setInterval(() => {
    const cur = H.getView?.() || null;
    if (!cur || cur.game !== 'mahjong' || cur.phase !== 'playing') { mjStopTimers(); return; }
    const g = cur.mj || {};
    const now = Date.now() + clockOff;

    // 宣告讀秒 UI（只於吃／碰／槓／胡／過顯示）
    const claimDl = g.phase === 'claim' ? (g.claim_deadline || 0) : 0;
    const node = document.getElementById('mjTimer');
    const barFill = document.getElementById('mjClaimFill');
    if (claimDl && node) {
      const left = Math.max(0, (claimDl - now) / 1000);
      const sec = Math.ceil(left);
      node.textContent = left > 0 ? `${sec} 秒` : '時間到';
      node.classList.toggle('urgent', left <= 3);
      if (barFill) barFill.style.width = `${Math.max(0, Math.min(100, (left / 9) * 100))}%`;
      if (cur.role === 'seat' && (g.options || []).length > 0 && sec >= 1 && sec <= 3 && sec !== lastWarnSec) {
        lastWarnSec = sec;
        SFX.tick(sec);
      }
    } else if (node) {
      node.textContent = '';
      node.classList.remove('urgent');
      lastWarnSec = -1;
    }

    // 結算下一局倒數
    const settleBtn = document.getElementById('mjNextBtn');
    if (g.phase === 'settle' && g.settle_deadline && settleBtn && !settleBtn.disabled) {
      const sleft = Math.max(0, Math.ceil((g.settle_deadline - now) / 1000));
      settleBtn.textContent = sleft > 0 ? `下一局（${sleft} 秒）` : '進入下一局…';
    }

    if (cur.role !== 'seat') return;
    const seats = g.seats || [];
    const botTurn = g.phase === 'discard' && !!seats[g.turn]?.bot;
    const settleDue = g.phase === 'settle' && g.settle_deadline && g.settle_deadline <= now;
    const voteDue = g.vote && g.vote.deadline && g.vote.deadline <= now;
    const needPoll = !!g.poll || g.phase === 'claim' || g.phase === 'draw' || botTurn || settleDue || voteDue;
    const claimDue = claimDl && claimDl <= now;
    if ((needPoll || claimDue) && Date.now() - timeoutAt > 280) {
      timeoutAt = Date.now();
      H.tbl({ a: 'timeout' });
    }
  }, 250);
}

function syncMyChips(v, mj) {
  if (!H.setChips || v.role !== 'seat' || !(v.me >= 0)) return;
  const seat = (mj.seats && mj.seats[v.me]) || v.seats?.[v.me];
  if (seat && typeof seat.chips === 'number') H.setChips(seat.chips);
}

function appendLog(box, v) {
  const log = el('div', 'table-log');
  for (const l of H.logLines(v)) log.appendChild(el('div', l.startsWith?.('你獲得') ? 'table-xp' : null, l));
  box.appendChild(log);
}

// ---------------------------------------------------------------------------
// 大廳畫面
// ---------------------------------------------------------------------------
function buildLobby(box, v, mj) {
  lastSeenEventSeq = -1;
  activeCallout = null;
  const seat = v.role === 'seat';
  const host = seat && v.me === (mj.host ?? 0);
  const modeName = mj.mode === 'jp13' ? '13張日麻' : '16張台麻';
  box.appendChild(el('div', 'table-status', host
    ? '你是桌長：設定規則後按「開始」（空位由島上 NPC 電腦補滿）'
    : seat ? `等待桌長開始（${modeName}　底 ${mj.base ?? 500}／一台 ${mj.unit ?? 100}）`
      : '觀戰中 · 大廳'));

  const row = el('div', 'mj-lobby-seats');
  for (let i = 0; i < 4; i++) {
    const s = v.seats[i];
    const card = el('div', 'mj-lobby-seat' + (s?.you ? ' you' : '') + (!s ? ' empty' : ''));
    if (!s) {
      card.appendChild(el('div', 'mj-av mj-av-empty', 'NPC'));
      card.appendChild(el('div', 'mj-name', '空位（開局補電腦）'));
    } else {
      const av = el('div', 'mj-av');
      av.style.background = SEAT_COLS[i % 4];
      paintAvatar(av, s.look, s.name, !!s.you);
      card.appendChild(av);
      card.appendChild(el('div', 'mj-name', s.name + (s.you ? '（你）' : '') + (s.bot ? '（電腦）' : '') + (i === (mj.host ?? 0) ? ' · 桌長' : '')));
      if (s.chips != null) card.appendChild(el('div', 'mj-chips', `💰 ${fmtChips(s.chips)}`));
    }
    row.appendChild(card);
  }
  box.appendChild(row);

  if (host) {
    const form = el('div', 'mj-lobby-form');
    form.appendChild(el('div', 'table-label', '開桌設定'));
    const modes = el('div', 'mj-radios');
    for (const [val, lab] of [['tw16', '16張台麻（144張含花）'], ['jp13', '13張日麻（136張立直）']]) {
      const labEl = el('label', 'mj-radio');
      const inp = document.createElement('input');
      inp.type = 'radio'; inp.name = 'mjmode'; inp.value = val;
      inp.checked = (mj.mode || 'tw16') === val;
      inp.onchange = () => {
        const base = +(form.querySelector('[data-k=base]')?.value) || mj.base || 500;
        const unit = +(form.querySelector('[data-k=unit]')?.value) || mj.unit || 100;
        H.tbl({ a: 'mjopt', mode: val, base, unit });
      };
      labEl.appendChild(inp);
      labEl.appendChild(document.createTextNode(' ' + lab));
      modes.appendChild(labEl);
    }
    form.appendChild(modes);
    const nums = el('div', 'mj-nums');
    for (const [k, lab, def] of [['base', '底', mj.base ?? 500], ['unit', '一台', mj.unit ?? 100]]) {
      const wrap = el('label', 'mj-num');
      wrap.appendChild(document.createTextNode(lab + ' '));
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '1'; inp.max = '100000'; inp.step = '50'; inp.value = def; inp.dataset.k = k;
      inp.onchange = () => {
        const base = Math.max(1, +(form.querySelector('[data-k=base]')?.value) || 500);
        const unit = Math.max(1, +(form.querySelector('[data-k=unit]')?.value) || 100);
        const mode = form.querySelector('input[name=mjmode]:checked')?.value || mj.mode || 'tw16';
        H.tbl({ a: 'mjopt', mode, base, unit });
      };
      wrap.appendChild(inp);
      nums.appendChild(wrap);
    }
    form.appendChild(nums);
    const start = el('button', 'ff-btn mj-start-btn', '開始牌局（缺人由電腦補）');
    start.onclick = () => H.tbl({ a: 'mjstart' });
    form.appendChild(start);
    box.appendChild(form);
  } else {
    box.appendChild(el('div', 'table-tag', `${modeName}　底 ${mj.base ?? 500}　一台 ${mj.unit ?? 100}`));
  }

  const btns = el('div', 'table-btns');
  if (seat) {
    const sb = el('button', 'ff-btn small', '改為觀戰');
    sb.onclick = () => H.tbl({ a: 'stand' });
    btns.appendChild(sb);
  } else if ((v.seats?.length || 0) < (v.max || 4)) {
    const b = el('button', 'ff-btn', '入座');
    b.onclick = () => H.tbl({ a: 'sit', chips: H.getChips?.(), look: H.getLook?.() });
    btns.appendChild(b);
  }
  const lv = el('button', 'ff-btn small', '離開');
  lv.onclick = () => H.leave();
  btns.appendChild(lv);
  box.appendChild(btns);

  if (v.result?.text) {
    const res = el('div', 'mj-lobby-result');
    res.appendChild(el('div', 'table-result', v.result.text));
    if (Array.isArray(v.result.players)) {
      const list = el('div', 'mj-pay');
      for (const p of v.result.players) {
        list.appendChild(el('span', 'mj-fan', `${p.name}：${fmtChips(p.chips)}`));
      }
      res.appendChild(list);
    }
    box.appendChild(res);
  }
  if (v.specs) box.appendChild(el('div', 'table-tag', `${v.specs} 人觀戰中`));
  appendLog(box, v);
}

// ---------------------------------------------------------------------------
// 桌外框對家／左家／右家大頭像席位（純角色＋牌背＋副露，不塞棄牌河）
// ---------------------------------------------------------------------------
function buildOppSeat(pos, abs, v, mj, names, doraSet) {
  const ms = mj.seats?.[abs] || {};
  const vs = v.seats?.[abs] || {};
  const name = ms.name || vs.name || `座位${abs + 1}`;
  const look = ms.look || vs.look;
  const chips = ms.chips ?? vs.chips ?? 0;
  const turn = mj.turn === abs && mj.phase !== 'settle' && mj.phase !== 'over';
  const card = el('div', `mj-opp-seat mj-opp-${pos}` + (turn ? ' turn' : ''));

  const avWrap = el('div', 'mj-av-wrap');
  const av = el('div', 'mj-av mj-av-lg');
  av.style.background = SEAT_COLS[abs % 4];
  paintAvatar(av, look, name, false);
  avWrap.appendChild(av);
  if (mj.dealer === abs) avWrap.appendChild(el('span', 'mj-dealer-pin', '莊'));
  card.appendChild(avWrap);

  const body = el('div', 'mj-opp-body');
  const line = el('div', 'mj-line');
  line.appendChild(el('span', 'mj-wind', seatWind(abs, mj.dealer, mj.winds)));
  line.appendChild(el('span', 'mj-name', name));
  if (ms.riichi) line.appendChild(el('span', 'mj-badge riichi', '立直'));
  if (ms.listen) line.appendChild(el('span', 'mj-badge', '聽'));
  body.appendChild(line);
  body.appendChild(el('div', 'mj-chips', `💰 ${fmtChips(chips)} · ${ms.hand_count ?? vs.n ?? 0} 張`));

  // 立體手牌牌背
  const hc = Math.min(16, ms.hand_count ?? vs.n ?? 0);
  if (hc > 0) {
    const backs = el('div', 'mj-opp-backs');
    for (let k = 0; k < hc; k++) backs.appendChild(el('div', 'mj-mini-back'));
    body.appendChild(backs);
  }

  // 副露與花牌
  if (ms.melds?.length || ms.flowers?.length) {
    const pub = el('div', 'mj-opp-pub');
    renderMelds(pub, ms.melds, names, true, abs, doraSet);
    if (ms.flowers?.length) {
      const fl = el('div', 'mj-flowers');
      for (const t of ms.flowers) fl.appendChild(tileEl(t, names, { mini: true }));
      pub.appendChild(fl);
    }
    body.appendChild(pub);
  }
  card.appendChild(body);
  return card;
}

// ---------------------------------------------------------------------------
// 全螢幕浮層大結算卡（左側胡牌者大頭像＋右側牌型、台型、裡寶與籌碼結算）
// ---------------------------------------------------------------------------
function buildSettleOverlay(stage, hr, v, mj, names, doraSet) {
  if (!hr) return;
  const overlay = el('div', 'mj-settle-overlay');
  const card = el('div', 'mj-settle-card');

  const isDraw = hr.type === 'draw';
  const wIdx = hr.winner;
  const wSeat = wIdx != null ? mj.seats?.[wIdx] : null;
  const wName = wSeat?.name || (wIdx != null ? `座位${wIdx + 1}` : '');
  const lName = hr.loser != null ? (mj.seats?.[hr.loser]?.name || `座位${hr.loser + 1}`) : '';

  // 左欄：胡牌者大頭像與印章
  const left = el('div', 'mj-settle-left');
  if (isDraw) {
    left.appendChild(el('div', 'mj-settle-stamp draw', '流局'));
    const ten = (hr.tenpai || []).map(i => mj.seats?.[i]?.name || `座位${i + 1}`).join('、') || '無人聽牌';
    left.appendChild(el('div', 'mj-settle-who', `聽牌：${ten}`));
  } else {
    left.appendChild(el('div', 'mj-settle-stamp win', hr.tsumo ? '自摸' : '榮和'));
    const avWrap = el('div', 'mj-settle-av-wrap');
    const av = el('div', 'mj-av mj-av-xl');
    av.style.background = SEAT_COLS[(wIdx ?? 0) % 4];
    paintAvatar(av, wSeat?.look || v.seats?.[wIdx]?.look, wName, v.role === 'seat' && v.me === wIdx);
    avWrap.appendChild(av);
    left.appendChild(avWrap);
    left.appendChild(el('div', 'mj-settle-who', wName));
    if (!hr.tsumo && lName) left.appendChild(el('div', 'mj-settle-sub', `放槍：${lName}`));
  }
  card.appendChild(left);

  // 右欄：牌型、台型清單、總台數、寶牌／裡寶牌、籌碼收付
  const right = el('div', 'mj-settle-right');
  if (!isDraw) {
    const headRow = el('div', 'mj-settle-score-head');
    if (hr.tai != null) headRow.appendChild(el('span', 'mj-settle-big-tai', `${hr.tai} 台`));
    if (mj.mode === 'jp13') {
      const subBits = [];
      if (hr.han != null) subBits.push(`${hr.han} 番`);
      if (hr.fu != null) subBits.push(`${hr.fu} 符`);
      if (subBits.length) headRow.appendChild(el('span', 'mj-settle-meta', subBits.join(' · ')));
    }
    right.appendChild(headRow);

    // 完整胡牌手牌＋副露＋花牌
    if (hr.win_hand?.length || hr.win_melds?.length) {
      const hRow = el('div', 'mj-win-hand');
      let markedWin = false;
      for (const t of hr.win_hand || []) {
        const isWin = !markedWin && hr.win_tile && t === hr.win_tile;
        if (isWin) markedWin = true;
        hRow.appendChild(tileEl(t, names, { small: true, win: isWin, dora: doraSet?.has(t) }));
      }
      if (hr.win_melds?.length) {
        hRow.appendChild(el('span', 'mj-hand-sep'));
        renderMelds(hRow, hr.win_melds, names, true, wIdx, doraSet);
      }
      if (hr.win_flowers?.length) {
        hRow.appendChild(el('span', 'mj-hand-sep'));
        for (const f of hr.win_flowers) hRow.appendChild(tileEl(f, names, { small: true }));
      }
      right.appendChild(hRow);
    }

    // 台型／役種明細
    const fans = hr.fans || hr.yaku || [];
    if (fans.length) {
      const fl = el('div', 'mj-fans');
      for (const f of fans) {
        const lab = Array.isArray(f)
          ? `${f[0]}${f[1] != null && f[1] !== true ? ` +${f[1]}` : ''}`
          : String(f);
        fl.appendChild(el('span', 'mj-fan', lab));
      }
      right.appendChild(fl);
    }

    // 日麻寶牌／裡寶牌指示
    if (mj.mode === 'jp13' && (hr.dora_indicators?.length || hr.ura_indicators?.length)) {
      const dr = el('div', 'mj-result-dora');
      if (hr.dora_indicators?.length) {
        dr.appendChild(el('span', 'table-tag', '寶牌'));
        for (const t of hr.dora_indicators) dr.appendChild(tileEl(t, names, { mini: true }));
      }
      if (hr.ura_indicators?.length) {
        dr.appendChild(el('span', 'table-tag', '裡寶'));
        for (const t of hr.ura_indicators) dr.appendChild(tileEl(t, names, { mini: true }));
      }
      right.appendChild(dr);
    }
  } else {
    right.appendChild(el('div', 'mj-result-title', '牌牆摸完流局'));
  }

  // 四家籌碼收付
  if (hr.pay) {
    const pay = el('div', 'mj-pay-grid');
    for (let k = 0; k < 4; k++) {
      const d = hr.pay[k] ?? hr.pay[String(k)] ?? 0;
      const nm = mj.seats?.[k]?.name || `座位${k + 1}`;
      const chipsNow = hr.chips ? (hr.chips[k] ?? hr.chips[String(k)]) : mj.seats?.[k]?.chips;
      const cls = d > 0 ? 'mj-win' : d < 0 ? 'mj-lose' : 'mj-even';
      const deltaTxt = d > 0 ? `+${fmtChips(d)}` : d < 0 ? `-${fmtChips(-d)}` : '±0';
      const rowEl = el('div', 'mj-pay-row');
      rowEl.appendChild(el('span', 'mj-pay-name', nm));
      rowEl.appendChild(el('span', cls, deltaTxt));
      if (chipsNow != null) rowEl.appendChild(el('span', 'mj-pay-bal', `💰 ${fmtChips(chipsNow)}`));
      pay.appendChild(rowEl);
    }
    right.appendChild(pay);
  }

  const foot = el('div', 'mj-settle-foot');
  if (hr.match_over || mj.match_over) {
    foot.appendChild(el('div', 'table-result', '有人籌碼歸零 · 對局結束'));
  } else if (mj.phase === 'settle' && v.role === 'seat') {
    const ready = (mj.settle_ready || []).includes(v.me);
    const btn = el('button', 'ff-btn mj-start-btn', ready ? '等待其他玩家…' : '下一局');
    btn.id = 'mjNextBtn';
    btn.disabled = ready;
    btn.onclick = () => H.tbl({ a: 'mjnext' });
    foot.appendChild(btn);
  }
  right.appendChild(foot);

  card.appendChild(right);
  overlay.appendChild(card);
  stage.appendChild(overlay);
}

function buildVote(box, vote, v, mj) {
  if (!vote) return;
  const bar = el('div', 'mj-vote');
  const by = mj.seats?.[vote.by]?.name || v.seats?.[vote.by]?.name || `座位${(vote.by ?? 0) + 1}`;
  bar.appendChild(el('span', null, `${by} 發起提前結束　贊成 ${vote.yes?.length || 0}／反對 ${vote.no?.length || 0}`));
  if (v.role === 'seat') {
    const done = (vote.yes || []).includes(v.me) || (vote.no || []).includes(v.me);
    if (!done) {
      const y = el('button', 'ff-btn small', '贊成'); y.onclick = () => H.tbl({ a: 'mjyes' });
      const n = el('button', 'ff-btn small', '反對'); n.onclick = () => H.tbl({ a: 'mjno' });
      bar.append(y, n);
    } else bar.appendChild(el('span', 'table-tag', '已投票'));
  }
  box.appendChild(bar);
}

// ---------------------------------------------------------------------------
// 智慧動作列＋快捷加速開關
// ---------------------------------------------------------------------------
function buildActions(box, v, mj, ui, names) {
  if (v.role !== 'seat') return;
  const me = v.me;
  const opts = mj.options || [];
  const myTurn = mj.phase === 'discard' && mj.turn === me;
  const claiming = mj.phase === 'claim' && opts.length > 0;

  if (claiming) {
    const prog = el('div', 'mj-claim-bar');
    const fill = el('div', 'mj-claim-fill');
    fill.id = 'mjClaimFill';
    prog.appendChild(fill);
    box.appendChild(prog);
  }

  const bar = el('div', 'mj-actions');
  if (claiming) {
    const byAct = {};
    for (const o of opts) (byAct[o.action] ||= []).push(o);
    for (const act of ['hu', 'kong', 'pong', 'chow']) {
      const list = byAct[act];
      if (!list) continue;
      if (act === 'chow' && list.length > 1) {
        for (const o of list) {
          const b = el('button', 'ff-btn mj-act', `吃 ${o.tiles.map(t => tileLabel(t, names)).join('')}`);
          b.onclick = () => H.tbl({ a: 'mjclaim', act: 'chow', tiles: o.tiles });
          bar.appendChild(b);
        }
      } else {
        const b = el('button', 'ff-btn mj-act' + (act === 'hu' ? ' hot' : ''), ACT_LABEL[act] || act);
        b.onclick = () => H.tbl({ a: 'mjclaim', act, tiles: list[0].tiles });
        bar.appendChild(b);
      }
    }
    const pass = el('button', 'ff-btn small', '過');
    pass.onclick = () => H.tbl({ a: 'mjclaim', act: 'pass' });
    bar.appendChild(pass);
  } else if (myTurn) {
    if (mj.can_tsumo) {
      const hu = el('button', 'ff-btn mj-act hot', '自摸！');
      hu.onclick = () => H.tbl({ a: 'mjhu' });
      bar.appendChild(hu);
    }

    const disc = el('button', 'ff-btn mj-act', ui.riichi ? '立直打牌' : ui.listen ? '聽牌打牌' : '打牌');
    disc.disabled = !ui.sel;
    disc.title = ui.sel ? '也可再點一次選中的牌直接打出' : '點選要打的牌（雙擊可直接打出）';
    disc.onclick = () => {
      if (!ui.sel) return;
      H.tbl({ a: 'mjdisc', tile: ui.sel, riichi: !!ui.riichi, listen: !!ui.listen });
      ui.sel = null; ui.selKey = null; ui.riichi = false; ui.listen = false;
    };
    bar.appendChild(disc);

    if (mj.mode === 'jp13' && mj.riichi_discards?.length) {
      const r = el('button', 'ff-btn small' + (ui.riichi ? ' active' : ''), ui.riichi ? '取消立直' : '立直');
      r.onclick = () => { ui.riichi = !ui.riichi; ui.listen = false; ui.sel = null; ui.selKey = null; H.rebuild(); };
      bar.appendChild(r);
    } else if (mj.mode === 'tw16' && mj.listen_discards?.length) {
      const t = el('button', 'ff-btn small' + (ui.listen ? ' active' : ''), ui.listen ? '取消聽' : '宣告聽');
      t.onclick = () => { ui.listen = !ui.listen; ui.riichi = false; ui.sel = null; ui.selKey = null; H.rebuild(); };
      bar.appendChild(t);
    }

    for (const kt of mj.can_ankong || []) {
      const b = el('button', 'ff-btn small', `暗槓 ${tileLabel(kt, names)}`);
      b.onclick = () => H.tbl({ a: 'mjkong', tile: kt, kind: 'ankong' });
      bar.appendChild(b);
    }
    for (const kt of mj.can_kakang || []) {
      const b = el('button', 'ff-btn small', `補槓 ${tileLabel(kt, names)}`);
      b.onclick = () => H.tbl({ a: 'mjkong', tile: kt, kind: 'kakang' });
      bar.appendChild(b);
    }
  }

  // 右側：快捷開關（自動過／自動摸切）
  const toggles = el('div', 'mj-toggles');
  const ap = el('button', 'ff-btn small mj-toggle' + (ui.autoPass ? ' on' : ''), ui.autoPass ? '✓ 自動過' : '自動過');
  ap.title = '自動跳過吃／碰／明槓（胡牌永遠會停下詢問）';
  ap.onclick = () => { ui.autoPass = !ui.autoPass; H.rebuild(); };
  const at = el('button', 'ff-btn small mj-toggle' + (ui.autoTsumogiri ? ' on' : ''), ui.autoTsumogiri ? '✓ 自動摸切' : '自動摸切');
  at.title = '輪到自己時自動打出剛摸進的牌（能自摸時自動停下）';
  at.onclick = () => { ui.autoTsumogiri = !ui.autoTsumogiri; H.rebuild(); };
  toggles.append(ap, at);
  bar.appendChild(toggles);

  box.appendChild(bar);
}

function buildSysMenu(box, v, mj) {
  const ui = H.getUI();
  const wrap = el('div', 'mj-sys');
  const btn = el('button', 'ff-btn small', '系統');
  btn.onclick = e => { e.stopPropagation(); ui.menu = !ui.menu; H.rebuild(); };
  wrap.appendChild(btn);
  if (ui.menu) {
    const menu = el('div', 'mj-sys-menu');
    const rules = el('button', 'ff-btn small', '規則說明');
    rules.onclick = () => { ui.menu = false; H.rules(); };
    menu.appendChild(rules);
    if (v.role === 'seat' && v.me === (mj.host ?? 0) && !mj.vote) {
      const vote = el('button', 'ff-btn small warn', '提前結束投票');
      vote.onclick = () => { ui.menu = false; H.tbl({ a: 'mjvote' }); };
      menu.appendChild(vote);
    }
    const leave = el('button', 'ff-btn small', '離開');
    leave.onclick = () => { ui.menu = false; H.leave(); };
    menu.appendChild(leave);
    wrap.appendChild(menu);
  }
  box.appendChild(wrap);
}

// ---------------------------------------------------------------------------
// 商業級對局主畫面
// ---------------------------------------------------------------------------
function buildPlaying(box, v, mj) {
  const names = mj.names || FALLBACK_NAMES;
  const seat = v.role === 'seat';
  const me = seat ? v.me : -1;
  const ui = H.getUI();
  const msMe = me >= 0 ? (mj.seats?.[me] || {}) : {};
  const hand = (me >= 0 ? (msMe.hand || v.hand) : null) || [];
  const doraSet = new Set(mj.dora_tiles || []);
  const map = relMap(me >= 0 ? me : 0);

  if (ui.sel && !hand.includes(ui.sel)) { ui.sel = null; ui.selKey = null; }
  if (ui.phase !== mj.phase || ui.turn !== mj.turn) {
    ui.riichi = false; ui.listen = false; ui.sel = null; ui.selKey = null;
  }
  ui.phase = mj.phase; ui.turn = mj.turn;

  processEventsAndAuto(v, mj, map, ui);

  const myTurn = seat && mj.phase === 'discard' && mj.turn === me;
  const claiming = seat && mj.phase === 'claim' && (mj.options || []).length > 0;
  let status;
  if (!seat) status = `觀戰中 · ${mj.phase === 'claim' ? '宣告中' : mj.phase === 'settle' ? '本局結算' : `輪到 ${mj.seats?.[mj.turn]?.name || ''}`}`;
  else if (mj.phase === 'settle' || mj.phase === 'over') status = '本局結算';
  else if (claiming) status = '輪到你決定：吃／碰／槓／胡，或過';
  else if (myTurn) status = msMe.riichi ? '立直中 · 請打出剛摸進的牌（或自摸）' : '輪到你打牌（點一下預覽聽牌、再點一次直接打出）';
  else status = `輪到 ${mj.seats?.[mj.turn]?.name || '對手'}`;

  const head = el('div', 'mj-head');
  const st = el('div', 'table-status' + (myTurn || claiming ? ' mine' : ''), status + '　');
  const tm = el('span', 'mj-timer'); tm.id = 'mjTimer'; st.appendChild(tm);
  head.appendChild(st);
  buildSysMenu(head, v, mj);
  box.appendChild(head);

  buildVote(box, mj.vote, v, mj);

  // 舞台容器（包含四家桌外大頭＋中央完整綠絨桌＋浮層特效／結算卡）
  const stage = el('div', 'mj-stage' + (activeCallout?.shake && Date.now() < activeCallout.until ? ' shake' : ''));

  // 上方：對家大頭像席位
  stage.appendChild(buildOppSeat('top', map.top, v, mj, names, doraSet));

  // 中列：左家大頭｜中央綠絨牌桌｜右家大頭
  const arena = el('div', 'mj-arena');
  arena.appendChild(buildOppSeat('left', map.left, v, mj, names, doraSet));

  // 中央綠絨麻將桌（四邊兩層牌牆＋中央四向棄牌河＋方形電動桌羅盤）
  const felt = el('div', 'mj-felt');
  const totalStacks = Math.ceil((mj.wall_left ?? 0) / 2);
  const perSide = 9;
  const wallN = [
    Math.min(perSide, Math.max(0, totalStacks - perSide * 3)),
    Math.min(perSide, Math.max(0, totalStacks - perSide * 2)),
    Math.min(perSide, Math.max(0, totalStacks - perSide)),
    Math.min(perSide, Math.max(0, totalStacks)),
  ];

  felt.appendChild(renderWallEdge('top', wallN[0], perSide));

  const feltMid = el('div', 'mj-felt-mid');
  feltMid.appendChild(renderWallEdge('left', wallN[1], perSide));

  // 中央九宮格：上棄牌河、左棄牌河、電動羅盤、右棄牌河、下棄牌河
  const riverGrid = el('div', 'mj-river-grid');
  riverGrid.appendChild(el('div', 'mj-corner'));
  riverGrid.appendChild(renderRiver('top', map.top, mj.seats?.[map.top] || {}, mj, names, doraSet));
  riverGrid.appendChild(el('div', 'mj-corner'));

  riverGrid.appendChild(renderRiver('left', map.left, mj.seats?.[map.left] || {}, mj, names, doraSet));

  // 中央方形電動桌羅盤（四邊門風燈＋立直棒＋局況＋寶牌）
  const compass = el('div', 'mj-compass-box');
  for (const [pos, abs] of [['top', map.top], ['right', map.right], ['bottom', map.bottom], ['left', map.left]]) {
    const active = mj.turn === abs && mj.phase !== 'settle' && mj.phase !== 'over';
    const lamp = el('div', `mj-lamp mj-lamp-${pos}` + (active ? ' on' : ''));
    lamp.appendChild(el('span', 'mj-lamp-wind', seatWind(abs, mj.dealer, mj.winds)));
    if (mj.seats?.[abs]?.riichi) {
      lamp.appendChild(el('span', 'mj-riichi-stick', ''));
    }
    compass.appendChild(lamp);
  }
  const core = el('div', 'mj-compass-core');
  const modeLab = mj.mode === 'jp13' ? '日麻13' : '台麻16';
  core.appendChild(el('div', 'mj-compass-wind', `${mj.round_wind || '東'}風`));
  core.appendChild(el('div', 'mj-compass-left', `剩 ${mj.wall_left ?? '—'}`));
  core.appendChild(el('div', 'mj-compass-sub', `連${mj.renchan || 0} · ${modeLab}`));
  core.appendChild(el('div', 'mj-compass-rule', `底${mj.base}/${mj.unit}`));
  if (mj.mode === 'jp13' && mj.dora_indicators?.length) {
    const dora = el('div', 'mj-dora');
    dora.appendChild(el('span', 'mj-dora-lab', '寶'));
    for (const t of mj.dora_indicators) dora.appendChild(tileEl(t, names, { mini: true }));
    core.appendChild(dora);
  }
  compass.appendChild(core);
  riverGrid.appendChild(compass);

  riverGrid.appendChild(renderRiver('right', map.right, mj.seats?.[map.right] || {}, mj, names, doraSet));

  riverGrid.appendChild(el('div', 'mj-corner'));
  riverGrid.appendChild(renderRiver('bottom', map.bottom, mj.seats?.[map.bottom] || {}, mj, names, doraSet));
  riverGrid.appendChild(el('div', 'mj-corner'));

  feltMid.appendChild(riverGrid);
  feltMid.appendChild(renderWallEdge('right', wallN[2], perSide));
  felt.appendChild(feltMid);

  felt.appendChild(renderWallEdge('bottom', wallN[3], perSide));
  arena.appendChild(felt);

  arena.appendChild(buildOppSeat('right', map.right, v, mj, names, doraSet));
  stage.appendChild(arena);

  // 下方：自家席位＋副露／花牌＋聽牌餘張提示＋手牌列
  const self = el('div', 'mj-self-seat' + (myTurn ? ' turn' : ''));
  const ms = mj.seats?.[map.bottom] || {};
  const selfTop = el('div', 'mj-self-top');
  const info = el('div', 'mj-info');
  const avWrap = el('div', 'mj-av-wrap');
  const av = el('div', 'mj-av');
  av.style.background = SEAT_COLS[map.bottom % 4];
  paintAvatar(av, ms.look || v.seats?.[map.bottom]?.look, ms.name, true);
  avWrap.appendChild(av);
  if (mj.dealer === map.bottom) avWrap.appendChild(el('span', 'mj-dealer-pin', '莊'));
  info.appendChild(avWrap);
  const meta = el('div', 'mj-meta');
  const line = el('div', 'mj-line');
  line.appendChild(el('span', 'mj-wind', seatWind(map.bottom, mj.dealer, mj.winds)));
  line.appendChild(el('span', 'mj-name', (ms.name || v.seats?.[map.bottom]?.name || '我') + (seat && me === map.bottom ? '（你）' : '')));
  if (ms.riichi) line.appendChild(el('span', 'mj-badge riichi', '立直'));
  if (ms.listen) line.appendChild(el('span', 'mj-badge', '聽'));
  if (ms.furiten) line.appendChild(el('span', 'mj-badge danger', '振聽'));
  meta.appendChild(line);
  meta.appendChild(el('div', 'mj-chips', `💰 ${fmtChips(ms.chips ?? 0)}`));
  info.appendChild(meta);
  selfTop.appendChild(info);

  renderMelds(selfTop, ms.melds, names, false, map.bottom, doraSet);
  if (ms.flowers?.length) {
    const fl = el('div', 'mj-flowers');
    for (const t of ms.flowers) fl.appendChild(tileEl(t, names, { small: true }));
    selfTop.appendChild(fl);
  }
  self.appendChild(selfTop);

  // 聽牌剩餘張數＋無役／振聽提醒列
  if (seat && me === map.bottom) {
    const selWaits = ui.sel && mj.discard_waits?.[ui.sel];
    const showWaits = myTurn ? selWaits : (mj.waits?.length ? mj.waits : null);
    if (showWaits?.length) {
      const vis = countVisibleTiles(mj, hand);
      const noYakuSet = new Set(
        myTurn ? (mj.discard_wait_no_yaku?.[ui.sel] || []) : (mj.wait_no_yaku || [])
      );
      const canRiichiThis = myTurn && (mj.riichi_discards || []).includes(ui.sel);
      const wb = el('div', 'mj-waits-bar');
      wb.appendChild(el('span', 'mj-waits-lab', myTurn ? `打 ${tileLabel(ui.sel, names)} 聽：` : '聽牌中：'));
      for (const wt of showWaits) {
        const rem = Math.max(0, 4 - (vis[wt] || 0));
        const item = el('span', 'mj-wait-item' + (rem === 0 ? ' dead' : ''));
        item.appendChild(tileEl(wt, names, { mini: true, dora: doraSet.has(wt) }));
        item.appendChild(el('span', 'mj-wait-rem', rem > 0 ? `剩${rem}` : '絕張'));
        if (mj.mode === 'jp13' && noYakuSet.has(wt)) {
          const warnTxt = ui.riichi ? '' : (canRiichiThis ? '立直可' : '無役');
          if (warnTxt) item.appendChild(el('span', 'mj-wait-warn', warnTxt));
        }
        wb.appendChild(item);
      }
      if (mj.mode === 'jp13' && myTurn) {
        const discAll = new Set([...(ms.discards || []), ui.sel]);
        if (showWaits.some(w => discAll.has(w))) {
          wb.appendChild(el('span', 'mj-badge danger', '振聽注意'));
        }
      }
      self.appendChild(wb);
    }

    const handBox = el('div', 'mj-hand');
    const row = el('div', 'mj-hand-row');

    const drawnTile = myTurn ? ms.drawn : null;
    const mainHand = [...hand];
    let separatedDrawn = null;
    if (drawnTile) {
      const idx = mainHand.lastIndexOf(drawnTile);
      if (idx >= 0) {
        mainHand.splice(idx, 1);
        separatedDrawn = drawnTile;
      }
    }
    const allowedSet = ui.riichi
      ? new Set(mj.riichi_discards || [])
      : ui.listen
        ? new Set(mj.listen_discards || [])
        : null;

    const onHover = tile => highlightSameTile(stage, tile || ui.sel);

    const renderHandTile = (t, key, isDrawn) => {
      const lockedByRiichi = myTurn && ms.riichi && separatedDrawn && !isDrawn;
      const lockedByMode = myTurn && allowedSet && !allowedSet.has(t);
      const dimmed = !!(lockedByRiichi || lockedByMode);
      const lit = !!(myTurn && allowedSet && allowedSet.has(t));
      const clickable = myTurn && !dimmed;
      const selected = ui.selKey === key;
      row.appendChild(tileEl(t, names, {
        sel: selected,
        click: clickable,
        drawn: isDrawn,
        dim: dimmed,
        lit,
        dora: doraSet.has(t),
        onhover: onHover,
        onclick: clickable ? () => {
          if (ui.selKey === key) {
            H.tbl({ a: 'mjdisc', tile: t, riichi: !!ui.riichi, listen: !!ui.listen });
            ui.sel = null; ui.selKey = null; ui.riichi = false; ui.listen = false;
          } else {
            SFX.select();
            ui.sel = t; ui.selKey = key;
            H.rebuild();
          }
        } : null,
      }));
    };

    for (let i = 0; i < mainHand.length; i++) {
      renderHandTile(mainHand[i], `${mainHand[i]}#${i}`, false);
    }
    if (separatedDrawn) {
      renderHandTile(separatedDrawn, `${separatedDrawn}#drawn`, true);
    }

    handBox.appendChild(row);
    self.appendChild(handBox);
  } else if (!seat) {
    self.appendChild(el('div', 'table-tag', `手牌 ${ms.hand_count ?? 0} 張（觀戰不顯示）`));
  }
  stage.appendChild(self);

  // 喊聲大字特效浮層
  if (activeCallout && Date.now() < activeCallout.until) {
    const co = el('div', `mj-callout mj-callout-${activeCallout.pos} ${activeCallout.cls}`, activeCallout.text);
    co.id = 'mjCallout';
    stage.appendChild(co);
  }

  // 全螢幕浮層大結算卡
  if (mj.hand_result && (mj.phase === 'settle' || mj.phase === 'over')) {
    buildSettleOverlay(stage, mj.hand_result, v, mj, names, doraSet);
  }

  box.appendChild(stage);

  // 若已經有選中牌，初始就高亮同牌
  if (ui.sel) highlightSameTile(stage, ui.sel);

  buildActions(box, v, mj, ui, names);

  if (!seat) {
    const btns = el('div', 'table-btns');
    const lv = el('button', 'ff-btn small', '離開');
    lv.onclick = () => H.leave();
    btns.appendChild(lv);
    box.appendChild(btns);
  }

  if (v.specs) box.appendChild(el('div', 'table-tag', `${v.specs} 人觀戰中`));
  appendLog(box, v);
  startTimer(v, mj);
}

/** 主入口：大廳或對局畫面 */
export function buildMahjong(box, v, _mk, _gd) {
  const mj = v.mj || {};
  syncMyChips(v, mj);
  const playing = v.phase === 'playing' && mj.phase && mj.seats;
  if (!playing) {
    mjStopTimers();
    buildLobby(box, v, mj);
    return;
  }
  buildPlaying(box, v, mj);
}
