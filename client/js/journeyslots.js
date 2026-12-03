// ── 西遊取經・火焰山（t92）── 6×5 全盤消除＋連鎖掉落＋三昧真火最高 ×500＋取經免費路線＋師徒問答＋破框演出
// 規則與結算全在伺服器（worker/src/index.js 的 jy*、tools/dev_server.py 的 jy_*）；動畫用 setInterval + performance.now()，不靠 rAF（相容 Discord iframe）。

let D = null;
export function initJourneySlots(deps) { D = deps; }

const JY_NM = {
  spider: '蜘蛛精', rat: '老鼠精', fish: '魚精', scorpion: '蝎子精', bull: '牛魔小兵',
  sandy: '沙僧', bajie: '八戒', wukong: '悟空', tangseng: '唐僧',
  sutra: '經書', fire: '三昧真火',
};
const JY_DESTINY_NM = { sandy: '沙僧', bajie: '豬八戒', wukong: '孫悟空', tangseng: '唐僧' };
const JY_STATIONS = ['長安', '五行山', '高老莊', '火焰山', '西天'];
const JY_ORDER = ['tangseng', 'wukong', 'bajie', 'sandy', 'bull', 'scorpion', 'fish', 'rat', 'spider'];
const JY_TICK = 22, JY_GAP = 4, JY_PAD = 7;
const JY_TEST_CHIPS = 5000000;

/** mock／本機（非 Discord iframe）才顯示測試鈕；正式玩家看不到。 */
function jyIsTestUi() {
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('mock') === '1') return true;
    if (q.has('frame_id')) return false;
    const h = location.hostname;
    return h === 'localhost' || h === '127.0.0.1';
  } catch { return false; }
}

function jyEnsureTestChips() {
  if (!jyIsTestUi() || !D?.S) return false;
  // 登入正式帳號的 XP 伺服器路徑不偷偷灌水；mock／訪客本機可補
  if (D.xpServer?.() && D.S.discordUser?.id && D.S.discordUser.id !== 'mock-0000' && D.S.session) return false;
  if ((D.S.chips || 0) >= 2000000) return false;
  D.S.chips = JY_TEST_CHIPS;
  D.chipsSave?.();
  return true;
}

function jyDemo(mode) {
  const S = D.S, v = S.tableView, M = S.jy;
  if (!jyIsTestUi() || !v || v.game !== 'journeyslots' || v.role !== 'seat' || !M) return;
  if (M.anim) jyFinish();
  M.pending = true; M.buyOpen = false; M.payOpen = false;
  clearTimeout(M.guard); M.guard = setTimeout(() => { M.pending = false; D.buildTable(); }, 4000);
  S.net?.tbl?.({ a: 'jydemo', mode, bet: S.jyBet || 200 });
  D.buildTable();
}

function jyCell() {
  const h = window.innerHeight || 800, w = window.innerWidth || 1200;
  const maxW = Math.min(440, w * 0.56);
  const maxH = h * 0.88 - 320;
  return Math.max(46, Math.min(62, Math.floor((maxW - JY_GAP * 5 - JY_PAD * 2) / 6), Math.floor((maxH - JY_GAP * 4 - JY_PAD * 2) / 5)));
}
function jyPickBet(bets) {
  const S = D.S;
  if ((bets || []).includes(S.jyBet)) return S.jyBet;
  if ((bets || []).includes(200)) return 200;
  return (bets || [])[0] || 200;
}
function jyFitBet(chips, bets) {
  const list = (bets || []).filter(n => n <= chips);
  if (!list.length) return null;
  return list.includes(D.S.jyBet) ? D.S.jyBet : list[list.length - 1];
}
function jyClearSpin(M) {
  if (!M) return;
  clearInterval(M.iv); M.iv = 0;
  clearTimeout(M.to); M.to = 0;
  clearTimeout(M.guard); M.guard = 0;
  clearTimeout(M.autoTo); M.autoTo = 0;
}
export function jyStop() {
  jyFxClear();
  jyVoiceStop();
  while (JY_CUT_Q.length) JY_CUT_Q.shift().resolve?.();
  jyCutClear(false);
  if (!D?.S?.jy) return;
  jyClearSpin(D.S.jy);
  D.S.jy.anim = null; D.S.jy.pending = false; D.S.jy.auto = 0; D.S.jy.fsAuto = false; D.S.jy.payOpen = false; D.S.jy.buyOpen = false; D.S.jy.quizOpen = false;
}
export function jyOnErr() {
  const M = D?.S?.jy; if (!M) return;
  M.pending = false; M.auto = 0; M.fsAuto = false; jyClearSpin(M);
  if (D.S.tableOpen && D.S.tableView?.game === 'journeyslots' && !M.anim) D.buildTable();
}

// ── 古埃及雷暴 WebAudio 音效（連消遞增音階、三昧真火雷擊、戰神號角、天雷轟鳴）──
let _jyNoise = null;
function ac() { return D?.marySfxCtx ? D.marySfxCtx() : null; }
function jyNoise(c) {
  if (_jyNoise && _jyNoise.sampleRate === c.sampleRate) return _jyNoise;
  const len = Math.floor(c.sampleRate * 0.45), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.14));
  return (_jyNoise = buf);
}
function jySfxDrop() {
  const c = ac(); if (!c) return;
  const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(75, t + 0.14);
  g.gain.setValueAtTime(0.24, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.17);
}
function jySfxPop(chainIdx = 0) {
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
function jySfxThunder(vol = 0.36) {
  const c = ac(); if (!c) return;
  const t = c.currentTime;
  const ns = c.createBufferSource(); ns.buffer = jyNoise(c);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(1600, t); lp.frequency.exponentialRampToValueAtTime(180, t + 0.42);
  const ng = c.createGain(); ng.gain.setValueAtTime(vol, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.44);
  ns.connect(lp); lp.connect(ng); ng.connect(c.destination); ns.start(t); ns.stop(t + 0.45);
  const o = c.createOscillator(), g = c.createGain();
  o.type = 'sawtooth'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.32);
  g.gain.setValueAtTime(vol * 0.65, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.36);
}
function jySfxFanfare() {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime;
  [[440, 0, .12], [554, .1, .12], [659, .2, .14], [880, .34, .34], [830, .52, .12], [880, .66, .45]].forEach(([f, d, l]) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t0 + d);
    g.gain.setValueAtTime(0.09, t0 + d); g.gain.exponentialRampToValueAtTime(0.001, t0 + d + l);
    o.connect(g); g.connect(c.destination); o.start(t0 + d); o.stop(t0 + d + l + 0.02);
  });
}
function jySfxCoin() {
  const c = ac(); if (!c) return;
  const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(1380 + Math.random() * 280, t);
  g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.065);
}

// ── 商業級古埃及高畫質 PNG 符號與立繪資產預載（支援 window.__JY_ASSETS 給獨立預覽頁離線注入）──
const JY_IMG = {};
const JY_ASSET_KEYS = [
  'spider', 'rat', 'fish', 'scorpion', 'bull', 'sandy', 'bajie', 'wukong', 'tangseng', 'sutra',
  'fire_1', 'fire_2', 'fire_3', 'fire_4', 'journey_burst',
];
let _jyAssetsStarted = false;
function jyEnsureAssets() {
  if (_jyAssetsStarted) return;
  _jyAssetsStarted = true;
  const map = (typeof window !== 'undefined' && window.__JY_ASSETS) || null;
  for (const k of JY_ASSET_KEYS) {
    const im = new Image();
    im.onload = () => {
      if (document.querySelector('canvas.jy-board')) jyDrawBoard();
    };
    im.src = (map && map[k]) ? map[k] : `assets/games/journeyslots/${k}.png`;
    JY_IMG[k] = im;
  }
}
function jyImgReady(k) {
  const im = JY_IMG[k];
  return (im && im.complete && im.naturalWidth > 0) ? im : null;
}

// ── 日文短語音＋商用過場（短句機台風，非長篇朗讀）──
const JY_CUTS = {
  fs: { jp: '取経、スタート！', cn: '取經開始！', sub: '西遊取經・免費遊戲', hero: 'wukong', theme: 'gold', voice: 'fs', dur: 3200 },
  flame: { jp: 'かえんざん、到着！', cn: '火焰山到着！', sub: '真火升溫・站點', hero: 'bull', theme: 'fire', voice: 'flame', dur: 3000 },
  west: { jp: 'さいてん、とうたつ！', cn: '西天到達！', sub: '功德圓滿', hero: 'tangseng', theme: 'gold', voice: 'west', dur: 3200 },
  expand: { jp: 'きょうてん、てんかい！', cn: '經書展開！', sub: '天命師徒降臨', hero: 'sutra', theme: 'sutra', voice: 'expand', dur: 3000 },
  burst: { jp: 'だいあたり！', cn: '大當り！', sub: '破屏衝擊', hero: 'journey_burst', theme: 'burst', voice: 'burst', dur: 2800 },
  quiz: { jp: 'しと、もんどう！', cn: '師徒問答！', sub: '答對加倍・答錯沒有', hero: 'tangseng', theme: 'quiz', voice: 'quiz', dur: 2600 },
  quiz_win: { jp: 'せいかい！', cn: '正解！', sub: '獎勵加倍', hero: 'wukong', theme: 'win', voice: 'quiz_win', dur: 2400 },
  quiz_lose: { jp: 'ざんねん！', cn: '残念！', sub: '這次沒中', hero: 'bajie', theme: 'lose', voice: 'quiz_lose', dur: 2400 },
};
const JY_CUT_Q = [];
let JY_CUT_BUSY = false, JY_CUT_EL = null, JY_CUT_IV = 0, JY_CUT_TO = 0, JY_CUT_DONE = null, JY_VOICE = null;
const JY_VOICE_CACHE = {};

function jyCutBusy() { return JY_CUT_BUSY || JY_CUT_Q.length > 0; }

function jyVoiceStop() {
  if (JY_VOICE) { try { JY_VOICE.pause(); JY_VOICE.currentTime = 0; } catch {} JY_VOICE = null; }
  try { window.speechSynthesis?.cancel(); } catch {}
}

function jyVoicePlay(key) {
  jyVoiceStop();
  D?.sfxWake?.();
  const src = `assets/games/journeyslots/voice/${key}.mp3`;
  let a = JY_VOICE_CACHE[key];
  if (!a) { a = new Audio(src); a.preload = 'auto'; JY_VOICE_CACHE[key] = a; }
  a.volume = 0.92;
  try { a.currentTime = 0; } catch {}
  JY_VOICE = a;
  const p = a.play();
  if (p && p.catch) p.catch(() => jyVoiceFallback(key));
}

function jyVoiceFallback(key) {
  const def = Object.values(JY_CUTS).find(c => c.voice === key) || JY_CUTS[key];
  const text = def?.jp; if (!text || !window.speechSynthesis) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP'; u.rate = 1.08; u.pitch = 1.05; u.volume = 1;
    const vs = speechSynthesis.getVoices() || [];
    const jp = vs.find(v => /^ja/i.test(v.lang)) || vs.find(v => /japan/i.test(v.name));
    if (jp) u.voice = jp;
    speechSynthesis.speak(u);
  } catch {}
}

function jyCutClear(skipResolve) {
  clearInterval(JY_CUT_IV); JY_CUT_IV = 0;
  clearTimeout(JY_CUT_TO); JY_CUT_TO = 0;
  if (JY_CUT_EL) { JY_CUT_EL.remove(); JY_CUT_EL = null; }
  JY_CUT_BUSY = false;
  const done = JY_CUT_DONE; JY_CUT_DONE = null;
  if (!skipResolve && done) done();
}

function jyCutPump() {
  if (JY_CUT_BUSY || !JY_CUT_Q.length) return;
  const job = JY_CUT_Q.shift();
  const def = JY_CUTS[job.key];
  if (!def) { job.resolve?.(); jyCutPump(); return; }
  JY_CUT_BUSY = true;
  JY_CUT_DONE = () => { job.resolve?.(); jyCutPump(); };
  jyEnsureAssets();
  D?.sfxWake?.();

  const el = document.createElement('div');
  el.id = 'jyCut';
  el.className = `jy-cut theme-${def.theme}`;
  el.innerHTML = `
    <canvas class="jy-cut-fx"></canvas>
    <div class="jy-cut-ring"></div>
    <div class="jy-cut-hero"><img alt=""></div>
    <div class="jy-cut-badge">JOURNEY</div>
    <div class="jy-cut-jp"></div>
    <div class="jy-cut-cn"></div>
    <div class="jy-cut-sub"></div>
    <div class="jy-cut-skip">點擊略過</div>`;
  document.body.appendChild(el);
  JY_CUT_EL = el;
  el.querySelector('.jy-cut-jp').textContent = def.jp;
  el.querySelector('.jy-cut-cn').textContent = def.cn;
  el.querySelector('.jy-cut-sub').textContent = def.sub;
  const himg = el.querySelector('.jy-cut-hero img');
  const heroKey = def.hero === 'journey_burst' ? 'journey_burst' : def.hero;
  const him = jyImgReady(heroKey) || JY_IMG[heroKey];
  if (him) himg.src = him.src || him.currentSrc || `assets/games/journeyslots/${heroKey}.png`;
  else himg.src = `assets/games/journeyslots/${heroKey}.png`;

  jyVoicePlay(def.voice);
  if (def.theme === 'burst' || def.theme === 'fire') jySfxThunder(0.28);
  else if (def.theme === 'gold' || def.theme === 'win') jySfxFanfare();
  else jySfxPop(3);

  const cv = el.querySelector('canvas.jy-cut-fx');
  const fit = () => { cv.width = window.innerWidth || 1200; cv.height = window.innerHeight || 800; };
  fit();
  const parts = [];
  for (let i = 0; i < 48; i++) {
    parts.push({
      x: Math.random() * cv.width, y: Math.random() * cv.height,
      vx: (Math.random() - 0.5) * 180, vy: -40 - Math.random() * 220,
      r: 1.5 + Math.random() * 3.5, life: Math.random(),
      col: def.theme === 'fire' || def.theme === 'burst' ? (Math.random() < 0.5 ? '#ff6b4a' : '#ffd54f')
        : def.theme === 'lose' ? '#94a3b8' : (Math.random() < 0.5 ? '#ffe08a' : '#ffb347'),
    });
  }
  const t0 = performance.now();
  JY_CUT_IV = setInterval(() => {
    if (!JY_CUT_EL) return;
    fit();
    const g = cv.getContext('2d'), W = cv.width, H = cv.height, now = performance.now();
    const p = Math.min(1, (now - t0) / def.dur);
    g.clearRect(0, 0, W, H);
    const veil = g.createRadialGradient(W * 0.5, H * 0.42, 40, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    const a0 = def.theme === 'lose' ? 0.55 : 0.72;
    veil.addColorStop(0, `rgba(40,12,8,${(a0 * (0.35 + 0.65 * Math.sin(p * Math.PI))).toFixed(3)})`);
    veil.addColorStop(1, `rgba(4,2,8,${(0.88 * Math.sin(Math.min(1, p * 1.4) * Math.PI)).toFixed(3)})`);
    g.fillStyle = veil; g.fillRect(0, 0, W, H);
    // 光線掃過
    g.save(); g.globalAlpha = 0.22 * Math.sin(p * Math.PI);
    g.translate(W / 2, H * 0.4); g.rotate(p * 1.2);
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      g.fillStyle = i % 2 ? '#ffd54f' : '#ff6b4a';
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(ang - 0.04) * Math.hypot(W, H), Math.sin(ang - 0.04) * Math.hypot(W, H));
      g.lineTo(Math.cos(ang + 0.04) * Math.hypot(W, H), Math.sin(ang + 0.04) * Math.hypot(W, H));
      g.closePath(); g.fill();
    }
    g.restore();
    for (const pt of parts) {
      pt.x += pt.vx * 0.016; pt.y += pt.vy * 0.016; pt.vy += 120 * 0.016; pt.life += 0.016;
      if (pt.y > H + 20 || pt.life > 2.2) { pt.x = Math.random() * W; pt.y = H * 0.55 + Math.random() * 40; pt.vy = -80 - Math.random() * 180; pt.life = 0; }
      g.globalAlpha = Math.max(0, 0.85 - pt.life * 0.35);
      g.fillStyle = pt.col;
      g.beginPath(); g.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  }, JY_TICK);

  const finish = () => { jyVoiceStop(); jyCutClear(false); };
  el.onclick = finish;
  JY_CUT_TO = setTimeout(finish, def.dur);
}

function jyCutPlay(key) {
  return new Promise(resolve => {
    if (!JY_CUTS[key]) { resolve(); return; }
    JY_CUT_Q.push({ key, resolve });
    jyCutPump();
  });
}

function jyCutDemo(key) {
  if (!jyIsTestUi()) return;
  jyCutPlay(key);
}

/** 站點到達／問答對錯自動過場（進免費・展開・破屏在 jyEnterWin；問答登場在 build 裡）。 */
function jyMaybeAutoCuts(M, jyv, prev) {
  const last = jyv?.last || M?.last;
  const st = jyv?.fs?.stationIdx;
  if (typeof st === 'number') {
    const prevSt = prev?.stationIdx;
    if (st === 3 && prevSt !== 3 && M._cutFlameSeq !== M.seq) { M._cutFlameSeq = M.seq; jyCutPlay('flame'); }
    if (st === 4 && prevSt !== 4 && M._cutWestSeq !== M.seq) { M._cutWestSeq = M.seq; jyCutPlay('west'); }
  }
  if (last?.westBonus > 0 && M._cutWestSeq !== M.seq) { M._cutWestSeq = M.seq; jyCutPlay('west'); }
  const qr = last?.quizResult;
  if (qr && qr !== M._quizResSeen) {
    M._quizResSeen = qr;
    if (qr === 'win') jyCutPlay('quiz_win');
    else if (qr === 'lose') jyCutPlay('quiz_lose');
  }
  if (!jyv?.quiz) M._quizCutFor = 0;
}

function jyDrawGem(g, cx, cy, r, c1, c2, sides = 6) {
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

function jyDrawSym(g, sym, orbVal, cx, cy, s, t = 0) {
  jyEnsureAssets();
  g.save();
  g.translate(cx, cy);

  if (sym === 'fire') {
    const v = orbVal || 2;
    const tierKey = v >= 250 ? 'fire_4' : v >= 50 ? 'fire_3' : v >= 10 ? 'fire_2' : 'fire_1';
    const im = jyImgReady(tierKey);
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

  if (sym === 'sutra') {
    const pulse = 1 + Math.sin(t * 6.5) * 0.05;
    g.scale(pulse, pulse);
    const gl = g.createRadialGradient(0, 0, s * 0.08, 0, 0, s * 0.58);
    gl.addColorStop(0, 'rgba(56,232,255,0.65)'); gl.addColorStop(0.6, 'rgba(245,194,66,0.28)'); gl.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gl; g.beginPath(); g.arc(0, 0, s * 0.58, 0, Math.PI * 2); g.fill();
    const im = jyImgReady('sutra');
    if (im) {
      g.shadowColor = 'rgba(0,0,0,0.85)'; g.shadowBlur = 8; g.shadowOffsetY = 3;
      g.drawImage(im, -s * 0.50, -s * 0.52, s * 1.00, s * 1.00);
      g.shadowBlur = 0; g.shadowOffsetY = 0;
    } else {
      jyDrawGem(g, 0, 0, s * 0.36, '#ff6b4a', '#0e7490', 6);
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
  const im = jyImgReady(sym);
  if (im) {
    g.shadowColor = 'rgba(0,0,0,0.82)'; g.shadowBlur = 9; g.shadowOffsetY = 3;
    const sz = s * 0.98;
    g.drawImage(im, -sz / 2, -sz / 2, sz, sz);
    g.shadowBlur = 0; g.shadowOffsetY = 0;
  } else {
    const fb = {
      spider: ['#c084fc', '#4c1d95', 6], rat: ['#a8a29e', '#44403c', 5], fish: ['#38bdf8', '#0c4a6e', 6],
      scorpion: ['#dc2626', '#450a0a', 7], bull: ['#f87171', '#7f1d1d', 5],
      sandy: ['#fde047', '#92400e', 6], bajie: ['#fb923c', '#9a3412', 6],
      wukong: ['#fbbf24', '#b45309', 6], tangseng: ['#fef3c7', '#ca8a04', 8],
      sutra: ['#fde047', '#ca8a04', 4],
    }[sym] || ['#fbbf24', '#7f1d1d', 6];
    jyDrawGem(g, 0, 0, s * 0.36, fb[0], fb[1], fb[2]);
  }
  g.restore();
}

// ── 全螢幕破框衝擊特效層（商業級戰神賽特立繪破屏＋3D 翻轉金幣雨＋分形天雷＋高畫質寶石神器噴飛）──
const JYFX = { cv: null, iv: 0, lastT: 0, bolts: [], shards: [], coins: [], slash: null, hero: null, rings: [], flash: null, rays: null, shakeEnd: 0, shakeAmp: 0 };

function jyFxEnsure() {
  if (!JYFX.cv || !JYFX.cv.isConnected) {
    const cv = document.createElement('canvas');
    cv.id = 'jyFxLayer';
    cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:999;';
    document.body.appendChild(cv);
    JYFX.cv = cv;
  }
  const w = window.innerWidth || 1200, h = window.innerHeight || 800;
  if (JYFX.cv.width !== w || JYFX.cv.height !== h) { JYFX.cv.width = w; JYFX.cv.height = h; }
  return JYFX.cv;
}
function jyFxClear() {
  clearInterval(JYFX.iv); JYFX.iv = 0;
  JYFX.bolts.length = 0; JYFX.shards.length = 0; JYFX.coins.length = 0; JYFX.rings.length = 0;
  JYFX.slash = null; JYFX.seth = null; JYFX.flash = null; JYFX.rays = null; JYFX.shakeEnd = 0;
  const cab = document.querySelector('.jy-cab'); if (cab) cab.style.transform = '';
  if (JYFX.cv && JYFX.cv.isConnected) JYFX.cv.remove();
  JYFX.cv = null;
}

function jyMakeBolt(x0, y0, x1, y1, jitter = 75) {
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

function jyBurstFx(level = 1, opts = {}) {
  jyEnsureAssets();
  const cv = jyFxEnsure(), W = cv.width, H = cv.height, now = performance.now();
  const board = document.querySelector('canvas.jy-board');
  const rc = board ? board.getBoundingClientRect() : { left: W * 0.25, top: H * 0.2, width: W * 0.5, height: H * 0.5 };
  const ox = rc.left + rc.width / 2, oy = rc.top + rc.height / 2;
  const pool = (opts.syms && opts.syms.length) ? opts.syms : ['wukong', 'tangseng', 'bajie', 'sandy', 'bull', 'scorpion'];

  if (level >= 2) {
    JYFX.shakeEnd = Math.max(JYFX.shakeEnd, now + (level >= 4 ? 800 : level >= 3 ? 520 : 320));
    JYFX.shakeAmp = Math.max(JYFX.shakeAmp, level >= 4 ? 14 : level >= 3 ? 8 : 5);
  }
  const rcN = level >= 4 ? 3 : level >= 2 ? 2 : 1;
  for (let i = 0; i < rcN; i++) {
    JYFX.rings.push({
      x: ox, y: oy, t0: now + i * 75, dur: 520 + i * 110,
      maxR: Math.max(W, H) * (level >= 3 ? 0.65 : level >= 2 ? 0.45 : 0.28) + i * 60,
      col: i % 2 === 0 ? '#ffd54f' : '#ff6b4a', lw: level >= 3 ? 10 : 6,
    });
  }
  const bN = level >= 4 ? 7 : level >= 3 ? 4 : level >= 2 ? 2 : 0;
  for (let i = 0; i < bN; i++) {
    const x0 = W * (0.10 + 0.80 * Math.random());
    const { pts, branches } = jyMakeBolt(x0, 0, x0 + (Math.random() - 0.5) * 220, H, 95);
    JYFX.bolts.push({ pts, branches, t0: now + i * 70, dur: 420, col: i % 2 === 0 ? '#ff6b4a' : '#ffd54f' });
  }
  if (level >= 3) {
    JYFX.rays = { t0: now, dur: level >= 4 ? 1650 : 1050, ox, oy, col: level >= 4 ? '#f5c242' : '#ff6b4a' };
    JYFX.flash = { t0: now, dur: level >= 4 ? 420 : 280, col: level >= 4 ? 'rgba(255,235,160,0.45)' : 'rgba(56,232,255,0.32)' };
    JYFX.slash = { t0: now, dur: 820, ox, oy, level };
  }
  if (level >= 4) {
    JYFX.seth = { t0: now + 180, dur: 1950, ox, oy, hitDone: false };
  }
  const sN = level >= 4 ? 22 : level >= 3 ? 14 : level >= 2 ? 9 : 5;
  for (let i = 0; i < sN; i++) {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * (level >= 3 ? 2.6 : 2.0);
    const spd = (level >= 3 ? 460 : 320) + Math.random() * 420;
    JYFX.shards.push({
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
      JYFX.coins.push({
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
  JYFX.lastT = now;
  if (!JYFX.iv) JYFX.iv = setInterval(jyFxTick, JY_TICK);
}

function jyDrawMetalText(g, txt, x, y, fontPx, cTop, cMid, cBot, strokeCol = '#1c0a02') {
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

function jyDrawFrontHero(g, cx, cy, r, p, sway) {
  const im = jyImgReady('journey_burst');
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

function jyFxTick() {
  const cv = JYFX.cv;
  if (!cv || !cv.isConnected) { jyFxClear(); return; }
  const now = performance.now(), dt = Math.min(0.05, (now - JYFX.lastT) / 1000);
  JYFX.lastT = now;
  const W = cv.width, H = cv.height, g = cv.getContext('2d');
  g.clearRect(0, 0, W, H);

  const cab = document.querySelector('.jy-cab');
  if (cab) {
    if (now < JYFX.shakeEnd) {
      const amp = JYFX.shakeAmp * ((JYFX.shakeEnd - now) / 550);
      cab.style.transform = `translate(${((Math.random() - 0.5) * amp * 2).toFixed(1)}px, ${((Math.random() - 0.5) * amp * 2).toFixed(1)}px)`;
    } else { cab.style.transform = ''; JYFX.shakeAmp = 0; }
  }

  if (JYFX.seth && now >= JYFX.seth.t0) {
    const p = Math.min(1, (now - JYFX.seth.t0) / JYFX.seth.dur);
    const va = Math.sin(p * Math.PI) * 0.62;
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.18, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(4,2,10,${va.toFixed(3)})`);
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
  }

  if (JYFX.rays) {
    const p = (now - JYFX.rays.t0) / JYFX.rays.dur;
    if (p >= 1) JYFX.rays = null;
    else {
      g.save(); g.globalAlpha = Math.sin(p * Math.PI) * 0.34;
      g.translate(JYFX.rays.ox, JYFX.rays.oy); g.rotate(p * 0.85);
      const R = Math.hypot(W, H);
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        g.fillStyle = i % 2 === 0 ? JYFX.rays.col : '#ff6b4a';
        g.beginPath(); g.moveTo(Math.cos(a) * 110, Math.sin(a) * 110);
        g.lineTo(Math.cos(a - 0.032) * R, Math.sin(a - 0.032) * R);
        g.lineTo(Math.cos(a + 0.032) * R, Math.sin(a + 0.032) * R);
        g.closePath(); g.fill();
      }
      g.restore();
    }
  }

  for (let i = JYFX.bolts.length - 1; i >= 0; i--) {
    const b = JYFX.bolts[i], p = (now - b.t0) / b.dur;
    if (p < 0) continue;
    if (p >= 1) { JYFX.bolts.splice(i, 1); continue; }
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

  for (let i = JYFX.rings.length - 1; i >= 0; i--) {
    const rg = JYFX.rings[i], p = (now - rg.t0) / rg.dur;
    if (p < 0) continue;
    if (p >= 1) { JYFX.rings.splice(i, 1); continue; }
    const rad = rg.maxR * (1 - Math.pow(1 - p, 3));
    g.save(); g.globalAlpha = (1 - p) * 0.85; g.strokeStyle = rg.col; g.lineWidth = rg.lw * (1 - p * 0.65);
    g.beginPath(); g.arc(rg.x, rg.y, rad, 0, Math.PI * 2); g.stroke(); g.restore();
  }

  if (JYFX.slash) {
    const sl = JYFX.slash, p = (now - sl.t0) / sl.dur;
    if (p >= 1) JYFX.slash = null;
    else {
      g.save(); g.globalAlpha = Math.sin(p * Math.PI);
      const x1 = W * (0.05 + p * 0.9), y1 = H * (0.85 - p * 0.7);
      const gr = g.createLinearGradient(0, H, W, 0);
      gr.addColorStop(0, 'rgba(245,194,66,0)'); gr.addColorStop(0.5, '#ff6b4a'); gr.addColorStop(1, '#fff3b0');
      g.strokeStyle = gr; g.lineWidth = 16 * Math.sin(p * Math.PI);
      g.beginPath(); g.moveTo(x1 - 240, y1 + 180); g.lineTo(x1 + 240, y1 - 180); g.stroke();
      g.restore();
    }
  }

  for (let i = JYFX.shards.length - 1; i >= 0; i--) {
    const sh = JYFX.shards[i];
    sh.life += dt;
    if (sh.life >= sh.maxLife || sh.y > H + 100) { JYFX.shards.splice(i, 1); continue; }
    sh.vy += 980 * dt; sh.x += sh.vx * dt; sh.y += sh.vy * dt; sh.rot += sh.vr * dt;
    const al = Math.min(1, (sh.maxLife - sh.life) * 2.5);
    g.save(); g.globalAlpha = al; g.translate(sh.x, sh.y); g.rotate(sh.rot);
    jyDrawSym(g, sh.sym, 0, 0, 0, sh.size, now * 0.001);
    g.restore();
  }

  for (let i = JYFX.coins.length - 1; i >= 0; i--) {
    const c = JYFX.coins[i];
    c.life += dt;
    if (c.life >= c.maxLife || c.y > H + 50) { JYFX.coins.splice(i, 1); continue; }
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

  if (JYFX.seth) {
    const se = JYFX.seth, p = (now - se.t0) / se.dur;
    if (p >= 1) JYFX.seth = null;
    else if (p >= 0) {
      let sc, al;
      if (p < 0.28) { const k = p / 0.28; sc = 0.22 + 0.98 * (1 - Math.pow(1 - k, 3)); al = Math.min(1, k * 3); }
      else if (p < 0.78) {
        if (!se.hitDone) {
          se.hitDone = true;
          JYFX.shakeEnd = Math.max(JYFX.shakeEnd, now + 450); JYFX.shakeAmp = Math.max(JYFX.shakeAmp, 15);
          JYFX.flash = { t0: now, dur: 240, col: 'rgba(190,248,255,0.48)' };
          JYFX.rings.push({ x: se.ox, y: se.oy, t0: now, dur: 460, maxR: Math.max(W, H) * 0.78, col: '#ffffff', lw: 14 });
          jySfxThunder(0.42);
        }
        sc = 1.20 + Math.sin((p - 0.28) * 26) * 0.04; al = 1;
      } else {
        const k = (p - 0.78) / 0.22; sc = 1.20 + k * 0.45; al = 1 - k;
      }
      const r = Math.min(W, H) * 0.23 * sc;
      g.save(); g.globalAlpha = al;
      jyDrawFrontHero(g, se.ox, se.oy, r, p, Math.sin(p * 12) * 0.035);
      if (p >= 0.24 && p < 0.90) {
        const ba = p < 0.36 ? (p - 0.24) / 0.12 : p > 0.74 ? (0.90 - p) / 0.16 : 1;
        g.globalAlpha = al * Math.max(0, Math.min(1, ba));
        const ty = Math.max(62, H * 0.12);
        jyDrawMetalText(g, '⚡ 西遊取經・三昧真火破框 ⚡', W / 2, ty, Math.round(Math.min(48, W * 0.046)), '#ffffff', '#ffe57a', '#d97706', '#210900');
      }
      g.restore();
    }
  }

  if (JYFX.flash) {
    const p = (now - JYFX.flash.t0) / JYFX.flash.dur;
    if (p >= 1) JYFX.flash = null;
    else { g.save(); g.globalAlpha = 1 - p; g.fillStyle = JYFX.flash.col; g.fillRect(0, 0, W, H); g.restore(); }
  }
  if (!JYFX.bolts.length && !JYFX.shards.length && !JYFX.coins.length && !JYFX.rings.length && !JYFX.slash && !JYFX.seth && !JYFX.flash && !JYFX.rays && now >= JYFX.shakeEnd) {
    jyFxClear();
  }
}

// ── 6×5 連鎖掉落動畫控制器 ──
function jyMakeAnim(last, turbo) {
  const now = performance.now();
  const steps = last?.steps || [];
  const mult = last?.bet ? (last.pay || 0) / last.bet : 0;
  const tier = mult >= 150 ? '傳說證果！！' : mult >= 50 ? 'SUPER 功德！' : mult >= 20 ? 'MEGA 真火！' : mult >= 5 ? 'BIG 豐收！' : null;
  const winDur = tier === '傳說證果！！' ? 2800 : tier === 'SUPER 功德！' ? 2200 : tier === 'MEGA 真火！' ? 1700 : tier ? 1200 : (last?.fsAward || last?.fsEnded ? 1400 : 0);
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

function jyDrawBoard() {
  jyEnsureAssets();
  const cv = document.querySelector('canvas.jy-board'), M = D?.S?.jy;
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
    const gx = JY_PAD + c * (cell + JY_GAP) - JY_GAP / 2;
    g.beginPath(); g.moveTo(gx, JY_PAD); g.lineTo(gx, h - JY_PAD); g.stroke();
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
    grid = Array.from({ length: 6 }, (_, c) => Array.from({ length: 5 }, (__, r) => JY_ORDER[(c * 3 + r * 2) % JY_ORDER.length]));
    orbs = Array.from({ length: 6 }, () => Array(5).fill(0));
  }

  for (let c = 0; c < 6; c++) {
    const x = JY_PAD + c * (cell + JY_GAP);
    for (let r = 0; r < 5; r++) {
      let y = JY_PAD + r * (cell + JY_GAP);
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
        jyDrawSym(g, sym, ov, 0, 0, cell * 0.96, t);
        // 爆裂金光環
        g.strokeStyle = '#fff0a8'; g.lineWidth = Math.max(1.5, 4 * (1 - popProg));
        g.beginPath(); g.arc(0, 0, cell * (0.25 + popProg * 0.55), 0, Math.PI * 2); g.stroke();
      } else if (isWin) {
        const pulse = 1.04 + Math.sin(t * 22) * 0.06;
        g.translate(cx, cy); g.scale(pulse, pulse);
        jyDrawSym(g, sym, ov, 0, 0, cell * 0.96, t);
      } else {
        jyDrawSym(g, sym, ov, cx, cy, cell * 0.96, t);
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
    jyDrawMetalText(g, txt, w / 2, h * 0.14, 24, '#ffffff', '#ffe57a', '#d97706', '#1c0a02');
  }

  // 三昧真火倍數球：左右男/女戰神權杖發射青藍/赤金分形閃電轟擊倍數球並匯聚至中央功德銘牌！
  if (a?.phase === 'orb_zap' && ((last?.orbCells?.length || 0) > 0 || (last?.effMult || 1) > 1)) {
    const zp = Math.min(1, (now - a.phaseT0) / a.orbDur);
    g.save();
    for (const [c, r, val] of (last.orbCells || [])) {
      const sx = JY_PAD + c * (cell + JY_GAP) + cell / 2;
      const sy = JY_PAD + r * (cell + JY_GAP) + cell / 2;
      // 雙側神杖射入倍數球
      const godX = c < 3 ? 0 : w, godY = h * 0.22;
      const beamCol = c < 3 ? '#ff6b4a' : '#ffaa22';
      g.strokeStyle = beamCol; g.lineWidth = 4; g.shadowColor = beamCol; g.shadowBlur = 14;
      g.beginPath(); g.moveTo(godX, godY);
      g.lineTo((godX + sx) / 2 + (Math.random() - 0.5) * 24, (godY + sy) / 2 + (Math.random() - 0.5) * 24);
      g.lineTo(sx, sy); g.stroke();
      // 倍數球匯聚至中心
      const tx = w / 2, ty = h / 2;
      g.strokeStyle = val >= 50 ? '#ffe57a' : '#ff6b4a'; g.lineWidth = 5; g.shadowColor = '#f59e0b'; g.shadowBlur = 16;
      g.beginPath(); g.moveTo(sx, sy);
      g.lineTo((sx + tx) / 2 + (Math.random() - 0.5) * 24, (sy + ty) / 2 + (Math.random() - 0.5) * 24);
      g.lineTo(tx, ty); g.stroke();
    }
    g.shadowBlur = 0;
    const pg = g.createLinearGradient(0, h * 0.34, 0, h * 0.66);
    pg.addColorStop(0, 'rgba(36, 18, 8, 0.92)'); pg.addColorStop(1, 'rgba(14, 7, 22, 0.94)');
    g.fillStyle = pg; g.strokeStyle = '#f5c242'; g.lineWidth = 3;
    g.beginPath(); g.roundRect(w * 0.14, h * 0.34, w * 0.72, h * 0.32, 12); g.fill(); g.stroke();
    jyDrawMetalText(g, `🔥 三昧真火總倍數 ×${last.effMult}！`, w / 2, h * 0.44, 20, '#ffffff', '#ffb347', '#dc2626', '#2a0800');
    const curPay = Math.round((last.tumblePay || 0) + ((last.pay || 0) - (last.tumblePay || 0)) * zp);
    a.runningWin = curPay;
    const led = document.getElementById('jyWinLed'); if (led) led.textContent = curPay.toLocaleString();
    jyDrawMetalText(g, `+${curPay.toLocaleString()}`, w / 2, h * 0.57, 30, '#ffffff', '#ffe878', '#d97706', '#210a00');
    g.restore();
  }

  // 大獎 / 免費遊戲觸發橫幅（商業級金屬 3D 擠出字）
  if (a?.phase === 'win') {
    const wp = Math.min(1, (now - a.phaseT0) / Math.max(1, a.winDur));
    const bigAmt = last?.fsEnded ? (last.fsTotalWin || 0) : (last?.pay || 0);
    const shown = Math.round(bigAmt * Math.min(1, wp * 1.15));
    a.shownWin = shown;
    const led = document.getElementById('jyWinLed'); if (led) led.textContent = shown.toLocaleString();
    g.save();
    const bg2 = g.createLinearGradient(0, h * 0.24, 0, h * 0.76);
    bg2.addColorStop(0, 'rgba(12, 6, 18, 0.86)'); bg2.addColorStop(0.5, 'rgba(32, 16, 10, 0.88)'); bg2.addColorStop(1, 'rgba(12, 6, 18, 0.86)');
    g.fillStyle = bg2; g.fillRect(0, h * 0.24, w, h * 0.52);
    g.strokeStyle = '#f5c242'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, h * 0.24); g.lineTo(w, h * 0.24); g.moveTo(0, h * 0.76); g.lineTo(w, h * 0.76); g.stroke();
    const title = last?.fsAward && !last.isFs ? `經書 ×${last.scCount || 0}・取經免費 ${last.fsAward} 轉`
      : last?.fsEnded ? `取經免費結束・最終 ×${last.fsMultAfter}`
      : a.tier === '傳說證果！！' ? '大乘證果'
      : a.tier === 'SUPER 功德！' ? 'SUPER WIN'
      : a.tier === 'MEGA 真火！' ? 'MEGA WIN'
      : 'BIG WIN';
    jyDrawMetalText(g, title, w / 2, h * 0.39, 28, '#ffffff', '#ffe680', '#ea580c', '#1e0900');
    jyDrawMetalText(g, `+${shown.toLocaleString()}`, w / 2, h * 0.58, 40, '#ffffff', '#fff099', '#d97706', '#210a00');
    g.restore();
  }
}

function jyEnterWin(M, now) {
  const a = M.anim, last = M.last; if (!a) return;
  a.phase = 'win'; a.phaseT0 = now; if (!a.winDur) a.winDur = 1300;
  const hitSyms = (last?.steps || []).flatMap(s => s.wins.map(w => w.sym));
  const fxLv = (a.tier === '傳說證果！！' || a.tier === 'SUPER 功德！') ? 4
    : (a.tier === 'MEGA 真火！' || last?.fsAward) ? 3 : 2;
  jyBurstFx(fxLv, { syms: hitSyms });
  jySfxFanfare();
  // 大獎／觸發免費時疊商用過場＋日文語音（與破屏並行）
  if (last?.fsAward && !last.isFs) jyCutPlay('fs');
  if (fxLv >= 4) jyCutPlay('burst');
  clearTimeout(M.to); M.to = setTimeout(jyFinish, a.winDur + 400);
}

function jyStep() {
  const M = D?.S?.jy; if (!M) return;
  const a = M.anim, now = performance.now(), last = M.last;
  if (!a) { jyDrawBoard(); return; }
  const dt = now - a.phaseT0;
  if (a.phase === 'drop' && dt >= a.dropDur) {
    if (last?.steps?.length > 0) { a.phase = 'step_show'; a.phaseT0 = now; a.stepIdx = 0; }
    else if (last?.fsAward || last?.fsEnded) jyEnterWin(M, now);
    else { jyFinish(); return; }
  } else if (a.phase === 'step_show' && dt >= a.stepShowDur) {
    a.phase = 'step_pop'; a.phaseT0 = now;
    if (a.popSoundPlayed !== a.stepIdx) {
      a.popSoundPlayed = a.stepIdx;
      jySfxPop(a.stepIdx);
      const stp = last.steps[a.stepIdx];
      a.runningWin += stp.stepPay;
      const led = document.getElementById('jyWinLed'); if (led) led.textContent = a.runningWin.toLocaleString();
      jyBurstFx(a.stepIdx >= 2 ? 2 : 1, { syms: stp.wins.map(w => w.sym) });
    }
  } else if (a.phase === 'step_pop' && dt >= a.stepPopDur) {
    if (a.stepIdx + 1 < last.steps.length) {
      a.stepIdx++; a.phase = 'step_show'; a.phaseT0 = now;
    } else if (a.hasOrbZap) {
      a.phase = 'orb_zap'; a.phaseT0 = now;
      if (!a.orbSoundPlayed) {
        a.orbSoundPlayed = true;
        jySfxThunder(0.36);
        const maxOrb = Math.max(0, ...(last.orbCells || []).map(o => o[2]));
        jyBurstFx(maxOrb >= 50 ? 3 : 2, { syms: ['wukong', 'tangseng', 'bajie'] });
      }
    } else if (a.tier || last?.fsAward || last?.fsEnded) {
      jyEnterWin(M, now);
    } else {
      jyFinish(); return;
    }
  } else if (a.phase === 'orb_zap' && dt >= a.orbDur) {
    if (a.tier || last?.fsAward || last?.fsEnded) jyEnterWin(M, now);
    else { jyFinish(); return; }
  } else if (a.phase === 'win' && now - a.lastCoinSfx > 85 && dt < a.winDur) {
    a.lastCoinSfx = now; jySfxCoin();
  }
  jyDrawBoard();
}

function jyFinish() {
  const M = D?.S?.jy; if (!M) return;
  const wasBig = !!(M.anim?.tier || M.last?.fsAward || M.last?.fsEnded);
  M.anim = null; M.pending = false;
  clearInterval(M.iv); M.iv = 0; clearTimeout(M.to); M.to = 0; clearTimeout(M.guard); M.guard = 0;
  if (M.last?.fsAward && !M.last?.isFs) { M.auto = 0; M.fsAuto = false; }
  if (M.last?.fsEnded || !(M.fs?.left > 0)) M.fsAuto = false;
  const v = D.S.tableView;
  if (v?.jy?.quiz) {
    M.quizOpen = true; M.auto = 0; M.fsAuto = false; clearTimeout(M.autoTo); M.autoTo = 0;
  }
  if (D.S.tableOpen && D.S.tableView?.game === 'journeyslots') D.buildTable();
  if (D.S.tableOpen && v?.game === 'journeyslots' && v.role === 'seat' && v.phase === 'playing') {
    if (v?.jy?.quiz) return;
    const inFs = (M.fs?.left || 0) > 0;
    const wait = () => jyCutBusy() ? 900 : 0;
    if (inFs && M.fsAuto) {
      clearTimeout(M.autoTo);
      M.autoTo = setTimeout(() => { if (D.S.tableOpen && D.S.tableView?.game === 'journeyslots' && !M.anim && !M.pending && !jyCutBusy() && M.fsAuto && M.fs?.left > 0) jyTriggerSpin(); }, (M.turbo ? 300 : (wasBig ? 850 : 580)) + wait());
    } else if (!inFs && M.auto > 0) {
      const chipsNow = Math.floor(v.jy?.chips || 0);
      if (chipsNow >= D.S.jyBet) {
        clearTimeout(M.autoTo);
        M.autoTo = setTimeout(() => { if (D.S.tableOpen && D.S.tableView?.game === 'journeyslots' && !M.anim && !M.pending && !jyCutBusy() && M.auto > 0) { M.auto--; jyTriggerSpin(); } }, (M.turbo ? 300 : (wasBig ? 850 : 580)) + wait());
      } else { M.auto = 0; D.buildTable(); }
    }
  }
}

function jyGiveUp() {
  const M = D?.S?.jy; if (!M || M.anim || !M.pending) return;
  M.pending = false; M.auto = 0; M.fsAuto = false; jyClearSpin(M);
  if (D.S.tableOpen && D.S.tableView?.game === 'journeyslots') D.buildTable();
  D.toast('沒有回應，可以再試', 1800);
}

function jyTriggerQuiz(choice) {
  const S = D.S, v = S.tableView, M = S.jy;
  if (!v || v.game !== 'journeyslots' || v.phase !== 'playing' || v.role !== 'seat' || !M || !v.jy?.quiz) return;
  if (M.pending) return;
  M.pending = true; M.quizOpen = false;
  S.net?.tbl?.({ a: 'jyquiz', choice });
  clearTimeout(M.guard); M.guard = setTimeout(jyGiveUp, 6500);
  D.buildTable();
}

function jyTriggerQuizSkip() {
  const S = D.S, v = S.tableView, M = S.jy;
  if (!v || v.game !== 'journeyslots' || v.phase !== 'playing' || v.role !== 'seat' || !M || !v.jy?.quiz) return;
  if (M.pending) return;
  M.pending = true; M.quizOpen = false;
  S.net?.tbl?.({ a: 'jyskip' });
  clearTimeout(M.guard); M.guard = setTimeout(jyGiveUp, 6500);
  D.buildTable();
}

function jyTriggerSpin(action = 'jyspin') {
  const S = D.S, v = S.tableView, M = S.jy;
  if (!v || v.game !== 'journeyslots' || v.phase !== 'playing' || v.role !== 'seat' || !M) return;
  if (v.jy?.quiz || M.quizOpen) return;
  if (M.anim) { jyFinish(); return; }
  if (M.pending) return;
  const inFs = (M.fs?.left || 0) > 0, chipsNow = Math.floor(v.jy?.chips || 0);
  const need = action === 'jybuy' ? S.jyBet * (v.jy?.buyMult || 100) : S.jyBet;
  if (!inFs && chipsNow < need) { M.auto = 0; D.toast('籌碼不足', 1600); D.buildTable(); return; }
  M.pending = true; M.buyOpen = false; clearTimeout(M.autoTo); M.autoTo = 0;
  D.sfxWake(); jySfxDrop();
  S.net?.tbl?.({ a: action, bet: S.jyBet });
  clearTimeout(M.guard); M.guard = setTimeout(jyGiveUp, 6500);
  D.buildTable();
}

export function jyKey(e) {
  if (e.code !== 'Space' && e.key !== ' ' && e.key !== 'Escape') return false;
  if (D.S.jy?.payOpen) { D.S.jy.payOpen = false; D.buildTable(); e.preventDefault(); return true; }
  if (D.S.jy?.buyOpen) { D.S.jy.buyOpen = false; D.buildTable(); e.preventDefault(); return true; }
  if (D.S.tableView?.jy?.quiz || D.S.jy?.quizOpen) { e.preventDefault(); return true; }
  if (e.key === 'Escape') return false;
  e.preventDefault(); jyTriggerSpin(); return true;
}

export function buildJourneySlots(box, v, mk) {
  const S = D.S, jyv = v.jy, playing = v.phase === 'playing', seat = v.role === 'seat';
  const M = (S.jy ||= { seq: jyv ? jyv.seq : 0, anim: null, pending: false, turbo: false, auto: 0, fsAuto: false, payOpen: false, buyOpen: false, quizOpen: false });
  if (jyEnsureTestChips() && seat && playing && !M._topupSent) {
    M._topupSent = true;
    S.net?.tbl?.({ a: 'jydemo', mode: 'topup', bet: S.jyBet || 200 });
  }
  const prevFs = M.fs ? { stationIdx: M.fs.stationIdx } : null;
  if (jyv) { M.owner = jyv.owner; M.last = jyv.last; M.fs = jyv.fs; }
  if (jyv && jyv.seq !== M.seq) {
    M.seq = jyv.seq; M.pending = false; clearTimeout(M.guard); M.guard = 0;
    jyMaybeAutoCuts(M, jyv, prevFs);
    if (jyv.last && !jyv.last.quizResult) {
      const startAnim = () => {
        if (!D.S.jy || D.S.jy.seq !== M.seq) return;
        jyClearSpin(M);
        M.anim = jyMakeAnim(jyv.last, M.turbo);
        M.iv = setInterval(jyStep, JY_TICK);
        M.to = setTimeout(jyFinish, M.anim.maxMs);
      };
      // 經書展開：先播過場再開轉輪動畫
      if ((jyv.last.expandCols || []).length && M._cutExSeq !== M.seq) {
        M._cutExSeq = M.seq;
        jyCutPlay('expand').then(startAnim);
      } else {
        startAnim();
      }
    } else if (jyv.last?.quizResult) {
      // 問答結算：不重播轉輪，只播對／錯過場
      jyClearSpin(M); M.anim = null;
    }
  } else if (jyv) {
    const st = jyv?.fs?.stationIdx, pst = prevFs?.stationIdx;
    if (typeof st === 'number' && st !== pst) jyMaybeAutoCuts(M, jyv, prevFs);
  }
  const quizPending = !!(jyv?.quiz);
  if (quizPending) { M.auto = 0; M.fsAuto = false; clearTimeout(M.autoTo); M.autoTo = 0; }
  if (quizPending && !M.anim) {
    if (M._quizCutFor !== M.seq) {
      M._quizCutFor = M.seq;
      jyCutPlay('quiz').then(() => {
        if (D.S.tableView?.jy?.quiz) { M.quizOpen = true; if (D.S.tableOpen) D.buildTable(); }
      });
    } else {
      M.quizOpen = true;
    }
  }
  if (seat && typeof jyv?.chips === 'number' && jyv.chips !== S.chips && !D.xpServer()) {
    S.chips = Math.floor(jyv.chips); D.chipsSave();
    if (!D.$('avatarPanel').classList.contains('hidden')) D.buildAvatarPanel();
  }
  const spinning = !!M.anim, my = jyv?.last, pay = my?.pay || 0;
  const inFs = (jyv?.fs?.left || 0) > 0, chipsNow = Math.floor(seat ? (jyv?.chips || 0) : S.chips);
  if (seat && !inFs) {
    S.jyBet = jyPickBet(jyv?.bets);
    if (S.jyBet > chipsNow) { const fit = jyFitBet(chipsNow, jyv?.bets); if (fit != null) S.jyBet = fit; }
  } else if (!inFs) S.jyBet = jyPickBet(jyv?.bets);
  const activeBet = inFs ? (jyv.fs.bet || S.jyBet) : S.jyBet;
  const buyMult = jyv?.buyMult || 100, buyCost = activeBet * buyMult;
  const fmt = n => Math.floor(n).toLocaleString('en-US');
  const fsMult = jyv?.fs?.mult || 0;

  jyEnsureAssets();
  const shell = mk('div', 'jy-shell');
  const stationIdx = inFs ? (jyv?.fs?.stationIdx ?? 0) : -1;
  const stations = jyv?.stations || JY_STATIONS;
  const route = mk('div', 'jy-route-strip' + (inFs ? ' on' : ''));
  route.appendChild(mk('div', 'jy-route-lbl', '取經路線'));
  const path = mk('div', 'jy-route-path');
  stations.forEach((nm, i) => {
    path.appendChild(mk('div', 'jy-route-node' + (inFs && i === stationIdx ? ' cur' : '') + (inFs && i < stationIdx ? ' done' : ''), nm));
    if (i < stations.length - 1) path.appendChild(mk('div', 'jy-route-arrow', '→'));
  });
  route.appendChild(path);
  shell.appendChild(route);

  const cab = mk('div', 'jy-cab' + (inFs || my?.isFs ? ' fs-mode' : '') + (fsMult >= 20 ? ' high-mult' : ''));
  cab.style.setProperty('--jy-bg', "url('assets/games/journeyslots/bg.jpg')");

  const mq = mk('div', 'jy-marquee');
  const mb = mk('div', 'jy-mult-badge' + (fsMult > 0 ? ' hot' : ''));
  mb.appendChild(mk('div', 'lbl', inFs ? '累積三昧真火' : '三昧真火'));
  mb.appendChild(mk('div', 'val', inFs ? `×${Math.max(1, fsMult)}` : '最高×500'));
  mq.appendChild(mb);
  if (inFs && jyv?.fs?.destiny) {
    const db = mk('div', 'jy-destiny-badge');
    db.appendChild(mk('div', 'lbl', '天命師徒'));
    db.appendChild(mk('div', 'val', JY_DESTINY_NM[jyv.fs.destiny] || jyv.fs.destiny));
    mq.appendChild(db);
  }

  const tw = mk('div', 'sl-title-wrap');
  const fsStation = jyv?.fs?.station || '';
  tw.appendChild(mk('div', 'sl-title', inFs ? `🔥 取經免費・${fsStation}・×${Math.max(1, fsMult)}` : '🔥 西遊取經・火焰山 🔥'));
  let ticker = '6×5 無賠付線・8 顆同符號消除連鎖・三昧真火最高 ×500！';
  if (!playing) ticker = v.seats.length < v.min ? '等待玩家入座（單人機台）' : '按「準備」開始（籌碼下注）';
  else if (!seat) ticker = spinning ? `觀戰中：${v.seats[0]?.name || '玩家'} 西行取經中…` : (pay > 0 ? `觀戰中：${v.seats[0]?.name || '玩家'} 獲得 +${fmt(pay)}！` : `觀戰中：${v.seats[0]?.name || '玩家'} 遊玩中`);
  else if (quizPending) ticker = '師徒問答進行中…答對獎勵加倍！（或按「領獎」跳過）';
  else if (spinning) ticker = '連鎖消除中…（再按一次可跳過）';
  else if (my?.fsAward && !my.isFs) ticker = `📜 經書 ×${my.scCount || 0}！突入 ${my.fsAward} 次取經免費（三昧真火永久累積）！`;
  else if (my?.fsEnded) ticker = `🏆 取經免費結束！累計 +${fmt(my.fsTotalWin)}（最終倍數 ×${my.fsMultAfter}）！`;
  else if (inFs) ticker = `免費 ${jyv.fs.left}/${jyv.fs.total} 轉・${fsStation}・累計 +${fmt(jyv.fs.win)}・再開 3 經書 +5 轉！`;
  else if (pay > 0) ticker = `得分 +${fmt(pay)}！（連消 ${my.steps?.length || 0} 次${my.effMult > 1 ? ` × ${my.effMult} 倍` : ''}）`;
  tw.appendChild(mk('div', 'sl-ticker' + (!spinning && pay > 0 ? ' win' : ''), ticker));
  mq.appendChild(tw);

  const tools = mk('div', 'sl-top-tools');
  const pb = mk('button', 'sl-tool-btn' + (M.payOpen ? ' on' : ''), '賠率表'); pb.type = 'button'; pb.onclick = () => { M.payOpen = !M.payOpen; M.buyOpen = false; D.buildTable(); }; tools.appendChild(pb);
  if (seat) {
    const tb = mk('button', 'sl-tool-btn' + (M.turbo ? ' on' : ''), '⚡極速'); tb.type = 'button'; tb.onclick = () => { M.turbo = !M.turbo; D.buildTable(); }; tools.appendChild(tb);
    const bb = mk('button', 'jy-buy-btn', `⚡買免費`); bb.type = 'button';
    bb.disabled = spinning || inFs || M.pending || quizPending || chipsNow < buyCost;
    bb.title = `花費 ${fmt(buyCost)} 籌碼（100× 總注）直接進 15 次免費遊戲`;
    bb.onclick = () => { M.buyOpen = !M.buyOpen; M.payOpen = false; D.buildTable(); };
    tools.appendChild(bb);
  }
  mq.appendChild(tools);
  cab.appendChild(mq);

  // 6×5 全盤消除畫布
  const cell = jyCell(); M.cell = cell;
  const bw = mk('div', 'jy-board-wrap');
  const cv = document.createElement('canvas'); cv.className = 'jy-board';
  cv.width = cell * 6 + JY_GAP * 5 + JY_PAD * 2; cv.height = cell * 5 + JY_GAP * 4 + JY_PAD * 2;
  cv.onclick = () => { if (seat && playing && M.anim) jyFinish(); };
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
    addLed((my?.fsEnded && !spinning) ? 'TOTAL WIN 總獎金' : 'WIN 得分', fmt(shownWin), shownWin > 0 ? 'win' : '', 'jyWinLed');
    if (inFs) addLed('FREE SPINS', `${jyv.fs.left}/${jyv.fs.total}  (+${fmt(jyv.fs.win)})`, 'fs');
    cab.appendChild(meters);

    const con = mk('div', 'sl-console');
    const betsWrap = mk('div', 'sl-bets');
    for (const a of jyv.bets || []) {
      const b = mk('button', 'sl-bet-btn' + (activeBet === a ? ' active' : ''), a >= 1000 ? `${a / 1000}k` : String(a));
      b.type = 'button'; b.disabled = spinning || inFs || a > chipsNow;
      b.onclick = () => { if (spinning || inFs || a > chipsNow) return; S.jyBet = a; D.buildTable(); };
      betsWrap.appendChild(b);
    }
    con.appendChild(betsWrap);

    const mid = mk('div', 'sl-mid-ctrls');
    const autoOn = inFs ? !!M.fsAuto : M.auto > 0;
    const ab = mk('button', 'sl-ctrl-btn' + (autoOn ? ' on' : ''), inFs ? (M.fsAuto ? `AUTO (${jyv.fs.left})` : 'AUTO') : (M.auto > 0 ? `AUTO (${M.auto})` : 'AUTO'));
    ab.type = 'button'; ab.disabled = quizPending || (!inFs && !M.auto && chipsNow < S.jyBet);
    ab.onclick = () => {
      if (quizPending) return;
      if (inFs) { M.fsAuto = !M.fsAuto; if (!M.fsAuto) { clearTimeout(M.autoTo); D.buildTable(); return; } if (!M.anim && !M.pending) jyTriggerSpin(); else D.buildTable(); return; }
      if (M.auto > 0) { M.auto = 0; clearTimeout(M.autoTo); D.buildTable(); return; }
      M.auto = 25; if (!M.anim && !M.pending) { M.auto--; jyTriggerSpin(); } else D.buildTable();
    };
    mid.appendChild(ab);
    const mb2 = mk('button', 'sl-ctrl-btn', 'MAX'); mb2.type = 'button'; mb2.disabled = spinning || inFs || !jyv?.bets?.length;
    mb2.onclick = () => { if (spinning || inFs) return; const fit = jyFitBet(chipsNow, jyv.bets); if (fit != null) { S.jyBet = fit; D.buildTable(); } };
    mid.appendChild(mb2);
    con.appendChild(mid);

    const broke = !inFs && chipsNow < S.jyBet;
    const goLabel = M.anim ? 'SKIP' : inFs ? `FREE\n${jyv.fs.left}` : 'SPIN';
    const go = mk('button', 'jy-spin-btn' + (M.anim ? ' stop' : inFs ? ' fs' : ''), goLabel);
    go.type = 'button'; go.style.whiteSpace = 'pre-line';
    go.disabled = M.pending || quizPending || (!M.anim && broke);
    go.title = M.anim ? '跳過動畫（Space）' : '開始旋轉（Space）';
    go.onclick = () => jyTriggerSpin('jyspin');
    con.appendChild(go);
    cab.appendChild(con);
  }

  // 購買免費遊戲二次確認彈窗
  if (M.buyOpen && seat && !inFs) {
    const bm = mk('div', 'jy-buy-modal');
    const card = mk('div', 'jy-buy-card');
    card.appendChild(mk('h4', '', '⚡ 購買取經免費遊戲'));
    card.appendChild(mk('p', '', `確定花費 ${fmt(buyCost)} 籌碼（目前總注 ${fmt(activeBet)} × ${buyMult}）\n直接強制開出 4 顆經書進入 15 次免費遊戲？\n（免費期間三昧真火倍數永久累積，最高 51,000×！）`));
    const acts = mk('div', 'jy-buy-actions');
    const okBtn = mk('button', 'jy-buy-btn', `確定購買（-${fmt(buyCost)}）`);
    okBtn.disabled = chipsNow < buyCost;
    okBtn.onclick = () => jyTriggerSpin('jybuy');
    const noBtn = mk('button', 'ff-btn small', '取消');
    noBtn.onclick = () => { M.buyOpen = false; D.buildTable(); };
    acts.appendChild(okBtn); acts.appendChild(noBtn);
    card.appendChild(acts); bm.appendChild(card); cab.appendChild(bm);
  }

  // 內建即時換算賠率表
  if (M.payOpen && jyv?.pay) {
    const pm = mk('div', 'sl-pay-modal');
    const hd = mk('div', 'sl-pay-head'); hd.appendChild(mk('h4', '', `西遊取經賠率表（目前總注 ${fmt(activeBet)}）`));
    const cb = mk('button', 'ff-btn small', '關閉'); cb.onclick = () => { M.payOpen = false; D.buildTable(); };
    hd.appendChild(cb); pm.appendChild(hd);
    const grid = mk('div', 'sl-pay-grid');
    for (const sym of JY_ORDER) {
      const card = mk('div', 'sl-pay-card' + (sym === 'tangseng' ? ' hi' : ''));
      const ic = document.createElement('canvas'); ic.className = 'sl-pay-ico'; ic.width = 38; ic.height = 38;
      jyDrawSym(ic.getContext('2d'), sym, 0, 19, 19, 36, 0);
      card.appendChild(ic);
      const info = mk('div', ''); info.appendChild(mk('div', 'sl-pay-nm', JY_NM[sym] || sym));
      const p = jyv.pay[sym] || [0, 0, 0];
      info.appendChild(mk('div', 'sl-pay-nums', `8-9：${fmt(Math.round(p[0] * activeBet))} ／ 10-11：${fmt(Math.round(p[1] * activeBet))} ／ 12+：${fmt(Math.round(p[2] * activeBet))}`));
      card.appendChild(info); grid.appendChild(card);
    }
    pm.appendChild(grid);
    pm.appendChild(mk('div', 'sl-pay-note',
      `🔥 三昧真火（最高 ×500）：2×～500× 隨機出現在盤面，免費期間累積至總倍數！\n` +
      `📜 經書 Scatter：任意 4／5／6 顆賠 3×／5×／100× 並送 15 次取經免費（經書展開天命師徒；再開 3+ 經書 +5 轉，上限 50 轉）。\n` +
      `❓ 單轉或整段免費派彩 ≥10× 總注時觸發師徒問答（答對加倍，答錯無獎或扣回）。`));
    cab.appendChild(pm);
  }

  // 師徒問答（動畫結束後或伺服器 hold 派彩時彈出）
  if (M.quizOpen && seat && jyv?.quiz) {
    const qz = jyv.quiz;
    const qMode = qz.mode || my?.quiz?.mode || 'hold';
    const qm = mk('div', 'jy-quiz-modal');
    const card = mk('div', 'jy-quiz-card');
    card.appendChild(mk('h4', '', '師徒問答'));
    const potTxt = qMode === 'risk' ? `（取經總獎金 ${fmt(qz.pot)}，答錯將扣回）` : `（待領獎金 ${fmt(qz.pot)}，答對 ×2）`;
    card.appendChild(mk('p', 'jy-quiz-pot', potTxt));
    card.appendChild(mk('p', 'jy-quiz-q', qz.q));
    const opts = mk('div', 'jy-quiz-opts');
    (qz.opts || []).forEach((opt, i) => {
      const ob = mk('button', 'jy-quiz-opt', opt);
      ob.type = 'button'; ob.disabled = M.pending;
      ob.onclick = () => jyTriggerQuiz(i);
      opts.appendChild(ob);
    });
    card.appendChild(opts);
    const skip = mk('button', 'jy-quiz-skip', '領獎');
    skip.type = 'button'; skip.disabled = M.pending;
    skip.onclick = () => jyTriggerQuizSkip();
    card.appendChild(skip);
    qm.appendChild(card);
    cab.appendChild(qm);
  }

  // 僅 mock／本機：測試演出列（正式站／真 Discord 不會出現）
  if (jyIsTestUi() && seat && playing) {
    const demo = mk('div', 'jy-demo-bar');
    demo.appendChild(mk('div', 'jy-demo-lbl', '測試（僅本機／mock）・局況'));
    const mkDemo = (label, mode, tip) => {
      const b = mk('button', 'jy-demo-btn', label);
      b.type = 'button'; b.title = tip || label;
      b.disabled = !!M.pending || !!M.anim || jyCutBusy();
      b.onclick = () => jyDemo(mode);
      return b;
    };
    demo.appendChild(mkDemo('補籌碼', 'topup', '座位籌碼補到 500 萬（可多轉／買免費）'));
    demo.appendChild(mkDemo('取經免費', 'fs', '直接進入 15 轉取經（含天命師徒）'));
    demo.appendChild(mkDemo('展開＋破屏', 'showcase', '播一轉經書展開悟空＋高倍破屏'));
    demo.appendChild(mkDemo('大破屏', 'burst', '強制高倍率破屏演出'));
    demo.appendChild(mkDemo('師徒問答', 'quiz', '直接跳出問答（不必先贏）'));
    cab.appendChild(demo);

    const cuts = mk('div', 'jy-demo-bar jy-cut-bar');
    cuts.appendChild(mk('div', 'jy-demo-lbl', '過場＋日文語音（點一下直接播，不必先贏）'));
    const mkCut = (label, key, tip) => {
      const b = mk('button', 'jy-demo-btn jy-cut-btn', label);
      b.type = 'button'; b.title = tip || label;
      b.onclick = () => jyCutDemo(key);
      return b;
    };
    cuts.appendChild(mkCut('過場・取經', 'fs', '取経、スタート！'));
    cuts.appendChild(mkCut('過場・火焰山', 'flame', 'かえんざん、到着！'));
    cuts.appendChild(mkCut('過場・西天', 'west', 'さいてん、とうたつ！'));
    cuts.appendChild(mkCut('過場・展開', 'expand', 'きょうてん、てんかい！'));
    cuts.appendChild(mkCut('過場・破屏', 'burst', 'だいあたり！'));
    cuts.appendChild(mkCut('過場・問答', 'quiz', 'しと、もんどう！'));
    cuts.appendChild(mkCut('過場・答對', 'quiz_win', 'せいかい！'));
    cuts.appendChild(mkCut('過場・答錯', 'quiz_lose', 'ざんねん！'));
    cab.appendChild(cuts);
  }

  shell.appendChild(cab);
  box.appendChild(shell);
  jyDrawBoard();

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
