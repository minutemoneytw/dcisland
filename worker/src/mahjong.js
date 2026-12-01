/**
 * 麻將核心引擎（台麻 16 張／日麻 13 張）— Cloudflare Workers 相容 ES module。
 *
 * 由 tools/mahjong_core.py 忠實移植。不依賴 Node／fs；亂數用可種子 PRNG／Math.random。
 *
 * 規則摘要
 * --------
 * - **頭跳（單人和）**：多人同時可胡時，只取放槍者下家起第一位胡牌者（頭跳），
 *   台／日兩模式皆同，簡化籌碼結算。台麻常見一炮多響此處刻意不採。
 * - **日麻「照開桌算」結算映射**（見模組末 ``JP_HOST_SCORING_DOC`` 與 ``scoreJp``）：
 *   先算標準番／符，**台數＝番數**（役滿 13、雙倍役滿 26…），**符不另加台**；
 *   再以開桌的「底」「一台」換成籌碼支付。
 * - **振聽**：任一聽牌出現在自己捨牌中則不可榮和（仍可自摸）。
 * - **無役不計**：日麻沒有役不可胡。
 * - 台麻 16 張：5 面子＋1 雀頭（摸完／胡進共 17 張）；花牌亮出並從牌牆末端補牌。
 * - 日麻 13 張：4 面子＋1 雀頭；另支援七對子、國士無雙。七對子台麻亦認。
 *
 * 匯出約定
 * --------
 * - 輔助函式：camelCase 為主（isFlower、canWin…），並附 snake_case 別名（is_flower…）。
 * - MahjongMatch：方法名保持與 Python 相同的 snake_case（start_hand、public_view…）。
 * - `mj`：薄適配物件，worker 可 `import { mj } from './mahjong.js'` 統一取用。
 */

// ---------------------------------------------------------------------------
// 常數
// ---------------------------------------------------------------------------

export const WINDS = ["東", "南", "西", "北"];
export const MJ_ACTION_MS = 9000;
export const MJ_TURN_MS = 20000;
export const MJ_SETTLE_MS = 20000;
export const MJ_BOT_MS = [600, 1000];

const SUITS = ["m", "p", "s"];
const NUM_TILES = [];
for (const s of SUITS) {
  for (let n = 1; n <= 9; n++) NUM_TILES.push(`${s}${n}`);
}
const HONOR_TILES = [];
for (let n = 1; n <= 7; n++) HONOR_TILES.push(`z${n}`);
export const FLOWER_TILES = [];
for (let n = 1; n <= 8; n++) FLOWER_TILES.push(`f${n}`);
const ALL_TILES_NO_FLOWER = NUM_TILES.concat(HONOR_TILES);

const FLOWER_SEAT = {
  f1: 0, f2: 1, f3: 2, f4: 3,
  f5: 0, f6: 1, f7: 2, f8: 3,
};

export const TILE_NAMES = {
  m1: "1萬", m2: "2萬", m3: "3萬", m4: "4萬", m5: "5萬",
  m6: "6萬", m7: "7萬", m8: "8萬", m9: "9萬",
  p1: "1筒", p2: "2筒", p3: "3筒", p4: "4筒", p5: "5筒",
  p6: "6筒", p7: "7筒", p8: "8筒", p9: "9筒",
  s1: "1索", s2: "2索", s3: "3索", s4: "4索", s5: "5索",
  s6: "6索", s7: "7索", s8: "8索", s9: "9索",
  z1: "東", z2: "南", z3: "西", z4: "北",
  z5: "白", z6: "發", z7: "中",
  f1: "春", f2: "夏", f3: "秋", f4: "冬",
  f5: "梅", f6: "蘭", f7: "竹", f8: "菊",
};

export const FAN_NAMES = [
  "莊家", "連莊", "自摸", "門清", "獨聽", "海底", "河底",
  "槓上開花", "搶槓", "無字", "平胡", "斷么九", "對對胡",
  "圈風刻", "門風刻", "白板", "發財", "紅中",
  "混一色", "清一色", "混老頭", "清老頭",
  "三暗刻", "四暗刻", "五暗刻",
  "小三元", "大三元", "小四喜", "大四喜", "字一色",
  "花牌", "聽",
];

const YAOCHUU = new Set(
  SUITS.map((s) => `${s}1`).concat(SUITS.map((s) => `${s}9`)).concat(HONOR_TILES)
);
const TERMINALS = new Set(
  SUITS.map((s) => `${s}1`).concat(SUITS.map((s) => `${s}9`))
);
const GREENS = new Set(["s2", "s3", "s4", "s6", "s8", "z6"]);

export const JP_HOST_SCORING_DOC = `
日麻「照開桌算」結算映射
========================
1. 先以標準日麻規則計算「番」(han) 與「符」(fu)。紅寶牌本遊戲不採用。
2. 台數 = 番數（含寶牌／裏寶牌）。役滿＝13 台、雙倍役滿＝26 台，以此類推。
   **符不另加台**（符只作記錄，不影響籌碼）。
3. 榮和（非莊勝）：放槍者付「底 + 台數×一台」。
4. 榮和（莊家勝）：放槍者付「底 + (台數+1)×一台」。
5. 榮和（莊家放槍、閒家勝）：放槍者付「底 + (台數+1)×一台」。
6. 自摸：
   - 莊家勝：其餘三人各付「ceil(底/3) + 台數×一台」。
   - 閒家勝：莊家付「ceil(底/3) + (台數+1)×一台」；其餘兩閒各付「ceil(底/3) + 台數×一台」。
7. 流局：聽牌者平分每位沒聽者付出的「底」（標準 3000 點對應每位沒聽付底、聽牌者均分）。
   0 人或 4 人聽牌則無收付。
8. 一局結算後任一玩家籌碼 ≤0，整場立即結束（match_over）。
`;

// ---------------------------------------------------------------------------
// 可種子 PRNG（Fisher–Yates／randint；種子行為與 Python random 不同，僅保證可重現）
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Rng {
  constructor(seed) {
    if (seed == null) {
      this._next = Math.random.bind(Math);
    } else {
      this._next = mulberry32(Number(seed));
    }
  }
  random() {
    return this._next();
  }
  /** 含兩端的整數亂數，對齊 Python random.randint */
  randint(lo, hi) {
    return lo + Math.floor(this._next() * (hi - lo + 1));
  }
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this._next() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }
}

function deepClone(obj) {
  if (typeof structuredClone === "function") return structuredClone(obj);
  return JSON.parse(JSON.stringify(obj));
}

// ---------------------------------------------------------------------------
// Counter 輔助（對齊 collections.Counter）
// ---------------------------------------------------------------------------

function counts(tiles) {
  const c = Object.create(null);
  for (const t of tiles) {
    if (!isFlower(t)) c[t] = (c[t] || 0) + 1;
  }
  return c;
}

function cGet(c, tile) {
  return c[tile] || 0;
}

function cRemove(c, tile, n = 1) {
  c[tile] = (c[tile] || 0) - n;
  if (c[tile] <= 0) delete c[tile];
}

function cKeys(c) {
  return Object.keys(c);
}

function cSum(c) {
  let s = 0;
  for (const k of cKeys(c)) s += c[k];
  return s;
}

function cEmpty(c) {
  return cKeys(c).length === 0;
}

function minTileKey(t) {
  const suitOrd = t[0] === "m" ? 0 : t[0] === "p" ? 1 : t[0] === "s" ? 2 : 3;
  return [suitOrd, tileNum(t) || 0, t];
}

function pickMinTile(c) {
  const keys = cKeys(c);
  keys.sort((a, b) => {
    const ka = minTileKey(a);
    const kb = minTileKey(b);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    if (ka[1] !== kb[1]) return ka[1] - kb[1];
    return ka[2] < kb[2] ? -1 : ka[2] > kb[2] ? 1 : 0;
  });
  return keys[0];
}

function pickMinTileBySuitChar(c) {
  // _decompose_standard 用 key=lambda t: (t[0], tile_num(t) or 0, t)
  const keys = cKeys(c);
  keys.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    const na = tileNum(a) || 0;
    const nb = tileNum(b) || 0;
    if (na !== nb) return na - nb;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return keys[0];
}

// ---------------------------------------------------------------------------
// 基礎工具
// ---------------------------------------------------------------------------

/** 是否為花牌（台麻專用）。 */
export function isFlower(tile) {
  return typeof tile === "string" && tile.startsWith("f") && FLOWER_TILES.includes(tile);
}
export const is_flower = isFlower;

function isHonor(tile) {
  return tile.startsWith("z");
}

function isSuited(tile) {
  return tile.length === 2 && SUITS.includes(tile[0]) && /\d/.test(tile[1]);
}

function tileSuit(tile) {
  return isSuited(tile) ? tile[0] : null;
}

function tileNum(tile) {
  if (isSuited(tile) || (tile.startsWith("z") && /\d/.test(tile[1]))) {
    return parseInt(tile[1], 10);
  }
  return null;
}

/** 萬筒索→字→花；同花色按數字。 */
export function sortTiles(tiles) {
  const order = Object.create(null);
  const all = NUM_TILES.concat(HONOR_TILES).concat(FLOWER_TILES);
  for (let i = 0; i < all.length; i++) order[all[i]] = i;
  return tiles.slice().sort((a, b) => (order[a] ?? 999) - (order[b] ?? 999));
}
export const sort_tiles = sortTiles;

/**
 * 組牌並洗勻。tw16＝144（含花），jp13＝136（無花）。
 * @param {string} mode
 * @param {Rng|null} rng
 */
export function buildWall(mode, rng = null, copies = 1) {
  const r = rng || new Rng();
  const c = parseInt(copies, 10) >= 2 ? 2 : 1;
  const wall = [];
  for (const t of ALL_TILES_NO_FLOWER) {
    for (let i = 0; i < 4 * c; i++) wall.push(t);
  }
  if (mode === "tw16") {
    for (let k = 0; k < c; k++) wall.push(...FLOWER_TILES);
  } else if (mode !== "jp13") {
    throw new Error(`未知模式: ${mode}`);
  }
  r.shuffle(wall);
  return wall;
}
export const build_wall = buildWall;

function deadWallSize(mode) {
  return mode === "tw16" ? 16 : 14;
}

function targetMelds(mode) {
  return mode === "tw16" ? 5 : 4;
}

function closedWinSize(mode, openMeldCount = 0) {
  const n = targetMelds(mode) - openMeldCount;
  return n * 3 + 2;
}

// ---------------------------------------------------------------------------
// 面子分解／聽牌／胡牌
// ---------------------------------------------------------------------------

function canMeldRest(c, nMelds) {
  if (nMelds === 0) return cEmpty(c);
  const tile = pickMinTile(c);
  const cnt = c[tile];
  if (cnt >= 3) {
    cRemove(c, tile, 3);
    if (canMeldRest(c, nMelds - 1)) return true;
    c[tile] = (c[tile] || 0) + 3;
  }
  if (isSuited(tile)) {
    const s = tile[0];
    const num = parseInt(tile[1], 10);
    if (num <= 7) {
      const t2 = `${s}${num + 1}`;
      const t3 = `${s}${num + 2}`;
      if (cGet(c, t2) > 0 && cGet(c, t3) > 0) {
        cRemove(c, tile, 1);
        cRemove(c, t2, 1);
        cRemove(c, t3, 1);
        if (canMeldRest(c, nMelds - 1)) return true;
        c[tile] = (c[tile] || 0) + 1;
        c[t2] = (c[t2] || 0) + 1;
        c[t3] = (c[t3] || 0) + 1;
      }
    }
  }
  return false;
}

function standardWin(hand, openMelds, mode) {
  const c = counts(hand);
  const need = targetMelds(mode) - openMelds.length;
  if (need < 0) return false;
  const total = cSum(c);
  if (total !== need * 3 + 2) return false;
  const tiles = cKeys(c);
  for (const t of tiles) {
    if (c[t] >= 2) {
      cRemove(c, t, 2);
      if (canMeldRest(c, need)) return true;
      c[t] = (c[t] || 0) + 2;
    }
  }
  return false;
}

function isSevenPairs(hand, openMelds) {
  if (openMelds && openMelds.length) return false;
  const c = counts(hand);
  if (cSum(c) !== 14) return false;
  if (cKeys(c).length !== 7) return false;
  return cKeys(c).every((k) => c[k] === 2);
}

function isKokushi(hand, openMelds) {
  if (openMelds && openMelds.length) return false;
  const c = counts(hand);
  if (cSum(c) !== 14) return false;
  for (const t of cKeys(c)) {
    if (!YAOCHUU.has(t)) return false;
  }
  if (cKeys(c).length !== YAOCHUU.size) return false;
  for (const t of YAOCHUU) {
    if (!c[t]) return false;
  }
  let doubles = 0;
  for (const k of cKeys(c)) {
    if (c[k] === 2) doubles++;
    if (c[k] < 1) return false;
  }
  return doubles === 1;
}

/**
 * 是否可胡。tile=null／undefined 表示手牌已含進張（14／17）；否則把 tile 加入再判斷。
 */
export function canWin(hand, melds, mode, tile = null) {
  let h = Array.from(hand);
  if (tile != null) h = h.concat([tile]);
  h = h.filter((t) => !isFlower(t));
  const m = Array.from(melds || []);
  if (standardWin(h, m, mode)) return true;
  if (isSevenPairs(h, m)) return true;
  if (mode === "jp13" && isKokushi(h, m)) return true;
  return false;
}
export const can_win = canWin;

/** 聽哪些牌。hand 為未摸進張的手牌。 */
export function winWaits(hand, melds, mode) {
  const waits = [];
  for (const t of ALL_TILES_NO_FLOWER) {
    if (canWin(hand, melds, mode, t)) waits.push(t);
  }
  return waits;
}
export const win_waits = winWaits;

export function isTenpai(hand, melds, mode) {
  return winWaits(hand, melds, mode).length > 0;
}
export const is_tenpai = isTenpai;

/** 任一聽牌曾出現在自己捨牌 → 振聽。 */
export function isFuriten(hand, melds, mode, discards) {
  const waits = new Set(winWaits(hand, melds, mode));
  for (const d of discards) {
    if (waits.has(d)) return true;
  }
  return false;
}
export const is_furiten = isFuriten;

// ---------------------------------------------------------------------------
// 吃碰槓
// ---------------------------------------------------------------------------

/** 可組成的吃面子列表（各含進張 tile）。僅上家（fromLeft=True）可吃。 */
export function canChow(hand, tile, fromLeft) {
  if (!fromLeft || !isSuited(tile)) return [];
  const c = counts(hand);
  const s = tile[0];
  const n = parseInt(tile[1], 10);
  const opts = [];
  const patterns = [
    [n, n + 1, n + 2],
    [n - 1, n, n + 1],
    [n - 2, n - 1, n],
  ];
  for (const [a, b, d] of patterns) {
    if (Math.min(a, b, d) < 1 || Math.max(a, b, d) > 9) continue;
    const need = [a, b, d].filter((x) => x !== n).map((x) => `${s}${x}`);
    if (need.every((t) => cGet(c, t) >= 1)) {
      opts.push(sortTiles([`${s}${a}`, `${s}${b}`, `${s}${d}`]));
    }
  }
  const uniq = [];
  const seen = new Set();
  for (const o of opts) {
    const key = o.join(",");
    if (!seen.has(key)) {
      seen.add(key);
      uniq.push(o);
    }
  }
  return uniq;
}
export const can_chow = canChow;

export function canPong(hand, tile) {
  return cGet(counts(hand), tile) >= 2;
}
export const can_pong = canPong;

/**
 * 回傳可槓種類列表：minkong（別人打出）／ankong／kakang。
 */
export function canKong(hand, tile, melds) {
  const kinds = [];
  const c = counts(hand);
  if (cGet(c, tile) >= 3) kinds.push("minkong");
  if (cGet(c, tile) >= 4) kinds.push("ankong");
  for (const m of melds || []) {
    const mt = m.type;
    const tiles = m.tiles || [];
    if (
      (mt === "pong" || mt === "minkong") &&
      tiles.length >= 3 &&
      tiles[0] === tile &&
      cGet(c, tile) >= 1
    ) {
      if (!kinds.includes("kakang")) kinds.push("kakang");
    }
  }
  return kinds;
}
export const can_kong = canKong;

function listAnkongTiles(hand) {
  const c = counts(hand);
  return cKeys(c).filter((t) => c[t] >= 4);
}

function listKakangTiles(hand, melds) {
  const c = counts(hand);
  const out = [];
  for (const m of melds || []) {
    if (m.type === "pong" && m.tiles) {
      const t = m.tiles[0];
      if (cGet(c, t) >= 1) out.push(t);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 役／台數分析輔助
// ---------------------------------------------------------------------------

function meldTilesFlat(melds) {
  const out = [];
  for (const m of melds || []) {
    out.push(...(m.tiles || []));
  }
  return out;
}

function allTiles(hand, melds) {
  return hand.concat(meldTilesFlat(melds)).filter((t) => !isFlower(t));
}

/**
 * 回傳 [pairTile, [[kind, tiles], ...]]；kind 為 'chow'/'pong'。失敗回 null。
 */
function decomposeStandard(hand, openMelds, mode) {
  const c = counts(hand);
  const need = targetMelds(mode) - openMelds.length;
  if (need < 0 || cSum(c) !== need * 3 + 2) return null;

  const resultHolder = [];

  function rest(cc, n, acc) {
    if (n === 0) {
      if (cEmpty(cc)) {
        resultHolder.push(acc.slice());
        return true;
      }
      return false;
    }
    const tile = pickMinTileBySuitChar(cc);
    if (cc[tile] >= 3) {
      cRemove(cc, tile, 3);
      acc.push(["pong", [tile, tile, tile]]);
      if (rest(cc, n - 1, acc)) return true;
      acc.pop();
      cc[tile] = (cc[tile] || 0) + 3;
    }
    if (isSuited(tile)) {
      const s = tile[0];
      const num = parseInt(tile[1], 10);
      if (num <= 7) {
        const t2 = `${s}${num + 1}`;
        const t3 = `${s}${num + 2}`;
        if (cGet(cc, t2) && cGet(cc, t3)) {
          cRemove(cc, tile, 1);
          cRemove(cc, t2, 1);
          cRemove(cc, t3, 1);
          acc.push(["chow", [tile, t2, t3]]);
          if (rest(cc, n - 1, acc)) return true;
          acc.pop();
          cc[tile] = (cc[tile] || 0) + 1;
          cc[t2] = (cc[t2] || 0) + 1;
          cc[t3] = (cc[t3] || 0) + 1;
        }
      }
    }
    return false;
  }

  for (const pair of cKeys(c)) {
    if (c[pair] >= 2) {
      cRemove(c, pair, 2);
      const acc = [];
      if (rest(c, need, acc)) {
        const closed = resultHolder[0];
        const openParts = [];
        for (const m of openMelds) {
          const mt = m.type || "";
          const ts = Array.from(m.tiles || []);
          if (mt === "chow") openParts.push(["chow", ts.slice(0, 3)]);
          else openParts.push(["pong", ts.slice(0, 3)]);
        }
        return [pair, openParts.concat(closed)];
      }
      c[pair] = (c[pair] || 0) + 2;
    }
  }
  return null;
}

/** 門清：沒有吃碰明槓（暗槓仍算門清）。 */
function isClosed(melds) {
  for (const m of melds || []) {
    if (["chow", "pong", "minkong", "kakang"].includes(m.type)) return false;
  }
  return true;
}

function suitSet(tiles) {
  const s = new Set();
  for (const t of tiles) {
    if (isSuited(t)) s.add(t[0]);
  }
  return s;
}

function emptyPay() {
  return { 0: 0, 1: 0, 2: 0, 3: 0 };
}

// ---------------------------------------------------------------------------
// 台麻計台
// ---------------------------------------------------------------------------

/**
 * 台麻計台與支付。
 * ctx 鍵：winner, loser(null=自摸), dealer, renchan, seat_winds,
 * is_haitei, is_rinshan, is_chankan, listen(bool), base, unit,
 * discards 可略。
 * 回傳 {tai, fans:[[name,n]], pay:{seat:delta}, match_over?}
 */
export function scoreTw(hand, melds, flowers, ctx) {
  const winner = ctx.winner;
  const loser = ctx.loser ?? null;
  const dealer = ctx.dealer;
  const renchan = parseInt(ctx.renchan || 0, 10);
  const base = parseInt(ctx.base || 0, 10);
  const unit = parseInt(ctx.unit || 0, 10);
  const seatWinds = ctx.seat_winds || {};
  const roundWind = ctx.round_wind || "東";
  const fans = [];

  const tsumo = loser == null;
  if (winner === dealer || (!tsumo && loser === dealer)) {
    fans.push(["莊家", 1]);
    if (renchan > 0) fans.push(["連莊", renchan]);
  }

  if (tsumo) fans.push(["自摸", 1]);
  if (isClosed(melds)) fans.push(["門清", 1]);
  if (ctx.listen) fans.push(["聽", 1]);
  if (ctx.is_haitei) fans.push([tsumo ? "海底" : "河底", 1]);
  if (ctx.is_rinshan) fans.push(["槓上開花", 1]);
  if (ctx.is_chankan) fans.push(["搶槓", 1]);

  const allT = allTiles(hand, melds);

  const winTile = ctx.win_tile;
  if (winTile != null) {
    const pre = Array.from(hand);
    const idx = pre.indexOf(winTile);
    if (idx >= 0) pre.splice(idx, 1);
    const waits = winWaits(pre, melds, "tw16");
    if (waits.length === 1) fans.push(["獨聽", 1]);
  }

  if (!allT.some((t) => isHonor(t))) fans.push(["無字", 1]);

  const decomp = decomposeStandard(hand, melds, "tw16");
  const seven = isSevenPairs(hand, melds);

  if (decomp) {
    const [pair, parts] = decomp;
    let nPong = 0;
    let nChow = 0;
    for (const [k] of parts) {
      if (k === "pong") nPong++;
      if (k === "chow") nChow++;
    }
    // 暗刻：parts 已含所有面子（包含 ankong），只排除公開碰／明槓／加槓
    const openPongTiles = new Set();
    for (const m of melds) {
      if (["pong", "minkong", "kakang"].includes(m.type) && m.tiles) {
        openPongTiles.add(m.tiles[0]);
      }
    }
    let ankou = 0;
    for (const [k, ts] of parts) {
      if (k === "pong" && !openPongTiles.has(ts[0])) ankou++;
    }
    if (ankou >= 5) fans.push(["五暗刻", 8]);
    else if (ankou >= 4) fans.push(["四暗刻", 5]);
    else if (ankou >= 3) fans.push(["三暗刻", 2]);

    if (nChow === 0 && nPong === targetMelds("tw16")) fans.push(["對對胡", 4]);

    const sw = seatWinds[winner];
    const swTile = WINDS.includes(sw) ? `z${WINDS.indexOf(sw) + 1}` : null;
    const rwTile = WINDS.includes(roundWind) ? `z${WINDS.indexOf(roundWind) + 1}` : "z1";

    const dragons = new Set(["z5", "z6", "z7"]);
    const windsT = new Set(["z1", "z2", "z3", "z4"]);
    const pongTiles = new Set();
    for (const [k, ts] of parts) {
      if (k === "pong") pongTiles.add(ts[0]);
    }
    let dCount = 0;
    let wCount = 0;
    for (const d of dragons) if (pongTiles.has(d)) dCount++;
    for (const w of windsT) if (pongTiles.has(w)) wCount++;
    if (dCount === 3) fans.push(["大三元", 8]);
    else if (dCount === 2 && dragons.has(pair)) fans.push(["小三元", 4]);
    else {
      for (const [dt, dname] of [["z5", "白板"], ["z6", "發財"], ["z7", "紅中"]]) {
        if (pongTiles.has(dt)) fans.push([dname, 1]);
      }
    }
    if (wCount === 4) fans.push(["大四喜", 16]);
    else if (wCount === 3 && windsT.has(pair)) fans.push(["小四喜", 8]);
    else {
      if (pongTiles.has(rwTile)) fans.push(["圈風刻", 1]);
      if (swTile && pongTiles.has(swTile)) fans.push(["門風刻", 1]);
    }

    const honorPair = isHonor(pair);
    if (
      nChow === targetMelds("tw16") &&
      !honorPair &&
      isClosed(melds) &&
      fans.some((f) => f[0] === "無字")
    ) {
      fans.push(["平胡", 2]);
    }

    if (allT.every((t) => !YAOCHUU.has(t))) fans.push(["斷么九", 1]);

    if (allT.every((t) => TERMINALS.has(t))) {
      fans.push(["清老頭", 8]);
    } else if (
      allT.every((t) => YAOCHUU.has(t)) &&
      allT.some((t) => isHonor(t)) &&
      allT.some((t) => TERMINALS.has(t))
    ) {
      fans.push(["混老頭", 4]);
    }

    if (allT.every((t) => isHonor(t))) {
      fans.push(["字一色", 8]);
    } else {
      const suits = suitSet(allT);
      const hasHonor = allT.some((t) => isHonor(t));
      if (suits.size === 1 && !hasHonor) fans.push(["清一色", 8]);
      else if (suits.size === 1 && hasHonor) fans.push(["混一色", 4]);
    }
  } else if (seven) {
    if (allT.every((t) => !YAOCHUU.has(t))) fans.push(["斷么九", 1]);
    const suits = suitSet(allT);
    const hasHonor = allT.some((t) => isHonor(t));
    if (suits.size === 1 && !hasHonor) fans.push(["清一色", 8]);
    else if (suits.size === 1 && hasHonor) fans.push(["混一色", 4]);
    if (allT.every((t) => isHonor(t))) fans.push(["字一色", 8]);
  }

  const fl = (flowers || []).filter((f) => isFlower(f));
  if (fl.length) fans.push(["花牌", fl.length]);

  const tai = fans.reduce((s, [, n]) => s + n, 0);
  const nSeats = parseInt(ctx.n_seats || 4, 10);
  const pay = {};
  for (let s = 0; s < nSeats; s++) pay[s] = 0;
  const amount = base + tai * unit;
  if (tsumo) {
    const dealerExtra = winner !== dealer ? (1 + renchan) * unit : 0;
    for (let s = 0; s < nSeats; s++) {
      if (s !== winner) {
        const a = amount + (s === dealer ? dealerExtra : 0);
        pay[s] -= a;
        pay[winner] += a;
      }
    }
  } else {
    pay[loser] -= amount;
    pay[winner] += amount;
  }

  return { tai, fans, pay };
}
export const score_tw = scoreTw;

// ---------------------------------------------------------------------------
// 日麻役與照開桌算
// ---------------------------------------------------------------------------

/** 回傳 [yakuList, han, fu, isYakuman] */
function jpYakuAndHan(hand, melds, ctx) {
  const winner = ctx.winner;
  const loser = ctx.loser;
  const tsumo = loser == null;
  const dealer = ctx.dealer;
  const seatWinds = ctx.seat_winds || {};
  const roundWind = ctx.round_wind || "東";
  const yaku = [];
  let yakuman = 0;

  const allT = allTiles(hand, melds);
  const closed = isClosed(melds);
  const winTile = ctx.win_tile;
  let pre = Array.from(hand);
  if (winTile != null) {
    const idx = pre.indexOf(winTile);
    if (idx >= 0) {
      pre = pre.slice();
      pre.splice(idx, 1);
    }
  }

  if (isKokushi(hand, melds)) {
    return [[["國士無雙", 13]], 13, 0, true];
  }
  const seven = isSevenPairs(hand, melds);
  const decomp = seven ? null : decomposeStandard(hand, melds, "jp13");

  if (decomp) {
    const [pair, parts] = decomp;
    const pongTiles = new Set();
    for (const [k, ts] of parts) {
      if (k === "pong") pongTiles.add(ts[0]);
    }
    const dragons = new Set(["z5", "z6", "z7"]);
    const windsT = new Set(["z1", "z2", "z3", "z4"]);
    let dHit = 0;
    for (const d of dragons) if (pongTiles.has(d)) dHit++;
    let wHit = 0;
    for (const w of windsT) if (pongTiles.has(w)) wHit++;
    if (dHit === 3) {
      yakuman++;
      yaku.push(["大三元", 13]);
    }
    if (wHit === 4) {
      yakuman++;
      yaku.push(["大四喜", 13]);
    } else if (wHit === 3 && windsT.has(pair)) {
      yakuman++;
      yaku.push(["小四喜", 13]);
    }
    if (allT.every((t) => isHonor(t))) {
      yakuman++;
      yaku.push(["字一色", 13]);
    }
    if (allT.every((t) => TERMINALS.has(t))) {
      yakuman++;
      yaku.push(["清老頭", 13]);
    }
    const openPong = new Set();
    for (const m of melds) {
      if (["pong", "minkong", "kakang"].includes(m.type) && m.tiles) {
        openPong.add(m.tiles[0]);
      }
    }
    let ankou = 0;
    for (const [k, ts] of parts) {
      if (k === "pong" && !openPong.has(ts[0])) ankou++;
    }
    if (ankou >= 4) {
      yakuman++;
      yaku.push(["四暗刻", 13]);
    }
    if (allT.every((t) => GREENS.has(t))) {
      yakuman++;
      yaku.push(["綠一色", 13]);
    }
  }

  if (yakuman) {
    return [yaku, 13 * yakuman, 0, true];
  }

  let riichi = false;
  if (ctx.riichi && typeof ctx.riichi === "object" && !Array.isArray(ctx.riichi)) {
    riichi = Boolean(ctx.riichi[winner]);
  } else {
    riichi = Boolean(ctx.riichi);
  }
  if (riichi && closed) yaku.push(["立直", 1]);
  if (ctx.ippatsu && riichi) yaku.push(["一發", 1]);
  if (tsumo && closed) yaku.push(["門前清自摸和", 1]);
  if (ctx.is_haitei) yaku.push([tsumo ? "海底摸月" : "河底撈魚", 1]);
  if (ctx.is_rinshan) yaku.push(["嶺上開花", 1]);
  if (ctx.is_chankan) yaku.push(["搶槓", 1]);

  if (allT.every((t) => !YAOCHUU.has(t))) yaku.push(["斷么九", 1]);

  function seatWindTile(seat) {
    const w = seatWinds[seat];
    if (WINDS.includes(w)) return `z${WINDS.indexOf(w) + 1}`;
    return null;
  }

  const roundTile = WINDS.includes(roundWind)
    ? `z${WINDS.indexOf(roundWind) + 1}`
    : "z1";
  const swTile = seatWindTile(winner);

  let pongSet = new Set();
  if (decomp) {
    for (const [k, ts] of decomp[1]) {
      if (k === "pong") pongSet.add(ts[0]);
    }
  }
  for (const m of melds) {
    if (["pong", "minkong", "ankong", "kakang"].includes(m.type) && m.tiles) {
      pongSet.add(m.tiles[0]);
    }
  }

  for (const [d, name] of [["z5", "白"], ["z6", "發"], ["z7", "中"]]) {
    if (pongSet.has(d)) yaku.push([`役牌・${name}`, 1]);
  }
  if (pongSet.has(roundTile)) yaku.push(["役牌・場風", 1]);
  if (swTile && pongSet.has(swTile) && swTile !== roundTile) {
    yaku.push(["役牌・自風", 1]);
  } else if (swTile && pongSet.has(swTile) && swTile === roundTile) {
    yaku.push(["役牌・自風", 1]);
  }

  if (seven) {
    yaku.push(["七對子", 2]);
  } else if (decomp) {
    const [pair, parts] = decomp;
    let nChow = 0;
    let nPong = 0;
    for (const [k] of parts) {
      if (k === "chow") nChow++;
      if (k === "pong") nPong++;
    }
    if (closed && nChow === 4) {
      const honorVal =
        isHonor(pair) &&
        (["z5", "z6", "z7"].includes(pair) ||
          pair === roundTile ||
          pair === swTile);
      const waits = winTile ? winWaits(pre, melds, "jp13") : [];
      if (!honorVal && waits.length >= 2) yaku.push(["平和", 1]);
    }
    if (nPong === 4) yaku.push(["對對和", 2]);

    const openPong = new Set();
    for (const m of melds) {
      if (["pong", "minkong", "kakang"].includes(m.type) && m.tiles) {
        openPong.add(m.tiles[0]);
      }
    }
    let ankou = 0;
    for (const [k, ts] of parts) {
      if (k === "pong" && !openPong.has(ts[0])) ankou++;
    }
    if (ankou >= 3) yaku.push(["三暗刻", 2]);

    if (closed) {
      const chows = parts
        .filter(([k]) => k === "chow")
        .map(([, ts]) => sortTiles(ts).join(","));
      if (chows.length - new Set(chows).size >= 1) yaku.push(["一盃口", 1]);
      if (chows.length === 4 && new Set(chows).size === 2) {
        for (let i = yaku.length - 1; i >= 0; i--) {
          if (yaku[i][0] === "一盃口") yaku.splice(i, 1);
        }
        yaku.push(["二盃口", 3]);
      }
    }

    if (
      allT.every((t) => YAOCHUU.has(t)) &&
      allT.some((t) => isHonor(t)) &&
      allT.some((t) => TERMINALS.has(t))
    ) {
      yaku.push(["混老頭", 2]);
    }

    const dragons = new Set(["z5", "z6", "z7"]);
    let dHit = 0;
    for (const d of dragons) if (pongSet.has(d)) dHit++;
    if (dHit === 2 && dragons.has(pair)) yaku.push(["小三元", 2]);

    const suits = suitSet(allT);
    const hasHonor = allT.some((t) => isHonor(t));
    if (suits.size === 1 && !hasHonor) yaku.push(["清一色", closed ? 6 : 5]);
    else if (suits.size === 1 && hasHonor) yaku.push(["混一色", closed ? 3 : 2]);

    for (const s of SUITS) {
      const need = [
        new Set([`${s}1`, `${s}2`, `${s}3`]),
        new Set([`${s}4`, `${s}5`, `${s}6`]),
        new Set([`${s}7`, `${s}8`, `${s}9`]),
      ];
      const chowSets = parts
        .filter(([k]) => k === "chow")
        .map(([, ts]) => new Set(ts));
      if (
        need.every((n) =>
          chowSets.some((cs) => {
            for (const x of n) if (!cs.has(x)) return false;
            return true;
          })
        )
      ) {
        yaku.push(["一気通貫", closed ? 2 : 1]);
        break;
      }
    }

    for (let a = 1; a <= 7; a++) {
      const need = [
        new Set([`m${a}`, `m${a + 1}`, `m${a + 2}`]),
        new Set([`p${a}`, `p${a + 1}`, `p${a + 2}`]),
        new Set([`s${a}`, `s${a + 1}`, `s${a + 2}`]),
      ];
      const chowSets = parts
        .filter(([k]) => k === "chow")
        .map(([, ts]) => new Set(ts));
      if (
        need.every((n) =>
          chowSets.some((cs) => {
            if (cs.size !== n.size) return false;
            for (const x of n) if (!cs.has(x)) return false;
            return true;
          })
        )
      ) {
        yaku.push(["三色同順", closed ? 2 : 1]);
        break;
      }
    }
  }

  const dora = Array.from(ctx.dora || []);
  const ura = Array.from(ctx.ura || []);
  let doraCount = 0;
  for (const d of dora) {
    for (const t of allT) if (t === d) doraCount++;
  }
  if (doraCount) yaku.push(["寶牌", doraCount]);
  if (riichi && ura.length) {
    let uraCount = 0;
    for (const u of ura) {
      for (const t of allT) if (t === u) uraCount++;
    }
    if (uraCount) yaku.push(["裏寶牌", uraCount]);
  }

  const han = yaku.reduce((s, [, h]) => s + h, 0);

  let fu;
  if (seven) {
    fu = 25;
  } else {
    fu = 20;
    if (tsumo) fu += 2;
    else if (closed) fu += 10;
    if (decomp) {
      const [pair, parts] = decomp;
      if (
        ["z5", "z6", "z7"].includes(pair) ||
        pair === roundTile ||
        pair === swTile
      ) {
        fu += 2;
      }
      const openPong = new Set();
      for (const m of melds) {
        if (["pong", "minkong", "kakang"].includes(m.type) && m.tiles) {
          openPong.add(m.tiles[0]);
        }
      }
      for (const [k, ts] of parts) {
        if (k !== "pong") continue;
        const t = ts[0];
        const closedP = !openPong.has(t);
        const terminal = YAOCHUU.has(t);
        if (closedP && terminal) fu += 8;
        else if (closedP) fu += 4;
        else if (terminal) fu += 4;
        else fu += 2;
      }
      for (const m of melds) {
        if (m.type === "ankong" && m.tiles) {
          fu += YAOCHUU.has(m.tiles[0]) ? 32 : 16;
        }
        if (["minkong", "kakang"].includes(m.type) && m.tiles) {
          fu += YAOCHUU.has(m.tiles[0]) ? 16 : 8;
        }
      }
    }
    fu = Math.ceil(fu / 10) * 10;
    if (fu < 30 && !tsumo) fu = 30;
    if (yaku.some(([n]) => n === "平和") && tsumo) fu = 20;
    if (yaku.some(([n]) => n === "平和") && !tsumo) fu = 30;
  }

  return [yaku, han, fu, false];
}

/**
 * 日麻計番並「照開桌算」成籌碼支付。見 JP_HOST_SCORING_DOC。
 * 回傳 {han, fu, yaku, tai, pay, match_over?}
 */
export function scoreJp(hand, melds, ctx) {
  const [yaku, han, fu, isYk] = jpYakuAndHan(hand, melds, ctx);
  const realYaku = yaku.filter(([n]) => n !== "寶牌" && n !== "裏寶牌");
  if (!realYaku.length && !isYk) {
    return {
      han: 0,
      fu,
      yaku,
      tai: 0,
      pay: emptyPay(),
      error: "無役",
    };
  }

  const tai = han;
  const winner = ctx.winner;
  const loser = ctx.loser;
  const dealer = ctx.dealer;
  const base = parseInt(ctx.base || 0, 10);
  const unit = parseInt(ctx.unit || 0, 10);
  const nSeats = parseInt(ctx.n_seats || 4, 10);
  const pay = {};
  for (let s = 0; s < nSeats; s++) pay[s] = 0;
  const tsumo = loser == null;
  const winnerIsDealer = winner === dealer;

  if (tsumo) {
    const third = base ? Math.ceil(base / 3) : 0;
    for (let s = 0; s < nSeats; s++) {
      if (s === winner) continue;
      let amt;
      if (winnerIsDealer) {
        amt = third + tai * unit;
      } else if (s === dealer) {
        amt = third + (tai + 1) * unit;
      } else {
        amt = third + tai * unit;
      }
      pay[s] -= amt;
      pay[winner] += amt;
    }
  } else {
    let amt;
    if (winnerIsDealer || loser === dealer) {
      amt = base + (tai + 1) * unit;
    } else {
      amt = base + tai * unit;
    }
    pay[loser] -= amt;
    pay[winner] += amt;
  }

  return { han, fu, yaku, tai, pay };
}
export const score_jp = scoreJp;

/** 流局收付：每位沒聽付 base，聽牌者均分。0 或全員聽則全 0。 */
export function scoreExhaustiveDraw(tenpaiSeats, base, nSeats = 4) {
  const pay = {};
  for (let s = 0; s < nSeats; s++) pay[s] = 0;
  const tenpai = new Set(tenpaiSeats);
  const nT = tenpai.size;
  if (nT === 0 || nT === nSeats) return pay;
  const noten = [];
  for (let s = 0; s < nSeats; s++) {
    if (!tenpai.has(s)) noten.push(s);
  }
  const nN = noten.length;
  const totalFromOne = base;
  for (const ns of noten) pay[ns] -= totalFromOne;
  const share = Math.floor((totalFromOne * nN) / nT);
  const rem = (totalFromOne * nN) % nT;
  const sorted = Array.from(tenpai).sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i++) {
    pay[sorted[i]] += share + (i < rem ? 1 : 0);
  }
  return pay;
}
export const score_exhaustive_draw = scoreExhaustiveDraw;

/** 零和套用支付：輸家最多付到 0，贏家實收＝輸家實扣總和。回傳 [新籌碼, 實際增減, match_over]。 */
export function applyPayActual(chips, pay) {
  const seats = chips && Object.keys(chips).length
    ? Object.keys(chips).map((k) => parseInt(k, 10)).sort((a, b) => a - b)
    : [0, 1, 2, 3];
  const actual = {};
  for (const s of seats) actual[s] = 0;
  let totalPaid = 0;
  let totalRawWin = 0;
  for (const s of seats) {
    const d = parseInt(pay[s] || 0, 10);
    const c = Math.max(0, parseInt(chips[s] || 0, 10));
    if (d < 0) {
      const loss = Math.min(c, -d);
      actual[s] = -loss;
      totalPaid += loss;
    } else if (d > 0) {
      totalRawWin += d;
    }
  }
  if (totalRawWin > 0 && totalPaid > 0) {
    const winners = seats.filter((s) => parseInt(pay[s] || 0, 10) > 0);
    if (winners.length === 1) {
      actual[winners[0]] = totalPaid;
    } else {
      let given = 0;
      for (let idx = 0; idx < winners.length; idx++) {
        const s = winners[idx];
        if (idx === winners.length - 1) {
          actual[s] = totalPaid - given;
        } else {
          const share = Math.floor((totalPaid * parseInt(pay[s] || 0, 10)) / totalRawWin);
          actual[s] = share;
          given += share;
        }
      }
    }
  }
  const neu = {};
  for (const s of seats) {
    neu[s] = Math.max(0, parseInt(chips[s] || 0, 10) + actual[s]);
  }
  const matchOver = Object.values(neu).some((v) => v <= 0);
  return [neu, actual, matchOver];
}
export const apply_pay_actual = applyPayActual;

/** 套用支付，回傳 [新籌碼, match_over]。 */
export function applyPay(chips, pay) {
  const [neu, , matchOver] = applyPayActual(chips, pay);
  return [neu, matchOver];
}
export const apply_pay = applyPay;

/** 人類座位過半同意（嚴格大於一半）。 */
export function majorityYes(yesVotes, humanSeats) {
  if (humanSeats <= 0) return false;
  return yesVotes > humanSeats / 2.0;
}
export const majority_yes = majorityYes;

// ---------------------------------------------------------------------------
// 機器人（中等強度）
// ---------------------------------------------------------------------------

function tileUsefulness(hand, tile, melds, mode, discards = null) {
  const c = counts(hand);
  let score = 0;
  const n = cGet(c, tile);
  if (n >= 3) score += 50;
  else if (n === 2) score += 30;
  else if (n === 1 && isSuited(tile)) {
    const s = tile[0];
    const num = parseInt(tile[1], 10);
    for (const d of [-2, -1, 1, 2]) {
      const nb = `${s}${num + d}`;
      if (num + d >= 1 && num + d <= 9 && cGet(c, nb)) {
        score += Math.abs(d) === 1 ? 12 : 7;
      }
    }
    if (num === 1 || num === 9) score -= 5;
  }
  if (isHonor(tile)) {
    if (n >= 2) score += 20;
    else score -= 12;
  }
  const trial = Array.from(hand);
  const idx = trial.indexOf(tile);
  if (idx >= 0) {
    trial.splice(idx, 1);
    if (isTenpai(trial, melds, mode)) {
      const waits = winWaits(trial, melds, mode);
      let bonus = 120 + waits.length * 10;
      if (mode === "jp13" && discards && isFuriten(trial, melds, mode, discards.concat([tile]))) {
        bonus -= 45;
      }
      score -= bonus;
    }
  }
  return score;
}

/** 選一張最不重要的牌打出。furitenTiles＝已知危險牌（簡化）。 */
export function botDiscard(hand, melds, mode, furitenTiles = null, discards = null) {
  const h = hand.filter((t) => !isFlower(t));
  if (!h.length) return hand[0];
  const danger = new Set(furitenTiles || []);
  const scored = [];
  for (const t of new Set(h)) {
    let u = tileUsefulness(h, t, melds, mode, discards);
    if (danger.has(t)) u += 40;
    scored.push([u, t]);
  }
  scored.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] - b[0];
    return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
  });
  return scored[0][1];
}
export const bot_discard = botDiscard;

/** 中等 AI：能胡就胡；碰／槓若能改善進聽就要；吃較保守。 */
export function botShouldClaim(action, hand, melds, tile, mode, kwargs = {}) {
  if (action === "hu") return true;
  if (action === "pong" || action === "minkong" || action === "kong") {
    const h = Array.from(hand);
    if (action === "pong") {
      if (h.filter((x) => x === tile).length < 2) return false;
      h.splice(h.indexOf(tile), 1);
      h.splice(h.indexOf(tile), 1);
      const newMelds = melds.concat([
        { type: "pong", tiles: [tile, tile, tile], from: kwargs.from_seat },
      ]);
      for (const d of new Set(h)) {
        const trial = Array.from(h);
        trial.splice(trial.indexOf(d), 1);
        if (isTenpai(trial, newMelds, mode)) return true;
      }
      if (isHonor(tile) || h.filter((x) => x === tile).length >= 1) return true;
      return Math.random() < 0.45;
    }
    return true;
  }
  if (action === "chow") {
    const opts = canChow(hand, tile, true);
    if (!opts.length) return false;
    for (const opt of opts) {
      const h = Array.from(hand);
      for (const x of opt) {
        if (x === tile) continue;
        const ix = h.indexOf(x);
        if (ix >= 0) h.splice(ix, 1);
      }
      const newMelds = melds.concat([
        { type: "chow", tiles: opt, from: kwargs.from_seat },
      ]);
      for (const d of new Set(h)) {
        const trial = Array.from(h);
        trial.splice(trial.indexOf(d), 1);
        if (isTenpai(trial, newMelds, mode)) return true;
      }
    }
    return Math.random() < 0.25;
  }
  return false;
}
export const bot_should_claim = botShouldClaim;

/** 門清聽牌且未振聽時傾向立直。 */
export function botShouldRiichi(hand, melds, mode, discards = null) {
  if (mode !== "jp13") return false;
  if (!isClosed(melds)) return false;
  if (!isTenpai(hand, melds, mode)) return false;
  if (discards && isFuriten(hand, melds, mode, discards)) return false;
  const waits = winWaits(hand, melds, mode);
  if (waits.length >= 2) return true;
  return Math.random() < 0.6;
}
export const bot_should_riichi = botShouldRiichi;

// ---------------------------------------------------------------------------
// 對局狀態
// ---------------------------------------------------------------------------

export const MAGIC_TIER_META = {
  low: { label: "下", weight: 50 },
  mid: { label: "中", weight: 35 },
  high: { label: "上", weight: 15 },
};

export const MAGIC_CARD_DEFS = [
  { id: "double", name: "氣勢加倍", icon: "🔥", tiers: {
    low: "本局胡牌額外 +1 台",
    mid: "本局胡牌額外 +2 台",
    high: "本局胡牌額外 +3 台",
  }},
  { id: "dora_boost", name: "星辰賜福", icon: "⭐", tiers: {
    low: "日麻翻 1 張新寶牌／台麻本局胡牌 +1 台",
    mid: "日麻翻 2 張新寶牌／台麻本局胡牌 +2 台",
    high: "日麻翻 2 張寶牌且胡 +1 台／台麻本局胡牌 +3 台",
  }},
  { id: "tsumo_kill", name: "一擊必殺", icon: "⚡", tiers: {
    low: "本局若自摸胡牌，額外 +2 台",
    mid: "本局若自摸胡牌，額外 +3 台",
    high: "本局若自摸胡牌，額外 +5 台",
  }},
  { id: "dealer_slayer", name: "莊家殺手", icon: "👑", tiers: {
    low: "本局胡到莊家時，莊家多付 +2 台",
    mid: "本局胡到莊家時，莊家多付 +3 台",
    high: "本局胡到莊家時，莊家多付 +5 台",
  }},
  { id: "swap", name: "乾坤換牌", icon: "🌀", tiers: {
    low: "將選中（或剛摸進）的 1 張牌放回牌底並重摸 1 張",
    mid: "換掉 2 張牌（選中牌＋1 張孤張）並重摸 2 張",
    high: "換掉 1 張牌，優先從牌山抽回能湊對子／搭子的牌",
  }},
  { id: "mulligan", name: "大換血", icon: "🎴", tiers: {
    low: "將手上 2 張孤張放回牌山洗牌並重抽 2 張",
    mid: "將手上 3 張孤張放回牌山洗牌並重抽 3 張",
    high: "將手上 4 張孤張放回牌山洗牌並重抽 4 張",
  }},
  { id: "magnet", name: "聽牌磁鐵", icon: "🧲", tiers: {
    low: "聽牌時將 1 張聽牌移進牌山前 8 張內",
    mid: "聽牌時將 1 張聽牌移進牌山前 4 張內",
    high: "聽牌時將 1 張聽牌移至牌山最前 2 張內",
  }},
  { id: "rewind", name: "時光回溯", icon: "♻️", tiers: {
    low: "拿回自己最後 1 張棄牌，改把選中手牌放回牌河",
    mid: "拿回自己最後 1 張棄牌，並額外預視下 1 張牌山",
    high: "拿回自己最後 1 張棄牌，且本局胡牌額外 +1 台",
  }},
  { id: "shield", name: "護身結界", icon: "🛡️", tiers: {
    low: "本局放槍或被自摸時，支付籌碼減免 30%",
    mid: "本局放槍或被自摸時，支付籌碼減免 50%",
    high: "本局放槍或被自摸時，支付籌碼減免 75%",
  }},
  { id: "free_tsumo", name: "免死金牌", icon: "🕊️", tiers: {
    low: "本局被他家自摸時，自己支付減免 50%",
    mid: "本局被他家自摸時，自己完全免付（100%）",
    high: "本局被自摸全免，且流局也免付未聽罰款",
  }},
  { id: "safe_haven", name: "安全避難", icon: "🧊", tiers: {
    low: "標示手牌中全場對手已打過的安牌",
    mid: "標示安牌，且本局對手的加台效果卡對你無效",
    high: "標示安牌、無效化對手加台卡，且放槍減免 30%",
  }},
  { id: "peek", name: "透視之眼", icon: "👁️", tiers: {
    low: "偷看牌山接下來 2 張即將摸到的牌",
    mid: "偷看牌山接下來 4 張即將摸到的牌",
    high: "偷看牌山接下來 6 張即將摸到的牌",
  }},
  { id: "steal_peek", name: "心眼窺手", icon: "🔮", tiers: {
    low: "隨機窺視 1 位對手的 2 張手牌",
    mid: "隨機窺視 1 位對手的 4 張手牌",
    high: "隨機窺視 1 位對手的 6 張手牌",
  }},
  { id: "radar", name: "聽牌雷達", icon: "📡", tiers: {
    low: "偵測 1 位隨機對手目前是否已聽牌",
    mid: "掃描全場 3 家誰已聽牌以及各聽幾種牌",
    high: "掃描全場 3 家，並揭露 1 位聽牌對手的 1 張聽牌",
  }},
  { id: "shuffle_wall", name: "牌山洗牌", icon: "🌪️", tiers: {
    low: "重洗剩餘牌山，並清除所有對手的牌山預視",
    mid: "重洗牌山、清除對手預視，並讓自己預視下 2 張",
    high: "重洗牌山、清除對手預視與進攻增益，並預視下 3 張",
  }},
  { id: "heist", name: "乾坤大挪移", icon: "🎭", tiers: {
    low: "與 1 位未立直對手隨機互換 1 張手牌",
    mid: "將自己選中的 1 張牌與對手隨機 1 張手牌互換",
    high: "將選中牌＋1 張孤張與對手隨機互換 2 張手牌",
  }},
];

function rollMagicTier(rng) {
  const r = rng.random();
  if (r < 0.50) return "low";
  if (r < 0.85) return "mid";
  return "high";
}

function makeMagicCard(cdef, tier) {
  const t = MAGIC_TIER_META[tier] ? tier : "low";
  return {
    id: cdef.id,
    tier: t,
    tier_label: MAGIC_TIER_META[t].label,
    name: cdef.name,
    icon: cdef.icon,
    desc: cdef.tiers[t],
    used: false,
  };
}

function emptySeat(p, chips) {
  return {
    hand: [],
    melds: [],
    flowers: [],
    discards: [],
    chips,
    riichi: false,
    riichi_discard_idx: -1,
    listen: false,
    ippatsu: false,
    bot: Boolean(p.bot),
    name: p.name || "玩家",
    look: p.look,
    cid: p.cid,
    uid: p.uid,
    furiten: false,
    temp_furiten: false,
    riichi_furiten: false,
    drawn: null,
    magic_card: null,
    magic_buffs: [],
    magic_peek: [],
    magic_reveal: null,
    magic_radar: [],
    magic_safe_tiles: [],
    magic_note: null,
  };
}

/**
 * 四人麻將對局狀態機輔助。
 * phase: lobby / deal / draw / discard / claim / settle / over
 *
 * 方法名保持 Python snake_case，方便兩端伺服器平行呼叫。
 */
export class MahjongMatch {
  constructor() {
    this.mode = "jp13";
    this.magic = false;
    this.brawl = false;
    this.base = 100;
    this.unit = 50;
    this.seats = [];
    this.wall = [];
    this.dead = [];
    this.dora_indicators = [];
    this.ura_indicators = [];
    this.turn = 0;
    this.dealer = 0;
    this.renchan = 0;
    this.round_wind = "東";
    this.phase = "lobby";
    this.claims = []; // 玩家已宣告 {seat, action, tiles?}
    this.options = []; // 可宣告選項（尚未確認；逾時視同過）
    this.claim_deadline = 0;
    this.turn_deadline = 0;
    this.settle_deadline = 0;
    this.settle_ready = [];
    this.last_discard = null;
    this.last_discard_seat = null;
    this.rinshan = false;
    this.wall_empty_draw = false;
    this.match_over = false;
    this.hand_result = null;
    this.rng = new Rng();
    this._rng_seed = null;
    this._bot_act_at = Object.create(null);
    this.kang_tile = null; // 可搶槓
    this.vote = null; // {by, yes, no, deadline}
    this.event_seq = 0;
    this.last_event = null;
  }

  static new_match(mode, base, unit, players, seed = null, magic = false, brawl = false) {
    const m = new MahjongMatch();
    m.mode = mode;
    m.magic = Boolean(magic);
    m.brawl = Boolean(brawl || players.length > 4);
    m.base = parseInt(base, 10);
    m.unit = parseInt(unit, 10);
    if (seed != null) {
      m._rng_seed = parseInt(seed, 10);
      m.rng = new Rng(seed);
    }
    if (m.brawl) {
      if (players.length < 2 || players.length > 8) throw new Error("激鬥模式需要 2～8 位玩家");
    } else {
      if (players.length !== 4) throw new Error("需要恰好 4 位玩家");
    }
    m.seats = players.map((p) =>
      emptySeat(p, parseInt(p.chips != null ? p.chips : base * 20, 10))
    );
    m.dealer = 0;
    m.phase = "lobby";
    return m;
  }

  /** 可 JSON 序列化的狀態（Worker DO／斷線重連用）。 */
  to_state() {
    return {
      mode: this.mode,
      magic: this.magic,
      brawl: this.brawl,
      base: this.base,
      unit: this.unit,
      seats: deepClone(this.seats),
      wall: this.wall.slice(),
      dead: this.dead.slice(),
      dora_indicators: this.dora_indicators.slice(),
      ura_indicators: this.ura_indicators.slice(),
      turn: this.turn,
      dealer: this.dealer,
      renchan: this.renchan,
      round_wind: this.round_wind,
      phase: this.phase,
      claims: this.claims.slice(),
      options: this.options.slice(),
      claim_deadline: this.claim_deadline,
      turn_deadline: this.turn_deadline,
      settle_deadline: this.settle_deadline,
      settle_ready: this.settle_ready.slice(),
      last_discard: this.last_discard,
      last_discard_seat: this.last_discard_seat,
      rinshan: this.rinshan,
      wall_empty_draw: this.wall_empty_draw,
      match_over: this.match_over,
      hand_result: deepClone(this.hand_result),
      kang_tile: this.kang_tile,
      vote: deepClone(this.vote),
      event_seq: this.event_seq,
      last_event: deepClone(this.last_event),
      rng_seed: this._rng_seed,
      bot_act_at: { ...this._bot_act_at },
    };
  }

  static from_state(st) {
    const m = new MahjongMatch();
    m.mode = st.mode || "jp13";
    m.magic = Boolean(st.magic);
    m.brawl = Boolean(st.brawl);
    m.base = parseInt(st.base != null ? st.base : 100, 10);
    m.unit = parseInt(st.unit != null ? st.unit : 50, 10);
    m.seats = deepClone(st.seats || []);
    for (const s of m.seats) {
      if (s.riichi_discard_idx == null) s.riichi_discard_idx = -1;
      if (s.temp_furiten == null) s.temp_furiten = false;
      if (s.riichi_furiten == null) s.riichi_furiten = false;
      if (!("drawn" in s)) s.drawn = null;
      if (!("magic_card" in s)) s.magic_card = null;
      if (!Array.isArray(s.magic_buffs)) s.magic_buffs = [];
      if (!Array.isArray(s.magic_peek)) s.magic_peek = [];
      if (!("magic_reveal" in s)) s.magic_reveal = null;
      if (!Array.isArray(s.magic_radar)) s.magic_radar = [];
      if (!Array.isArray(s.magic_safe_tiles)) s.magic_safe_tiles = [];
      if (!("magic_note" in s)) s.magic_note = null;
    }
    m.wall = (st.wall || []).slice();
    m.dead = (st.dead || []).slice();
    m.dora_indicators = (st.dora_indicators || []).slice();
    m.ura_indicators = (st.ura_indicators || []).slice();
    m.turn = parseInt(st.turn || 0, 10);
    m.dealer = parseInt(st.dealer || 0, 10);
    m.renchan = parseInt(st.renchan || 0, 10);
    m.round_wind = st.round_wind || "東";
    m.phase = st.phase || "lobby";
    m.claims = (st.claims || []).slice();
    m.options = (st.options || []).slice();
    m.claim_deadline = parseInt(st.claim_deadline || 0, 10);
    m.turn_deadline = parseInt(st.turn_deadline || 0, 10);
    m.settle_deadline = parseInt(st.settle_deadline || 0, 10);
    m.settle_ready = (st.settle_ready || []).slice();
    m.last_discard = st.last_discard ?? null;
    m.last_discard_seat = st.last_discard_seat ?? null;
    m.rinshan = Boolean(st.rinshan);
    m.wall_empty_draw = Boolean(st.wall_empty_draw);
    m.match_over = Boolean(st.match_over);
    m.hand_result = deepClone(st.hand_result ?? null);
    m.kang_tile = st.kang_tile ?? null;
    m.vote = deepClone(st.vote ?? null);
    m.event_seq = parseInt(st.event_seq || 0, 10);
    m.last_event = deepClone(st.last_event ?? null);
    m._rng_seed = st.rng_seed ?? null;
    m.rng = m._rng_seed != null ? new Rng(m._rng_seed) : new Rng();
    m._bot_act_at = Object.create(null);
    if (st.bot_act_at) {
      for (const [k, v] of Object.entries(st.bot_act_at)) {
        m._bot_act_at[parseInt(k, 10)] = parseInt(v, 10);
      }
    }
    return m;
  }

  /** 激鬥模式：進入下一局前移除籌碼歸零的玩家（不補人），回傳被淘汰的座位清單。 */
  prune_eliminated() {
    if (!this.brawl) return [];
    const removed = [];
    const kept = [];
    let newDealer = this.dealer;
    for (let idx = 0; idx < this.seats.length; idx++) {
      const s = this.seats[idx];
      if (parseInt(s.chips || 0, 10) <= 0) {
        removed.push(s);
        if (idx < this.dealer) newDealer -= 1;
      } else {
        kept.push(s);
      }
    }
    if (!removed.length) return [];
    this.seats = kept;
    if (this.seats.length) {
      this.dealer = ((newDealer % this.seats.length) + this.seats.length) % this.seats.length;
      this.turn = this.dealer;
    } else {
      this.dealer = 0;
      this.turn = 0;
    }
    return removed;
  }

  _emit_event(seat, kind, tile = null, extra = null) {
    this.event_seq += 1;
    this.last_event = extra
      ? { seq: this.event_seq, seat, kind, tile, ...extra }
      : { seq: this.event_seq, seat, kind, tile };
  }

  seat_wind(seat) {
    const n = Math.max(1, this.seats.length);
    return WINDS[(((seat - this.dealer) % n + n) % n) % 4];
  }

  seat_winds_map() {
    const out = {};
    for (let s = 0; s < this.seats.length; s++) out[s] = this.seat_wind(s);
    return out;
  }

  _advance_dealer(keep) {
    const n = Math.max(1, this.seats.length);
    if (keep) {
      this.renchan += 1;
    } else {
      this.renchan = 0;
      this.dealer = (this.dealer + 1) % n;
      if (this.dealer === 0) {
        const idx = WINDS.includes(this.round_wind) ? WINDS.indexOf(this.round_wind) : 0;
        this.round_wind = WINDS[(idx + 1) % 4];
      }
    }
  }

  _clear_all_ippatsu() {
    for (const s of this.seats) s.ippatsu = false;
  }

  _is_seat_furiten(seat) {
    const s = this.seats[seat];
    if (s.temp_furiten || s.riichi_furiten) return true;
    return isFuriten(s.hand, s.melds, this.mode, s.discards);
  }

  _can_hu_with_yaku(seat, winTile, tsumo, loser = null, chankan = false) {
    const s = this.seats[seat];
    if (!canWin(s.hand, s.melds, this.mode, tsumo ? null : winTile)) return false;
    if (this.mode === "tw16") return true;
    const n = this.seats.length;
    const hand = tsumo ? s.hand.slice() : s.hand.concat([winTile]);
    const riichiMap = {};
    for (let i = 0; i < n; i++) riichiMap[i] = this.seats[i].riichi;
    const ctx = {
      winner: seat,
      loser: tsumo ? null : loser,
      dealer: this.dealer,
      renchan: this.renchan,
      n_seats: n,
      seat_winds: this.seat_winds_map(),
      round_wind: this.round_wind,
      base: this.base,
      unit: this.unit,
      win_tile: winTile,
      listen: s.listen,
      riichi: riichiMap,
      ippatsu: s.ippatsu,
      is_haitei: this.wall.length === 0,
      is_rinshan: tsumo ? this.rinshan : false,
      is_chankan: chankan,
      dora: this._dora_tiles_from_indicators(this.dora_indicators),
      ura: [],
    };
    const res = scoreJp(hand, s.melds, ctx);
    return !res.error;
  }

  start_hand() {
    if (this.match_over) return;
    const n = this.seats.length;
    if (n < 2) {
      this.match_over = true;
      this.phase = "over";
      return;
    }
    const full = buildWall(this.mode, this.rng, this.brawl ? 2 : 1);
    const dw = deadWallSize(this.mode);
    this.dead = full.slice(0, dw);
    this.wall = full.slice(dw);
    this.dora_indicators = this.mode === "jp13" ? [this.dead[0]] : [];
    this.ura_indicators = [];
    this.claims = [];
    this.options = [];
    this.claim_deadline = 0;
    this.settle_deadline = 0;
    this.settle_ready = [];
    this.last_discard = null;
    this.last_discard_seat = null;
    this.rinshan = false;
    this.wall_empty_draw = false;
    this.hand_result = null;
    this.kang_tile = null;
    this.last_event = null;
    this._bot_act_at = Object.create(null);

    const pickedDefs = [];
    if (this.magic) {
      const pool = MAGIC_CARD_DEFS.slice();
      this.rng.shuffle(pool);
      pickedDefs.push(...pool.slice(0, n));
    }
    const startN = this.mode === "tw16" ? 16 : 13;
    for (let s = 0; s < n; s++) {
      const seat = this.seats[s];
      seat.hand = [];
      seat.melds = [];
      seat.flowers = [];
      seat.discards = [];
      seat.riichi = false;
      seat.riichi_discard_idx = -1;
      seat.listen = false;
      seat.ippatsu = false;
      seat.furiten = false;
      seat.temp_furiten = false;
      seat.riichi_furiten = false;
      seat.drawn = null;
      seat.magic_buffs = [];
      seat.magic_peek = [];
      seat.magic_reveal = null;
      seat.magic_radar = [];
      seat.magic_safe_tiles = [];
      seat.magic_note = null;
      if (this.magic) {
        const tier = rollMagicTier(this.rng);
        seat.magic_card = makeMagicCard(pickedDefs[s], tier);
      } else {
        seat.magic_card = null;
      }
    }

    for (let r = 0; r < startN; r++) {
      for (let s = 0; s < n; s++) {
        this.seats[s].hand.push(this.wall.pop());
      }
    }

    if (this.mode === "tw16") {
      for (let s = 0; s < n; s++) this._replace_flowers(s);
    }

    for (let s = 0; s < n; s++) {
      this.seats[s].hand = sortTiles(this.seats[s].hand);
    }

    this.dealer = this.dealer % n;
    this.turn = this.dealer;
    this.phase = "draw";
    this.draw(this.dealer);
  }

  _pick_isolated_tiles(hand, k, exclude = null) {
    const rem = hand.slice();
    for (const ex of exclude || []) {
      const ix = rem.indexOf(ex);
      if (ix >= 0) rem.splice(ix, 1);
    }
    const cnt = {};
    for (const t of hand) cnt[t] = (cnt[t] || 0) + 1;
    const scored = rem.map((t, idx) => {
      let score = ((cnt[t] || 1) - 1) * 4;
      if (t[0] === "m" || t[0] === "p" || t[0] === "s") {
        const n = parseInt(t[1], 10);
        for (const d of [-2, -1, 1, 2]) {
          const nn = n + d;
          if (nn >= 1 && nn <= 9 && cnt[`${t[0]}${nn}`] > 0) {
            score += Math.abs(d) === 1 ? 2 : 1;
          }
        }
      }
      return { score, idx, t };
    });
    scored.sort((a, b) => a.score - b.score || a.idx - b.idx);
    return scored.slice(0, k).map((x) => x.t);
  }

  _find_synergy_wall_idx(hand) {
    const want = new Set();
    for (const t of hand) {
      want.add(t);
      if (t[0] === "m" || t[0] === "p" || t[0] === "s") {
        const n = parseInt(t[1], 10);
        if (n > 1) want.add(`${t[0]}${n - 1}`);
        if (n < 9) want.add(`${t[0]}${n + 1}`);
      }
    }
    for (let idx = this.wall.length - 1; idx >= 0; idx--) {
      if (want.has(this.wall[idx])) return idx;
    }
    return -1;
  }

  use_magic_card(seat, tile = null) {
    if (!this.magic) return { ok: false, error: "本局未開啟魔幻模式" };
    if (this.phase !== "discard" || this.turn !== seat) {
      return { ok: false, error: "只能在自己出牌回合發動效果卡" };
    }
    const s = this.seats[seat];
    const card = s.magic_card;
    if (!card || card.used) return { ok: false, error: "本局效果卡已使用" };
    const cid = card.id;
    const tier = card.tier || "mid";
    const tIdx = tier === "low" ? 0 : tier === "mid" ? 1 : 2;
    let detail = "";

    const addBuff = (code) => {
      if (!s.magic_buffs.includes(code)) s.magic_buffs.push(code);
    };

    if (cid === "double") {
      const n = [1, 2, 3][tIdx];
      addBuff(`double_${n}`);
      detail = `本局胡牌額外 +${n} 台`;
    } else if (cid === "dora_boost") {
      if (this.mode === "jp13") {
        const want = [1, 2, 2][tIdx];
        const opened = [];
        for (let i = 0; i < want; i++) {
          if (this.dora_indicators.length < 5 && this.dead.length > this.dora_indicators.length) {
            const ind = this.dead[this.dora_indicators.length];
            this.dora_indicators.push(ind);
            opened.push(TILE_NAMES[ind] || ind);
          }
        }
        if (tier === "high") addBuff("star_1");
        if (!opened.length) {
          const n = [1, 2, 3][tIdx];
          addBuff(`star_${n}`);
          detail = `寶牌已滿，改為胡牌 +${n} 台`;
        } else {
          detail = `新寶牌：${opened.join("、")}${tier === "high" ? " ＋胡牌 +1 台" : ""}`;
        }
      } else {
        const n = [1, 2, 3][tIdx];
        addBuff(`star_${n}`);
        detail = `本局胡牌額外 +${n} 台`;
      }
    } else if (cid === "tsumo_kill") {
      const n = [2, 3, 5][tIdx];
      addBuff(`tsumo_${n}`);
      detail = `本局自摸額外 +${n} 台`;
    } else if (cid === "dealer_slayer") {
      const n = [2, 3, 5][tIdx];
      addBuff(`dealer_${n}`);
      detail = `胡到莊家時莊家多付 +${n} 台`;
    } else if (cid === "swap") {
      if (s.riichi) return { ok: false, error: "立直中不可使用乾坤換牌" };
      if (!this.wall.length) return { ok: false, error: "牌山已空，無法換牌" };
      const target =
        tile && s.hand.includes(tile)
          ? tile
          : s.drawn && s.hand.includes(s.drawn)
            ? s.drawn
            : s.hand.length
              ? s.hand[s.hand.length - 1]
              : null;
      if (!target) return { ok: false, error: "找不到可更換的手牌" };
      if (tier === "mid" && this.wall.length >= 2 && s.hand.length >= 2) {
        const extra = this._pick_isolated_tiles(s.hand, 1, [target]);
        const toDrop = [target, ...extra];
        let lastNew = null;
        for (const dt of toDrop) {
          s.hand.splice(s.hand.indexOf(dt), 1);
          this.wall.unshift(dt);
          const nt = this.wall.pop();
          s.hand.push(nt);
          lastNew = nt;
        }
        if (this.mode === "tw16") this._replace_flowers(seat);
        s.hand = sortTiles(s.hand);
        s.drawn = s.hand.includes(lastNew) ? lastNew : s.hand.length ? s.hand[s.hand.length - 1] : null;
        detail = `換掉 ${toDrop.length} 張手牌重摸`;
      } else if (tier === "high") {
        s.hand.splice(s.hand.indexOf(target), 1);
        this.wall.unshift(target);
        const widx = this._find_synergy_wall_idx(s.hand);
        let nt = widx >= 0 ? this.wall.splice(widx, 1)[0] : this.wall.pop();
        s.hand.push(nt);
        if (this.mode === "tw16" && isFlower(nt)) {
          this._replace_flowers(seat);
          nt = s.hand.length ? s.hand[s.hand.length - 1] : nt;
        }
        s.hand = sortTiles(s.hand);
        s.drawn = s.hand.includes(nt) ? nt : s.hand.length ? s.hand[s.hand.length - 1] : null;
        detail = "精準換入一張好搭子！";
      } else {
        s.hand.splice(s.hand.indexOf(target), 1);
        this.wall.unshift(target);
        let nt = this.wall.pop();
        s.hand.push(nt);
        if (this.mode === "tw16" && isFlower(nt)) {
          this._replace_flowers(seat);
          nt = s.hand.length ? s.hand[s.hand.length - 1] : nt;
        }
        s.hand = sortTiles(s.hand);
        s.drawn = s.hand.includes(nt) ? nt : s.hand.length ? s.hand[s.hand.length - 1] : null;
        detail = "換回 1 張新牌";
      }
    } else if (cid === "mulligan") {
      if (s.riichi) return { ok: false, error: "立直中不可使用大換血" };
      const k = Math.min([2, 3, 4][tIdx], this.wall.length, s.hand.length);
      if (k <= 0) return { ok: false, error: "牌山張數不足，無法大換血" };
      const drops = this._pick_isolated_tiles(s.hand, k);
      for (const dt of drops) {
        s.hand.splice(s.hand.indexOf(dt), 1);
        this.wall.push(dt);
      }
      this.rng.shuffle(this.wall);
      let lastNew = null;
      for (let i = 0; i < drops.length; i++) {
        const nt = this.wall.pop();
        s.hand.push(nt);
        lastNew = nt;
      }
      if (this.mode === "tw16") this._replace_flowers(seat);
      s.hand = sortTiles(s.hand);
      s.drawn = s.hand.includes(lastNew) ? lastNew : s.hand.length ? s.hand[s.hand.length - 1] : null;
      detail = `將 ${drops.length} 張孤張洗回牌山並重抽`;
    } else if (cid === "magnet") {
      const waitsSet = new Set();
      for (const t of new Set(s.hand)) {
        if (isFlower(t)) continue;
        const tr = s.hand.slice();
        tr.splice(tr.indexOf(t), 1);
        for (const w of winWaits(tr, s.melds, this.mode)) waitsSet.add(w);
      }
      if (!waitsSet.size) return { ok: false, error: "尚未聽牌，無法發動聽牌磁鐵" };
      const wIdx = this.wall.findIndex((t) => waitsSet.has(t));
      if (wIdx < 0) return { ok: false, error: "牌山中已無你的聽牌" };
      const wt = this.wall.splice(wIdx, 1)[0];
      const topRange = [8, 4, 2][tIdx];
      const offset = this.rng.randint(0, Math.min(topRange - 1, this.wall.length));
      const insertPos = this.wall.length - offset;
      this.wall.splice(insertPos, 0, wt);
      detail = `已將 1 張聽牌吸進牌山前 ${topRange} 張！`;
    } else if (cid === "rewind") {
      if (s.riichi) return { ok: false, error: "立直中不可使用時光回溯" };
      if (!s.discards.length) return { ok: false, error: "牌河還沒有棄牌，無法回溯" };
      const target =
        tile && s.hand.includes(tile)
          ? tile
          : s.drawn && s.hand.includes(s.drawn)
            ? s.drawn
            : s.hand.length
              ? s.hand[s.hand.length - 1]
              : null;
      if (!target) return { ok: false, error: "找不到可替換的手牌" };
      const prev = s.discards.pop();
      s.hand.splice(s.hand.indexOf(target), 1);
      s.discards.push(target);
      s.hand.push(prev);
      s.hand = sortTiles(s.hand);
      s.drawn = prev;
      detail = `取回 ${TILE_NAMES[prev] || prev}，放回 ${TILE_NAMES[target] || target}`;
      if (tier === "mid") {
        s.magic_peek = this.wall.slice(-1).reverse();
        detail += "＋預視下 1 張";
      } else if (tier === "high") {
        addBuff("rewind_1");
        detail += "＋胡牌 +1 台";
      }
    } else if (cid === "shield") {
      const pct = [30, 50, 75][tIdx];
      addBuff(`shield_${pct}`);
      detail = `本局放槍或被自摸支付減免 ${pct}%`;
    } else if (cid === "free_tsumo") {
      if (tier === "low") {
        addBuff("free_tsumo_50");
        detail = "本局被自摸支付減免 50%";
      } else if (tier === "mid") {
        addBuff("free_tsumo_100");
        detail = "本局被自摸完全免付！";
      } else {
        addBuff("free_tsumo_100_draw");
        detail = "本局被自摸全免＋流局免罰！";
      }
    } else if (cid === "safe_haven") {
      const allSeats = this.seats.map((_, k) => k);
      const oppSets = allSeats.filter((k) => k !== seat).map((k) => new Set(this.seats[k].discards));
      let safe = [...new Set(s.hand.filter((t) => oppSets.every((st) => st.has(t))))].sort();
      if (!safe.length) {
        safe = [...new Set(s.hand.filter((t) => oppSets.filter((st) => st.has(t)).length >= 2))].sort();
      }
      s.magic_safe_tiles = safe;
      if (tier === "mid") {
        addBuff("safe_null");
        detail = `標示 ${safe.length} 張安牌＋無效化對手加台卡`;
      } else if (tier === "high") {
        addBuff("safe_null_30");
        detail = `標示 ${safe.length} 張安牌＋無效加台＋放槍減免 30%`;
      } else {
        detail = safe.length ? `標示 ${safe.length} 張全場安牌` : "目前手牌尚無全場現物安牌";
      }
    } else if (cid === "peek") {
      const n = [2, 4, 6][tIdx];
      s.magic_peek = this.wall.slice(-n).reverse();
      detail = `預視牌山接下來 ${s.magic_peek.length} 張`;
    } else if (cid === "steal_peek") {
      const others = this.seats.map((_, k) => k).filter((k) => k !== seat && this.seats[k].hand.length);
      if (!others.length) return { ok: false, error: "沒有可窺視的對手" };
      const tgt = others[this.rng.randint(0, others.length - 1)];
      const th = this.seats[tgt].hand.slice();
      this.rng.shuffle(th);
      const k = Math.min([2, 4, 6][tIdx], th.length);
      const sampled = sortTiles(th.slice(0, k));
      s.magic_reveal = { seat: tgt, name: this.seats[tgt].name, tiles: sampled };
      detail = `窺視了 ${this.seats[tgt].name} 的 ${k} 張手牌`;
    } else if (cid === "radar") {
      const others = this.seats.map((_, k) => k).filter((k) => k !== seat);
      const scanSeats = tier === "low" ? [others[this.rng.randint(0, others.length - 1)]] : others;
      const lines = [];
      let revealedOne = false;
      for (const ok of scanSeats) {
        const os = this.seats[ok];
        const ws = winWaits(os.hand, os.melds, this.mode);
        if (ws.length) {
          if (tier === "high" && !revealedOne) {
            revealedOne = true;
            const wt = ws[this.rng.randint(0, ws.length - 1)];
            lines.push(`${os.name}：已聽牌（透漏聽 ${TILE_NAMES[wt] || wt}）`);
          } else {
            lines.push(`${os.name}：已聽牌（${ws.length} 種）`);
          }
        } else {
          lines.push(`${os.name}：尚未聽牌`);
        }
      }
      s.magic_radar = lines;
      detail = `掃描了 ${scanSeats.length} 位對手的聽牌狀態`;
    } else if (cid === "shuffle_wall") {
      this.rng.shuffle(this.wall);
      for (let k = 0; k < this.seats.length; k++) {
        if (k !== seat) {
          this.seats[k].magic_peek = [];
          if (tier === "high") {
            this.seats[k].magic_buffs = (this.seats[k].magic_buffs || []).filter(
              (b) => !/^(double_|star_|tsumo_|dealer_|rewind_)/.test(b)
            );
          }
        }
      }
      if (tier === "mid") {
        s.magic_peek = this.wall.slice(-2).reverse();
        detail = "重洗牌山並預視下 2 張！";
      } else if (tier === "high") {
        s.magic_peek = this.wall.slice(-3).reverse();
        detail = "重洗牌山、清除對手進攻增益並預視 3 張！";
      } else {
        detail = "重洗剩餘牌山並清除對手預視！";
      }
    } else if (cid === "heist") {
      if (s.riichi) return { ok: false, error: "立直中不可使用乾坤大挪移" };
      const others = this.seats.map((_, k) => k).filter((k) => k !== seat && !this.seats[k].riichi && this.seats[k].hand.length);
      if (!others.length) return { ok: false, error: "沒有可交換手牌的未立直對手" };
      const tgt = others[this.rng.randint(0, others.length - 1)];
      const ts = this.seats[tgt];
      const cntSwap = tier === "high" && s.hand.length >= 2 && ts.hand.length >= 2 ? 2 : 1;
      let give;
      if (tier === "low") {
        give = [s.hand[this.rng.randint(0, s.hand.length - 1)]];
      } else {
        const first =
          tile && s.hand.includes(tile)
            ? tile
            : s.drawn && s.hand.includes(s.drawn)
              ? s.drawn
              : s.hand[s.hand.length - 1];
        give = [first];
        if (cntSwap === 2) give.push(...this._pick_isolated_tiles(s.hand, 1, give));
      }
      const tPool = ts.hand.slice();
      this.rng.shuffle(tPool);
      const take = tPool.slice(0, give.length);
      for (const gt of give) {
        s.hand.splice(s.hand.indexOf(gt), 1);
        ts.hand.push(gt);
      }
      for (const tt of take) {
        ts.hand.splice(ts.hand.indexOf(tt), 1);
        s.hand.push(tt);
      }
      s.hand = sortTiles(s.hand);
      ts.hand = sortTiles(ts.hand);
      const lastTake = take[take.length - 1];
      s.drawn = s.hand.includes(lastTake) ? lastTake : s.hand.length ? s.hand[s.hand.length - 1] : null;
      const giveTxt = give.map((x) => TILE_NAMES[x] || x).join("、");
      const takeTxt = take.map((x) => TILE_NAMES[x] || x).join("、");
      s.magic_note = `🎭 與 ${ts.name} 互換：送出 ${giveTxt} ↔ 收到 ${takeTxt}`;
      ts.magic_note = `🎭 被 ${s.name} 換牌：失去 ${takeTxt} ↔ 拿到 ${giveTxt}`;
      detail = `與 ${ts.name} 互換了 ${give.length} 張手牌！`;
    } else {
      return { ok: false, error: "未知效果卡" };
    }

    card.used = true;
    this._emit_event(seat, "magic", cid, {
      card_name: `【${card.tier_label || "中"}】${card.name}`,
      card_icon: card.icon,
      card_tier: tier,
      detail,
    });
    return { ok: true, card: { ...card }, detail };
  }

  _live_wall_left() {
    return this.wall.length;
  }

  _pop_wall_end() {
    if (this.dead.length) return this.dead.pop();
    if (this.wall.length) return this.wall.shift();
    return null;
  }

  _replace_flowers(seat) {
    const s = this.seats[seat];
    let guard = 0;
    while (s.hand.some((t) => isFlower(t)) && guard < 16) {
      guard++;
      const flowers = s.hand.filter((t) => isFlower(t));
      s.hand = s.hand.filter((t) => !isFlower(t));
      for (const f of flowers) {
        s.flowers.push(f);
        const rep = this._pop_wall_end();
        if (rep == null) return;
        s.hand.push(rep);
      }
    }
  }

  draw(seat) {
    if (this.phase === "over" || this.match_over) return null;
    if (!this.wall.length) {
      this.wall_empty_draw = true;
      this.phase = "settle";
      this._settle_draw();
      return null;
    }
    let tile = this.wall.pop();
    const s = this.seats[seat];
    s.hand.push(tile);
    s.temp_furiten = false;
    this.turn = seat;
    if (this.mode === "tw16" && isFlower(tile)) {
      this._replace_flowers(seat);
      this._emit_event(seat, "flower", tile);
      tile = s.hand.length ? s.hand[s.hand.length - 1] : tile;
    }
    s.drawn = tile;
    this.phase = "discard";
    this.rinshan = false;
    return tile;
  }

  _pop_last_discard_of(seat, tile) {
    const ds = this.seats[seat];
    if (ds.discards.length && ds.discards[ds.discards.length - 1] === tile) {
      const poppedIdx = ds.discards.length - 1;
      ds.discards.pop();
      if (ds.riichi_discard_idx === poppedIdx) ds.riichi_discard_idx = -2;
    }
  }

  discard(seat, tile, riichi = false, listen = false) {
    const s = this.seats[seat];
    const idx = s.hand.indexOf(tile);
    if (idx < 0) return { ok: false, error: "手牌無此張" };
    if (s.riichi) {
      if (s.drawn && s.hand.includes(s.drawn) && tile !== s.drawn) {
        return { ok: false, error: "立直中只能打出剛摸進的牌" };
      }
    }
    const trial = s.hand.slice();
    trial.splice(idx, 1);
    if (riichi) {
      if (this.mode !== "jp13" || !isClosed(s.melds) || s.riichi) {
        return { ok: false, error: "目前不能立直" };
      }
      if (!isTenpai(trial, s.melds, this.mode)) {
        return { ok: false, error: "打這張未聽牌，無法立直" };
      }
    }
    if (listen && this.mode === "tw16" && !s.listen) {
      if (!isTenpai(trial, s.melds, this.mode)) {
        return { ok: false, error: "打這張未聽牌，無法宣告聽" };
      }
    }

    s.hand = sortTiles(trial);
    s.drawn = null;
    s.discards.push(tile);
    this.last_discard = tile;
    this.last_discard_seat = seat;
    let evKind = "discard";
    if (riichi && this.mode === "jp13") {
      s.riichi = true;
      s.ippatsu = true;
      s.riichi_discard_idx = s.discards.length - 1;
      evKind = "riichi";
    } else {
      if (s.riichi_discard_idx === -2) s.riichi_discard_idx = s.discards.length - 1;
      if (s.ippatsu) s.ippatsu = false;
    }
    if (listen && this.mode === "tw16" && !s.listen) {
      s.listen = true;
      evKind = "listen";
    }
    this._emit_event(seat, evKind, tile);
    s.furiten = isFuriten(s.hand, s.melds, this.mode, s.discards);

    this.options = [];
    this.claims = [];
    this.phase = "claim";
    const now = Date.now();
    this.claim_deadline = now + MJ_ACTION_MS;
    const nS = this.seats.length;
    for (let i = 0; i < nS; i++) {
      if (i === seat) continue;
      const hs = this.seats[i];
      if (this._can_hu_with_yaku(i, tile, false, seat, false)) {
        if (!this._is_seat_furiten(i)) {
          this.options.push({ seat: i, action: "hu", tiles: [tile] });
        }
      }
      if (hs.riichi || hs.listen) continue;
      if (canPong(hs.hand, tile)) {
        this.options.push({ seat: i, action: "pong", tiles: [tile, tile, tile] });
      }
      const kinds = canKong(hs.hand, tile, hs.melds);
      if (kinds.includes("minkong")) {
        this.options.push({ seat: i, action: "kong", tiles: [tile, tile, tile, tile] });
      }
      if (i === (seat + 1) % nS) {
        for (const opt of canChow(hs.hand, tile, true)) {
          this.options.push({ seat: i, action: "chow", tiles: opt });
        }
      }
    }

    if (!this.options.length) {
      this.phase = "draw";
      this.turn = (seat + 1) % nS;
      this.turn_deadline = 0;
      this.claim_deadline = 0;
      return { ok: true, claims_open: false };
    }
    return { ok: true, claims_open: true, options: this.options.slice() };
  }

  _claim_seats_pending() {
    const declared = new Set(this.claims.map((c) => c.seat));
    const pending = new Set();
    for (const o of this.options) {
      if (!declared.has(o.seat)) pending.add(o.seat);
    }
    return Array.from(pending).sort((a, b) => a - b);
  }

  _mark_missed_hu_furiten(seat) {
    if (this.mode !== "jp13") return;
    if (this.options.some((o) => o.seat === seat && o.action === "hu")) {
      if (this.seats[seat].riichi) this.seats[seat].riichi_furiten = true;
      else this.seats[seat].temp_furiten = true;
    }
  }

  claim(seat, action, tiles = null) {
    if (this.phase !== "claim") return { ok: false, error: "非宣告階段" };
    const myOpts = this.options.filter((o) => o.seat === seat);
    if (action === "pass") {
      this._mark_missed_hu_furiten(seat);
      this.claims = this.claims.filter((c) => c.seat !== seat);
      this.claims.push({ seat, action: "pass" });
      if (!this._claim_seats_pending().length) return this.resolve_claims();
      return { ok: true, pending: true };
    }
    const allowed = new Set(myOpts.map((o) => o.action));
    if (!allowed.has(action)) return { ok: false, error: "不能宣告此動作" };
    if (action !== "hu") this._mark_missed_hu_furiten(seat);
    this.claims = this.claims.filter((c) => c.seat !== seat);
    const entry = { seat, action };
    const matched = myOpts.filter((o) => o.action === action);
    if (tiles && tiles.length) {
      const want = sortTiles(tiles).join(",");
      const hit = matched.find((o) => sortTiles(o.tiles || []).join(",") === want);
      if (!hit) return { ok: false, error: "宣告牌組不合法" };
      entry.tiles = (hit.tiles || []).slice();
    } else {
      const hit = matched[0] || null;
      if (hit) entry.tiles = (hit.tiles || []).slice();
      else if (this.last_discard) entry.tiles = [this.last_discard];
    }
    this.claims.push(entry);
    if (!this._claim_seats_pending().length) return this.resolve_claims();
    return { ok: true, pending: true };
  }

  resolve_claims() {
    if (this.phase !== "claim") return { ok: false, error: "非宣告階段" };
    const discSeat = this.last_discard_seat;
    const tile = this.last_discard;
    const wasKang = Boolean(this.kang_tile);
    const claims = this.claims.filter((c) => c.action !== "pass");
    for (const sid of this._claim_seats_pending()) {
      this._mark_missed_hu_furiten(sid);
    }
    this.claims = [];
    this.options = [];
    this.claim_deadline = 0;
    if (discSeat == null || tile == null) {
      this.kang_tile = null;
      this.phase = "draw";
      return { ok: true, result: "none" };
    }

    const nS = Math.max(1, this.seats.length);
    const orderKey = (c) => (((c.seat - discSeat - 1) % nS) + nS) % nS;

    const hus = claims.filter((c) => c.action === "hu").sort((a, b) => orderKey(a) - orderKey(b));
    if (hus.length) {
      if (this.brawl && hus.length >= 2) {
        return this._do_multi_ron(hus.map((c) => c.seat), discSeat, tile);
      }
      return this._do_hu(hus[0].seat, discSeat, tile, false);
    }

    if (wasKang) {
      this.kang_tile = null;
      return this._after_kong(discSeat);
    }

    const kongs = claims.filter((c) => c.action === "kong" || c.action === "minkong");
    const pongs = claims.filter((c) => c.action === "pong");
    if (kongs.length || pongs.length) {
      const c = kongs.concat(pongs).sort((a, b) => orderKey(a) - orderKey(b))[0];
      return this._do_open_meld(
        c.seat,
        c.action === "kong" || c.action === "minkong" ? "minkong" : "pong",
        tile
      );
    }

    const chows = claims.filter((c) => c.action === "chow");
    if (chows.length) {
      const c = chows[0];
      return this._do_chow(c.seat, tile, c.tiles || []);
    }

    this.phase = "draw";
    this.turn = (discSeat + 1) % nS;
    this.turn_deadline = 0;
    return { ok: true, result: "pass" };
  }

  _do_chow(seat, tile, tiles) {
    const s = this.seats[seat];
    const use = tiles && tiles.length ? tiles : (canChow(s.hand, tile, true)[0] || []);
    let removedTile = false;
    for (const t of use) {
      if (t === tile && !removedTile) {
        removedTile = true;
        continue;
      }
      const idx = s.hand.indexOf(t);
      if (idx < 0) return { ok: false, error: "吃牌失敗" };
      s.hand.splice(idx, 1);
    }
    this._pop_last_discard_of(this.last_discard_seat, tile);
    this._clear_all_ippatsu();
    s.melds.push({
      type: "chow",
      tiles: sortTiles(use),
      from: this.last_discard_seat,
      called: tile,
    });
    s.hand = sortTiles(s.hand);
    s.drawn = null;
    this.turn = seat;
    this.phase = "discard";
    this.last_discard = null;
    this._emit_event(seat, "chow", tile);
    return { ok: true, result: "chow", seat };
  }

  _do_open_meld(seat, typ, tile) {
    const s = this.seats[seat];
    const need = typ === "minkong" ? 3 : 2;
    const have = s.hand.filter((t) => t === tile).length;
    if (have < need) return { ok: false, error: "碰槓失敗" };
    for (let k = 0; k < need; k++) {
      s.hand.splice(s.hand.indexOf(tile), 1);
    }
    this._pop_last_discard_of(this.last_discard_seat, tile);
    this._clear_all_ippatsu();
    const tiles = typ === "minkong" ? [tile, tile, tile, tile] : [tile, tile, tile];
    s.melds.push({ type: typ, tiles, from: this.last_discard_seat, called: tile });
    s.hand = sortTiles(s.hand);
    s.drawn = null;
    this.turn = seat;
    this._emit_event(seat, typ === "minkong" ? "kong" : "pong", tile);
    if (typ === "minkong") return this._after_kong(seat);
    this.phase = "discard";
    this.last_discard = null;
    return { ok: true, result: "pong", seat };
  }

  _after_kong(seat) {
    this.rinshan = true;
    if (
      this.mode === "jp13" &&
      this.dora_indicators.length < 5 &&
      this.dead.length > this.dora_indicators.length
    ) {
      this.dora_indicators.push(this.dead[this.dora_indicators.length]);
    }
    let tile = this._pop_wall_end();
    if (tile == null) {
      this._settle_draw();
      return { ok: true, result: "kong", seat, draw: null };
    }
    const s = this.seats[seat];
    s.hand.push(tile);
    if (this.mode === "tw16" && isFlower(tile)) {
      this._replace_flowers(seat);
      this._emit_event(seat, "flower", tile);
      tile = s.hand.length ? s.hand[s.hand.length - 1] : tile;
    }
    s.drawn = tile;
    this.phase = "discard";
    this.turn = seat;
    this.last_discard = null;
    return { ok: true, result: "kong", seat, draw: tile };
  }

  ankong(seat, tile) {
    const s = this.seats[seat];
    if (s.hand.filter((t) => t === tile).length < 4) {
      return { ok: false, error: "無法暗槓" };
    }
    if (s.riichi) {
      if (s.drawn !== tile) {
        return { ok: false, error: "立直中只能暗槓剛摸到的牌" };
      }
      const pre = s.hand.slice();
      pre.splice(pre.indexOf(tile), 1);
      const wb = winWaits(pre, s.melds, this.mode).sort().join(",");
      const ah = s.hand.filter((t) => t !== tile);
      const am = s.melds.concat([{ type: "ankong", tiles: [tile, tile, tile, tile], from: null }]);
      const wa = winWaits(ah, am, this.mode).sort().join(",");
      if (!wa || wa !== wb) {
        return { ok: false, error: "立直中暗槓不能改變聽牌" };
      }
    }
    for (let k = 0; k < 4; k++) {
      s.hand.splice(s.hand.indexOf(tile), 1);
    }
    this._clear_all_ippatsu();
    s.melds.push({
      type: "ankong",
      tiles: [tile, tile, tile, tile],
      from: null,
    });
    this._emit_event(seat, "kong", tile);
    return this._after_kong(seat);
  }

  kakang(seat, tile) {
    const s = this.seats[seat];
    if (s.riichi) return { ok: false, error: "立直中無法加槓" };
    let found = null;
    for (const m of s.melds) {
      if (m.type === "pong" && m.tiles && m.tiles[0] === tile) {
        found = m;
        break;
      }
    }
    const idx = s.hand.indexOf(tile);
    if (!found || idx < 0) return { ok: false, error: "無法加槓" };
    s.hand.splice(idx, 1);
    s.drawn = null;
    found.type = "kakang";
    found.tiles = [tile, tile, tile, tile];
    this._clear_all_ippatsu();
    this._emit_event(seat, "kong", tile);
    this.kang_tile = tile;
    this.options = [];
    this.claims = [];
    for (let i = 0; i < this.seats.length; i++) {
      if (i === seat) continue;
      if (this._can_hu_with_yaku(i, tile, false, seat, true)) {
        if (!this._is_seat_furiten(i)) {
          this.options.push({
            seat: i,
            action: "hu",
            tiles: [tile],
            chankan: true,
          });
        }
      }
    }
    if (this.options.length) {
      this.phase = "claim";
      this.last_discard = tile;
      this.last_discard_seat = seat;
      this.claim_deadline = Date.now() + MJ_ACTION_MS;
      return { ok: true, result: "kakang_wait", options: this.options.slice() };
    }
    this.kang_tile = null;
    return this._after_kong(seat);
  }

  tsumo_hu(seat) {
    const s = this.seats[seat];
    const winTile =
      s.drawn && s.hand.includes(s.drawn)
        ? s.drawn
        : s.hand.length
          ? s.hand[s.hand.length - 1]
          : null;
    if (!canWin(s.hand, s.melds, this.mode, null)) {
      return { ok: false, error: "不能自摸" };
    }
    if (this.mode === "jp13" && !this._can_hu_with_yaku(seat, winTile, true)) {
      return { ok: false, error: "無役" };
    }
    return this._do_hu(seat, null, winTile, true);
  }

  _dora_tiles_from_indicators(indicators) {
    const out = [];
    for (const ind of indicators) {
      if (isSuited(ind)) {
        const s = ind[0];
        const n = parseInt(ind[1], 10);
        out.push(`${s}${n === 9 ? 1 : n + 1}`);
      } else if (ind.startsWith("z")) {
        const n = parseInt(ind[1], 10);
        if (n <= 4) out.push(`z${n === 4 ? 1 : n + 1}`);
        else out.push({ 5: "z6", 6: "z7", 7: "z5" }[n]);
      }
    }
    return out;
  }

  _apply_brawl_outcome(newChips, rawMatchOver) {
    const nS = this.seats.length;
    const eliminated = [];
    const elimNames = [];
    for (let i = 0; i < nS; i++) {
      if (parseInt(newChips[i] || 0, 10) <= 0) {
        eliminated.push(i);
        elimNames.push(this.seats[i].name);
      }
    }
    if (!this.brawl) return [rawMatchOver, eliminated, elimNames];
    const survivors = [];
    const humanSurvivors = [];
    for (let i = 0; i < nS; i++) {
      if (parseInt(newChips[i] || 0, 10) > 0) {
        survivors.push(i);
        if (!this.seats[i].bot) humanSurvivors.push(i);
      }
    }
    const matchOver = survivors.length <= 1 || humanSurvivors.length === 0;
    return [matchOver, eliminated, elimNames];
  }

  _eval_single_hu(seat, loser, winTile, tsumo) {
    const s = this.seats[seat];
    const nS = this.seats.length;
    const hand = tsumo || winTile == null ? s.hand.slice() : s.hand.concat([winTile]);

    const uraInds = [];
    if (this.mode === "jp13" && s.riichi) {
      for (let i = 0; i < this.dora_indicators.length; i++) {
        const ui = 5 + i;
        if (ui < this.dead.length) uraInds.push(this.dead[ui]);
      }
    }

    const riichiMap = {};
    for (let i = 0; i < nS; i++) riichiMap[i] = this.seats[i].riichi;

    const ctx = {
      winner: seat,
      loser,
      dealer: this.dealer,
      renchan: this.renchan,
      n_seats: nS,
      seat_winds: this.seat_winds_map(),
      round_wind: this.round_wind,
      base: this.base,
      unit: this.unit,
      win_tile: winTile,
      listen: s.listen,
      riichi: riichiMap,
      ippatsu: s.ippatsu,
      is_haitei: this.wall.length === 0,
      is_rinshan: this.rinshan,
      is_chankan: Boolean(this.kang_tile && !tsumo),
      dora: this._dora_tiles_from_indicators(this.dora_indicators),
      ura: uraInds.length ? this._dora_tiles_from_indicators(uraInds) : [],
    };

    let result;
    if (this.mode === "tw16") {
      result = scoreTw(hand, s.melds, s.flowers, ctx);
    } else {
      result = scoreJp(hand, s.melds, ctx);
      if (result.error === "無役") return [null, hand, uraInds];
    }

    if (this.magic) {
      const wbuffs = s.magic_buffs || [];
      let bonusTai = 0;
      let dealerBonus = 0;
      const magicNotes = [];

      const addFan = (label, val) => {
        if (this.mode === "tw16") {
          (result.fans ||= []).push([label, val]);
        } else {
          (result.yaku ||= []).push([label, val]);
          result.han = (result.han || 0) + val;
        }
      };

      for (const b of wbuffs) {
        if (b.startsWith("double_")) {
          const n = parseInt(b.split("_")[1], 10);
          bonusTai += n;
          addFan("魔幻・氣勢加倍", n);
        } else if (b.startsWith("star_")) {
          const n = parseInt(b.split("_")[1], 10);
          bonusTai += n;
          addFan("魔幻・星辰賜福", n);
        } else if (b === "rewind_1") {
          bonusTai += 1;
          addFan("魔幻・時光回溯", 1);
        } else if (b.startsWith("tsumo_") && tsumo) {
          const n = parseInt(b.split("_")[1], 10);
          bonusTai += n;
          addFan("魔幻・一擊必殺", n);
        } else if (b.startsWith("dealer_")) {
          const n = parseInt(b.split("_")[1], 10);
          if ((tsumo && seat !== this.dealer) || (!tsumo && loser === this.dealer)) {
            dealerBonus += n;
            addFan("魔幻・莊家殺手", n);
          }
        }
      }

      if (bonusTai > 0 || dealerBonus > 0) {
        result.tai = (result.tai || 0) + bonusTai + dealerBonus;
        const payers = tsumo
          ? this.seats.map((_, k) => k).filter((k) => k !== seat)
          : loser != null
            ? [loser]
            : [];
        for (const k of payers) {
          const kbuffs = this.seats[k].magic_buffs || [];
          if (kbuffs.includes("safe_null") || kbuffs.includes("safe_null_30")) {
            magicNotes.push(`🧊 ${this.seats[k].name} 安全避難無效化加台`);
            continue;
          }
          const extraT = bonusTai + (k === this.dealer ? dealerBonus : 0);
          if (extraT > 0) {
            const extraU = extraT * this.unit;
            result.pay[k] -= extraU;
            result.pay[seat] += extraU;
          }
        }
      }

      for (let k = 0; k < nS; k++) {
        if (k === seat || (result.pay[k] || 0) >= 0) continue;
        const kbuffs = this.seats[k].magic_buffs || [];
        let bestPct = 0;
        let bestLbl = "";
        for (const b of kbuffs) {
          if (b.startsWith("shield_")) {
            const pct = parseInt(b.split("_")[1], 10);
            if (pct > bestPct) {
              bestPct = pct;
              bestLbl = `🛡️ ${this.seats[k].name} 護身結界減免`;
            }
          } else if (tsumo && b === "free_tsumo_50" && 50 > bestPct) {
            bestPct = 50;
            bestLbl = `🕊️ ${this.seats[k].name} 免死金牌減免`;
          } else if (
            tsumo &&
            (b === "free_tsumo_100" || b === "free_tsumo_100_draw") &&
            100 > bestPct
          ) {
            bestPct = 100;
            bestLbl = `🕊️ ${this.seats[k].name} 免死金牌全免`;
          } else if (!tsumo && b === "safe_null_30" && 30 > bestPct) {
            bestPct = 30;
            bestLbl = `🧊 ${this.seats[k].name} 安全避難減免`;
          }
        }
        if (bestPct > 0) {
          const orig = -result.pay[k];
          const reduced = bestPct >= 100 ? 0 : Math.ceil((orig * (100 - bestPct)) / 100);
          const saved = orig - reduced;
          if (saved > 0) {
            result.pay[k] = -reduced;
            result.pay[seat] -= saved;
            magicNotes.push(`${bestLbl} ${saved}`);
          }
        }
      }
      if (magicNotes.length) result.magic_notes = magicNotes;
    }

    return [result, hand, uraInds];
  }

  _do_hu(seat, loser, winTile, tsumo) {
    const s = this.seats[seat];
    const nS = this.seats.length;
    let poppedDiscard = false;
    if (!tsumo && winTile != null && loser != null && !this.kang_tile) {
      const ds = this.seats[loser];
      if (ds.discards.length && ds.discards[ds.discards.length - 1] === winTile) {
        ds.discards.pop();
        poppedDiscard = true;
      }
    }

    const [result, hand, uraInds] = this._eval_single_hu(seat, loser, winTile, tsumo);
    if (!result) {
      if (poppedDiscard && loser != null && winTile) {
        this.seats[loser].discards.push(winTile);
      }
      if (!tsumo) {
        this.phase = "draw";
        this.turn =
          this.last_discard_seat != null
            ? (this.last_discard_seat + 1) % nS
            : (seat + 1) % nS;
      }
      return { ok: false, error: "無役" };
    }

    this.ura_indicators = uraInds.slice();
    const chipsBefore = {};
    for (let i = 0; i < nS; i++) chipsBefore[i] = this.seats[i].chips;
    const [newChips, actualPay, rawMatchOver] = applyPayActual(chipsBefore, result.pay);
    const [matchOver, eliminated, elimNames] = this._apply_brawl_outcome(newChips, rawMatchOver);
    for (let i = 0; i < nS; i++) this.seats[i].chips = newChips[i];
    result.type = "hu";
    result.winner = seat;
    result.loser = loser;
    result.tsumo = tsumo;
    result.win_tile = winTile;
    result.win_hand = sortTiles(hand);
    result.win_melds = deepClone(s.melds);
    result.win_flowers = s.flowers.slice();
    if (this.mode === "jp13") {
      result.dora_indicators = this.dora_indicators.slice();
      result.ura_indicators = uraInds.slice();
    }
    result.pay = actualPay;
    result.match_over = matchOver;
    result.chips = newChips;
    if (eliminated.length) {
      result.eliminated = eliminated;
      result.eliminated_names = elimNames;
    }
    this.match_over = matchOver;
    this.hand_result = result;
    this.phase = matchOver ? "over" : "settle";
    this.settle_deadline = matchOver ? 0 : Date.now() + MJ_SETTLE_MS;
    this.settle_ready = [];

    this._advance_dealer(seat === this.dealer);
    this.kang_tile = null;
    this._emit_event(seat, tsumo ? "tsumo" : "ron", winTile);
    return { ok: true, result: "hu", seat, score: result };
  }

  _do_multi_ron(winnerSeats, loser, winTile) {
    const nS = this.seats.length;
    let poppedDiscard = false;
    if (!this.kang_tile) {
      const ds = this.seats[loser];
      if (ds.discards.length && ds.discards[ds.discards.length - 1] === winTile) {
        ds.discards.pop();
        poppedDiscard = true;
      }
    }

    const combinedPay = {};
    for (let i = 0; i < nS; i++) combinedPay[i] = 0;
    const winnersDetail = [];
    const allMagicNotes = [];
    let uraIndsAny = [];

    for (const ws of winnerSeats) {
      const [res, hand, uraInds] = this._eval_single_hu(ws, loser, winTile, false);
      if (!res) continue;
      if (uraInds.length && !uraIndsAny.length) uraIndsAny = uraInds.slice();
      for (let k = 0; k < nS; k++) combinedPay[k] += parseInt(res.pay[k] || 0, 10);
      if (res.magic_notes?.length) allMagicNotes.push(...res.magic_notes);
      const wseat = this.seats[ws];
      winnersDetail.push({
        seat: ws,
        name: wseat.name,
        tai: res.tai || 0,
        han: res.han,
        fu: res.fu,
        fans: res.fans,
        yaku: res.yaku,
        win_hand: sortTiles(hand),
        win_melds: deepClone(wseat.melds),
        win_flowers: wseat.flowers.slice(),
      });
    }

    if (!winnersDetail.length) {
      if (poppedDiscard) this.seats[loser].discards.push(winTile);
      this.phase = "draw";
      this.turn = (loser + 1) % nS;
      return { ok: false, error: "無役" };
    }
    if (winnersDetail.length === 1) {
      if (poppedDiscard) this.seats[loser].discards.push(winTile);
      return this._do_hu(winnersDetail[0].seat, loser, winTile, false);
    }

    this.ura_indicators = uraIndsAny.slice();
    const chipsBefore = {};
    for (let i = 0; i < nS; i++) chipsBefore[i] = this.seats[i].chips;
    const [newChips, actualPay, rawMatchOver] = applyPayActual(chipsBefore, combinedPay);
    const [matchOver, eliminated, elimNames] = this._apply_brawl_outcome(newChips, rawMatchOver);
    for (let i = 0; i < nS; i++) this.seats[i].chips = newChips[i];

    const primary = winnersDetail[0];
    const result = {
      type: "hu",
      multi_ron: true,
      winners: winnersDetail,
      winner: primary.seat,
      loser,
      tsumo: false,
      win_tile: winTile,
      tai: primary.tai,
      han: primary.han,
      fu: primary.fu,
      fans: primary.fans,
      yaku: primary.yaku,
      win_hand: primary.win_hand,
      win_melds: primary.win_melds,
      win_flowers: primary.win_flowers,
      pay: actualPay,
      match_over: matchOver,
      chips: newChips,
    };
    if (this.mode === "jp13") {
      result.dora_indicators = this.dora_indicators.slice();
      result.ura_indicators = uraIndsAny.slice();
    }
    if (allMagicNotes.length) result.magic_notes = allMagicNotes;
    if (eliminated.length) {
      result.eliminated = eliminated;
      result.eliminated_names = elimNames;
    }

    this.match_over = matchOver;
    this.hand_result = result;
    this.phase = matchOver ? "over" : "settle";
    this.settle_deadline = matchOver ? 0 : Date.now() + MJ_SETTLE_MS;
    this.settle_ready = [];

    const wSeatsActual = winnersDetail.map((w) => w.seat);
    this._advance_dealer(wSeatsActual.includes(this.dealer));
    this.kang_tile = null;
    this._emit_event(primary.seat, "ron", winTile, { multi_winners: wSeatsActual });
    return { ok: true, result: "hu", seat: primary.seat, winners: wSeatsActual, score: result };
  }

  _settle_draw() {
    const nS = this.seats.length;
    const tenpai = [];
    for (let i = 0; i < nS; i++) {
      if (isTenpai(this.seats[i].hand, this.seats[i].melds, this.mode)) {
        tenpai.push(i);
      }
    }
    const pay = scoreExhaustiveDraw(tenpai, this.base, nS);
    const magicNotes = [];
    if (this.magic && tenpai.length && tenpai.length < nS) {
      const waived = this.seats
        .map((_, k) => k)
        .filter((k) => (pay[k] || 0) < 0 && (this.seats[k].magic_buffs || []).includes("free_tsumo_100_draw"));
      if (waived.length) {
        for (const k of waived) {
          magicNotes.push(`🕊️ ${this.seats[k].name} 免死金牌免付未聽罰款`);
          pay[k] = 0;
        }
        let totalPen = 0;
        for (let k = 0; k < nS; k++) {
          if ((pay[k] || 0) < 0) totalPen += -pay[k];
        }
        for (const ti of tenpai) pay[ti] = 0;
        if (totalPen > 0) {
          const each = Math.floor(totalPen / tenpai.length);
          const rem = totalPen - each * tenpai.length;
          tenpai.forEach((ti, idx) => {
            pay[ti] = each + (idx < rem ? 1 : 0);
          });
        }
      }
    }
    const chipsBefore = {};
    for (let i = 0; i < nS; i++) chipsBefore[i] = this.seats[i].chips;
    const [newChips, actualPay, rawMatchOver] = applyPayActual(chipsBefore, pay);
    const [matchOver, eliminated, elimNames] = this._apply_brawl_outcome(newChips, rawMatchOver);
    for (let i = 0; i < nS; i++) this.seats[i].chips = newChips[i];
    this._advance_dealer(tenpai.includes(this.dealer));
    this.match_over = matchOver;
    this.hand_result = {
      type: "draw",
      tenpai,
      pay: actualPay,
      chips: newChips,
      match_over: matchOver,
    };
    if (magicNotes.length) this.hand_result.magic_notes = magicNotes;
    if (eliminated.length) {
      this.hand_result.eliminated = eliminated;
      this.hand_result.eliminated_names = elimNames;
    }
    this.phase = matchOver ? "over" : "settle";
    this.settle_deadline = matchOver ? 0 : Date.now() + MJ_SETTLE_MS;
    this.settle_ready = [];
    this._emit_event(this.turn, "draw_end", null);
    return this.hand_result;
  }

  settle_hand() {
    if (this.hand_result) return this.hand_result;
    return this._settle_draw();
  }

  replace_with_bot(seat, npcProfile = null) {
    const s = this.seats[seat];
    s.bot = true;
    if (npcProfile) {
      if (npcProfile.name !== undefined) s.name = npcProfile.name;
      if (npcProfile.look !== undefined) s.look = npcProfile.look;
      if ("cid" in npcProfile) s.cid = npcProfile.cid;
    } else {
      s.name = s.name || `機器人${seat + 1}`;
    }
    return { ok: true, seat, hand: s.hand.slice() };
  }

  _ron_wait_has_yaku(seat, handPre, winTile) {
    if (this.mode !== "jp13") return true;
    const s = this.seats[seat];
    const nS = Math.max(1, this.seats.length);
    const riichiMap = {};
    for (let i = 0; i < nS; i++) riichiMap[i] = this.seats[i].riichi;
    const ctx = {
      winner: seat,
      loser: (seat + 1) % nS,
      dealer: this.dealer,
      renchan: this.renchan,
      n_seats: nS,
      seat_winds: this.seat_winds_map(),
      round_wind: this.round_wind,
      base: this.base,
      unit: this.unit,
      win_tile: winTile,
      riichi: riichiMap,
      ippatsu: false,
      is_haitei: false,
      is_rinshan: false,
      is_chankan: false,
      dora: [],
      ura: [],
    };
    const res = scoreJp(handPre.concat([winTile]), s.melds, ctx);
    return !res.error;
  }

  public_view(viewerSeat) {
    const seatsView = [];
    for (let i = 0; i < this.seats.length; i++) {
      const s = this.seats[i];
      const view = {
        melds: deepClone(s.melds),
        flowers: s.flowers.slice(),
        discards: s.discards.slice(),
        chips: s.chips,
        riichi: s.riichi,
        riichi_discard_idx: s.riichi_discard_idx ?? -1,
        listen: s.listen,
        bot: s.bot,
        name: s.name,
        look: s.look,
        hand_count: s.hand.length,
        magic_buffs: (s.magic_buffs || []).slice(),
        has_magic_card: Boolean(s.magic_card && !s.magic_card.used),
        magic_card_used: Boolean(s.magic_card && s.magic_card.used),
      };
      if (i === viewerSeat) {
        view.hand = s.hand.slice();
        view.drawn = s.drawn ?? null;
        view.furiten = this.mode === "jp13" ? this._is_seat_furiten(i) : false;
        view.magic_card = deepClone(s.magic_card ?? null);
        view.magic_peek = (s.magic_peek || []).slice();
        view.magic_reveal = deepClone(s.magic_reveal ?? null);
        view.magic_radar = (s.magic_radar || []).slice();
        view.magic_safe_tiles = (s.magic_safe_tiles || []).slice();
        view.magic_note = s.magic_note ?? null;
      }
      seatsView.push(view);
    }

    let canTsumo = false;
    let canAnkong = [];
    let canKakang = [];
    const riichiDiscards = [];
    const listenDiscards = [];
    const discardWaits = {};
    const discardWaitNoYaku = {};
    let waits = [];
    let waitNoYaku = [];

    if (viewerSeat >= 0 && viewerSeat < this.seats.length) {
      const vs = this.seats[viewerSeat];
      if (this.phase === "discard" && this.turn === viewerSeat) {
        const wt =
          vs.drawn && vs.hand.includes(vs.drawn)
            ? vs.drawn
            : vs.hand.length
              ? vs.hand[vs.hand.length - 1]
              : null;
        canTsumo = this._can_hu_with_yaku(viewerSeat, wt, true);
        if (vs.riichi) {
          const d = vs.drawn;
          if (d && vs.hand.filter((t) => t === d).length >= 4) {
            const pre = vs.hand.slice();
            pre.splice(pre.indexOf(d), 1);
            const wb = winWaits(pre, vs.melds, this.mode).sort().join(",");
            const ah = vs.hand.filter((t) => t !== d);
            const am = vs.melds.concat([{ type: "ankong", tiles: [d, d, d, d], from: null }]);
            const wa = winWaits(ah, am, this.mode).sort().join(",");
            if (wa && wa === wb) canAnkong = [d];
          }
        } else {
          canAnkong = listAnkongTiles(vs.hand);
          canKakang = listKakangTiles(vs.hand, vs.melds);
        }
        const closed = isClosed(vs.melds);
        for (const t of new Set(vs.hand)) {
          if (isFlower(t)) continue;
          const tr = vs.hand.slice();
          tr.splice(tr.indexOf(t), 1);
          const ws = winWaits(tr, vs.melds, this.mode);
          if (ws.length) {
            discardWaits[t] = ws;
            if (this.mode === "jp13") {
              const ny = ws.filter((w) => !this._ron_wait_has_yaku(viewerSeat, tr, w));
              if (ny.length) discardWaitNoYaku[t] = ny;
              if (closed && !vs.riichi) riichiDiscards.push(t);
            } else if (this.mode === "tw16" && !vs.listen) {
              listenDiscards.push(t);
            }
          }
        }
      } else {
        waits = winWaits(vs.hand, vs.melds, this.mode);
        if (this.mode === "jp13" && waits.length) {
          waitNoYaku = waits.filter((w) => !this._ron_wait_has_yaku(viewerSeat, vs.hand, w));
        }
      }
    }

    return {
      mode: this.mode,
      magic: this.magic,
      brawl: this.brawl,
      n_seats: this.seats.length,
      base: this.base,
      unit: this.unit,
      turn: this.turn,
      dealer: this.dealer,
      renchan: this.renchan,
      round_wind: this.round_wind,
      phase: this.phase,
      wall_left: this.wall.length,
      dora_indicators: this.mode === "jp13" ? this.dora_indicators.slice() : [],
      dora_tiles: this.mode === "jp13" ? this._dora_tiles_from_indicators(this.dora_indicators) : [],
      last_discard: this.last_discard,
      last_discard_seat: this.last_discard_seat,
      last_event: deepClone(this.last_event),
      claims: this.claims.slice(),
      options: this.options.filter((o) => o.seat === viewerSeat),
      claim_deadline: this.claim_deadline,
      turn_deadline: 0,
      settle_deadline: this.settle_deadline,
      settle_ready: this.settle_ready.slice(),
      match_over: this.match_over,
      hand_result: deepClone(this.hand_result),
      vote: deepClone(this.vote),
      seats: seatsView,
      viewer: viewerSeat,
      can_tsumo: canTsumo,
      can_ankong: canAnkong,
      can_kakang: canKakang,
      riichi_discards: riichiDiscards,
      listen_discards: listenDiscards,
      discard_waits: discardWaits,
      discard_wait_no_yaku: discardWaitNoYaku,
      waits,
      wait_no_yaku: waitNoYaku,
    };
  }

  timeout(nowMs) {
    if (this.phase === "claim" && this.claim_deadline && nowMs >= this.claim_deadline) {
      for (const sid of this._claim_seats_pending()) {
        this._mark_missed_hu_furiten(sid);
        this.claims.push({ seat: sid, action: "pass" });
      }
      return { action: "claim_timeout", result: this.resolve_claims() };
    }
    return null;
  }

  tick_bot(nowMs) {
    const [lo, hi] = MJ_BOT_MS;
    if (this.phase === "discard" && this.seats[this.turn].bot) {
      if (this._bot_act_at[this.turn] == null) {
        this._bot_act_at[this.turn] = nowMs + this.rng.randint(lo, hi);
        return null;
      }
      if (nowMs < this._bot_act_at[this.turn]) return null;
      delete this._bot_act_at[this.turn];
      const s = this.seats[this.turn];
      const wt =
        s.drawn && s.hand.includes(s.drawn)
          ? s.drawn
          : s.hand.length
            ? s.hand[s.hand.length - 1]
            : null;
      if (this._can_hu_with_yaku(this.turn, wt, true)) {
        const r = this.tsumo_hu(this.turn);
        if (r.ok) return { bot: this.turn, action: "tsumo", result: r };
      }
      if (this.magic && s.magic_card && !s.magic_card.used) {
        const cid = s.magic_card.id;
        if (!(cid === "swap" && s.riichi) && this.rng.random() < 0.35) {
          const rm = this.use_magic_card(this.turn);
          if (rm.ok) return { bot: this.turn, action: "magic", result: rm };
        }
      }
      if (s.riichi && s.drawn && s.hand.includes(s.drawn)) {
        const tile = s.drawn;
        const r = this.discard(this.turn, tile, false);
        return { bot: this.turn, action: "discard", tile, riichi: false, result: r };
      }
      const tile = botDiscard(s.hand, s.melds, this.mode, null, s.discards);
      const pre = s.hand.slice();
      const ix = pre.indexOf(tile);
      if (ix >= 0) pre.splice(ix, 1);
      let riichi = false;
      if (
        this.mode === "jp13" &&
        !s.riichi &&
        botShouldRiichi(pre, s.melds, this.mode, s.discards)
      ) {
        riichi = true;
      }
      const r = this.discard(this.turn, tile, riichi);
      return { bot: this.turn, action: "discard", tile, riichi, result: r };
    }

    if (this.phase === "claim") {
      const pendingBots = this._claim_seats_pending().filter((sid) => this.seats[sid].bot);
      let acted = false;
      let last = null;
      for (const sid of pendingBots) {
        const key = sid + 100;
        if (this._bot_act_at[key] == null) {
          this._bot_act_at[key] = nowMs + this.rng.randint(lo, hi);
          continue;
        }
        if (nowMs < this._bot_act_at[key]) continue;
        delete this._bot_act_at[key];
        const s = this.seats[sid];
        const myOpts = this.options.filter((o) => o.seat === sid);
        let chosen = null;
        for (const act of ["hu", "kong", "pong", "chow"]) {
          const hit = myOpts.find((o) => o.action === act);
          if (!hit) continue;
          if (
            botShouldClaim(act, s.hand, s.melds, this.last_discard || "", this.mode, {
              from_seat: this.last_discard_seat,
            })
          ) {
            chosen = hit;
            break;
          }
        }
        if (chosen) {
          last = this.claim(sid, chosen.action, chosen.tiles);
        } else {
          last = this.claim(sid, "pass");
        }
        acted = true;
        if (last && !last.pending) {
          return { bot: sid, action: "claim", result: last };
        }
      }
      if (acted && !this._claim_seats_pending().length) {
        return { bot: "resolve", result: last || this.resolve_claims() };
      }
      const to = this.timeout(nowMs);
      if (to) return to;
      return null;
    }

    if (this.phase === "draw" && this.seats[this.turn].bot) {
      const t = this.draw(this.turn);
      return { bot: this.turn, action: "draw", tile: t };
    }

    const to = this.timeout(nowMs);
    if (to) return to;
    return null;
  }
}

// ---------------------------------------------------------------------------
// 薄適配命名空間（worker 統一入口）
// ---------------------------------------------------------------------------

export const mj = {
  WINDS,
  MJ_ACTION_MS,
  MJ_TURN_MS,
  MJ_SETTLE_MS,
  MJ_BOT_MS,
  TILE_NAMES,
  FAN_NAMES,
  JP_HOST_SCORING_DOC,
  FLOWER_TILES,
  isFlower,
  is_flower: isFlower,
  sortTiles,
  sort_tiles: sortTiles,
  buildWall,
  build_wall: buildWall,
  canWin,
  can_win: canWin,
  isTenpai,
  is_tenpai: isTenpai,
  winWaits,
  win_waits: winWaits,
  isFuriten,
  is_furiten: isFuriten,
  canChow,
  can_chow: canChow,
  canPong,
  can_pong: canPong,
  canKong,
  can_kong: canKong,
  scoreTw,
  score_tw: scoreTw,
  scoreJp,
  score_jp: scoreJp,
  scoreExhaustiveDraw,
  score_exhaustive_draw: scoreExhaustiveDraw,
  applyPay,
  apply_pay: applyPay,
  applyPayActual,
  apply_pay_actual: applyPayActual,
  majorityYes,
  majority_yes: majorityYes,
  botDiscard,
  bot_discard: botDiscard,
  botShouldClaim,
  bot_should_claim: botShouldClaim,
  botShouldRiichi,
  bot_should_riichi: botShouldRiichi,
  MahjongMatch,
};
