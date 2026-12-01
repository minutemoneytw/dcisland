// 麻將桌畫面（t26）：大廳設定（含魔幻模式）＋商業級明星三缺一 × 雀魂風對局 UI。
// 規則／狀態在伺服器（tools/mahjong_table.py、worker/src/mahjong_table.js）；
// 這裡負責繪製綠絨牌桌、中央電動羅盤、四家棄牌河、兩層牌牆、精緻牌面、
// 華麗 Cut-In 喊聲演出、魔幻效果卡、吃碰紅框組合選擇、Web Audio 音效與結算浮層。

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
function magicBuffMeta(code) {
  if (!code) return null;
  if (code === 'double') return { icon: '🔥', label: '+2台', tip: '氣勢加倍：本局胡牌額外 +2 台' };
  if (code === 'shield') return { icon: '🛡️', label: '減50%', tip: '護身結界：本局放槍或被自摸支付減免 50%' };
  if (code === 'lucky_star') return { icon: '⭐', label: '星+1', tip: '星辰賜福：本局胡牌額外 +1 台' };
  if (code.startsWith('double_')) {
    const n = code.split('_')[1];
    return { icon: '🔥', label: `+${n}台`, tip: `氣勢加倍：本局胡牌額外 +${n} 台` };
  }
  if (code.startsWith('star_')) {
    const n = code.split('_')[1];
    return { icon: '⭐', label: `星+${n}`, tip: `星辰賜福：本局胡牌額外 +${n} 台` };
  }
  if (code.startsWith('tsumo_')) {
    const n = code.split('_')[1];
    return { icon: '💥', label: `自摸+${n}`, tip: `一擊必殺：自摸胡牌額外 +${n} 台` };
  }
  if (code.startsWith('dealer_')) {
    const n = code.split('_')[1];
    return { icon: '👑', label: `殺莊+${n}`, tip: `莊家殺手：對莊家胡牌額外 +${n} 台` };
  }
  if (code === 'rewind_1') return { icon: '⏳', label: '回溯+1', tip: '時光回溯：本局胡牌額外 +1 台' };
  if (code.startsWith('shield_')) {
    const p = code.split('_')[1];
    return { icon: '🛡️', label: `減${p}%`, tip: `護身結界：本局放槍或被自摸支付減免 ${p}%` };
  }
  if (code === 'free_tsumo_50') return { icon: '🕊️', label: '免自摸50%', tip: '免死金牌：被自摸支付減半' };
  if (code === 'free_tsumo_100') return { icon: '🕊️', label: '免自摸', tip: '免死金牌：被自摸全額免付' };
  if (code === 'free_tsumo_100_draw') return { icon: '🕊️', label: '免自摸/流局', tip: '免死金牌：被自摸全免＋流局免付未聽罰款' };
  if (code === 'safe_null') return { icon: '🧊', label: '破魔加台', tip: '安全避難：無效化對手所有魔幻加台' };
  if (code === 'safe_null_30') return { icon: '🧊', label: '破魔/減30%', tip: '安全避難：無效化魔幻加台＋放槍減免 30%' };
  return null;
}
const CALLOUT_INFO = {
  chow: { text: '吃！', cls: 'chow' },
  pong: { text: '碰！', cls: 'pong' },
  kong: { text: '槓！', cls: 'kong' },
  riichi: { text: '立直！', cls: 'riichi', cutin: true },
  listen: { text: '聽牌！', cls: 'listen' },
  flower: { text: '補花', cls: 'flower' },
  tsumo: { text: '自摸！', cls: 'win', cutin: true },
  ron: { text: '胡牌！', cls: 'win', cutin: true },
  draw_end: { text: '流局', cls: 'draw' },
  magic: { text: '魔幻發動！', cls: 'magic', cutin: true },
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
let activeCallout = null; // { text, cls, pos, until, shake, cutin, seat, sub, icon }
let calloutTimer = 0;

// 快速垃圾話（5 類 × 24 句，編號 0..23 與伺服器 MJ_CHAT_COUNT 對齊）
const MJ_CHAT_CATS = [
  {
    name: '催牌',
    lines: [
      '快點啦，等到花都謝了！',
      '別想了，打哪張都放槍！',
      '你在算微積分喔？',
      '天都亮了還沒打喔！',
      '閉著眼睛打下去就對了！',
    ],
  },
  {
    name: '叫放槍',
    lines: [
      '快放槍給我啦！',
      '這張安全啦，放心打！',
      '交出來，我知道你有！',
      '拜託餵我吃一口～',
      '再不放槍我要自摸囉！',
    ],
  },
  {
    name: '嗆聲',
    lines: [
      '這把我要收割全場了！',
      '看好了，這才叫實力！',
      '不好意思，牌太好了～',
      '小心點，我聽大牌喔！',
      '你們三個一起上吧！',
    ],
  },
  {
    name: '求饒',
    lines: [
      '手下留情啊大哥！',
      '我一把爛牌，別盯我！',
      '這牌神仙都救不了…',
      '別胡我，我快破產了！',
      '這局我只是來陪打的…',
    ],
  },
  {
    name: '起鬨',
    lines: [
      '這張你也敢打？！',
      '完了，感覺要出事了！',
      '打得漂亮！',
      '哈哈哈笑死！',
    ],
  },
];
const MJ_CHAT_LINES = MJ_CHAT_CATS.flatMap(c => c.lines);
const activeBubbles = {}; // seatIdx -> { text, until, played, timer }
const lastSeenChatSeq = {}; // seatIdx -> seq
let chatCdUntil = 0;
let chatPosMem = null; // { rx, ry }：玩家拖曳後的位置，直到離席／回大廳才重設

export function mjBind(hooks) { Object.assign(H, hooks || {}); }

export function mjStopTimers() {
  if (timerIv) { clearInterval(timerIv); timerIv = 0; }
  if (autoActTimer) { clearTimeout(autoActTimer); autoActTimer = 0; }
  if (calloutTimer) { clearTimeout(calloutTimer); calloutTimer = 0; }
  chatPosMem = null;
  for (const k of Object.keys(activeBubbles)) {
    if (activeBubbles[k]?.timer) clearTimeout(activeBubbles[k].timer);
    delete activeBubbles[k];
  }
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
  magic() {
    // 魔幻卡發動：星塵豎琴琶音＋魔力共鳴
    [587, 740, 880, 1175, 1480].forEach((f, idx) => {
      sfxTone(f, idx === 4 ? 0.36 : 0.12, 0.085, 'sine', idx * 0.055, f * 1.04);
    });
  },
  win() {
    [523, 659, 784, 1046, 1318].forEach((f, idx) => {
      sfxTone(f, idx === 4 ? 0.48 : 0.14, 0.10, 'triangle', idx * 0.075);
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
        5: ['梅', '#204e98', '1'], 6: ['蘭', '#204e98', '2'], 7: ['竹', '#204e98', '3'], 8: ['菊', '#204e98', '4'],
      };
      const [ch, col, num] = map[n] || ['花', '#966', ''];
      // 外細金框
      g.strokeStyle = 'rgba(196, 166, 102, .65)';
      g.lineWidth = Math.max(1, w * 0.024);
      g.strokeRect(w * 0.08, h * 0.06, w * 0.84, h * 0.88);
      // 左上數字＋右上小漢字（真實台灣花牌排版）
      g.fillStyle = col;
      g.font = `900 ${Math.floor(h * 0.19)}px "Noto Sans TC", sans-serif`;
      g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillText(num, w * 0.13, h * 0.09);
      g.font = `900 ${Math.floor(h * 0.20)}px "Noto Serif TC", "Noto Sans TC", serif`;
      g.textAlign = 'right'; g.textBaseline = 'top';
      g.fillText(ch, w * 0.87, h * 0.09);

      // 中下方真實花草圖案
      const fx = cx, fy = h * 0.62;
      g.save();
      if (n === 5) {
        // 梅：褐枝＋兩朵五瓣紅梅與金蕊
        g.strokeStyle = '#6e4228'; g.lineWidth = Math.max(2, w * 0.055); g.lineCap = 'round';
        g.beginPath(); g.moveTo(w * 0.20, h * 0.84); g.quadraticCurveTo(w * 0.45, h * 0.64, w * 0.78, h * 0.44); g.stroke();
        g.beginPath(); g.moveTo(w * 0.44, h * 0.66); g.lineTo(w * 0.30, h * 0.48); g.stroke();
        const drawPlum = (px, py, r) => {
          g.fillStyle = '#d93c54';
          for (let k = 0; k < 5; k++) {
            const a = (k * Math.PI * 2) / 5 - Math.PI / 2;
            g.beginPath(); g.arc(px + Math.cos(a) * r * 0.72, py + Math.sin(a) * r * 0.72, r * 0.56, 0, Math.PI * 2); g.fill();
          }
          g.fillStyle = '#ffd54f'; g.beginPath(); g.arc(px, py, r * 0.34, 0, Math.PI * 2); g.fill();
        };
        drawPlum(w * 0.56, h * 0.56, w * 0.15);
        drawPlum(w * 0.34, h * 0.49, w * 0.11);
      } else if (n === 6) {
        // 蘭：飄逸翠綠蘭葉＋淡紫幽蘭花朵
        g.strokeStyle = '#1e7e45'; g.lineWidth = Math.max(2, w * 0.055); g.lineCap = 'round';
        g.beginPath(); g.moveTo(fx, h * 0.86); g.quadraticCurveTo(w * 0.24, h * 0.66, w * 0.18, h * 0.42); g.stroke();
        g.beginPath(); g.moveTo(fx, h * 0.86); g.quadraticCurveTo(w * 0.76, h * 0.66, w * 0.82, h * 0.44); g.stroke();
        g.beginPath(); g.moveTo(fx, h * 0.86); g.quadraticCurveTo(w * 0.48, h * 0.62, w * 0.52, h * 0.38); g.stroke();
        g.fillStyle = '#7b4cc4';
        for (const [dx, dy, rx, ry, rot] of [[-0.12, -0.02, 0.11, 0.05, -0.4], [0.12, -0.02, 0.11, 0.05, 0.4], [0, -0.11, 0.06, 0.10, 0], [0, 0.07, 0.08, 0.08, 0]]) {
          g.save(); g.translate(fx + w * dx, h * 0.52 + h * dy); g.rotate(rot);
          g.beginPath(); g.ellipse(0, 0, w * rx, h * ry, 0, 0, Math.PI * 2); g.fill();
          g.restore();
        }
        g.fillStyle = '#ffe082'; g.beginPath(); g.arc(fx, h * 0.52, w * 0.05, 0, Math.PI * 2); g.fill();
      } else if (n === 7) {
        // 竹：兩枝帶竹節的翠竹＋尖竹葉
        g.strokeStyle = '#1b7a3d'; g.lineWidth = Math.max(2.5, w * 0.075); g.lineCap = 'butt';
        for (const [bx, topY] of [[w * 0.42, h * 0.36], [w * 0.62, h * 0.44]]) {
          g.beginPath(); g.moveTo(bx, h * 0.86); g.lineTo(bx, topY); g.stroke();
          g.strokeStyle = '#e8f5e9'; g.lineWidth = Math.max(1, w * 0.028);
          for (const jy of [0.54, 0.70]) {
            g.beginPath(); g.moveTo(bx - w * 0.05, h * jy); g.lineTo(bx + w * 0.05, h * jy); g.stroke();
          }
          g.strokeStyle = '#1b7a3d'; g.lineWidth = Math.max(2.5, w * 0.075);
        }
        g.fillStyle = '#25964c';
        for (const [lx, ly, rot] of [[0.34, 0.44, -0.6], [0.28, 0.56, -0.9], [0.70, 0.50, 0.65], [0.72, 0.64, 0.85], [0.50, 0.39, 0.35]]) {
          g.save(); g.translate(w * lx, h * ly); g.rotate(rot);
          g.beginPath(); g.ellipse(0, 0, w * 0.14, h * 0.036, 0, 0, Math.PI * 2); g.fill();
          g.restore();
        }
      } else if (n === 8) {
        // 菊：多層金黃菊花＋綠葉
        g.fillStyle = '#237c42';
        g.beginPath(); g.ellipse(w * 0.34, h * 0.78, w * 0.14, h * 0.06, -0.4, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.ellipse(w * 0.66, h * 0.78, w * 0.14, h * 0.06, 0.4, 0, Math.PI * 2); g.fill();
        for (let k = 0; k < 12; k++) {
          const a = (k * Math.PI * 2) / 12;
          g.save(); g.translate(fx, h * 0.58); g.rotate(a);
          g.fillStyle = k % 2 ? '#e69512' : '#f7ba2a';
          g.beginPath(); g.ellipse(0, -h * 0.12, w * 0.055, h * 0.10, 0, 0, Math.PI * 2); g.fill();
          g.restore();
        }
        g.fillStyle = '#c45c10'; g.beginPath(); g.arc(fx, h * 0.58, w * 0.09, 0, Math.PI * 2); g.fill();
      } else if (n === 1) {
        // 春：粉紅春櫻花＋嫩葉
        g.fillStyle = '#2e8b48';
        g.beginPath(); g.ellipse(w * 0.30, h * 0.72, w * 0.12, h * 0.05, -0.5, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.ellipse(w * 0.70, h * 0.70, w * 0.12, h * 0.05, 0.5, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#ec6a8c';
        for (let k = 0; k < 5; k++) {
          const a = (k * Math.PI * 2) / 5 - Math.PI / 2;
          g.beginPath(); g.arc(fx + Math.cos(a) * w * 0.14, h * 0.58 + Math.sin(a) * h * 0.11, w * 0.11, 0, Math.PI * 2); g.fill();
        }
        g.fillStyle = '#ffe082'; g.beginPath(); g.arc(fx, h * 0.58, w * 0.07, 0, Math.PI * 2); g.fill();
      } else if (n === 2) {
        // 夏：碧綠荷葉＋粉紅蓮花
        g.fillStyle = '#1f8048';
        g.beginPath(); g.ellipse(fx, h * 0.74, w * 0.30, h * 0.09, 0, 0, Math.PI * 2); g.fill();
        for (const [dx, rot, colP] of [[-0.14, -0.55, '#e8688c'], [0.14, 0.55, '#e8688c'], [-0.07, -0.25, '#f28aa8'], [0.07, 0.25, '#f28aa8'], [0, 0, '#ffacc2']]) {
          g.save(); g.translate(fx + w * dx, h * 0.58); g.rotate(rot);
          g.fillStyle = colP;
          g.beginPath(); g.ellipse(0, 0, w * 0.09, h * 0.14, 0, 0, Math.PI * 2); g.fill();
          g.restore();
        }
      } else if (n === 3) {
        // 秋：火紅楓葉
        g.fillStyle = '#d43c1e';
        g.beginPath();
        g.moveTo(fx, h * 0.38); g.lineTo(w * 0.58, h * 0.52); g.lineTo(w * 0.78, h * 0.48);
        g.lineTo(w * 0.66, h * 0.64); g.lineTo(w * 0.74, h * 0.76); g.lineTo(fx, h * 0.70);
        g.lineTo(w * 0.26, h * 0.76); g.lineTo(w * 0.34, h * 0.64); g.lineTo(w * 0.22, h * 0.48);
        g.lineTo(w * 0.42, h * 0.52); g.closePath(); g.fill();
        g.strokeStyle = '#8a2410'; g.lineWidth = Math.max(1.5, w * 0.04);
        g.beginPath(); g.moveTo(fx, h * 0.70); g.lineTo(fx, h * 0.86); g.stroke();
      } else if (n === 4) {
        // 冬：六角冰藍雪花結晶
        g.strokeStyle = '#2e7ec8'; g.lineWidth = Math.max(2, w * 0.055); g.lineCap = 'round';
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          const ex = fx + Math.cos(a) * w * 0.26, ey = h * 0.60 + Math.sin(a) * h * 0.20;
          g.beginPath(); g.moveTo(fx, h * 0.60); g.lineTo(ex, ey); g.stroke();
          const mx = fx + Math.cos(a) * w * 0.16, my = h * 0.60 + Math.sin(a) * h * 0.12;
          g.beginPath();
          g.moveTo(mx + Math.cos(a + 0.7) * w * 0.08, my + Math.sin(a + 0.7) * h * 0.06);
          g.lineTo(mx, my);
          g.lineTo(mx + Math.cos(a - 0.7) * w * 0.08, my + Math.sin(a - 0.7) * h * 0.06);
          g.stroke();
        }
      }
      g.restore();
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

/** 吃／碰／槓紅框突出：依精確牌張數量標出對應手牌（複數組合滑鼠移過去即時切換，零重建） */
function applyClaimHighlight(root, targetTiles, fallbackUnionTiles = null) {
  if (!root) return;
  const handTiles = [...root.querySelectorAll('.mj-hand-row .mj-tile')];
  if (!handTiles.length) return;
  for (const n of handTiles) {
    n.classList.remove('claim-hi', 'claim-dim', 'claim-focus');
  }
  const activeList = (targetTiles && targetTiles.length) ? targetTiles : null;
  if (activeList) {
    const need = {};
    for (const t of activeList) need[t] = (need[t] || 0) + 1;
    for (const n of handTiles) {
      const t = n.dataset.tile;
      if (t && need[t] > 0) {
        need[t]--;
        n.classList.add('claim-hi', 'claim-focus');
      } else {
        n.classList.add('claim-dim');
      }
    }
    return;
  }
  if (fallbackUnionTiles && fallbackUnionTiles.size) {
    for (const n of handTiles) {
      const t = n.dataset.tile;
      if (t && fallbackUnionTiles.has(t)) n.classList.add('claim-hi');
    }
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

function paintBustSvg(look, name, pos) {
  const L = look || {};
  const skinMap = { pale: '#ffe4d2', light: '#fbd2b4', tan: '#dca377', deep: '#9c6744' };
  const skin = skinMap[L.skin] || '#fbd2b4';
  const hair = L.hairC || (pos === 'left' ? '#231c2e' : pos === 'right' ? '#9e2620' : '#2a2a34');
  const topC = L.topC || (pos === 'left' ? '#3f499c' : pos === 'right' ? '#e87fa0' : '#2f82e6');
  const eyeC = L.eyeC || '#1c1824';
  const race = L.race || '';
  const hairStyle = L.hair || (pos === 'left' ? 'h2_long' : pos === 'right' ? 'h2_bob' : 'h2_oil');
  const flip = pos === 'right' ? ' transform="translate(180,0) scale(-1,1)"' : '';

  let backHair = '';
  let frontHair = '';
  if (hairStyle.includes('long')) {
    backHair = `<path d="M36 92 C28 145 32 185 44 198 L136 198 C148 185 152 145 144 92 C142 42 122 22 90 22 C58 22 38 42 36 92 Z" fill="${hair}" stroke="#120e18" stroke-width="4"/>`;
    frontHair = `<path d="M44 78 C48 40 72 26 90 26 C108 26 132 40 136 78 C124 58 106 50 92 52 C74 54 58 60 44 78 Z" fill="${hair}" stroke="#120e18" stroke-width="3.5"/>`;
  } else if (hairStyle.includes('twin')) {
    backHair = `<ellipse cx="32" cy="118" rx="22" ry="44" fill="${hair}" stroke="#120e18" stroke-width="4"/><ellipse cx="148" cy="118" rx="22" ry="44" fill="${hair}" stroke="#120e18" stroke-width="4"/>`;
    frontHair = `<path d="M44 82 C44 38 66 24 90 24 C114 24 136 38 136 82 C122 64 108 58 90 60 C72 58 58 64 44 82 Z" fill="${hair}" stroke="#120e18" stroke-width="3.5"/>`;
  } else if (hairStyle.includes('bob') || hairStyle.includes('puff')) {
    backHair = `<path d="M34 94 C30 132 40 156 54 162 L126 162 C140 156 150 132 146 94 C144 42 124 22 90 22 C56 22 36 42 34 94 Z" fill="${hair}" stroke="#120e18" stroke-width="4"/>`;
    frontHair = `<path d="M44 80 C48 42 68 28 90 28 C112 28 132 42 136 80 C122 66 112 62 98 66 L90 54 L80 66 C66 62 56 66 44 80 Z" fill="${hair}" stroke="#120e18" stroke-width="3.5"/>`;
  } else {
    backHair = `<path d="M42 86 C38 42 60 22 90 22 C120 22 142 42 138 86 Z" fill="${hair}" stroke="#120e18" stroke-width="4"/>`;
    frontHair = `<path d="M44 76 C46 36 68 24 90 24 C112 24 134 36 136 76 C126 56 112 46 92 48 C72 46 56 56 44 76 Z" fill="${hair}" stroke="#120e18" stroke-width="3.5"/>`;
  }

  let ears = '';
  if (race.startsWith('cat')) {
    ears = `<polygon points="48,48 36,12 72,34" fill="${hair}" stroke="#120e18" stroke-width="3.5"/><polygon points="132,48 144,12 108,34" fill="${hair}" stroke="#120e18" stroke-width="3.5"/><polygon points="49,43 43,22 64,34" fill="#f5a4b8"/><polygon points="131,43 137,22 116,34" fill="#f5a4b8"/>`;
  } else if (race.startsWith('elf')) {
    ears = `<polygon points="46,92 22,82 44,106" fill="${skin}" stroke="#120e18" stroke-width="3"/><polygon points="134,92 158,82 136,106" fill="${skin}" stroke="#120e18" stroke-width="3"/>`;
  }

  const smile = pos === 'top'
    ? `<path d="M77 126 Q90 135 103 126" fill="none" stroke="#6c2d26" stroke-width="3.5" stroke-linecap="round"/>`
    : `<path d="M78 125 Q90 137 104 124" fill="#e67878" stroke="#5c2020" stroke-width="3" stroke-linecap="round"/>`;

  return `<svg viewBox="0 0 180 200" class="mj-bust-svg" aria-label="${name || ''}">
    <g${flip}>
      ${backHair}
      <path d="M36 200 C38 158 58 146 90 146 C122 146 142 158 144 200 Z" fill="${topC}" stroke="#120e18" stroke-width="4"/>
      <path d="M74 148 L90 166 L106 148" fill="#fff6e8" stroke="#120e18" stroke-width="3"/>
      <rect x="78" y="132" width="24" height="22" rx="8" fill="${skin}" stroke="#120e18" stroke-width="3"/>
      ${ears}
      <ellipse cx="90" cy="94" rx="44" ry="48" fill="${skin}" stroke="#120e18" stroke-width="4"/>
      <ellipse cx="64" cy="112" rx="8" ry="4.5" fill="rgba(240,108,120,.38)"/>
      <ellipse cx="116" cy="112" rx="8" ry="4.5" fill="rgba(240,108,120,.38)"/>
      <ellipse cx="72" cy="96" rx="6.5" ry="7.5" fill="#fff" stroke="#120e18" stroke-width="2.5"/>
      <ellipse cx="108" cy="96" rx="6.5" ry="7.5" fill="#fff" stroke="#120e18" stroke-width="2.5"/>
      <circle cx="73" cy="97" r="3.8" fill="${eyeC}"/>
      <circle cx="107" cy="97" r="3.8" fill="${eyeC}"/>
      <circle cx="71" cy="94" r="1.6" fill="#fff"/>
      <circle cx="105" cy="94" r="1.6" fill="#fff"/>
      <path d="M62 82 Q72 77 82 82" fill="none" stroke="#24181c" stroke-width="3" stroke-linecap="round"/>
      <path d="M98 82 Q108 77 118 82" fill="none" stroke="#24181c" stroke-width="3" stroke-linecap="round"/>
      <path d="M89 104 L86 113 L93 114" fill="none" stroke="rgba(120,65,45,.55)" stroke-width="2.2" stroke-linecap="round"/>
      ${smile}
      ${frontHair}
      <path d="M62 48 Q84 36 108 46" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="4" stroke-linecap="round"/>
    </g>
  </svg>`;
}

function paintAvatar(host, look, name, you, opts = {}) {
  host.textContent = '';
  if (typeof H.paintLook === 'function') {
    try {
      H.paintLook(host, look, { you: !!you, name, bust: !!opts.bust });
      if (host.childNodes.length) return;
    } catch (_) { /* 退回內建繪製 */ }
  }
  if (opts.bust) {
    host.innerHTML = paintBustSvg(look, name, opts.pos || 'top');
    return;
  }
  host.textContent = avatarLetter(look, name);
}

function seatWind(i, dealer, winds, nSeats = 4) {
  const W = winds && winds.length === 4 ? winds : WINDS;
  const n = Math.max(1, nSeats || 4);
  return W[(((i - (dealer || 0)) % n + n) % n) % 4];
}

function relMap(me, nSeats = 4) {
  const n = Math.max(1, nSeats || 4);
  const m = me >= 0 && me < n ? me : 0;
  if (n === 2) return { bottom: m, right: -1, top: (m + 1) % 2, left: -1 };
  if (n === 3) return { bottom: m, right: (m + 1) % 3, top: -1, left: (m + 2) % 3 };
  return { bottom: m, right: (m + 1) % n, top: (m + 2) % n, left: (m + n - 1) % n };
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

/** 棄牌河：支援立直宣言牌橫放、立直棒道具與最新捨牌跳動箭頭 */
function renderRiver(pos, abs, ms, mj, names, doraSet) {
  const river = el('div', `mj-river mj-river-${pos}` + (ms.riichi ? ' has-riichi' : ''));
  if (ms.riichi) {
    const stick = el('div', `mj-riichi-prop pos-${pos}`);
    stick.title = '立直棒（1000點）';
    stick.appendChild(el('span', 'mj-riichi-dot'));
    river.appendChild(stick);
  }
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

/** 牌山（全蓋牌雙層壁牌）：依實際張數繪製滿墩（2張）、單層（1張）與已摸空位 */
function renderWallEdge(side, tileCount, maxStacks = 12, reverseConsume = false) {
  const wrap = el('div', `mj-wall mj-wall-${side}`);
  const tiles = Math.max(0, Math.min(maxStacks * 2, tileCount || 0));
  const fullStacks = Math.floor(tiles / 2);
  const hasSingle = (tiles % 2) === 1;
  const slots = [];
  for (let i = 0; i < maxStacks; i++) {
    if (i < fullStacks) slots.push('tier-2');
    else if (i === fullStacks && hasSingle) slots.push('tier-1');
    else slots.push('gone');
  }
  if (reverseConsume) slots.reverse();
  for (const cls of slots) {
    wrap.appendChild(el('div', `mj-stack ${cls}`));
  }
  return wrap;
}

// ---------------------------------------------------------------------------
// 處理伺服器事件 → 喊聲特效＋音效＋快捷自動操作
// ---------------------------------------------------------------------------
function processEventsAndAuto(v, mj, map, ui) {
  const ev = mj.last_event;
  if (!ev && lastSeenEventSeq === -1) lastSeenEventSeq = 0;
  if (ev && typeof ev.seq === 'number' && ev.seq !== lastSeenEventSeq) {
    const isInit = lastSeenEventSeq === -1;
    lastSeenEventSeq = ev.seq;
    if (!isInit) {
      if (ev.kind === 'discard') {
        SFX.discard();
      } else if (CALLOUT_INFO[ev.kind]) {
        const info = CALLOUT_INFO[ev.kind];
        const pos = ev.kind === 'draw_end' ? 'center' : posOfSeat(ev.seat, map);
        const isBig = ev.kind === 'tsumo' || ev.kind === 'ron' || ev.kind === 'riichi' || ev.kind === 'magic';
        const label = ev.kind === 'magic' ? (ev.card_name || info.text) : info.text;
        activeCallout = {
          text: label,
          cls: info.cls,
          tier: ev.card_tier || '',
          pos,
          seat: ev.seat,
          icon: ev.card_icon || (ev.kind === 'riichi' ? '⚡' : ev.kind === 'tsumo' || ev.kind === 'ron' ? '👑' : ''),
          sub: ev.kind === 'magic' ? (ev.detail || '魔幻效果發動') : (mj.seats?.[ev.seat]?.name || ''),
          cutin: !!info.cutin,
          played: false,
          until: Date.now() + (ev.kind === 'magic' ? 4000 : ev.kind === 'tsumo' || ev.kind === 'ron' ? 1800 : isBig ? 1350 : 1000),
          shake: isBig,
        };
        if (ev.kind === 'tsumo' || ev.kind === 'ron') SFX.win();
        else if (ev.kind === 'magic') SFX.magic();
        else if (ev.kind === 'draw_end') SFX.drawEnd();
        else SFX.call(ev.kind);

        if (calloutTimer) clearTimeout(calloutTimer);
        calloutTimer = setTimeout(() => {
          calloutTimer = 0;
          activeCallout = null;
          for (const id of ['mjCallout', 'mjCutin', 'mjFlash']) {
            const node = document.getElementById(id);
            if (node) node.remove();
          }
        }, activeCallout.until - Date.now() + 30);
      }
    }
  }

  // 快速垃圾話泡泡（每家獨立 3.5 秒，避免重繪重播動畫）
  if (mj.chats && typeof mj.chats === 'object') {
    for (const [sk, c] of Object.entries(mj.chats)) {
      if (!c || typeof c.seq !== 'number') continue;
      if (lastSeenChatSeq[sk] === c.seq) continue;
      lastSeenChatSeq[sk] = c.seq;
      const line = MJ_CHAT_LINES[c.idx];
      if (!line) continue;
      if (activeBubbles[sk]?.timer) clearTimeout(activeBubbles[sk].timer);
      const until = Date.now() + 3500;
      const timer = setTimeout(() => {
        delete activeBubbles[sk];
        const node = document.getElementById(`mjChatBub_${sk}`);
        if (node) node.remove();
      }, 3530);
      activeBubbles[sk] = { text: line, until, played: false, timer };
      sfxTone(740, 0.055, 0.045, 'triangle', 0, 980);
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

  // 快捷開關（自動過／自動摸切）＋已立直自動過牌（有自摸或暗槓時自動停下）
  if (autoActTimer) { clearTimeout(autoActTimer); autoActTimer = 0; }
  if (v.role !== 'seat') return;
  const me = v.me;
  const opts = mj.options || [];
  const mySeat = mj.seats?.[me] || {};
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
  } else if (mj.phase === 'discard' && mj.turn === me && (ui.autoTsumogiri || mySeat.riichi)) {
    if (mj.can_tsumo) {
      // 能自摸時自動停下並關閉自動摸切，絕不錯過胡牌
      ui.autoTsumogiri = false;
    } else if (mySeat.riichi && (mj.can_ankong || []).length > 0) {
      // 立直中摸到可暗槓的牌時停下讓玩家決定
    } else {
      const drawn = mySeat.drawn;
      if (drawn) {
        autoActTimer = setTimeout(() => {
          const cur = H.getView?.();
          const g = cur?.mj;
          const msNow = g?.seats?.[cur.me];
          if (g?.phase === 'discard' && g.turn === cur.me && !g.can_tsumo && msNow?.drawn) {
            if (msNow.riichi && (g.can_ankong || []).length > 0) return;
            H.tbl({ a: 'mjdisc', tile: msNow.drawn, riichi: false, listen: false });
          }
        }, mySeat.riichi ? 520 : 320);
      }
    }
  }
}

function startTimer(v, mj) {
  if (timerIv) { clearInterval(timerIv); timerIv = 0; }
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

    // 結算下一局倒數（全員皆確認或 20 秒後進入下一局）
    const settleBtn = document.getElementById('mjNextBtn');
    if (g.phase === 'settle' && g.settle_deadline && settleBtn) {
      const sleft = Math.max(0, Math.ceil((g.settle_deadline - now) / 1000));
      const seatsArr = g.seats || [];
      const totalN = Math.max(1, seatsArr.length || 4);
      const botCnt = seatsArr.filter(x => x?.bot).length;
      const doneCnt = Math.min(totalN, botCnt + (g.settle_ready || []).length);
      if (settleBtn.disabled) {
        settleBtn.textContent = sleft > 0 ? `已確認（${doneCnt}/${totalN}，${sleft} 秒）` : '進入下一局…';
      } else {
        settleBtn.textContent = sleft > 0 ? `確定下一局（${doneCnt}/${totalN}，${sleft} 秒）` : '進入下一局…';
      }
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
  const humanCnt = (v.seats || []).filter(s => !s?.bot).length;
  const isBrawl = !!mj.brawl || humanCnt > 4;
  const reqBots = Math.max(0, Math.min(7, Number(mj.bots) || 0));
  const targetN = isBrawl ? Math.min(8, Math.max(4, humanCnt + reqBots)) : 4;
  const modeName = (mj.mode === 'jp13' ? '13張日麻' : '16張台麻')
    + (isBrawl ? `・🔥激鬥(${targetN}人)` : '')
    + (mj.magic ? '・✨魔幻' : '');

  box.appendChild(el('div', 'table-status', host
    ? (isBrawl
      ? `你是桌長：激鬥模式（兩副牌・預計 ${targetN} 人開局，可自由增減電腦）`
      : '你是桌長：設定規則後按「開始」（空位由島上 NPC 電腦補滿）')
    : seat ? `等待桌長開始（${modeName}　底 ${mj.base ?? 500}／一台 ${mj.unit ?? 100}）`
      : '觀戰中 · 大廳'));

  const row = el('div', 'mj-lobby-seats' + (targetN > 4 ? ' brawl' : ''));
  for (let i = 0; i < targetN; i++) {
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
    let curMagic = !!mj.magic;
    let curBrawl = isBrawl;
    let curBots = reqBots;
    const sendOpts = (nextMagic = curMagic, nextBrawl = curBrawl, nextBots = curBots) => {
      const mode = form.querySelector('input[name=mjmode]:checked')?.value || mj.mode || 'tw16';
      const base = Math.max(1, +(form.querySelector('[data-k=base]')?.value) || mj.base || 500);
      const unit = Math.max(1, +(form.querySelector('[data-k=unit]')?.value) || mj.unit || 100);
      H.tbl({ a: 'mjopt', mode, magic: !!nextMagic, brawl: !!nextBrawl, bots: nextBots, base, unit });
    };
    const modes = el('div', 'mj-radios');
    for (const [val, lab] of [['tw16', '16張台麻（含花）'], ['jp13', '13張日麻（立直）']]) {
      const labEl = el('label', 'mj-radio');
      const inp = document.createElement('input');
      inp.type = 'radio'; inp.name = 'mjmode'; inp.value = val;
      inp.checked = (mj.mode || 'tw16') === val;
      inp.onchange = () => sendOpts();
      labEl.appendChild(inp);
      labEl.appendChild(document.createTextNode(' ' + lab));
      modes.appendChild(labEl);
    }
    form.appendChild(modes);

    // 激鬥模式開關（4～8 人 × 兩副麻將，一砲多響、自摸通殺、破產轉觀戰）
    const brawlBox = el('button', 'mj-magic-opt mj-brawl-opt' + (curBrawl ? ' on' : ''));
    brawlBox.type = 'button';
    brawlBox.setAttribute('aria-pressed', curBrawl ? 'true' : 'false');
    const bChk = el('span', 'mj-magic-chk', curBrawl ? '✓' : '');
    brawlBox.appendChild(bChk);
    const bTxt = el('div', 'mj-magic-opt-txt');
    bTxt.appendChild(el('div', 'mj-magic-opt-title', '🔥 激鬥模式（4～8 人 × 兩副麻將大亂鬥）'));
    bTxt.appendChild(el('div', 'mj-magic-opt-desc', '開放一砲多響・自摸全場通殺・下家可吃／全場搶碰槓胡・輸光自動轉觀戰'));
    brawlBox.appendChild(bTxt);
    brawlBox.onclick = () => {
      if (humanCnt > 4) {
        H.toast?.('目前已有超過 4 位真人入座，需維持激鬥模式');
        return;
      }
      curBrawl = !curBrawl;
      brawlBox.classList.toggle('on', curBrawl);
      brawlBox.setAttribute('aria-pressed', curBrawl ? 'true' : 'false');
      bChk.textContent = curBrawl ? '✓' : '';
      sendOpts(curMagic, curBrawl, curBots);
    };
    form.appendChild(brawlBox);

    // 激鬥模式：桌長自由調整加入電腦人數（不強制補滿 8 人）
    if (curBrawl) {
      const botBar = el('div', 'mj-brawl-bots');
      const minBots = Math.max(0, 4 - humanCnt);
      const maxBots = Math.max(0, 8 - humanCnt);
      const effBots = Math.max(minBots, Math.min(maxBots, curBots));
      const actualTotal = humanCnt + effBots;
      botBar.appendChild(el('span', 'mj-brawl-bots-lab', `🤖 電腦玩家：${effBots} 位（共 ${actualTotal} 人開局，上限 8 人）`));
      const ctrl = el('div', 'mj-brawl-bots-ctrl');
      const minus = el('button', 'ff-btn small', '－');
      minus.type = 'button';
      minus.disabled = effBots <= minBots;
      minus.onclick = () => {
        curBots = Math.max(minBots, effBots - 1);
        sendOpts(curMagic, curBrawl, curBots);
      };
      const plus = el('button', 'ff-btn small', '＋');
      plus.type = 'button';
      plus.disabled = effBots >= maxBots;
      plus.onclick = () => {
        curBots = Math.min(maxBots, effBots + 1);
        sendOpts(curMagic, curBrawl, curBots);
      };
      ctrl.appendChild(minus);
      ctrl.appendChild(plus);
      botBar.appendChild(ctrl);
      form.appendChild(botBar);
    }

    // 魔幻模式開關（適用 13張日麻／16張台麻，與激鬥模式完全相容）
    const magicBox = el('button', 'mj-magic-opt' + (curMagic ? ' on' : ''));
    magicBox.type = 'button';
    magicBox.setAttribute('aria-pressed', curMagic ? 'true' : 'false');
    const chk = el('span', 'mj-magic-chk', curMagic ? '✓' : '');
    magicBox.appendChild(chk);
    const mTxt = el('div', 'mj-magic-opt-txt');
    mTxt.appendChild(el('div', 'mj-magic-opt-title', '✨ 魔幻模式（每局開局各抽 1 張效果卡）'));
    mTxt.appendChild(el('div', 'mj-magic-opt-desc', '16 種卡型 × 上／中／下三階（共 48 張，每局各家不重複，相容激鬥模式）'));
    magicBox.appendChild(mTxt);
    magicBox.onclick = () => {
      curMagic = !curMagic;
      magicBox.classList.toggle('on', curMagic);
      magicBox.setAttribute('aria-pressed', curMagic ? 'true' : 'false');
      chk.textContent = curMagic ? '✓' : '';
      sendOpts(curMagic, curBrawl, curBots);
    };
    form.appendChild(magicBox);

    const nums = el('div', 'mj-nums');
    for (const [k, lab, def] of [['base', '底', mj.base ?? 500], ['unit', '一台', mj.unit ?? 100]]) {
      const wrap = el('label', 'mj-num');
      wrap.appendChild(document.createTextNode(lab + ' '));
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '1'; inp.max = '100000'; inp.step = '50'; inp.value = def; inp.dataset.k = k;
      inp.onchange = () => sendOpts();
      wrap.appendChild(inp);
      nums.appendChild(wrap);
    }
    form.appendChild(nums);
    const start = el('button', 'ff-btn mj-start-btn', isBrawl ? `🔥 開始激鬥牌局（${targetN} 人）` : '開始牌局（缺人由電腦補）');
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
  } else if ((v.seats?.length || 0) < (v.max || 8)) {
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
// 明星三缺一風：頂部三家 HUD 資訊牌＋桌後大人物立繪＋桌邊立體手牌
// ---------------------------------------------------------------------------
function buildTopHudPlate(pos, abs, v, mj) {
  const ms = mj.seats?.[abs] || {};
  const vs = v.seats?.[abs] || {};
  const name = (ms.name || vs.name || `座位${abs + 1}`).replace(/^電腦・/, '');
  const chips = ms.chips ?? vs.chips ?? 0;
  const turn = mj.turn === abs && mj.phase !== 'settle' && mj.phase !== 'over';
  const plate = el('div', `mj-hud-plate mj-hud-${pos}` + (turn ? ' turn' : ''));

  const topRow = el('div', 'mj-hud-row');
  topRow.appendChild(el('span', 'mj-wind', `${mj.round_wind || '東'}風${seatWind(abs, mj.dealer, mj.winds)}`));
  if (mj.dealer === abs) topRow.appendChild(el('span', 'mj-badge hot', '莊'));
  topRow.appendChild(el('span', 'mj-hud-name', name));
  plate.appendChild(topRow);

  const botRow = el('div', 'mj-hud-row bot');
  botRow.appendChild(el('span', 'mj-hud-chips', `$ ${fmtChips(chips)}`));
  if (ms.riichi) botRow.appendChild(el('span', 'mj-badge riichi', '立直'));
  if (ms.listen) botRow.appendChild(el('span', 'mj-badge', '聽'));
  if (mj.magic) {
    if (ms.has_magic_card) {
      const mb = el('span', 'mj-badge magic', '✨卡');
      mb.title = '持有未發動的魔幻效果卡';
      botRow.appendChild(mb);
    }
    for (const bf of ms.magic_buffs || []) {
      const bm = magicBuffMeta(bf);
      if (bm) {
        const bEl = el('span', 'mj-badge magic-buff', `${bm.icon}${bm.label}`);
        bEl.title = bm.tip;
        botRow.appendChild(bEl);
      }
    }
  }
  plate.appendChild(botRow);
  return plate;
}

function buildSeatedActor(pos, abs, v, mj) {
  const ms = mj.seats?.[abs] || {};
  const vs = v.seats?.[abs] || {};
  const name = ms.name || vs.name || `座位${abs + 1}`;
  const look = ms.look || vs.look;
  const turn = mj.turn === abs && mj.phase !== 'settle' && mj.phase !== 'over';
  const calling = activeCallout && Date.now() < activeCallout.until && activeCallout.seat === abs;
  const wrap = el('div', `mj-actor pos-${pos}` + (turn ? ' turn' : '') + (calling ? ' calling' : ''));
  const bust = el('div', 'mj-actor-bust');
  paintAvatar(bust, look, name, false, { bust: true, pos });
  wrap.appendChild(bust);
  return wrap;
}

function render3dHand(pos, count) {
  const hc = Math.min(17, Math.max(0, count || 0));
  const wrap = el('div', `mj-3d-hand mj-3d-hand-${pos}`);
  for (let k = 0; k < hc; k++) wrap.appendChild(el('div', 'mj-3d-back'));
  return wrap;
}

// ---------------------------------------------------------------------------
// 全螢幕浮層大結算卡（左側胡牌者大頭像＋右側牌型、台型、裡寶與籌碼結算＋彩紙演出）
// ---------------------------------------------------------------------------
function buildSettleOverlay(stage, hr, v, mj, names, doraSet) {
  if (!hr) return;
  const overlay = el('div', 'mj-settle-overlay');
  const isDraw = hr.type === 'draw';

  // 勝利金光彩紙雨
  if (!isDraw) {
    const conf = el('div', 'mj-confetti');
    const cols = ['#ffe57f', '#ff8a65', '#f48fb1', '#80deea', '#c5e1a5', '#ffd54f'];
    for (let i = 0; i < 24; i++) {
      const p = el('span', 'mj-confetti-p');
      p.style.left = `${(i * 4.3 + (i % 3) * 1.7) % 100}%`;
      p.style.background = cols[i % cols.length];
      p.style.animationDelay = `${(i % 8) * 0.14}s`;
      p.style.animationDuration = `${2.0 + (i % 5) * 0.35}s`;
      conf.appendChild(p);
    }
    overlay.appendChild(conf);
  }

  const card = el('div', 'mj-settle-card' + (isDraw ? '' : ' victory'));
  const nSeats = Math.max(1, (mj.seats || []).length || 4);
  const isMultiRon = !isDraw && !!hr.multi_ron && Array.isArray(hr.winners) && hr.winners.length >= 2;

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
  } else if (isMultiRon) {
    left.appendChild(el('div', 'mj-settle-stamp win', `一砲${hr.winners.length}響`));
    const avRow = el('div', 'mj-settle-multi-avs');
    for (const w of hr.winners) {
      const ws = mj.seats?.[w.seat];
      const av = el('div', 'mj-av mj-av-md');
      av.style.background = SEAT_COLS[(w.seat ?? 0) % 4];
      paintAvatar(av, ws?.look || v.seats?.[w.seat]?.look, w.name, v.role === 'seat' && v.me === w.seat);
      avRow.appendChild(av);
    }
    left.appendChild(avRow);
    left.appendChild(el('div', 'mj-settle-who', hr.winners.map(w => w.name).join(' · ')));
    if (lName) left.appendChild(el('div', 'mj-settle-sub', `放槍：${lName}`));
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
  if (isMultiRon) {
    const multiWrap = el('div', 'mj-multi-ron-list');
    for (const w of hr.winners) {
      const wBox = el('div', 'mj-multi-ron-item');
      const wh = el('div', 'mj-multi-ron-head');
      wh.appendChild(el('span', 'mj-multi-ron-name', w.name));
      wh.appendChild(el('span', 'mj-multi-ron-tai', `${w.tai ?? 0} 台`));
      if (mj.mode === 'jp13' && w.han != null) {
        wh.appendChild(el('span', 'mj-settle-meta', `${w.han} 番${w.fu != null ? ` · ${w.fu} 符` : ''}`));
      }
      wBox.appendChild(wh);
      if (w.win_hand?.length || w.win_melds?.length) {
        const hRow = el('div', 'mj-win-hand');
        let markedWin = false;
        for (const t of w.win_hand || []) {
          const isWin = !markedWin && hr.win_tile && t === hr.win_tile;
          if (isWin) markedWin = true;
          hRow.appendChild(tileEl(t, names, { mini: true, win: isWin, dora: doraSet?.has(t) }));
        }
        if (w.win_melds?.length) {
          hRow.appendChild(el('span', 'mj-hand-sep'));
          renderMelds(hRow, w.win_melds, names, true, w.seat, doraSet);
        }
        wBox.appendChild(hRow);
      }
      const wFans = w.fans || w.yaku || [];
      if (wFans.length) {
        const fl = el('div', 'mj-fans');
        for (const f of wFans) {
          const lab = Array.isArray(f) ? `${f[0]}${f[1] != null && f[1] !== true ? ` +${f[1]}` : ''}` : String(f);
          fl.appendChild(el('span', 'mj-fan' + (lab.includes('魔幻') ? ' magic' : ''), lab));
        }
        wBox.appendChild(fl);
      }
      multiWrap.appendChild(wBox);
    }
    right.appendChild(multiWrap);
  } else if (!isDraw) {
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

    // 台型／役種明細（錯落進場）
    const fans = hr.fans || hr.yaku || [];
    if (fans.length) {
      const fl = el('div', 'mj-fans');
      fans.forEach((f, idx) => {
        const lab = Array.isArray(f)
          ? `${f[0]}${f[1] != null && f[1] !== true ? ` +${f[1]}` : ''}`
          : String(f);
        const isMagicFan = lab.includes('魔幻');
        const tag = el('span', 'mj-fan' + (isMagicFan ? ' magic' : ''), lab);
        tag.style.animationDelay = `${Math.min(0.6, idx * 0.06)}s`;
        fl.appendChild(tag);
      });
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

  // 魔幻結算額外說明（含胡牌減免／破魔與流局免罰）
  if (hr.magic_notes?.length) {
    const mn = el('div', 'mj-magic-notes');
    for (const note of hr.magic_notes) mn.appendChild(el('span', 'mj-badge magic-buff', note));
    right.appendChild(mn);
  }

  // 激鬥淘汰公告
  if (mj.brawl && hr.eliminated_names?.length) {
    right.appendChild(el('div', 'mj-brawl-elim-banner', `💀 ${hr.eliminated_names.join('、')} 籌碼歸零，下局起自動轉為觀戰！`));
  }

  // 全場 N 家籌碼收付
  if (hr.pay) {
    const pay = el('div', 'mj-pay-grid' + (nSeats > 4 ? ' brawl' : ''));
    for (let k = 0; k < nSeats; k++) {
      const d = hr.pay[k] ?? hr.pay[String(k)] ?? 0;
      const nm = mj.seats?.[k]?.name || `座位${k + 1}`;
      const chipsNow = hr.chips ? (hr.chips[k] ?? hr.chips[String(k)]) : mj.seats?.[k]?.chips;
      const cls = d > 0 ? 'mj-win' : d < 0 ? 'mj-lose' : 'mj-even';
      const deltaTxt = d > 0 ? `+${fmtChips(d)}` : d < 0 ? `-${fmtChips(-d)}` : '±0';
      const rowEl = el('div', 'mj-pay-row' + (chipsNow === 0 ? ' busted' : ''));
      rowEl.appendChild(el('span', 'mj-pay-name', nm + (chipsNow === 0 ? ' 💀' : '')));
      rowEl.appendChild(el('span', cls, deltaTxt));
      if (chipsNow != null) rowEl.appendChild(el('span', 'mj-pay-bal', `💰 ${fmtChips(chipsNow)}`));
      pay.appendChild(rowEl);
    }
    right.appendChild(pay);
  }

  const foot = el('div', 'mj-settle-foot');
  if (hr.match_over || mj.match_over) {
    foot.appendChild(el('div', 'table-result', mj.brawl ? '🏆 激鬥決戰結束！' : '有人籌碼歸零 · 對局結束'));
  } else if (mj.phase === 'settle' && v.role === 'seat') {
    const ready = (mj.settle_ready || []).includes(v.me);
    const botCnt = (mj.seats || []).filter(x => x?.bot).length;
    const doneCnt = Math.min(nSeats, botCnt + (mj.settle_ready || []).length);
    const sleft = mj.settle_deadline ? Math.max(0, Math.ceil((mj.settle_deadline - Date.now()) / 1000)) : 0;
    const suf = mj.settle_deadline ? `（${doneCnt}/${nSeats}，${sleft} 秒）` : `（${doneCnt}/${nSeats}）`;
    const btn = el('button', 'ff-btn mj-start-btn', (ready ? '已確認' : '確定下一局') + suf);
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
// 智慧動作列＋吃碰／立直／自摸浮動指令框＋快捷加速開關
// ---------------------------------------------------------------------------
function buildActions(box, stage, v, mj, ui, names, claimUnionSet) {
  if (v.role !== 'seat') return;
  const me = v.me;
  const opts = mj.options || [];
  const myTurn = mj.phase === 'discard' && mj.turn === me;
  const claiming = mj.phase === 'claim' && opts.length > 0;
  const doraSet = new Set(mj.dora_tiles || []);

  const byAct = {};
  for (const o of opts) (byAct[o.action] ||= []).push(o);

  const hasTurnCall = myTurn && (
    mj.can_tsumo ||
    (mj.mode === 'jp13' && (mj.riichi_discards || []).length > 0) ||
    (mj.mode === 'tw16' && (mj.listen_discards || []).length > 0) ||
    (mj.can_ankong || []).length > 0 ||
    (mj.can_kakang || []).length > 0
  );

  // 明星三缺一風：宣告期（吃／碰／槓／胡／放棄）與自己回合特殊喊聲（立直／自摸／聽／暗槓／補槓）皆浮動在手牌右上方
  if (claiming) {
    const floatCmd = el('div', 'mj-float-cmd');
    const prog = el('div', 'mj-claim-bar');
    const fill = el('div', 'mj-claim-fill');
    fill.id = 'mjClaimFill';
    prog.appendChild(fill);
    floatCmd.appendChild(prog);

    const multiCombos = [
      ...(byAct.kong || []),
      ...(byAct.pong || []),
      ...(byAct.chow || []),
    ];
    if ((byAct.chow && byAct.chow.length > 1) || multiCombos.length > 1) {
      const picker = el('div', 'mj-chow-picker');
      picker.appendChild(el('span', 'mj-picker-lab', '移過去預覽紅框組合，點擊直接執行：'));
      for (const o of multiCombos) {
        const card = el('button', 'mj-combo-card' + (o.action === 'pong' ? ' pong' : o.action === 'kong' ? ' kong' : ' chow'));
        card.type = 'button';
        card.dataset.comboKey = `${o.action}:${(o.tiles || []).join(',')}`;
        card.appendChild(el('span', 'mj-combo-tag', ACT_LABEL[o.action] || o.action));
        const tilesWrap = el('span', 'mj-combo-tiles');
        for (const t of o.tiles || []) {
          tilesWrap.appendChild(tileEl(t, names, { mini: true, dora: doraSet.has(t) }));
        }
        if (mj.last_discard) {
          tilesWrap.appendChild(el('span', 'mj-combo-plus', '+'));
          tilesWrap.appendChild(tileEl(mj.last_discard, names, { mini: true, last: false, dora: doraSet.has(mj.last_discard) }));
        }
        card.appendChild(tilesWrap);
        card.onmouseenter = () => {
          card.classList.add('hover');
          applyClaimHighlight(stage, o.tiles || [], claimUnionSet);
        };
        card.onmouseleave = () => {
          card.classList.remove('hover');
          applyClaimHighlight(stage, null, claimUnionSet);
        };
        card.onclick = () => H.tbl({ a: 'mjclaim', act: o.action, tiles: o.tiles });
        picker.appendChild(card);
      }
      floatCmd.appendChild(picker);
    }

    const cmdHead = el('div', 'mj-cmd-head', '請選擇：');
    floatCmd.appendChild(cmdHead);
    const cmdRow = el('div', 'mj-cmd-row');
    for (const act of ['chow', 'pong', 'kong', 'hu']) {
      const list = byAct[act];
      if (!list) {
        const dimBtn = el('span', 'mj-cmd-dim', ACT_LABEL[act] || act);
        cmdRow.appendChild(dimBtn);
        continue;
      }
      if (act === 'chow' && list.length > 1) {
        const b = el('button', 'ff-btn mj-act mj-cmd-btn', '吃');
        b.title = '點選上方組合或直接點此吃第一組';
        b.onmouseenter = () => applyClaimHighlight(stage, list[0].tiles || [], claimUnionSet);
        b.onmouseleave = () => applyClaimHighlight(stage, null, claimUnionSet);
        b.onclick = () => H.tbl({ a: 'mjclaim', act: 'chow', tiles: list[0].tiles });
        cmdRow.appendChild(b);
      } else {
        const b = el('button', 'ff-btn mj-act mj-cmd-btn' + (act === 'hu' ? ' hot' : ''), ACT_LABEL[act] || act);
        if (act !== 'hu' && list[0]?.tiles?.length) {
          b.onmouseenter = () => applyClaimHighlight(stage, list[0].tiles, claimUnionSet);
          b.onmouseleave = () => applyClaimHighlight(stage, null, claimUnionSet);
        }
        b.onclick = () => H.tbl({ a: 'mjclaim', act, tiles: list[0].tiles });
        cmdRow.appendChild(b);
      }
    }
    const pass = el('button', 'ff-btn small mj-cmd-pass', '放棄');
    pass.onclick = () => H.tbl({ a: 'mjclaim', act: 'pass' });
    cmdRow.appendChild(pass);
    floatCmd.appendChild(cmdRow);
    stage.appendChild(floatCmd);
  } else if (hasTurnCall) {
    const floatCmd = el('div', 'mj-float-cmd');
    floatCmd.appendChild(el('div', 'mj-cmd-head', ui.riichi ? '請點選要打出的牌完成立直：' : '可宣告操作：'));
    const cmdRow = el('div', 'mj-cmd-row');
    if (mj.can_tsumo) {
      const hu = el('button', 'ff-btn mj-act mj-cmd-btn hot', '自摸！');
      hu.onclick = () => H.tbl({ a: 'mjhu' });
      cmdRow.appendChild(hu);
    }
    if (mj.mode === 'jp13' && mj.riichi_discards?.length) {
      const r = el('button', 'ff-btn mj-act mj-cmd-btn riichi' + (ui.riichi ? ' active' : ''), ui.riichi ? '取消立直' : '立直');
      r.onclick = () => { ui.riichi = !ui.riichi; ui.listen = false; ui.sel = null; ui.selKey = null; H.rebuild(); };
      cmdRow.appendChild(r);
    } else if (mj.mode === 'tw16' && mj.listen_discards?.length) {
      const t = el('button', 'ff-btn mj-act mj-cmd-btn' + (ui.listen ? ' active' : ''), ui.listen ? '取消聽' : '聽');
      t.onclick = () => { ui.listen = !ui.listen; ui.riichi = false; ui.sel = null; ui.selKey = null; H.rebuild(); };
      cmdRow.appendChild(t);
    }
    for (const kt of mj.can_ankong || []) {
      const b = el('button', 'ff-btn mj-act mj-cmd-btn', `暗槓 ${tileLabel(kt, names)}`);
      b.onclick = () => H.tbl({ a: 'mjkong', tile: kt, kind: 'ankong' });
      cmdRow.appendChild(b);
    }
    for (const kt of mj.can_kakang || []) {
      const b = el('button', 'ff-btn mj-act mj-cmd-btn', `補槓 ${tileLabel(kt, names)}`);
      b.onclick = () => H.tbl({ a: 'mjkong', tile: kt, kind: 'kakang' });
      cmdRow.appendChild(b);
    }
    floatCmd.appendChild(cmdRow);
    stage.appendChild(floatCmd);
  }

  const bar = el('div', 'mj-actions');
  if (myTurn) {
    const disc = el('button', 'ff-btn mj-act', ui.riichi ? '立直打牌' : ui.listen ? '聽牌打牌' : '打牌');
    disc.disabled = !ui.sel;
    disc.title = ui.sel ? '也可再點一次選中的牌直接打出' : '點選要打的牌（雙擊可直接打出）';
    disc.onclick = () => {
      if (!ui.sel) return;
      H.tbl({ a: 'mjdisc', tile: ui.sel, riichi: !!ui.riichi, listen: !!ui.listen });
      ui.sel = null; ui.selKey = null; ui.riichi = false; ui.listen = false;
    };
    bar.appendChild(disc);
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
  const nSeats = Math.max(1, (mj.seats || []).length || 4);
  const isBrawlView = nSeats >= 5;
  const msMe = me >= 0 ? (mj.seats?.[me] || {}) : {};
  const hand = (me >= 0 ? (msMe.hand || v.hand) : null) || [];
  const doraSet = new Set(mj.dora_tiles || []);
  const map = relMap(me >= 0 ? me : 0, nSeats);

  if (ui.sel && !hand.includes(ui.sel)) { ui.sel = null; ui.selKey = null; }
  if (ui.phase !== mj.phase || ui.turn !== mj.turn) {
    ui.riichi = false; ui.listen = false; ui.sel = null; ui.selKey = null;
  }
  ui.phase = mj.phase; ui.turn = mj.turn;

  processEventsAndAuto(v, mj, map, ui);

  const myTurn = seat && mj.phase === 'discard' && mj.turn === me;
  const claiming = seat && mj.phase === 'claim' && (mj.options || []).length > 0;

  // 收集可吃／碰／槓的手牌集合，讓手牌紅框突出
  const claimCombos = claiming ? (mj.options || []).filter(o => o.action !== 'hu' && o.tiles?.length) : [];
  const claimUnionSet = new Set();
  for (const o of claimCombos) for (const t of o.tiles || []) claimUnionSet.add(t);

  let status;
  if (!seat) status = `觀戰中 · ${mj.phase === 'claim' ? '宣告中' : mj.phase === 'settle' ? '本局結算' : `輪到 ${mj.seats?.[mj.turn]?.name || ''}`}`;
  else if (mj.phase === 'settle' || mj.phase === 'over') status = '本局結算';
  else if (claiming) status = '輪到你決定：紅框標出可吃／碰／槓手牌，移到組合可預覽';
  else if (myTurn) status = msMe.riichi ? '立直中 · 請打出剛摸進的牌（或自摸）' : '輪到你打牌（點一下預覽聽牌、再點一次直接打出）';
  else status = `輪到 ${mj.seats?.[mj.turn]?.name || '對手'}`;

  const head = el('div', 'mj-head');
  const st = el('div', 'table-status' + (myTurn || claiming ? ' mine' : ''), status + '　');
  const modeLab = (mj.mode === 'jp13' ? '13張日麻' : '16張台麻')
    + (mj.brawl ? `・🔥激鬥${nSeats}人` : '')
    + (mj.magic ? '・✨魔幻' : '');
  st.appendChild(el('span', 'mj-rb-pill wind', `${mj.round_wind || '東'}風·連${mj.renchan || 0}`));
  st.appendChild(el('span', 'mj-rb-pill wall', `剩 ${mj.wall_left ?? '—'} 張`));
  st.appendChild(el('span', 'mj-rb-pill', `${modeLab} 底${mj.base}/${mj.unit}`));
  if (mj.mode === 'jp13' && mj.dora_indicators?.length) {
    const dora = el('span', 'mj-rb-dora');
    dora.appendChild(el('span', 'mj-dora-lab', '寶'));
    for (const t of mj.dora_indicators) dora.appendChild(tileEl(t, names, { mini: true }));
    st.appendChild(dora);
  }
  const tm = el('span', 'mj-timer'); tm.id = 'mjTimer'; st.appendChild(tm);
  head.appendChild(st);
  box.appendChild(head);

  buildVote(box, mj.vote, v, mj);

  const stage = el('div', 'mj-stage mj-s3q'
    + (mj.magic ? ' magic-mode' : '')
    + (isBrawlView ? ' mj-brawl-stage' : '')
    + (activeCallout?.shake && Date.now() < activeCallout.until ? ' shake' : ''));

  const botSeat = mj.seats?.[map.bottom] || {};

  if (isBrawlView) {
    // 5～8 人激鬥大亂鬥：大圓桌環狀配置（逆時針出牌順序一目了然，其他人相對縮小，自己正下方手牌維持大尺寸）
    const ring = el('div', 'mj-brawl-ring');

    // 橢圓紅木綠絨大圓桌＋逆時針流向箭頭環
    const roundTbl = el('div', 'mj-brawl-table');
    roundTbl.innerHTML = `<svg class="mj-brawl-flow" viewBox="0 0 400 240" preserveAspectRatio="none">
      <defs><marker id="mjBrawlArr" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(255,224,130,0.58)"/></marker></defs>
      <path d="M 245 215 A 155 92 0 0 0 345 145" fill="none" stroke="rgba(255,224,130,0.36)" stroke-width="2" stroke-dasharray="5 5" marker-end="url(#mjBrawlArr)"/>
      <path d="M 345 95 A 155 92 0 0 0 245 25" fill="none" stroke="rgba(255,224,130,0.36)" stroke-width="2" stroke-dasharray="5 5" marker-end="url(#mjBrawlArr)"/>
      <path d="M 155 25 A 155 92 0 0 0 55 95" fill="none" stroke="rgba(255,224,130,0.36)" stroke-width="2" stroke-dasharray="5 5" marker-end="url(#mjBrawlArr)"/>
      <path d="M 55 145 A 155 92 0 0 0 155 215" fill="none" stroke="rgba(255,224,130,0.36)" stroke-width="2" stroke-dasharray="5 5" marker-end="url(#mjBrawlArr)"/>
    </svg>`;
    ring.appendChild(roundTbl);

    // 圓心焦點：兩副牌山剩餘張數＋最新打出牌＋自家精簡捨牌河
    const hub = el('div', 'mj-brawl-hub');
    const maxWall = mj.mode === 'tw16' ? 288 : 272;
    const wPct = Math.max(0, Math.min(100, Math.round(((mj.wall_left ?? 0) / maxWall) * 100)));
    hub.appendChild(el('div', 'mj-brawl-wall-tag', `🀄 兩副牌山 · 剩 ${mj.wall_left ?? 0} 張 (${wPct}%)`));
    const lastBox = el('div', 'mj-brawl-last');
    const turnName = mj.seats?.[mj.turn]?.name || '';
    const lastMeta = el('div', 'mj-brawl-last-meta');
    lastMeta.appendChild(el('div', 'mj-brawl-last-who', mj.last_discard && mj.last_discard_seat != null
      ? `${mj.seats?.[mj.last_discard_seat]?.name || `座位${mj.last_discard_seat + 1}`} 打出`
      : `輪到：${turnName || '你'}`));
    lastMeta.appendChild(el('div', 'mj-brawl-dir', '↺ 逆時針出牌'));
    lastBox.appendChild(lastMeta);
    if (mj.last_discard && mj.last_discard_seat != null) {
      lastBox.appendChild(tileEl(mj.last_discard, names, { small: true, last: true, dora: doraSet?.has(mj.last_discard) }));
    }
    hub.appendChild(lastBox);
    if (botSeat.discards?.length || botSeat.riichi) {
      hub.appendChild(renderRiver('bottom', map.bottom, botSeat, mj, names, doraSet));
    }
    ring.appendChild(hub);

    // 環繞 N-1 位對手（逆時針：34° 右下下家 → -214° 左下上家）
    const oppCount = nSeats - 1;
    const startDeg = 34;
    const endDeg = -214;
    const rx = 41.5;
    const ry = 40.5;
    const cx = 50;
    const cy = 53;
    const nowBub = Date.now();

    for (let offset = 1; offset < nSeats; offset++) {
      const abs = (map.bottom + offset) % nSeats;
      const os = mj.seats?.[abs] || {};
      const isTurn = mj.turn === abs && (mj.phase === 'discard' || mj.phase === 'draw');
      const isNextSeat = offset === 1;
      const t = oppCount === 1 ? 0.5 : (offset - 1) / (oppCount - 1);
      const rad = ((startDeg + (endDeg - startDeg) * t) * Math.PI) / 180;
      const x = cx + rx * Math.cos(rad);
      const y = cy + ry * Math.sin(rad);

      const node = el('div', 'mj-brawl-node' + (isTurn ? ' turn' : '') + (os.riichi ? ' riichi' : ''));
      node.style.left = `${x.toFixed(2)}%`;
      node.style.top = `${y.toFixed(2)}%`;

      const pill = el('div', 'mj-brawl-pill');
      pill.appendChild(el('span', 'mj-brawl-ord', String(offset + 1)));

      // 對手垃圾話泡泡直接冒在席位正上方
      const bubData = activeBubbles[String(abs)];
      if (bubData && nowBub < bubData.until) {
        const firstBub = !bubData.played;
        bubData.played = true;
        const bub = el('div', 'mj-chat-bubble pos-brawl' + (firstBub ? '' : ' no-anim'), bubData.text);
        bub.id = `mjChatBub_${abs}`;
        pill.appendChild(bub);
      }

      const av = el('div', 'mj-av mj-av-sm');
      av.style.background = SEAT_COLS[abs % 4];
      paintAvatar(av, os.look || v.seats?.[abs]?.look, os.name, false);
      pill.appendChild(av);

      const meta = el('div', 'mj-brawl-meta');
      const r1 = el('div', 'mj-brawl-r1');
      r1.appendChild(el('span', 'mj-wind', seatWind(abs, mj.dealer, mj.winds, nSeats)));
      if (mj.dealer === abs) r1.appendChild(el('span', 'mj-badge hot', '莊'));
      if (isNextSeat) r1.appendChild(el('span', 'mj-badge next-eat', '下家'));
      r1.appendChild(el('span', 'mj-name', os.name || `座位${abs + 1}`));
      if (os.riichi) r1.appendChild(el('span', 'mj-badge riichi', '立直'));
      if (os.listen) r1.appendChild(el('span', 'mj-badge', '聽'));
      meta.appendChild(r1);

      const r2 = el('div', 'mj-brawl-r2');
      r2.appendChild(el('span', 'mj-chips', `$${fmtChips(os.chips ?? 0)}`));
      r2.appendChild(el('span', 'mj-brawl-hc', `${os.hand_count ?? v.seats?.[abs]?.n ?? 0}張`));
      if (mj.magic && os.has_magic_card) r2.appendChild(el('span', 'mj-badge magic-hold', '✨'));
      meta.appendChild(r2);
      pill.appendChild(meta);
      node.appendChild(pill);

      if (os.melds?.length || os.flowers?.length) {
        const mRow = el('div', 'mj-brawl-melds');
        renderMelds(mRow, os.melds, names, true, abs, doraSet);
        if (os.flowers?.length) {
          for (const f of os.flowers) mRow.appendChild(tileEl(f, names, { mini: true }));
        }
        node.appendChild(mRow);
      }

      // 精簡捨牌河（最新 6 張＋立直棒）
      const discs = os.discards || [];
      if (discs.length || os.riichi) {
        const rWrap = el('div', 'mj-brawl-river' + (os.riichi ? ' has-riichi' : ''));
        if (os.riichi) {
          const stick = el('div', 'mj-riichi-prop pos-top');
          stick.title = '立直棒（1000點）';
          stick.appendChild(el('span', 'mj-riichi-dot'));
          rWrap.appendChild(stick);
        }
        const showDiscs = discs.slice(-6);
        const startIdx = Math.max(0, discs.length - showDiscs.length);
        showDiscs.forEach((tile, k) => {
          const realIdx = startIdx + k;
          const isLast = mj.last_discard_seat === abs && realIdx === discs.length - 1;
          const te = tileEl(tile, names, { mini: true, dora: doraSet?.has(tile), last: isLast });
          if (os.riichi_discard_idx === realIdx) te.classList.add('riichi-disc');
          rWrap.appendChild(te);
        });
        node.appendChild(rWrap);
      }

      ring.appendChild(node);
    }

    stage.appendChild(ring);
  } else {
    // 1. 頂部三家 HUD 資訊牌（上家／對家／下家；2～3 人時自動略過空位）
    const topHud = el('div', 'mj-s3q-tophud');
    topHud.appendChild(map.left >= 0 ? buildTopHudPlate('left', map.left, v, mj) : el('div', 'mj-s3q-empty'));
    topHud.appendChild(map.top >= 0 ? buildTopHudPlate('top', map.top, v, mj) : el('div', 'mj-s3q-empty'));
    topHud.appendChild(map.right >= 0 ? buildTopHudPlate('right', map.right, v, mj) : el('div', 'mj-s3q-empty'));
    stage.appendChild(topHud);

    // 2. 三位大人物立繪
    const actors = el('div', 'mj-s3q-actors');
    if (map.left >= 0) actors.appendChild(buildSeatedActor('left', map.left, v, mj));
    if (map.top >= 0) actors.appendChild(buildSeatedActor('top', map.top, v, mj));
    if (map.right >= 0) actors.appendChild(buildSeatedActor('right', map.right, v, mj));
    stage.appendChild(actors);

    // 3. 2.5D 大梯形經典綠絨透視牌桌
    const persp = el('div', 'mj-s3q-persp');
    const felt = el('div', 'mj-felt mj-s3q-table');

    const topSeat = map.top >= 0 ? (mj.seats?.[map.top] || {}) : {};
    const leftSeat = map.left >= 0 ? (mj.seats?.[map.left] || {}) : {};
    const rightSeat = map.right >= 0 ? (mj.seats?.[map.right] || {}) : {};

    const wallLeft = Math.max(0, mj.wall_left ?? 0);
    const perSide = 12;
    const cap = perSide * 2;
    const rightTiles = Math.min(cap, wallLeft);
    const topTiles = Math.min(cap, Math.max(0, wallLeft - cap));
    const leftTiles = Math.min(cap, Math.max(0, wallLeft - cap * 2));
    const botTiles = Math.min(cap, Math.max(0, wallLeft - cap * 3));

    const renderPubInto = (parent, seatObj, seatIdx) => {
      if (!(seatObj.melds?.length || seatObj.flowers?.length)) return;
      const pub = el('div', 'mj-3d-pub');
      renderMelds(pub, seatObj.melds, names, true, seatIdx, doraSet);
      if (seatObj.flowers?.length) {
        const fl = el('div', 'mj-flowers');
        for (const t of seatObj.flowers) fl.appendChild(tileEl(t, names, { mini: true }));
        pub.appendChild(fl);
      }
      parent.appendChild(pub);
    };

    const edgeTop = el('div', 'mj-3d-edge mj-3d-edge-top');
    if (map.top >= 0) {
      edgeTop.appendChild(render3dHand('top', topSeat.hand_count ?? v.seats?.[map.top]?.n ?? 0));
      renderPubInto(edgeTop, topSeat, map.top);
    }
    felt.appendChild(edgeTop);

    const feltMid = el('div', 'mj-felt-mid mj-s3q-mid');

    const edgeLeft = el('div', 'mj-3d-edge mj-3d-edge-left');
    if (map.left >= 0) {
      edgeLeft.appendChild(render3dHand('left', leftSeat.hand_count ?? v.seats?.[map.left]?.n ?? 0));
      renderPubInto(edgeLeft, leftSeat, map.left);
    }
    feltMid.appendChild(edgeLeft);

    const wallFrame = el('div', 'mj-wall-frame');
    wallFrame.appendChild(renderWallEdge('top', topTiles, perSide, true));

    const wallMid = el('div', 'mj-wall-mid');
    wallMid.appendChild(renderWallEdge('left', leftTiles, perSide, false));

    const sea = el('div', 'mj-s3q-sea');
    sea.appendChild(map.top >= 0 ? renderRiver('top', map.top, topSeat, mj, names, doraSet) : el('div', 'mj-river mj-river-top'));
    const seaMid = el('div', 'mj-s3q-sea-mid');
    seaMid.appendChild(map.left >= 0 ? renderRiver('left', map.left, leftSeat, mj, names, doraSet) : el('div', 'mj-river mj-river-left'));
    seaMid.appendChild(el('div', 'mj-s3q-sea-open'));
    seaMid.appendChild(map.right >= 0 ? renderRiver('right', map.right, rightSeat, mj, names, doraSet) : el('div', 'mj-river mj-river-right'));
    sea.appendChild(seaMid);
    sea.appendChild(renderRiver('bottom', map.bottom, botSeat, mj, names, doraSet));

    wallMid.appendChild(sea);
    wallMid.appendChild(renderWallEdge('right', rightTiles, perSide, true));
    wallFrame.appendChild(wallMid);

    if (botTiles > 0) wallFrame.appendChild(renderWallEdge('bottom', botTiles, perSide, false));
    feltMid.appendChild(wallFrame);

    const edgeRight = el('div', 'mj-3d-edge mj-3d-edge-right');
    if (map.right >= 0) {
      edgeRight.appendChild(render3dHand('right', rightSeat.hand_count ?? v.seats?.[map.right]?.n ?? 0));
      renderPubInto(edgeRight, rightSeat, map.right);
    }
    feltMid.appendChild(edgeRight);

    felt.appendChild(feltMid);
    persp.appendChild(felt);
    stage.appendChild(persp);
  }

  // 4. 下方前景：自家大張立體手牌直接壓在牌桌前緣，下方緊貼自家 HUD 與魔幻卡槽
  const self = el('div', 'mj-self-seat mj-s3q-self' + (myTurn ? ' turn' : '') + (claiming ? ' claiming' : ''));
  const ms = botSeat;
  const selfTop = el('div', 'mj-self-top');
  const info = el('div', 'mj-info');
  const meta = el('div', 'mj-meta');
  const line = el('div', 'mj-line');
  line.appendChild(el('span', 'mj-wind', `${mj.round_wind || '東'}風${seatWind(map.bottom, mj.dealer, mj.winds)}`));
  if (mj.dealer === map.bottom) line.appendChild(el('span', 'mj-badge hot', '莊'));
  line.appendChild(el('span', 'mj-name', (ms.name || v.seats?.[map.bottom]?.name || '我') + (seat && me === map.bottom ? '（你）' : '')));
  if (ms.riichi) line.appendChild(el('span', 'mj-badge riichi', '立直'));
  if (ms.listen) line.appendChild(el('span', 'mj-badge', '聽'));
  if (ms.furiten) line.appendChild(el('span', 'mj-badge danger', '振聽'));
  if (mj.magic) {
    for (const bf of ms.magic_buffs || []) {
      const bm = magicBuffMeta(bf);
      if (bm) {
        const bEl = el('span', 'mj-badge magic-buff', `${bm.icon}${bm.label}`);
        bEl.title = bm.tip;
        line.appendChild(bEl);
      }
    }
  }
  meta.appendChild(line);
  meta.appendChild(el('div', 'mj-chips', `$ ${fmtChips(ms.chips ?? 0)}`));
  info.appendChild(meta);
  selfTop.appendChild(info);

  renderMelds(selfTop, ms.melds, names, false, map.bottom, doraSet);
  if (ms.flowers?.length) {
    const fl = el('div', 'mj-flowers');
    for (const t of ms.flowers) fl.appendChild(tileEl(t, names, { small: true }));
    selfTop.appendChild(fl);
  }

  // 魔幻模式：玩家本局抽到的效果卡（下藍／中紫／上金）
  if (mj.magic && seat && me === map.bottom && ms.magic_card) {
    const mc = ms.magic_card;
    const tierCls = `tier-${mc.tier || 'low'}`;
    const lockedRiichi = ms.riichi && (mc.id === 'swap' || mc.id === 'mulligan' || mc.id === 'rewind' || mc.id === 'heist');
    const canUse = myTurn && !mc.used && !lockedRiichi;
    const cardDock = el('div', `mj-magic-card ${tierCls}` + (mc.used ? ' used' : canUse ? ' ready' : ''));
    cardDock.title = mc.desc || '';
    cardDock.appendChild(el('span', 'mj-mc-icon', mc.icon || '✨'));
    const mcBody = el('div', 'mj-mc-body');
    const nameRow = el('div', 'mj-mc-name-row');
    nameRow.appendChild(el('span', 'mj-mc-name', mc.name || '魔幻卡'));
    if (mc.tier_label) nameRow.appendChild(el('span', `mj-tier-pill ${tierCls}`, mc.tier_label));
    mcBody.appendChild(nameRow);
    const descTxt = mc.used
      ? '本局已發動'
      : (lockedRiichi ? '立直中無法發動此卡' : (mc.id === 'swap' && ui.sel ? `將換掉 ${tileLabel(ui.sel, names)}` : mc.desc));
    mcBody.appendChild(el('div', 'mj-mc-desc', descTxt));
    cardDock.appendChild(mcBody);
    const useBtn = el('button', 'ff-btn small mj-mc-btn', mc.used ? '已使用' : '發動');
    useBtn.disabled = !canUse;
    useBtn.onclick = () => {
      H.tbl({ a: 'mjcard', tile: mc.id === 'swap' ? (ui.sel || ms.drawn || null) : null });
      if (mc.id === 'swap') { ui.sel = null; ui.selKey = null; }
    };
    cardDock.appendChild(useBtn);
    selfTop.appendChild(cardDock);
  }
  self.appendChild(selfTop);

  // 魔幻效果資訊列（透視／窺手／聽牌雷達／安全避難／乾坤互換專屬情報）
  const hasMagicInfo = mj.magic && seat && me === map.bottom && (
    ms.magic_peek?.length || ms.magic_reveal?.tiles?.length ||
    ms.magic_radar?.length || ms.magic_safe_tiles?.length || ms.magic_note
  );
  if (hasMagicInfo) {
    const infoBar = el('div', 'mj-magic-info');
    if (ms.magic_peek?.length) {
      infoBar.appendChild(el('span', 'mj-mi-lab', '👁️ 牌山預視：'));
      for (const t of ms.magic_peek) infoBar.appendChild(tileEl(t, names, { mini: true, dora: doraSet.has(t) }));
    }
    if (ms.magic_reveal?.tiles?.length) {
      infoBar.appendChild(el('span', 'mj-mi-lab', `🔮 ${ms.magic_reveal.name || '對手'} 手牌：`));
      for (const t of ms.magic_reveal.tiles) infoBar.appendChild(tileEl(t, names, { mini: true, dora: doraSet.has(t) }));
    }
    if (ms.magic_radar?.length) {
      infoBar.appendChild(el('span', 'mj-mi-lab', '📡 聽牌雷達：'));
      for (const r of ms.magic_radar) {
        const txt = typeof r === 'string' ? r : `${r.name || ''} ${r.tenpai ? '已聽牌' : '未聽'}`;
        const isDanger = txt.includes('已聽牌');
        infoBar.appendChild(el('span', 'mj-mi-chip' + (isDanger ? ' danger' : ''), txt));
      }
    }
    if (ms.magic_safe_tiles?.length) {
      infoBar.appendChild(el('span', 'mj-mi-lab', '🧊 推薦安牌：'));
      for (const t of ms.magic_safe_tiles) infoBar.appendChild(tileEl(t, names, { mini: true }));
    }
    if (ms.magic_note) {
      infoBar.appendChild(el('span', 'mj-mi-chip', `🌀 ${ms.magic_note}`));
    }
    self.appendChild(infoBar);
  }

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
    const safeSet = new Set(ms.magic_safe_tiles || []);

    const onHover = tile => {
      highlightSameTile(stage, tile || ui.sel);
      if (claiming && claimUnionSet.size) {
        if (tile && claimUnionSet.has(tile)) {
          const matchCombo = claimCombos.find(o => (o.tiles || []).includes(tile));
          if (matchCombo) applyClaimHighlight(stage, matchCombo.tiles, claimUnionSet);
        } else {
          applyClaimHighlight(stage, null, claimUnionSet);
        }
      }
    };

    const renderHandTile = (t, key, isDrawn) => {
      const lockedByRiichi = myTurn && ms.riichi && separatedDrawn && !isDrawn;
      const lockedByMode = myTurn && allowedSet && !allowedSet.has(t);
      const dimmed = !!(lockedByRiichi || lockedByMode);
      const lit = !!(myTurn && allowedSet && allowedSet.has(t));
      const clickable = myTurn && !dimmed;
      const selected = ui.selKey === key;
      const tNode = tileEl(t, names, {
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
      });
      if (safeSet.has(t)) {
        tNode.classList.add('safe-tile');
        tNode.appendChild(el('span', 'mj-safe-tag', '安'));
      }
      // 可吃碰時，若這張牌正好只對應一個吃／碰／槓組合，直接點該紅框牌也能快速執行
      if (claiming && claimUnionSet.has(t)) {
        const matching = claimCombos.filter(o => (o.tiles || []).includes(t));
        if (matching.length === 1) {
          tNode.classList.add('click');
          tNode.title = `點擊直接${ACT_LABEL[matching[0].action] || ''}`;
          tNode.onclick = () => H.tbl({ a: 'mjclaim', act: matching[0].action, tiles: matching[0].tiles });
        }
      }
      row.appendChild(tNode);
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

  // 華麗演出浮層：僅首次出現播放閃光與進場動畫，後續重繪保持靜止不再重複跳動
  if (activeCallout && Date.now() < activeCallout.until) {
    const firstShow = !activeCallout.played;
    activeCallout.played = true;
    if (activeCallout.cutin) {
      const tierSuffix = activeCallout.tier ? ` tier-${activeCallout.tier}` : '';
      if (firstShow) {
        const flash = el('div', `mj-flash ${activeCallout.cls}${tierSuffix}`);
        flash.id = 'mjFlash';
        stage.appendChild(flash);
      }

      const cutin = el('div', `mj-cutin ${activeCallout.cls}${tierSuffix}` + (firstShow ? '' : ' no-anim'));
      cutin.id = 'mjCutin';
      cutin.appendChild(el('div', 'mj-cutin-rays'));

      const actorIdx = activeCallout.seat ?? 0;
      const actorSeat = mj.seats?.[actorIdx] || {};
      const avWrap = el('div', 'mj-cutin-av');
      const av = el('div', 'mj-av mj-av-xl');
      av.style.background = SEAT_COLS[actorIdx % 4];
      paintAvatar(av, actorSeat.look || v.seats?.[actorIdx]?.look, actorSeat.name, v.role === 'seat' && v.me === actorIdx, { bust: true, pos: 'top' });
      avWrap.appendChild(av);
      cutin.appendChild(avWrap);

      const txtWrap = el('div', 'mj-cutin-txt');
      if (activeCallout.sub) txtWrap.appendChild(el('div', 'mj-cutin-sub', activeCallout.sub));
      const title = el('div', 'mj-cutin-title');
      if (activeCallout.icon) title.appendChild(el('span', 'mj-cutin-icon', activeCallout.icon));
      title.appendChild(document.createTextNode(activeCallout.text));
      txtWrap.appendChild(title);
      cutin.appendChild(txtWrap);

      if (firstShow) {
        const sparks = el('div', 'mj-fx-sparks');
        for (let k = 0; k < 10; k++) {
          const sp = el('span', 'mj-spark');
          sp.style.setProperty('--ang', `${k * 36}deg`);
          sp.style.animationDelay = `${(k % 4) * 0.04}s`;
          sparks.appendChild(sp);
        }
        cutin.appendChild(sparks);
      }
      stage.appendChild(cutin);
    } else {
      const co = el('div', `mj-callout mj-callout-${activeCallout.pos} ${activeCallout.cls}` + (firstShow ? '' : ' no-anim'));
      co.id = 'mjCallout';
      if (firstShow) co.appendChild(el('span', 'mj-fx-burst'));
      co.appendChild(el('span', 'mj-callout-txt', activeCallout.text));
      stage.appendChild(co);
    }
  }

  // 四方位玩家快速垃圾話泡泡（激鬥 5～8 人視角對手泡泡已掛在各對手卡上，此處只補自家泡泡）
  const nowChat = Date.now();
  const bubPositions = isBrawlView ? ['bottom'] : ['top', 'left', 'right', 'bottom'];
  for (const pos of bubPositions) {
    const abs = map[pos];
    if (abs < 0) continue;
    const b = activeBubbles[String(abs)];
    if (!b || nowChat >= b.until) continue;
    const firstBub = !b.played;
    b.played = true;
    const bub = el('div', `mj-chat-bubble pos-${pos}` + (firstBub ? '' : ' no-anim'), b.text);
    bub.id = `mjChatBub_${abs}`;
    stage.appendChild(bub);
  }

  // 可拖曳快速垃圾話按鈕＋零捲動浮出面板（入座玩家顯示）
  if (seat) buildTrashTalkWidget(stage, v, ui);

  // 全螢幕浮層大結算卡
  if (mj.hand_result && (mj.phase === 'settle' || mj.phase === 'over')) {
    buildSettleOverlay(stage, mj.hand_result, v, mj, names, doraSet);
  }

  box.appendChild(stage);

  // 若已經有選中牌，初始就高亮同牌；若在宣告期，初始紅框突出所有可吃／碰／槓手牌
  if (ui.sel) highlightSameTile(stage, ui.sel);
  if (claiming && claimUnionSet.size) applyClaimHighlight(stage, null, claimUnionSet);

  buildActions(box, stage, v, mj, ui, names, claimUnionSet);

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

/** 可拖曳「💬 嗆聲」按鈕＋5 分類零捲動彈出面板（拖動後保持原位直到玩家離席） */
function buildTrashTalkWidget(stage, v, ui) {
  const anchor = el('div', 'mj-tt-anchor');
  if (chatPosMem) {
    anchor.style.left = `${chatPosMem.rx}%`;
    anchor.style.top = `${chatPosMem.ry}%`;
    anchor.style.right = 'auto';
    anchor.style.bottom = 'auto';
  }

  const fab = el('button', 'mj-tt-fab', '💬 嗆聲');
  fab.type = 'button';
  fab.title = '點擊開啟快速垃圾話；按住可拖曳到任意順手位置';
  if (Date.now() < chatCdUntil) fab.classList.add('cd');
  anchor.appendChild(fab);

  const pop = el('div', 'mj-tt-pop' + (ui.chatOpen ? ' open' : ''));
  const tabs = el('div', 'mj-tt-tabs');
  const list = el('div', 'mj-tt-list');
  pop.appendChild(tabs);
  pop.appendChild(list);
  anchor.appendChild(pop);

  function updatePopDir() {
    let curRx = chatPosMem ? chatPosMem.rx : 85;
    let curRy = chatPosMem ? chatPosMem.ry : 88;
    const sr = stage.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    if (sr.width > 0 && sr.height > 0 && ar.width > 0) {
      curRx = ((ar.left + ar.width / 2 - sr.left) / sr.width) * 100;
      curRy = ((ar.top + ar.height / 2 - sr.top) / sr.height) * 100;
    }
    pop.classList.toggle('open-down', curRy < 46);
    pop.classList.toggle('open-right', curRx < 48);
  }

  function renderPop() {
    const catIdx = Number.isInteger(ui.chatCat) && ui.chatCat >= 0 && ui.chatCat < MJ_CHAT_CATS.length ? ui.chatCat : 0;
    ui.chatCat = catIdx;
    tabs.innerHTML = '';
    MJ_CHAT_CATS.forEach((c, ci) => {
      const tb = el('button', 'mj-tt-tab' + (ci === catIdx ? ' active' : ''), c.name);
      tb.type = 'button';
      tb.onclick = (ev) => {
        ev.stopPropagation();
        ui.chatCat = ci;
        renderPop();
      };
      tabs.appendChild(tb);
    });
    list.innerHTML = '';
    let baseIdx = 0;
    for (let k = 0; k < catIdx; k++) baseIdx += MJ_CHAT_CATS[k].lines.length;
    MJ_CHAT_CATS[catIdx].lines.forEach((txt, li) => {
      const globalIdx = baseIdx + li;
      const item = el('button', 'mj-tt-item', txt);
      item.type = 'button';
      item.onclick = (ev) => {
        ev.stopPropagation();
        const now = Date.now();
        if (now < chatCdUntil) {
          H.toast?.('講太快啦，稍等一下');
          return;
        }
        chatCdUntil = now + 2000;
        ui.chatOpen = false;
        pop.classList.remove('open');
        fab.classList.add('cd');
        setTimeout(() => fab.classList.remove('cd'), 2000);
        H.tbl({ a: 'mjchat', idx: globalIdx });
      };
      list.appendChild(item);
    });
  }

  // Pointer Events 拖曳＋點擊分離（移動 > 5px 視為拖曳，位置記在 chatPosMem 直到離席）
  let drag = null;
  fab.onpointerdown = (e) => {
    if (e.button != null && e.button !== 0) return;
    const sr = stage.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    drag = {
      pid: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      ox: ar.left - sr.left,
      oy: ar.top - sr.top,
      sw: sr.width,
      sh: sr.height,
      aw: ar.width || 88,
      ah: ar.height || 34,
      moved: false,
    };
    try { fab.setPointerCapture(e.pointerId); } catch (_) {}
  };

  fab.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) > 5) {
      drag.moved = true;
      anchor.classList.add('dragging');
    }
    if (!drag.moved) return;
    const nx = Math.max(8, Math.min(drag.sw - drag.aw - 8, drag.ox + dx));
    const ny = Math.max(8, Math.min(drag.sh - drag.ah - 8, drag.oy + dy));
    anchor.style.left = `${nx}px`;
    anchor.style.top = `${ny}px`;
    anchor.style.right = 'auto';
    anchor.style.bottom = 'auto';
    drag.nx = nx;
    drag.ny = ny;
    updatePopDir();
  };

  function endDrag(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag;
    drag = null;
    anchor.classList.remove('dragging');
    try { fab.releasePointerCapture(e.pointerId); } catch (_) {}
    if (d.moved && typeof d.nx === 'number' && d.sw > 0 && d.sh > 0) {
      const rx = Math.max(1, Math.min(92, Math.round(((d.nx / d.sw) * 100) * 10) / 10));
      const ry = Math.max(2, Math.min(90, Math.round(((d.ny / d.sh) * 100) * 10) / 10));
      chatPosMem = { rx, ry };
      anchor.style.left = `${rx}%`;
      anchor.style.top = `${ry}%`;
      updatePopDir();
    } else {
      ui.chatOpen = !ui.chatOpen;
      pop.classList.toggle('open', ui.chatOpen);
      if (ui.chatOpen) {
        renderPop();
        updatePopDir();
      }
    }
  }

  fab.onpointerup = endDrag;
  fab.onpointercancel = endDrag;

  renderPop();
  stage.appendChild(anchor);
  updatePopDir();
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
