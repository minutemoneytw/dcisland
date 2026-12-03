// 西遊取經・火焰山（t92／journeyslots）
// 6×5 全盤消除＋掉落；經書 Scatter；免費＝取經路線＋經書展開天命師徒；三昧真火永久累積；西天站消除 +1；≥10× 師徒問答。
// 暗池 storage key：jypool。訊息：jyspin／jybuy／jyquiz／jyskip。與 tools/journeyslots_table.py、tools/dev_server.py 同一套。

export const JY_BETS = [20, 100, 200, 1000, 2000, 10000];
export const JY_BUY_MULT = 100, JY_MAX_MULT = 51000, JY_FS_INIT = 15, JY_FS_RETRIG = 5, JY_FS_CAP = 50;
export const JY_QUIZ_NEED = 10;   // 派彩 ≥ 10× 總注才開問答
export const JY_DISCIPLES = ["sandy", "bajie", "wukong", "tangseng"];
export const JY_STATIONS = ["長安", "五行山", "高老莊", "火焰山", "西天"];
export const JY_MSGS = new Set(["jyspin", "jybuy", "jyquiz", "jyskip", "jydemo"]);
export const JY_TEST_CHIPS = 5000000;

export const JY_W_BASE = [
  ["spider", 17.2], ["rat", 15.8], ["fish", 14.2], ["scorpion", 12.8], ["bull", 11.2],
  ["sandy", 9.0], ["bajie", 7.6], ["wukong", 6.2], ["tangseng", 4.8], ["sutra", 2.22], ["fire", 0.95],
];
export const JY_W_FS = [
  ["spider", 17.2], ["rat", 15.8], ["fish", 14.4], ["scorpion", 12.8], ["bull", 11.4],
  ["sandy", 8.4], ["bajie", 7.0], ["wukong", 5.5], ["tangseng", 4.1], ["sutra", 1.38], ["fire", 1.70],
];
// 火焰山站：真火權重略升（受展開＋累積倍數約束）
export const JY_W_FLAME = [
  ["spider", 16.8], ["rat", 15.4], ["fish", 14.0], ["scorpion", 12.5], ["bull", 11.1],
  ["sandy", 8.2], ["bajie", 6.8], ["wukong", 5.3], ["tangseng", 3.9], ["sutra", 1.32], ["fire", 2.15],
];
export const JY_W_HOT = [
  ["spider", 16.4], ["rat", 15.0], ["fish", 13.6], ["scorpion", 12.2], ["bull", 10.8],
  ["sandy", 9.2], ["bajie", 7.9], ["wukong", 6.6], ["tangseng", 5.2], ["sutra", 2.55], ["fire", 1.85],
];
export const JY_PAY = {
  spider: [0.18, 0.55, 1.60],
  rat: [0.25, 0.72, 2.30],
  fish: [0.35, 0.95, 3.40],
  scorpion: [0.50, 1.25, 5.00],
  bull: [0.70, 1.65, 7.00],
  sandy: [1.10, 2.50, 10.50],
  bajie: [1.60, 4.20, 15.00],
  wukong: [2.40, 7.20, 24.00],
  tangseng: [5.00, 15.0, 45.00],
};
export const JY_SCATTER_PAY = { 4: 3.0, 5: 5.0, 6: 100.0 };
export const JY_FIRE_VALS = [
  [2, 28.0], [3, 20.0], [4, 14.0], [5, 11.0], [6, 7.5], [8, 5.5], [10, 4.2], [12, 2.8],
  [15, 2.1], [20, 1.5], [25, 1.1], [50, 0.75], [100, 0.40], [250, 0.18], [500, 0.10],
];

export const JY_QUIZ = [
  { q: "誰向鐵扇公主借芭蕉扇？", opts: ["孫悟空", "豬八戒", "沙僧"], a: 0 },
  { q: "唐僧俗家姓什麼？", opts: ["陳", "江", "唐"], a: 0 },
  { q: "孫悟空的兵器是？", opts: ["九齒釘耙", "如意金箍棒", "降妖寶杖"], a: 1 },
  { q: "豬八戒的兵器是？", opts: ["金箍棒", "九齒釘耙", "月牙鏟"], a: 1 },
  { q: "沙僧原先在天庭是？", opts: ["捲簾大將", "天蓬元帥", "齊天大聖"], a: 0 },
  { q: "五行山下壓的是誰？", opts: ["紅孩兒", "孫悟空", "牛魔王"], a: 1 },
  { q: "火焰山的火來自？", opts: ["太上老君爐磚", "龍王怒火", "雷公電母"], a: 0 },
  { q: "白龍馬前身是？", opts: ["東海龍王三太子", "西海龍王", "井龍王"], a: 0 },
  { q: "取經一共多少難？", opts: ["三十六難", "七十二難", "八十一難"], a: 2 },
  { q: "誰會七十二變？", opts: ["豬八戒", "孫悟空", "沙僧"], a: 1 },
  { q: "鐵扇公主的丈夫是？", opts: ["牛魔王", "黃袍怪", "金角大王"], a: 0 },
  { q: "紅孩兒的父親是？", opts: ["獅駝王", "牛魔王", "青牛精"], a: 1 },
  { q: "高老莊招親的妖怪是？", opts: ["豬八戒", "黃袍怪", "白骨精"], a: 0 },
  { q: "三打白骨精打的是誰？", opts: ["白骨精", "蜘蛛精", "鼠精"], a: 0 },
  { q: "誰被封為鬥戰勝佛？", opts: ["唐僧", "孫悟空", "沙僧"], a: 1 },
  { q: "誰被封為淨壇使者？", opts: ["豬八戒", "沙僧", "白龍馬"], a: 0 },
  { q: "緊箍咒是誰給唐僧的？", opts: ["觀音菩薩", "如來佛", "太上老君"], a: 0 },
  { q: "盤絲洞的妖怪是？", opts: ["蜘蛛精", "蝎子精", "蜈蚣精"], a: 0 },
  { q: "車遲國鬥法對手是？", opts: ["虎力等三妖道", "黃風怪", "金角銀角"], a: 0 },
  { q: "真假美猴王裡假的是？", opts: ["六耳獼猴", "通臂猿猴", "赤尻馬猴"], a: 0 },
];

const sumW = (t) => t.reduce((a, b) => a + b[1], 0);
export const JY_W_BASE_SUM = sumW(JY_W_BASE);
export const JY_W_FS_SUM = sumW(JY_W_FS);
export const JY_W_FLAME_SUM = sumW(JY_W_FLAME);
export const JY_W_HOT_SUM = sumW(JY_W_HOT);
export const JY_FIRE_SUM = sumW(JY_FIRE_VALS);

export function jyPick(table, total, rng = Math.random) {
  let x = rng() * total;
  for (const [k, w] of table) { x -= w; if (x <= 0) return k; }
  return table[table.length - 1][0];
}

export function jyPayMult(sym, cnt) {
  const row = JY_PAY[sym];
  if (!row) return 0;
  return cnt >= 12 ? row[2] : cnt >= 10 ? row[1] : row[0];
}

function jyApplyExpand(cols, orbs, destiny) {
  // 經書所在輪：非真火格視為天命師徒（展開）；經書位置另記 scatter
  const scCells = [];
  for (let c = 0; c < 6; c++) {
    let has = false;
    for (let r = 0; r < 5; r++) if (cols[c][r] === "sutra") { has = true; scCells.push([c, r]); }
    if (!has || !destiny) continue;
    for (let r = 0; r < 5; r++) {
      if (cols[c][r] === "fire") continue;
      cols[c][r] = destiny;
      orbs[c][r] = 0;
    }
  }
  return scCells;
}

export function jyRunTumble(table, total, bet, {
  forceScatters = 0,
  destiny = null,
  expand = false,
  rng = Math.random,
} = {}) {
  const cols = [], orbs = [];
  for (let c = 0; c < 6; c++) {
    const col = [], ocol = [];
    for (let r = 0; r < 5; r++) {
      const s = jyPick(table, total, rng);
      col.push(s); ocol.push(s === "fire" ? jyPick(JY_FIRE_VALS, JY_FIRE_SUM, rng) : 0);
    }
    cols.push(col); orbs.push(ocol);
  }
  if (forceScatters > 0) {
    const idx = [0, 1, 2, 3, 4, 5];
    for (let k = idx.length - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      [idx[k], idx[j]] = [idx[j], idx[k]];
    }
    for (let k = 0; k < Math.min(6, forceScatters); k++) {
      const c = idx[k], r = Math.floor(rng() * 5);
      cols[c][r] = "sutra"; orbs[c][r] = 0;
    }
  }

  // 展開前經書數（免費再觸發／一般 Scatter 賠付用）
  const initialScCells = [];
  for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) if (cols[c][r] === "sutra") initialScCells.push([c, r]);
  const initialSc = initialScCells.length;

  const steps = [];
  let tumblePay = 0;
  let expandCols = [];
  // 每轉只在開轉時展開一次（最多 2 輪），後續掉落不再重複展開，避免回收率爆炸
  if (expand && destiny) {
    const beforeHas = [];
    for (let c = 0; c < 6; c++) beforeHas[c] = cols[c].some((s) => s === "sutra");
    const cand = [];
    for (let c = 0; c < 6; c++) if (beforeHas[c]) cand.push(c);
    for (let k = cand.length - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      [cand[k], cand[j]] = [cand[j], cand[k]];
    }
    expandCols = cand.slice(0, 1);
    // 暫時清掉未選中欄的經書標記展開：只對 expandCols 展開
    if (expandCols.length) {
      const keep = new Set(expandCols);
      for (let c = 0; c < 6; c++) {
        if (!keep.has(c)) continue;
        for (let r = 0; r < 5; r++) {
          if (cols[c][r] === "fire") continue;
          cols[c][r] = destiny;
          orbs[c][r] = 0;
        }
      }
    }
  }
  for (let loop = 0; loop < 25; loop++) {

    const counts = {};
    for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) {
      const s = cols[c][r];
      if (JY_PAY[s]) counts[s] = (counts[s] || 0) + 1;
    }
    const winSyms = Object.keys(counts).filter((s) => counts[s] >= 8);
    if (!winSyms.length) {
      // 無消除也要把展開後盤面留在 steps 外的 final；sc 用展開前經書數
      if (loop === 0) {
        // 記錄初始展開資訊給前端
      }
      break;
    }
    const wins = [];
    let stepPay = 0;
    for (const s of winSyms) {
      const cells = [];
      for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) if (cols[c][r] === s) cells.push([c, r]);
      const p = Math.round(bet * jyPayMult(s, cells.length));
      stepPay += p;
      wins.push({ sym: s, cnt: cells.length, pay: p, cells });
    }
    tumblePay += stepPay;
    steps.push({
      grid: cols.map((col) => [...col]),
      orbs: orbs.map((ocol) => [...ocol]),
      wins, stepPay,
      expandCols: expandCols.slice(),
      destiny: destiny || null,
    });
    const wset = new Set(winSyms);
    for (let c = 0; c < 6; c++) {
      const ks = [], ko = [];
      for (let r = 0; r < 5; r++) if (!wset.has(cols[c][r])) { ks.push(cols[c][r]); ko.push(orbs[c][r]); }
      const need = 5 - ks.length, ns = [], no = [];
      for (let k = 0; k < need; k++) {
        const s = jyPick(table, total, rng);
        ns.push(s); no.push(s === "fire" ? jyPick(JY_FIRE_VALS, JY_FIRE_SUM, rng) : 0);
      }
      cols[c] = ns.concat(ks); orbs[c] = no.concat(ko);
    }
  }

  const fireCells = [];
  let fireSum = 0;
  for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) {
    if (cols[c][r] === "fire" && orbs[c][r] > 0) { fireCells.push([c, r, orbs[c][r]]); fireSum += orbs[c][r]; }
  }
  return {
    steps, finalGrid: cols, finalOrbs: orbs, tumblePay,
    orbSum: fireSum, orbCells: fireCells,
    scCells: initialScCells, initialSc,
    destiny: destiny || null, expandCols,
  };
}

/** 計算本轉 scatter 數：在展開前對初始盤面掃描（run 內第一步前）。 */
export function jyCountSutra(grid) {
  let n = 0;
  for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) if (grid[c][r] === "sutra") n++;
  return n;
}

export function jyStationOf(progress) {
  const p = Math.max(0, progress | 0);
  return { idx: p % 5, name: JY_STATIONS[p % 5] };
}

export function jyPickDestiny(rng = Math.random) {
  return JY_DISCIPLES[Math.floor(rng() * JY_DISCIPLES.length)];
}

export function jyPickQuiz(rng = Math.random) {
  const i = Math.floor(rng() * JY_QUIZ.length);
  const row = JY_QUIZ[i];
  return { id: i, q: row.q, opts: row.opts.slice(), a: row.a };
}

export function jyStart(t, maryOwners) {
  const o = maryOwners[Math.floor(Math.random() * maryOwners.length)];
  t.g = {
    owner: o.id, seq: 0, last: null, credits: [],   // credits：登入者派彩暫存，bjFlush 才寫 Registry（同 sethslots／slots）
    fsLeft: 0, fsTotal: 0, fsBet: 200, fsWin: 0, fsMult: 0,
    destiny: null, route: 0,
    quiz: null,   // { pot, bet, id, q, opts, a } 待答時 chips 尚未入這筆
  };
  t.result = null; t.phase = "playing"; t.turn = 0;
  for (const s of t.seats) { s.ready = false; s.left = false; s.spent = 0; s.paid = 0; s.won = 0; }
}

export function jyViewPatch(g) {
  const st = jyStationOf(g.route || 0);
  return {
    owner: g.owner || null,
    seq: g.seq || 0,
    last: g.last || null,
    bets: JY_BETS,
    buyMult: JY_BUY_MULT,
    pay: JY_PAY,
    stations: JY_STATIONS,
    fs: {
      left: g.fsLeft || 0,
      total: g.fsTotal || 0,
      bet: g.fsBet || 200,
      win: g.fsWin || 0,
      mult: g.fsMult || 0,
      destiny: g.destiny || null,
      route: g.route || 0,
      station: st.name,
      stationIdx: st.idx,
    },
    quiz: g.quiz ? { pot: g.quiz.pot, bet: g.quiz.bet, q: g.quiz.q, opts: g.quiz.opts } : null,
  };
}

/**
 * 跑一轉邏輯（不扣款／不入帳）。回傳 { res, pay, scCnt, scPay, fsAward, fsEnded, fsTotalWin, quizOffer, westBonus, station }
 */
export function jyEvalSpin(g, { isBuy, isFs, bet, wasReleasing }) {
  const stInfo = isFs ? jyStationOf(g.route || 0) : { idx: -1, name: null };
  let wtable = JY_W_BASE, wtot = JY_W_BASE_SUM;
  if (isFs) {
    if (stInfo.idx === 3) { wtable = JY_W_FLAME; wtot = JY_W_FLAME_SUM; }
    else { wtable = JY_W_FS; wtot = JY_W_FS_SUM; }
  } else if (wasReleasing && !isBuy) {
    wtable = JY_W_HOT; wtot = JY_W_HOT_SUM;
  }

  const destiny = isFs ? (g.destiny || jyPickDestiny()) : null;
  if (isFs && !g.destiny) g.destiny = destiny;

  // 先產盤再展開：為正確算 scatter，用兩段——手動包一層
  const res = jyRunTumble(wtable, wtot, bet, {
    forceScatters: isBuy ? 4 : 0,
    destiny,
    expand: !!isFs,
  });

  // scatter：用 steps[0] 展開前不易取得；改掃「若沒展開」——對 force 與最終 sutra，
  // 免費中展開會吃掉 sutra，故在 run 開頭另計：這裡用 steps 空時掃最終，有 steps 時從第一步 grid 反推不可靠。
  // 修正：jyRunTumble 改為回傳 preExpandSc — 下面補丁式重算：
  const scCnt = res.initialSc != null ? res.initialSc : res.scCells.length;

  const scPay = (!isFs && scCnt >= 4) ? Math.round(bet * (JY_SCATTER_PAY[Math.min(6, scCnt)] || 0)) : 0;
  const fsMultBefore = g.fsMult || 0;
  let fsMultAfter = fsMultBefore, effMult = 1, pay = scPay;
  let westBonus = 0;

  if (res.tumblePay > 0) {
    if (isFs) {
      if (res.orbSum > 0) { fsMultAfter = fsMultBefore + res.orbSum; }
      else fsMultAfter = Math.max(1, fsMultBefore);
      // 西天站：有消除則功德倍數 +1
      if (stInfo.idx === 4) { westBonus = 1; fsMultAfter += 1; }
      fsMultAfter = Math.min(80, fsMultAfter);   // 功德倍數上限
      effMult = Math.max(1, fsMultAfter);
    } else {
      effMult = Math.max(1, res.orbSum);
    }
    pay = Math.floor(Math.min(bet * JY_MAX_MULT, res.tumblePay * effMult + scPay));
  }

  return {
    res, pay, scCnt, scPay, fsMultBefore, fsMultAfter, effMult, westBonus,
    station: stInfo, destiny,
  };
}

/** 把 jyEvalSpin 結果寫進 g，回傳 last 與是否要問答（holdPay）。 */
export function jyApplySpinResult(g, evaled, { isBuy, isFs, bet, cost }) {
  const { res, pay, scCnt, scPay, fsMultBefore, fsMultAfter, effMult, westBonus, station, destiny } = evaled;
  g.fsMult = isFs ? fsMultAfter : (g.fsMult || 0);

  let fsAward = 0, fsEnded = false, fsTotalWin = 0;
  if (!isFs) {
    if (scCnt >= 4) {
      fsAward = JY_FS_INIT;
      g.fsLeft = fsAward; g.fsTotal = fsAward; g.fsBet = bet;
      g.fsWin = scPay; g.fsMult = 0; g.destiny = jyPickDestiny(); g.route = 0;
    }
  } else {
    g.fsWin = (g.fsWin || 0) + pay;
    if (scCnt >= 3 && g.fsTotal < JY_FS_CAP) {
      const add = Math.min(JY_FS_RETRIG, JY_FS_CAP - g.fsTotal);
      g.fsLeft += add; g.fsTotal += add; fsAward = add;
    }
    // 取經路線：每轉結束 +1
    g.route = (g.route || 0) + 1;
    if (g.fsLeft === 0) {
      fsEnded = true; fsTotalWin = g.fsWin;
      g.destiny = null;
    }
  }

  // 問答：一般大贏（未進免費）hold 派彩；免費整段結束則 risk 總派彩（各轉已入帳）
  let creditPay = pay, quiz = null;
  if (fsEnded && fsTotalWin >= bet * JY_QUIZ_NEED) {
    const q = jyPickQuiz();
    g.quiz = { pot: fsTotalWin, bet, id: q.id, q: q.q, opts: q.opts, a: q.a, mode: "risk" };
    quiz = g.quiz;
  } else if (!isFs && fsAward === 0 && pay >= bet * JY_QUIZ_NEED) {
    const q = jyPickQuiz();
    g.quiz = { pot: pay, bet, id: q.id, q: q.q, opts: q.opts, a: q.a, mode: "hold" };
    quiz = g.quiz;
    creditPay = 0;
  }

  const last = {
    bet, cost, isBuy, isFs, steps: res.steps, finalGrid: res.finalGrid, finalOrbs: res.finalOrbs,
    tumblePay: res.tumblePay, orbSum: res.orbSum, orbCells: res.orbCells, effMult,
    fsMultBefore, fsMultAfter, scCount: scCnt, scCells: res.scCells, scPay,
    pay, fsAward, fsEnded, fsTotalWin, westBonus,
    destiny: destiny || g.destiny || null,
    station: station.name, stationIdx: station.idx, route: g.route || 0,
    expandCols: res.expandCols || [],
    quiz: quiz ? { pot: quiz.pot, q: quiz.q, opts: quiz.opts, mode: quiz.mode || "hold" } : null,
  };
  g.last = last;
  g.seq = (g.seq || 0) + 1;
  return { last, creditPay, fsAward, fsEnded, fsTotalWin, quiz };
}

export function jySimFsRemain(g) {
  let pot = 0;
  if (!((g.fsLeft || 0) > 0)) return pot;
  const bet = g.fsBet || 200;
  let left = g.fsLeft, total = g.fsTotal || left, fsMult = g.fsMult || 0;
  const destiny = g.destiny || jyPickDestiny();
  while (left > 0) {
    left--;
    const stInfo = jyStationOf(g.route || 0);
    const [wtable, wtot] = stInfo.idx === 3 ? [JY_W_FLAME, JY_W_FLAME_SUM] : [JY_W_FS, JY_W_FS_SUM];
    const res = jyRunTumble(wtable, wtot, bet, { destiny, expand: true });
    const scCnt = res.initialSc;
    let eff = Math.max(1, fsMult);
    if (res.tumblePay > 0) {
      if (res.orbSum > 0) fsMult += res.orbSum;
      if (stInfo.idx === 4) fsMult += 1;
      eff = Math.max(1, fsMult);
      pot += Math.floor(Math.min(bet * JY_MAX_MULT, res.tumblePay * eff));
    }
    if (scCnt >= 3 && total < JY_FS_CAP) {
      const add = Math.min(JY_FS_RETRIG, JY_FS_CAP - total);
      left += add; total += add;
    }
    g.route = (g.route || 0) + 1;
  }
  g.fsLeft = 0; g.fsMult = fsMult; g.destiny = null;
  return pot;
}

export function jyResolveQuiz(g, choice) {
  // choice: null=skip, 0/1/2=answer
  const quiz = g.quiz;
  if (!quiz) return { ok: false, err: "沒有問答" };
  const pot = quiz.pot | 0;
  const mode = quiz.mode || "hold";
  let delta = 0, result = "skip";
  if (choice == null) {
    result = "skip";
    delta = mode === "hold" ? pot : 0;
  } else if ((choice | 0) === quiz.a) {
    result = "win";
    delta = mode === "hold" ? pot * 2 : pot; // risk：再加一倍；hold：入帳兩倍
  } else {
    result = "lose";
    delta = mode === "hold" ? 0 : -pot;
  }
  g.quiz = null;
  if (g.last) g.last.quizResult = result;
  g.seq = (g.seq || 0) + 1;
  return { ok: true, result, delta, pot, mode };
}

/** 本機／mock 測試用：組一筆可播動畫的 last（不扣款）。 */
export function jyBuildShowcase(bet = 200) {
  const destiny = "wukong";
  const grid = [
    ["spider", "rat", "fish", "scorpion", "bull"],
    ["sutra", "wukong", "wukong", "wukong", "wukong"],
    ["sandy", "bajie", "wukong", "tangseng", "fire"],
    ["sutra", "spider", "rat", "fish", "scorpion"],
    ["bull", "sandy", "bajie", "tangseng", "spider"],
    ["rat", "fish", "scorpion", "bull", "sandy"],
  ];
  const orbs = grid.map((col) => col.map((s) => (s === "fire" ? 50 : 0)));
  // 展開第 1 欄（經書）成悟空
  const expanded = grid.map((col) => col.slice());
  const expandedOrbs = orbs.map((col) => col.slice());
  for (let r = 0; r < 5; r++) { expanded[1][r] = destiny; expandedOrbs[1][r] = 0; }
  const cells = [];
  for (let c = 0; c < 6; c++) for (let r = 0; r < 5; r++) if (expanded[c][r] === destiny) cells.push([c, r]);
  const stepPay = Math.round(bet * jyPayMult(destiny, cells.length));
  const steps = [{
    grid: expanded.map((c) => c.slice()),
    orbs: expandedOrbs.map((c) => c.slice()),
    wins: [{ sym: destiny, cnt: cells.length, pay: stepPay, cells }],
    stepPay,
    expandCols: [1],
    destiny,
  }];
  const pay = Math.min(bet * JY_MAX_MULT, stepPay * 50);
  return {
    bet, cost: 0, isBuy: false, isFs: true, steps,
    finalGrid: expanded, finalOrbs: expandedOrbs,
    tumblePay: stepPay, orbSum: 50, orbCells: [[2, 4, 50]], effMult: 50,
    fsMultBefore: 0, fsMultAfter: 50, scCount: 2, scCells: [[1, 0], [3, 0]], scPay: 0,
    pay, fsAward: 0, fsEnded: false, fsTotalWin: 0, westBonus: 0,
    destiny, station: "火焰山", stationIdx: 3, route: 3, expandCols: [1],
    quiz: null, demo: true,
  };
}

export function jyApplyDemo(g, mode, bet = 200) {
  const m = String(mode || "");
  if (m === "topup") return { ok: true, mode: m };
  if (m === "fs") {
    g.fsLeft = JY_FS_INIT; g.fsTotal = JY_FS_INIT; g.fsBet = bet;
    g.fsWin = 0; g.fsMult = 0; g.destiny = jyPickDestiny(); g.route = 0; g.quiz = null;
    g.last = {
      bet, cost: 0, isBuy: true, isFs: false, steps: [], finalGrid: null, finalOrbs: null,
      tumblePay: 0, orbSum: 0, orbCells: [], effMult: 1, fsMultBefore: 0, fsMultAfter: 0,
      scCount: 4, scCells: [], scPay: Math.round(bet * 3), pay: Math.round(bet * 3),
      fsAward: JY_FS_INIT, fsEnded: false, fsTotalWin: 0, westBonus: 0,
      destiny: g.destiny, station: JY_STATIONS[0], stationIdx: 0, route: 0, expandCols: [],
      quiz: null, demo: true,
    };
    g.seq = (g.seq || 0) + 1;
    return { ok: true, mode: m };
  }
  if (m === "showcase") {
    g.fsLeft = Math.max(g.fsLeft || 0, 5); g.fsTotal = Math.max(g.fsTotal || 0, 5);
    g.fsBet = bet; g.destiny = g.destiny || "wukong"; g.route = 3; g.fsMult = 50; g.quiz = null;
    g.last = jyBuildShowcase(bet);
    g.seq = (g.seq || 0) + 1;
    return { ok: true, mode: m };
  }
  if (m === "quiz") {
    const pot = Math.max(bet * JY_QUIZ_NEED, bet * 20);
    const q = jyPickQuiz();
    g.quiz = { pot, bet, id: q.id, q: q.q, opts: q.opts, a: q.a, mode: "hold" };
    if (!g.last) g.last = { bet, pay: pot, demo: true };
    g.last.quiz = { pot, q: q.q, opts: q.opts, mode: "hold" };
    g.seq = (g.seq || 0) + 1;
    return { ok: true, mode: m };
  }
  if (m === "burst") {
    // 僅推一筆高 tier 結果給客戶端播破屏（不改籌碼）
    const last = jyBuildShowcase(bet);
    last.pay = bet * 200;
    last.effMult = 100;
    last.fsMultAfter = 100;
    g.last = last;
    g.fsMult = 100;
    g.seq = (g.seq || 0) + 1;
    return { ok: true, mode: m };
  }
  return { ok: false, err: "未知測試指令" };
}
