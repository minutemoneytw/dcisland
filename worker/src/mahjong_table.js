// 和平島麻將桌 — 把 MahjongMatch 接到牌桌協定（Worker 用）。
// 與 tools/mahjong_table.py 同一套邏輯，改規則兩邊一起改。

import {
  JP_HOST_SCORING_DOC,
  MJ_ACTION_MS,
  MJ_TURN_MS,
  MahjongMatch,
  TILE_NAMES,
  WINDS,
  majorityYes,
} from "./mahjong.js";

export const MJ_DEFAULT_BASE = 500;
export const MJ_DEFAULT_UNIT = 100;
export const MJ_DEFAULT_MODE = "tw16";
export const MJ_BOT_CHIPS = 25000;
export const MJ_HOST_MODES = ["tw16", "jp13"];
export const MJ_MSGS = new Set(["mjopt", "mjstart", "mjdisc", "mjclaim", "mjhu", "mjkong", "mjcard", "mjchat", "mjvote", "mjyes", "mjno", "mjnext"]);

const FALLBACK_NPCS = [
  { name: "阿福", look: { race: "human2", skin: "tan", hair: "h2_flip", hairC: "#7a4a2a", top: "suit_jacket_m", topC: "#7a9a4a", bottom: "suit_pants_m", botC: "#6a5a3a", shoe: "leather_shoes_m", shoeC: "#5a3a22" } },
  { name: "小跳", look: { race: "dwarf2", skin: "light", hair: "h2_twin", hairC: "#e8a040", top: "suit_jacket_m", topC: "#e86a6a", bottom: "suit_skirt", botC: "#4a6ad0", shoe: "pointed_shoes", shoeC: "#8a3a3a" } },
  { name: "海風", look: { race: "human2", skin: "tan", hair: "h2_oil", hairC: "#2a2a30", top: "suit_jacket_m", topC: "#3a8ac8", bottom: "suit_pants_m", botC: "#e8d8b0", shoe: "leather_shoes_m", shoeC: "#a08060" } },
  { name: "貝殼阿嬤", look: { race: "dwarf2", skin: "pale", hair: "h2_bob", hairC: "#d8d8e0", top: "suit_jacket_m", topC: "#d87a9a", bottom: "suit_skirt", botC: "#8a5a7a", shoe: "pointed_shoes", shoeC: "#6a3a4a" } },
  { name: "老雪", look: { race: "giant2", skin: "pale", hair: "h2_oil", hairC: "#e8eef4", top: "suit_jacket_m", topC: "#6a7a90", bottom: "suit_pants_m", botC: "#3a4458", shoe: "leather_shoes_m", shoeC: "#2a303c" } },
  { name: "雪球", look: { race: "dwarf2", skin: "light", hair: "h2_puff", hairC: "#f0f4ff", top: "suit_jacket_m", topC: "#a8d4f0", bottom: "suit_skirt", botC: "#ffffff", shoe: "pointed_shoes", shoeC: "#7a8aa0" } },
  { name: "夜貓", look: { race: "cat2", skin: "deep", hair: "h2_flip", hairC: "#402060", top: "suit_jacket_m", topC: "#2a2040", bottom: "suit_pants_m", botC: "#201830", shoe: "leather_shoes_m", shoeC: "#120c1c", eyeC: "#e8c030" } },
  { name: "占星師", look: { race: "elf2", skin: "pale", hair: "h2_long", hairC: "#b0a0e8", top: "suit_jacket_m", topC: "#4a3a8a", bottom: "suit_skirt", botC: "#2a2060", shoe: "pointed_shoes", shoeC: "#1a1440", eyeC: "#80d0ff" } },
];

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function mjPickBots(n, usedNames = []) {
  const used = new Set(usedNames || []);
  const pool = shuffle(FALLBACK_NPCS.filter((p) => !used.has(p.name)).map((p) => ({ ...p })));
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i < pool.length) {
      const p = pool[i];
      out.push({ name: `電腦・${p.name}`, look: p.look || null, bot: true, chips: MJ_BOT_CHIPS });
    } else {
      out.push({ name: `電腦・${WINDS[i % 4]}`, look: null, bot: true, chips: MJ_BOT_CHIPS });
    }
  }
  return out;
}

export function mjEnsureOpts(t) {
  let g = t.g;
  if (!g || typeof g !== "object") {
    g = {};
    t.g = g;
  }
  if (g.mode == null) g.mode = MJ_DEFAULT_MODE;
  if (g.magic == null) g.magic = false;
  if (g.brawl == null) g.brawl = false;
  if (g.bots == null) g.bots = 0;
  if (g.base == null) g.base = MJ_DEFAULT_BASE;
  if (g.unit == null) g.unit = MJ_DEFAULT_UNIT;
  if (g.host == null) g.host = 0;
  if (!("vote" in g)) g.vote = null;
  if (!("match" in g)) g.match = null;
  return g;
}

export function mjMatch(t) {
  const g = mjEnsureOpts(t);
  const st = g.match;
  if (!st) return null;
  return MahjongMatch.from_state(st);
}

export function mjSave(t, m) {
  const g = mjEnsureOpts(t);
  g.match = m.to_state();
  g.mode = m.mode;
  g.magic = Boolean(m.magic);
  g.brawl = Boolean(m.brawl);
  g.base = m.base;
  g.unit = m.unit;
}

export function mjHostIdx(t) {
  for (let i = 0; i < t.seats.length; i++) {
    if (!t.seats[i].bot) return i;
  }
  return -1;
}

function mjFind(t, cid) {
  let i = t.seats.findIndex((s) => s.cid === cid);
  if (i >= 0) return ["seat", i];
  i = t.specs.findIndex((s) => s.cid === cid);
  return i >= 0 ? ["spec", i] : [null, -1];
}

/** 把玩家島上造型寫進座位（開局／畫面用）。 */
export function mjAttachLook(t, cid, att = null, look = null) {
  const [role, i] = mjFind(t, cid);
  if (role !== "seat") return;
  let L = look && typeof look === "object" ? look : null;
  if (!L && att?.state?.look && typeof att.state.look === "object") L = att.state.look;
  if (L) t.seats[i].look = L;
}

export function mjSetOpts(t, cid, msg) {
  const [role, i] = mjFind(t, cid);
  if (role !== "seat" || t.phase !== "lobby") return false;
  if (i !== mjHostIdx(t) && i !== 0) return false;
  const g = mjEnsureOpts(t);
  if (MJ_HOST_MODES.includes(msg.mode)) g.mode = msg.mode;
  if ("magic" in msg) g.magic = Boolean(msg.magic);
  if ("brawl" in msg) g.brawl = Boolean(msg.brawl);
  if ("bots" in msg) {
    const b = Number(msg.bots);
    if (Number.isInteger(b)) g.bots = Math.max(0, Math.min(7, b));
  }
  if (Number.isInteger(msg.base) && msg.base >= 1 && msg.base <= 100000) g.base = msg.base;
  if (Number.isInteger(msg.unit) && msg.unit >= 1 && msg.unit <= 100000) g.unit = msg.unit;
  return true;
}

export function mjStart(t, room = null, logFn = null) {
  if (t.phase !== "lobby" || !t.seats.length) return [false, "目前無法開局"];
  const host = mjHostIdx(t);
  if (host < 0) return [false, "桌內沒有真人玩家"];
  for (const s of t.seats) {
    if (!s.bot && Math.floor(s.chips || 0) <= 0) {
      return [false, `${s.name || "玩家"} 籌碼不足，無法開局`];
    }
  }
  const g = mjEnsureOpts(t);
  const humanCnt = t.seats.filter((s) => !s.bot).length;
  const isBrawl = Boolean(g.brawl) || humanCnt > 4;
  g.brawl = isBrawl;
  let target = 4;
  if (isBrawl) {
    const extraBots = Math.max(0, Math.min(7, Math.floor(g.bots || 0)));
    target = Math.min(8, Math.max(4, humanCnt + extraBots));
  }

  const need = target - t.seats.length;
  if (need > 0) {
    const bots = mjPickBots(need, t.seats.map((s) => s.name));
    for (const b of bots) {
      t.seats.push({
        cid: null, name: b.name, uid: null, rk: null,
        ready: true, hand: [], out: false, bot: true,
        look: b.look || null, chips: MJ_BOT_CHIPS,
      });
      if (logFn) logFn(t, `${b.name} 入座（電腦）`);
    }
  }
  while (t.seats.length > target) t.seats.pop();

  const players = t.seats.map((s) => {
    let chips = Math.floor(s.chips || 0);
    if (s.bot) {
      chips = MJ_BOT_CHIPS;
      s.chips = chips;
    }
    return {
      name: s.name, bot: !!s.bot, look: s.look || null,
      cid: s.cid ?? null, uid: s.uid ?? null, chips: Math.max(0, chips),
    };
  });

  const m = MahjongMatch.new_match(g.mode, g.base, g.unit, players, null, Boolean(g.magic), isBrawl);
  m.start_hand();
  t.phase = "playing";
  t.result = null;
  t.turn = m.turn;
  g.host = host;
  g.vote = null;
  g.chats = {};
  g.mjCredits = [];
  mjSave(t, m);
  const modeName = (m.mode === "tw16" ? "16張台麻" : "13張日麻") + (m.brawl ? "・激鬥模式" : "") + (m.magic ? "・魔幻模式" : "");
  if (logFn) logFn(t, `開局！${modeName}（${m.seats.length} 人）、底 ${m.base}、一台 ${m.unit}`);
  if (room && typeof room.log === "function") {
    room.log("game", "start", {
      table: t.id, game: "mahjong", mode: m.mode, magic: m.magic, brawl: m.brawl, base: m.base, unit: m.unit,
      players: t.seats.map((s) => s.name),
    });
  }
  return [true, null];
}

export function mjSyncSeatsFromMatch(t, m) {
  for (let i = 0; i < t.seats.length; i++) {
    if (i >= m.seats.length) break;
    const s = t.seats[i];
    const ms = m.seats[i];
    s.hand = ms.bot ? [] : [...ms.hand];
    s._mj_hand = [...ms.hand];
    s.chips = ms.chips;
    s.bot = !!ms.bot;
    s.name = ms.name;
    if (ms.look != null) s.look = ms.look;
    s.out = false;
  }
  t.turn = m.turn;
}

function mjStartNextHand(t, m, logFn = null) {
  if (m.brawl) {
    const removed = m.prune_eliminated();
    if (removed.length) {
      const keptT = [];
      t.specs ||= [];
      for (const ts of t.seats) {
        if (Math.floor(ts.chips || 0) <= 0) {
          const cid = ts.cid;
          if (!ts.bot && cid != null && !t.specs.some((sp) => sp.cid === cid)) {
            t.specs.push({ cid, name: ts.name || "玩家", uid: ts.uid || null });
            if (logFn) logFn(t, `👀 ${ts.name || "玩家"} 已轉為觀戰`);
          }
        } else {
          keptT.push(ts);
        }
      }
      t.seats = keptT;
      const g = mjEnsureOpts(t);
      g.host = mjHostIdx(t);
      g.chats = {};
    }
  }
  m.start_hand();
  if (logFn) logFn(t, "下一局開始");
}

export function mjEndMatch(t, m, reason = "over", room = null, logFn = null) {
  const chips = m.seats.map((s) => ({ name: s.name, chips: s.chips, bot: !!s.bot }));
  let endTxt;
  if (m.brawl && reason === "bankrupt") {
    const survivors = m.seats.filter((s) => Math.floor(s.chips || 0) > 0);
    endTxt = survivors.length === 1
      ? `🏆 激鬥決戰結束！${survivors[0].name} 稱霸全場！`
      : "激鬥模式對局結束";
  } else {
    endTxt = reason === "bankrupt" ? "有人籌碼歸零，對局結束" : (reason === "vote" ? "投票提前結束" : "對局結束");
  }
  t.result = {
    text: endTxt,
    reason,
    players: chips,
    mj: m.hand_result,
  };
  const humans = t.seats.filter((s) => !s.bot);
  for (const s of humans) {
    s.ready = false;
    s.hand = [];
    s.out = false;
  }
  t.seats = humans;
  t.phase = "lobby";
  t.turn = -1;
  const g = mjEnsureOpts(t);
  g.match = null;
  g.vote = null;
  g.host = humans.length ? mjHostIdx(t) : 0;
  if (logFn) logFn(t, t.result.text);
  if (room && typeof room.log === "function") {
    room.log("game", "settle", { table: t.id, game: "mahjong", reason, players: chips });
  }
}

export function mjOnHandEnd(t, m, room = null, logFn = null) {
  const g = mjEnsureOpts(t);
  const hr = m.hand_result || {};
  hr._settled = true;
  const pay = hr.pay || {};
  const credits = (g.mjCredits ||= []);
  for (let i = 0; i < t.seats.length; i++) {
    if (i < m.seats.length) {
      const s = t.seats[i];
      s.chips = m.seats[i].chips;
      const delta = Math.trunc(Number(pay[i] ?? pay[String(i)] ?? 0) || 0);
      if (!s.bot && delta !== 0) {
        (g.gbPend ||= []).push({ uid: s.uid || null, name: s.name, delta });   // 賭狗榜：真人這一手的淨額（含訪客）
        if (s.uid) credits.push({ seat: i, uid: s.uid, cid: s.cid ?? null, name: s.name, delta });
      }
    }
  }
  if (room && typeof room.log === "function") {
    room.log("mahjong", "settle", {
      table: t.id, mode: m.mode, brawl: Boolean(m.brawl),
      result: Object.fromEntries(
        ["type", "winner", "winners", "multi_ron", "loser", "tsumo", "tai", "han", "fu", "fans", "yaku", "pay", "match_over", "tenpai", "eliminated_names"]
          .filter((k) => k in hr || hr[k] != null)
          .map((k) => [k, hr[k]])
      ),
      chips: Object.fromEntries(m.seats.map((s, i) => [i, s.chips])),
    });
  }
  if (logFn) {
    if (hr.type === "draw") logFn(t, "流局");
    else if (hr.multi_ron && hr.winners?.length) {
      const wnames = hr.winners.map((w) => w.name || "玩家").join("、");
      const l = hr.loser;
      const lname = Number.isInteger(l) && m.seats[l] ? m.seats[l].name : "";
      logFn(t, `🔥 一砲${hr.winners.length}響！${wnames} 同時榮和 ${lname}！`);
    } else {
      const w = hr.winner;
      const wname = Number.isInteger(w) && m.seats[w] ? m.seats[w].name : "玩家";
      if (hr.tsumo) logFn(t, `${wname} 自摸！（${hr.tai || 0} 台）`);
      else {
        const l = hr.loser;
        const lname = Number.isInteger(l) && m.seats[l] ? m.seats[l].name : "";
        logFn(t, `${wname} 榮和 ${lname}！（${hr.tai || 0} 台）`);
      }
    }
    if (m.brawl && hr.eliminated_names?.length) {
      logFn(t, `💀 ${hr.eliminated_names.join("、")} 籌碼歸零，下局起自動轉為觀戰！`);
    }
  }
  const anyBust = m.seats.some((s) => s.chips <= 0);
  const shouldEnd = m.brawl ? (m.match_over || m.phase === "over") : (m.match_over || m.phase === "over" || anyBust);
  if (shouldEnd) {
    mjEndMatch(t, m, anyBust ? "bankrupt" : "over", room, logFn);
    return;
  }
  mjSave(t, m);
  mjSyncSeatsFromMatch(t, m);
}

export function mjAfter(t, m, room = null, logFn = null) {
  mjSave(t, m);
  mjSyncSeatsFromMatch(t, m);
  if ((m.phase === "settle" || m.phase === "over") && m.hand_result && !m.hand_result._settled) {
    mjOnHandEnd(t, m, room, logFn);
  }
}

export function mjLeaveReplace(t, seatI, room = null, logFn = null) {
  const m = mjMatch(t);
  if (!m || t.phase !== "playing") return "pop";
  const s = t.seats[seatI];
  const wasHost = seatI === (mjEnsureOpts(t).host ?? 0) || seatI === mjHostIdx(t);
  const profile = mjPickBots(1, t.seats.map((x) => x.name))[0];
  profile.cid = null;
  m.replace_with_bot(seatI, profile);
  s.bot = true;
  s.cid = null;
  s.uid = null;
  s.rk = null;
  s.name = profile.name;
  s.look = profile.look || null;
  if (logFn) logFn(t, `${s.name} 接手（原玩家離開）`);
  if (room && typeof room.log === "function") {
    room.log("mahjong", "bot_replace", { table: t.id, seat: seatI, name: s.name });
  }
  const humans = m.seats.map((x, i) => (!x.bot ? i : -1)).filter((i) => i >= 0);
  if (!humans.length) {
    mjEndMatch(t, m, "no_human", room, logFn);
    t.seats = [];
    return "close";
  }
  if (wasHost) {
    const newHost = humans[0];
    mjEnsureOpts(t).host = newHost;
    if (logFn) logFn(t, `${t.seats[newHost].name} 成為桌長`);
  }
  mjSave(t, m);
  mjSyncSeatsFromMatch(t, m);
  return "bot";
}

export function mjVoteStart(t, cid, room = null, logFn = null) {
  const m = mjMatch(t);
  if (!m || t.phase !== "playing") return false;
  const host = mjEnsureOpts(t).host ?? mjHostIdx(t);
  const [role, i] = mjFind(t, cid);
  if (role !== "seat" || i !== host) return false;
  const humans = m.seats.map((s, k) => (!s.bot ? k : -1)).filter((k) => k >= 0);
  const vote = { by: i, yes: [i], no: [], need: humans, deadline: Date.now() + 30000 };
  m.vote = vote;
  mjEnsureOpts(t).vote = vote;
  if (humans.length <= 1) {
    mjEndMatch(t, m, "vote", room, logFn);
    return true;
  }
  mjSave(t, m);
  if (logFn) logFn(t, `${m.seats[i].name} 發起提前結束投票`);
  return true;
}

export function mjVote(t, cid, yes, room = null, logFn = null) {
  const m = mjMatch(t);
  if (!m || !m.vote) return false;
  const [role, i] = mjFind(t, cid);
  if (role !== "seat" || m.seats[i].bot) return false;
  const vote = m.vote;
  if ((vote.yes || []).includes(i) || (vote.no || []).includes(i)) return false;
  if (yes) (vote.yes ||= []).push(i);
  else (vote.no ||= []).push(i);
  const humans = m.seats.map((s, k) => (!s.bot ? k : -1)).filter((k) => k >= 0);
  if (majorityYes(vote.yes.length, humans.length)) {
    if (room && typeof room.log === "function") {
      room.log("mahjong", "vote", { table: t.id, yes: vote.yes, result: "end" });
    }
    mjEndMatch(t, m, "vote", room, logFn);
    return true;
  }
  if (vote.yes.length + vote.no.length >= humans.length) {
    m.vote = null;
    mjEnsureOpts(t).vote = null;
    if (logFn) logFn(t, "提前結束投票未通過");
  }
  mjSave(t, m);
  return true;
}

const MJ_CHAT_COUNT = 24;
const MJ_CHAT_CD_MS = 2000;
const MJ_CHAT_TTL_MS = 4500;
const MJ_BOT_CHAT_CD_MS = 9000;

function mjPushChat(t, seatIdx, idx, nowMs) {
  const g = mjEnsureOpts(t);
  const chats = (g.chats ||= {});
  const seq = (g.chat_seq = (g.chat_seq || 0) + 1);
  chats[String(seatIdx)] = { idx, seq, at: nowMs };
  return seq;
}

function mjPick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function mjMaybeBotReply(t, m, playerSeat, playerIdx, nowMs) {
  const g = mjEnsureOpts(t);
  if (nowMs - (g.last_bot_chat_at || 0) < MJ_BOT_CHAT_CD_MS) return;
  const bots = [];
  for (let k = 0; k < m.seats.length; k++) {
    if (k !== playerSeat && m.seats[k]?.bot) bots.push(k);
  }
  if (!bots.length || Math.random() >= 0.42) return;
  const bSeat = mjPick(bots);
  let pool;
  if (playerIdx <= 4) pool = [1, 15, 16, 19, 20, 23];
  else if (playerIdx <= 9) pool = [6, 13, 14, 15, 18, 20];
  else if (playerIdx <= 14) pool = [14, 15, 18, 20, 21, 23];
  else if (playerIdx <= 19) pool = [5, 6, 10, 12, 22, 23];
  else pool = [11, 12, 20, 21, 22, 23];
  g.last_bot_chat_at = nowMs;
  mjPushChat(t, bSeat, mjPick(pool), nowMs);
}

function mjMaybeBotActionChat(t, m, r, nowMs) {
  const g = mjEnsureOpts(t);
  if ((m.phase === "settle" || m.phase === "over") && m.hand_result?.winner != null) {
    const w = m.hand_result.winner;
    if (m.seats[w]?.bot && Math.random() < 0.65) {
      g.last_bot_chat_at = nowMs;
      mjPushChat(t, w, mjPick([10, 11, 12, 22, 23]), nowMs);
    }
    return;
  }
  const bidx = r?.bot;
  if (!Number.isInteger(bidx) || !m.seats[bidx]?.bot) return;
  if (nowMs - (g.last_bot_chat_at || 0) < MJ_BOT_CHAT_CD_MS) return;
  if (Math.random() >= 0.14) return;
  const pool = r.action === "magic"
    ? [10, 11, 13, 14]
    : [0, 1, 5, 6, 8, 9, 13, 16, 17, 20, 21, 22];
  g.last_bot_chat_at = nowMs;
  mjPushChat(t, bidx, mjPick(pool), nowMs);
}

export function mjTick(t, nowMs, room = null, logFn = null) {
  let m = mjMatch(t);
  if (!m || t.phase !== "playing") return false;
  const prevBot = { ...m._bot_act_at };
  let changed = false;

  if (m.vote && m.vote.deadline && nowMs >= m.vote.deadline) {
    m.vote = null;
    mjEnsureOpts(t).vote = null;
    if (logFn) logFn(t, "提前結束投票逾時取消");
    changed = true;
  }

  if (m.phase === "settle" && !m.match_over && m.settle_deadline && nowMs >= m.settle_deadline) {
    mjStartNextHand(t, m, logFn);
    changed = true;
  }

  for (let n = 0; n < 12; n++) {
    const r = m.tick_bot(nowMs);
    if (!r) break;
    changed = true;
    if (r.action === "magic" && logFn) {
      const card = r.result?.card || {};
      const bidx = r.bot ?? 0;
      logFn(t, `✨ ${m.seats[bidx]?.name || "電腦"} 發動「${card.name || "魔幻卡"}」`);
    }
    if (m.phase === "draw") {
      m.draw(m.turn);
    }
    mjMaybeBotActionChat(t, m, r, nowMs);
    if (m.phase === "settle" || m.phase === "over") break;
  }
  if (changed) {
    mjAfter(t, m, room, logFn);
    return true;
  }
  const cur = m._bot_act_at;
  const same = Object.keys(cur).length === Object.keys(prevBot).length
    && Object.keys(cur).every((k) => cur[k] === prevBot[k]);
  if (!same) mjSave(t, m);
  return false;
}

export function mjAct(t, cid, a, msg, nowMs, room = null, logFn = null) {
  mjEnsureOpts(t);

  if (a === "mjopt") return [mjSetOpts(t, cid, msg), null];
  if (a === "mjstart") {
    const [role, i] = mjFind(t, cid);
    if (role !== "seat" || t.phase !== "lobby") return [false, null];
    if (i !== mjHostIdx(t)) return [false, "只有桌長可以開局"];
    return mjStart(t, room, logFn);
  }

  let m = mjMatch(t);
  if (a === "mjvote") return [mjVoteStart(t, cid, room, logFn), null];
  if (a === "mjyes") return [mjVote(t, cid, true, room, logFn), null];
  if (a === "mjno") return [mjVote(t, cid, false, room, logFn), null];

  if (!m || t.phase !== "playing") return [false, null];

  const [role, i] = mjFind(t, cid);
  if (role !== "seat") return [false, null];
  if (m.seats[i].bot) return [false, null];

  const ticked = mjTick(t, nowMs, room, logFn);
  m = mjMatch(t);
  if (!m || t.phase !== "playing") return [true, null];

  if (a === "mjnext") {
    if (m.phase !== "settle" || m.match_over) return [ticked, null];
    if (!m.settle_ready.includes(i)) m.settle_ready.push(i);
    const humans = m.seats.map((s, k) => (!s.bot ? k : -1)).filter((k) => k >= 0);
    if (humans.every((h) => m.settle_ready.includes(h))) {
      mjStartNextHand(t, m, logFn);
    }
    mjSave(t, m);
    mjSyncSeatsFromMatch(t, m);
    mjTick(t, nowMs, room, logFn);
    return [true, null];
  }

  if (a === "mjdisc") {
    const tile = msg.tile;
    const riichi = !!msg.riichi;
    const listen = !!msg.listen;
    if (m.phase !== "discard" || m.turn !== i) return [ticked, "還沒輪到你打牌"];
    const r = m.discard(i, tile, riichi, listen);
    if (!r.ok) return [ticked, r.error || "無法打牌"];
    if (!r.claims_open && m.phase === "draw") {
      m.draw(m.turn);
    }
    mjAfter(t, m, room, logFn);
    mjTick(t, nowMs, room, logFn);
    return [true, null];
  }

  if (a === "mjclaim") {
    const action = msg.act || msg.action;
    const tiles = msg.tiles;
    if (!["hu", "pong", "kong", "chow", "pass"].includes(action)) return [ticked, null];
    const r = m.claim(i, action, tiles);
    if (!r.ok) return [ticked, r.error || null];
    if (["pass", "chow", "pong", "kong", "hu"].includes(r.result)) {
      if (m.phase === "draw") {
        m.draw(m.turn);
      }
    }
    mjAfter(t, m, room, logFn);
    mjTick(t, nowMs, room, logFn);
    return [true, null];
  }

  if (a === "mjhu") {
    if (m.phase !== "discard" || m.turn !== i) return [ticked, "無法自摸"];
    const r = m.tsumo_hu(i);
    if (!r.ok) return [ticked, r.error || "無法自摸"];
    mjAfter(t, m, room, logFn);
    mjTick(t, nowMs, room, logFn);
    return [true, null];
  }

  if (a === "mjkong") {
    const tile = msg.tile;
    const kind = msg.kind || "ankong";
    if (m.phase !== "discard" || m.turn !== i) return [ticked, null];
    const r = kind === "ankong" ? m.ankong(i, tile) : m.kakang(i, tile);
    if (!r.ok) return [ticked, r.error || null];
    mjAfter(t, m, room, logFn);
    mjTick(t, nowMs, room, logFn);
    return [true, null];
  }

  if (a === "mjcard") {
    if (m.phase !== "discard" || m.turn !== i) return [ticked, "只能在自己出牌回合發動效果卡"];
    const r = m.use_magic_card(i, msg.tile ?? null);
    if (!r.ok) return [ticked, r.error || "無法發動效果卡"];
    if (logFn) {
      const card = r.card || {};
      logFn(t, `✨ ${m.seats[i]?.name || "玩家"} 發動「${card.name || "魔幻卡"}」`);
    }
    mjAfter(t, m, room, logFn);
    mjTick(t, nowMs, room, logFn);
    return [true, null];
  }

  if (a === "timeout") {
    const r = m.timeout(nowMs) || m.tick_bot(nowMs);
    if (!r) return [ticked, null];
    if (r.action === "magic" && logFn) {
      const card = r.result?.card || {};
      const bidx = r.bot ?? 0;
      logFn(t, `✨ ${m.seats[bidx]?.name || "電腦"} 發動「${card.name || "魔幻卡"}」`);
    }
    if (m.phase === "draw") {
      m.draw(m.turn);
    }
    mjAfter(t, m, room, logFn);
    mjTick(t, nowMs, room, logFn);
    return [true, null];
  }

  if (a === "mjchat") {
    const idx = Number(msg.idx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= MJ_CHAT_COUNT) return [ticked, null];
    const g = mjEnsureOpts(t);
    const prev = g.chats?.[String(i)];
    if (prev && nowMs - prev.at < MJ_CHAT_CD_MS) {
      return [ticked, "講太快啦，稍等一下"];
    }
    mjPushChat(t, i, idx, nowMs);
    mjMaybeBotReply(t, m, i, idx, nowMs);
    return [true, null];
  }

  return [ticked, null];
}

export function mjView(t, cid, v) {
  const g = mjEnsureOpts(t);
  const [role, i] = mjFind(t, cid);
  const hostIdx = t.phase === "lobby" ? mjHostIdx(t) : (g.host ?? 0);
  const nowMs = Date.now();
  const activeChats = {};
  if (g.chats && typeof g.chats === "object") {
    for (const [k, c] of Object.entries(g.chats)) {
      if (c && nowMs - (c.at || 0) < MJ_CHAT_TTL_MS) {
        activeChats[k] = { idx: c.idx, seq: c.seq, at: c.at };
      }
    }
  }
  const humanCnt = t.seats.filter((s) => !s.bot).length;
  v.mj = {
    mode: g.mode,
    magic: Boolean(g.magic),
    brawl: Boolean(g.brawl) || humanCnt > 4,
    bots: Math.floor(g.bots || 0),
    base: g.base,
    unit: g.unit,
    host: hostIdx >= 0 ? hostIdx : 0,
    names: TILE_NAMES,
    winds: WINDS,
    doc: g.mode === "jp13" ? JP_HOST_SCORING_DOC : null,
    scoringDoc: JP_HOST_SCORING_DOC,
    chats: activeChats,
    sn: nowMs,
  };
  const m = mjMatch(t);
  if (!m) {
    t.seats.forEach((s, k) => {
      v.seats[k].bot = !!s.bot;
      v.seats[k].chips = s.chips;
      v.seats[k].look = s.look;
    });
    v.canStart = role === "seat" && i === mjHostIdx(t) && t.seats.length >= 1;
    return;
  }
  const viewer = role === "seat" ? i : -1;
  const pv = m.public_view(viewer >= 0 ? viewer : 0);
  if (viewer < 0) {
    for (const s of pv.seats) {
      delete s.hand;
      delete s.drawn;
      delete s.furiten;
      delete s.magic_card;
      delete s.magic_peek;
      delete s.magic_reveal;
      delete s.magic_radar;
      delete s.magic_safe_tiles;
      delete s.magic_note;
    }
    pv.can_tsumo = false;
    pv.can_ankong = [];
    pv.can_kakang = [];
    pv.riichi_discards = [];
    pv.listen_discards = [];
    pv.discard_waits = {};
    pv.discard_wait_no_yaku = {};
    pv.waits = [];
    pv.wait_no_yaku = [];
  }
  Object.assign(v.mj, pv);
  v.mj.host = g.host ?? 0;
  t.seats.forEach((s, k) => {
    if (k < v.seats.length && k < m.seats.length) {
      v.seats[k].bot = !!m.seats[k].bot;
      v.seats[k].chips = m.seats[k].chips;
      v.seats[k].look = m.seats[k].look;
      v.seats[k].n = m.seats[k].hand.length;
      v.seats[k].riichi = m.seats[k].riichi;
      v.seats[k].listen = m.seats[k].listen;
    }
  });
  if (role === "seat" && viewer >= 0) v.hand = [...m.seats[viewer].hand];
  v.turn = m.turn;
  v.phase = t.phase === "playing" ? "playing" : t.phase;
  const botTurn = m.phase === "discard" && !!m.seats[m.turn]?.bot;
  v.mj.poll = m.phase === "claim" || m.phase === "draw" || m.phase === "settle" || botTurn || Boolean(m.vote);
}

void MJ_ACTION_MS;
void MJ_TURN_MS;
