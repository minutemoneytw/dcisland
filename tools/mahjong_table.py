#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""和平島麻將桌 — 把 MahjongMatch 接到牌桌協定（dev_server 用）。

Worker 版對應 worker/src/mahjong.js＋index.js 的 mj* 函式；改規則兩邊一起改。
"""

from __future__ import annotations

import json
import os
import random
import time
from copy import deepcopy

from mahjong_core import (
    JP_HOST_SCORING_DOC,
    MJ_ACTION_MS,
    MJ_BOT_MS,
    MJ_TURN_MS,
    MahjongMatch,
    TILE_NAMES,
    WINDS,
    majority_yes,
)

HERE = os.path.dirname(os.path.abspath(__file__))
NPCS_PATH = os.path.join(HERE, "..", "client", "assets", "npcs", "npcs.json")

# 開桌預設
MJ_DEFAULT_BASE = 500
MJ_DEFAULT_UNIT = 100
MJ_DEFAULT_MODE = "tw16"
MJ_BOT_CHIPS = 25000
MJ_HOST_MODES = ("tw16", "jp13")

# 電腦座位用的 NPC 造型池（和平島幾乎沒 NPC，借各島）
_NPC_POOL = None


def mj_npc_pool():
    global _NPC_POOL
    if _NPC_POOL is not None:
        return _NPC_POOL
    pool = []
    try:
        with open(NPCS_PATH, encoding="utf-8") as f:
            data = json.load(f)
        for terr, npcs in (data.get("terrains") or {}).items():
            for n in npcs:
                if n.get("guide"):
                    continue
                pool.append({"name": n["name"], "look": n.get("look"), "terr": terr})
    except Exception:
        pool = []
    if not pool:
        pool = [
            {"name": "阿福", "look": {"race": "human2", "skin": "light"}},
            {"name": "小跳", "look": {"race": "dwarf2", "skin": "light"}},
            {"name": "海風", "look": {"race": "human2", "skin": "tan"}},
            {"name": "夜貓", "look": {"race": "cat2", "skin": "light"}},
            {"name": "鐵匠", "look": {"race": "giant2", "skin": "tan"}},
            {"name": "採菇人", "look": {"race": "dwarf2", "skin": "light"}},
        ]
    _NPC_POOL = pool
    return pool


def mj_pick_bots(n, used_names=None):
    used = set(used_names or [])
    pool = [p for p in mj_npc_pool() if p["name"] not in used]
    random.shuffle(pool)
    out = []
    for i in range(n):
        if i < len(pool):
            p = pool[i]
            out.append({"name": f"電腦・{p['name']}", "look": p.get("look"), "bot": True, "chips": MJ_BOT_CHIPS})
        else:
            out.append({"name": f"電腦・{WINDS[i % 4]}{i + 1}", "look": None, "bot": True, "chips": MJ_BOT_CHIPS})
    return out


def mj_ensure_opts(t):
    g = t.get("g")
    if not isinstance(g, dict):
        g = {}
        t["g"] = g
    g.setdefault("mode", MJ_DEFAULT_MODE)
    g.setdefault("magic", False)
    g.setdefault("brawl", False)
    g.setdefault("bots", 0)  # 激鬥模式桌長自訂加入電腦數（0～7；總人數介於 4～8）
    g.setdefault("base", MJ_DEFAULT_BASE)
    g.setdefault("unit", MJ_DEFAULT_UNIT)
    g.setdefault("host", 0)  # 桌長座位（入座順序第一位真人）
    g.setdefault("vote", None)
    g.setdefault("match", None)  # MahjongMatch.to_state()
    return g


def mj_match(t):
    g = mj_ensure_opts(t)
    st = g.get("match")
    if not st:
        return None
    return MahjongMatch.from_state(st)


def mj_save(t, m: MahjongMatch):
    g = mj_ensure_opts(t)
    g["match"] = m.to_state()
    g["mode"], g["magic"], g["brawl"], g["base"], g["unit"] = m.mode, bool(m.magic), bool(m.brawl), m.base, m.unit


def mj_host_idx(t):
    """第一位非 bot 座位＝桌長；若全是 bot 回 -1。"""
    for i, s in enumerate(t["seats"]):
        if not s.get("bot"):
            return i
    return -1


def mj_attach_look(t, cid, room=None, look=None):
    """把玩家島上造型寫進座位（開局／畫面用）。優先用訊息帶的 look，否則從連線 state.look 取。"""
    role, i = _find(t, cid)
    if role != "seat":
        return
    L = look if isinstance(look, dict) else None
    if L is None and room is not None:
        clients = getattr(room, "clients", None)
        if isinstance(clients, dict):
            c = clients.get(cid) or {}
            st = c.get("state") if isinstance(c, dict) else None
            if isinstance(st, dict) and isinstance(st.get("look"), dict):
                L = st["look"]
    if L is not None:
        t["seats"][i]["look"] = L


def mj_set_opts(t, cid, msg):
    """桌長設 13/16、魔幻模式、激鬥模式、加入電腦數、底、一台。"""
    role, i = _find(t, cid)
    if role != "seat" or t["phase"] != "lobby":
        return False
    if i != mj_host_idx(t) and i != 0:
        return False
    g = mj_ensure_opts(t)
    mode = msg.get("mode")
    if mode in MJ_HOST_MODES:
        g["mode"] = mode
    if "magic" in msg:
        g["magic"] = bool(msg.get("magic"))
    if "brawl" in msg:
        g["brawl"] = bool(msg.get("brawl"))
    if "bots" in msg:
        try:
            b = int(msg.get("bots"))
            g["bots"] = max(0, min(7, b))
        except (TypeError, ValueError):
            pass
    if isinstance(msg.get("base"), int) and 1 <= msg["base"] <= 100000:
        g["base"] = msg["base"]
    if isinstance(msg.get("unit"), int) and 1 <= msg["unit"] <= 100000:
        g["unit"] = msg["unit"]
    return True


def mj_start(t, room=None, log_fn=None):
    """桌長開局：標準補滿 4 人；激鬥模式 4～8 人（超過 4 位真人自動啟用，桌長可加電腦）。"""
    if t["phase"] != "lobby" or not t["seats"]:
        return False, "目前無法開局"
    host = mj_host_idx(t)
    if host < 0:
        return False, "桌內沒有真人玩家"
    for s in t["seats"]:
        if not s.get("bot") and int(s.get("chips") or 0) <= 0:
            return False, f"{s.get('name') or '玩家'} 籌碼不足，無法開局"
    g = mj_ensure_opts(t)
    human_cnt = sum(1 for s in t["seats"] if not s.get("bot"))
    is_brawl = bool(g.get("brawl")) or human_cnt > 4
    g["brawl"] = is_brawl
    if is_brawl:
        extra_bots = max(0, min(7, int(g.get("bots") or 0)))
        target = min(8, max(4, human_cnt + extra_bots))
    else:
        target = 4

    need = target - len(t["seats"])
    if need > 0:
        bots = mj_pick_bots(need, [s["name"] for s in t["seats"]])
        for b in bots:
            t["seats"].append({
                "cid": None, "name": b["name"], "uid": None, "rk": None,
                "ready": True, "hand": [], "out": False, "bot": True,
                "look": b.get("look"), "chips": MJ_BOT_CHIPS,
            })
            if log_fn:
                log_fn(t, f"{b['name']} 入座（電腦）")
    while len(t["seats"]) > target:
        t["seats"].pop()

    players = []
    for s in t["seats"]:
        chips = int(s.get("chips") or 0)
        if s.get("bot"):
            chips = MJ_BOT_CHIPS
            s["chips"] = chips
        players.append({
            "name": s["name"], "bot": bool(s.get("bot")), "look": s.get("look"),
            "cid": s.get("cid"), "uid": s.get("uid"), "chips": max(0, chips),
        })

    m = MahjongMatch.new_match(
        g["mode"], g["base"], g["unit"], players,
        magic=bool(g.get("magic")), brawl=is_brawl,
    )
    m.start_hand()
    t["phase"] = "playing"
    t["result"] = None
    t["turn"] = m.turn
    g["host"] = host
    g["vote"] = None
    g["chats"] = {}
    g["mj_credits"] = []
    mj_save(t, m)
    mode_name = ("16張台麻" if m.mode == "tw16" else "13張日麻") + ("・激鬥模式" if m.brawl else "") + ("・魔幻模式" if m.magic else "")
    if log_fn:
        log_fn(t, f"開局！{mode_name}（{len(m.seats)} 人）、底 {m.base}、一台 {m.unit}")
    if room and hasattr(room, "log"):
        room.log("game", "start", {"table": t["id"], "game": "mahjong", "mode": m.mode, "magic": m.magic, "brawl": m.brawl, "base": m.base, "unit": m.unit,
                                   "players": [s["name"] for s in t["seats"]]})
    return True, None


def mj_sync_seats_from_match(t, m: MahjongMatch):
    """把手牌張數／籌碼從 match 同步回 table seats（相容 tbl_view）。"""
    for i, s in enumerate(t["seats"]):
        if i >= len(m.seats):
            break
        ms = m.seats[i]
        s["hand"] = list(ms["hand"]) if not ms.get("bot") else []
        s["_mj_hand"] = list(ms["hand"])
        s["chips"] = ms["chips"]
        s["bot"] = bool(ms.get("bot"))
        s["name"] = ms["name"]
        if ms.get("look") is not None:
            s["look"] = ms["look"]
        s["out"] = False
    t["turn"] = m.turn


def mj_after(t, m, room=None, log_fn=None):
    mj_save(t, m)
    mj_sync_seats_from_match(t, m)
    if m.phase in ("settle", "over") and m.hand_result and not m.hand_result.get("_settled"):
        mj_on_hand_end(t, m, room=room, log_fn=log_fn)


def mj_on_hand_end(t, m, room=None, log_fn=None):
    """一局結束：寫 log、將登入者籌碼變動放進 mj_credits（由伺服器原子結算）、破產結束或停留 settle 展示。"""
    g = mj_ensure_opts(t)
    hr = m.hand_result or {}
    hr["_settled"] = True
    pay = hr.get("pay") or {}
    credits = g.setdefault("mj_credits", [])
    for i, s in enumerate(t["seats"]):
        if i < len(m.seats):
            s["chips"] = m.seats[i]["chips"]
            delta = int(pay.get(i, pay.get(str(i), 0)) or 0)
            if not s.get("bot") and delta != 0:
                g.setdefault("gb_pend", []).append({"uid": s.get("uid"), "name": s.get("name"), "delta": delta})   # 賭狗榜：真人這一手的淨額（含訪客）
                if s.get("uid"):
                    credits.append({
                        "seat": i,
                        "uid": s["uid"],
                        "cid": s.get("cid"),
                        "name": s.get("name"),
                        "delta": delta,
                    })
    n_s = len(m.seats)
    if room and hasattr(room, "log"):
        room.log("mahjong", "settle", {
            "table": t["id"], "mode": m.mode, "brawl": bool(m.brawl),
            "result": {k: hr.get(k) for k in ("type", "winner", "winners", "multi_ron", "loser", "tsumo", "tai", "han", "fu", "fans", "yaku", "pay", "match_over", "tenpai", "eliminated_names") if k in hr or hr.get(k) is not None},
            "chips": {i: m.seats[i]["chips"] for i in range(n_s)},
        })
    if log_fn:
        if hr.get("type") == "draw":
            log_fn(t, "流局")
        elif hr.get("multi_ron") and hr.get("winners"):
            wnames = "、".join(w.get("name") or "玩家" for w in hr["winners"])
            l = hr.get("loser")
            lname = m.seats[l]["name"] if isinstance(l, int) and 0 <= l < n_s else ""
            log_fn(t, f"🔥 一砲{len(hr['winners'])}響！{wnames} 同時榮和 {lname}！")
        else:
            w = hr.get("winner")
            wname = m.seats[w]["name"] if isinstance(w, int) and 0 <= w < n_s else "玩家"
            if hr.get("tsumo"):
                log_fn(t, f"{wname} 自摸！（{hr.get('tai', 0)} 台）")
            else:
                l = hr.get("loser")
                lname = m.seats[l]["name"] if isinstance(l, int) and 0 <= l < n_s else ""
                log_fn(t, f"{wname} 榮和 {lname}！（{hr.get('tai', 0)} 台）")
        if m.brawl and hr.get("eliminated_names"):
            log_fn(t, f"💀 {'、'.join(hr['eliminated_names'])} 籌碼歸零，下局起自動轉為觀戰！")

    any_bust = any(m.seats[i]["chips"] <= 0 for i in range(n_s))
    should_end = (m.match_over or m.phase == "over") if m.brawl else (m.match_over or m.phase == "over" or any_bust)
    if should_end:
        mj_end_match(t, m, reason="bankrupt" if any_bust else "over", room=room, log_fn=log_fn)
        return

    # 停在 settle 展示結算（等待所有真人按「下一局」或倒數結束後由 mj_tick 開下一局）
    mj_save(t, m)
    mj_sync_seats_from_match(t, m)


def _mj_start_next_hand(t, m: MahjongMatch, log_fn=None):
    """進入下一局；激鬥模式先將破產玩家移出座位（真人轉為觀戰，不補人）。"""
    if m.brawl:
        removed = m.prune_eliminated()
        if removed:
            kept_t = []
            specs = t.setdefault("specs", [])
            for ts in t["seats"]:
                if int(ts.get("chips") or 0) <= 0:
                    cid = ts.get("cid")
                    if not ts.get("bot") and cid is not None and not any(isinstance(sp, dict) and sp.get("cid") == cid for sp in specs):
                        specs.append({"cid": cid, "name": ts.get("name") or "玩家", "uid": ts.get("uid")})
                        if log_fn:
                            log_fn(t, f"👀 {ts.get('name') or '玩家'} 已轉為觀戰")
                else:
                    kept_t.append(ts)
            t["seats"] = kept_t
            g = mj_ensure_opts(t)
            g["host"] = mj_host_idx(t)
            g["chats"] = {}
    m.start_hand()
    if log_fn:
        log_fn(t, "下一局開始")


def mj_end_match(t, m, reason="over", room=None, log_fn=None):
    """整場結束：清掉 bot 座位、回大廳。"""
    n_s = len(m.seats)
    chips = [{"name": m.seats[i]["name"], "chips": m.seats[i]["chips"], "bot": m.seats[i]["bot"]} for i in range(n_s)]
    if m.brawl and reason == "bankrupt":
        survivors = [s for s in m.seats if int(s.get("chips") or 0) > 0]
        if len(survivors) == 1:
            end_txt = f"🏆 激鬥決戰結束！{survivors[0]['name']} 稱霸全場！"
        else:
            end_txt = "激鬥模式對局結束"
    else:
        end_txt = "有人籌碼歸零，對局結束" if reason == "bankrupt" else ("投票提前結束" if reason == "vote" else "對局結束")
    t["result"] = {
        "text": end_txt,
        "reason": reason,
        "players": chips,
        "mj": m.hand_result,
    }
    humans = [s for s in t["seats"] if not s.get("bot")]
    for s in humans:
        s["ready"] = False
        s["hand"] = []
        s["out"] = False
    t["seats"] = humans
    t["phase"] = "lobby"
    t["turn"] = -1
    g = mj_ensure_opts(t)
    g["match"] = None
    g["vote"] = None
    g["host"] = mj_host_idx(t) if humans else 0
    if log_fn:
        log_fn(t, t["result"]["text"])
    if room and hasattr(room, "log"):
        room.log("game", "settle", {"table": t["id"], "game": "mahjong", "reason": reason, "players": chips})


def mj_leave_replace(t, seat_i, room=None, log_fn=None):
    """中途離開：該位改電腦；若是桌長則下一位真人接手；沒有真人則關桌。"""
    m = mj_match(t)
    if not m or t["phase"] != "playing":
        return "pop"
    s = t["seats"][seat_i]
    was_host = seat_i == mj_ensure_opts(t).get("host", 0) or seat_i == mj_host_idx(t)
    bots = mj_pick_bots(1, [x["name"] for x in t["seats"]])
    profile = bots[0]
    profile["cid"] = None
    m.replace_with_bot(seat_i, profile)
    s["bot"] = True
    s["cid"] = None
    s["uid"] = None
    s["rk"] = None
    s["name"] = profile["name"]
    s["look"] = profile.get("look")
    if log_fn:
        log_fn(t, f"{s['name']} 接手（原玩家離開）")
    if room and hasattr(room, "log"):
        room.log("mahjong", "bot_replace", {"table": t["id"], "seat": seat_i, "name": s["name"]})

    humans = [i for i, x in enumerate(m.seats) if not x.get("bot")]
    if not humans:
        mj_end_match(t, m, reason="no_human", room=room, log_fn=log_fn)
        t["seats"] = []
        return "close"
    if was_host:
        new_host = humans[0]
        mj_ensure_opts(t)["host"] = new_host
        if log_fn:
            log_fn(t, f"{t['seats'][new_host]['name']} 成為桌長")
    mj_save(t, m)
    mj_sync_seats_from_match(t, m)
    return "bot"


def mj_vote_start(t, cid, room=None, log_fn=None):
    m = mj_match(t)
    if not m or t["phase"] != "playing":
        return False
    host = mj_ensure_opts(t).get("host", mj_host_idx(t))
    role, i = _find(t, cid)
    if role != "seat" or i != host:
        return False
    humans = [k for k, s in enumerate(m.seats) if not s.get("bot")]
    vote = {"by": i, "yes": [i], "no": [], "need": humans, "deadline": int(time.time() * 1000) + 30000}
    m.vote = vote
    mj_ensure_opts(t)["vote"] = vote
    # 只有一人（對電腦）：自動通過
    if len(humans) <= 1:
        mj_end_match(t, m, reason="vote", room=room, log_fn=log_fn)
        return True
    mj_save(t, m)
    if log_fn:
        log_fn(t, f"{m.seats[i]['name']} 發起提前結束投票")
    return True


def mj_vote(t, cid, yes, room=None, log_fn=None):
    m = mj_match(t)
    if not m or not m.vote:
        return False
    role, i = _find(t, cid)
    if role != "seat" or m.seats[i].get("bot"):
        return False
    vote = m.vote
    if i in vote.get("yes", []) or i in vote.get("no", []):
        return False
    (vote.setdefault("yes", []) if yes else vote.setdefault("no", [])).append(i)
    humans = [k for k, s in enumerate(m.seats) if not s.get("bot")]
    if majority_yes(len(vote["yes"]), len(humans)):
        if room and hasattr(room, "log"):
            room.log("mahjong", "vote", {"table": t["id"], "yes": vote["yes"], "result": "end"})
        mj_end_match(t, m, reason="vote", room=room, log_fn=log_fn)
        return True
    if len(vote["yes"]) + len(vote["no"]) >= len(humans):
        m.vote = None
        mj_ensure_opts(t)["vote"] = None
        if log_fn:
            log_fn(t, "提前結束投票未通過")
    mj_save(t, m)
    return True


def mj_act(t, cid, a, msg, now_ms, room=None, log_fn=None):
    """處理麻將相關 tbl 動作。回傳 (changed, err)。"""
    mj_ensure_opts(t)

    if a == "mjopt":
        return mj_set_opts(t, cid, msg), None
    if a == "mjstart":
        role, i = _find(t, cid)
        if role != "seat" or t["phase"] != "lobby":
            return False, None
        if i != mj_host_idx(t):
            return False, "只有桌長可以開局"
        ok, err = mj_start(t, room=room, log_fn=log_fn)
        return ok, err

    m = mj_match(t)
    if a == "mjvote":
        return mj_vote_start(t, cid, room=room, log_fn=log_fn), None
    if a == "mjyes":
        return mj_vote(t, cid, True, room=room, log_fn=log_fn), None
    if a == "mjno":
        return mj_vote(t, cid, False, room=room, log_fn=log_fn), None

    if not m or t["phase"] != "playing":
        return False, None

    role, i = _find(t, cid)
    if role != "seat":
        return False, None
    if m.seats[i].get("bot"):
        return False, None

    # 先跑 bot／逾時
    ticked = mj_tick(t, now_ms, room=room, log_fn=log_fn)
    m = mj_match(t)
    if not m or t["phase"] != "playing":
        return True, None

    if a == "mjnext":
        if m.phase != "settle" or m.match_over:
            return ticked, None
        if i not in m.settle_ready:
            m.settle_ready.append(i)
        humans = [k for k, s in enumerate(m.seats) if not s.get("bot")]
        if all(h in m.settle_ready for h in humans):
            _mj_start_next_hand(t, m, log_fn=log_fn)
        mj_save(t, m)
        mj_sync_seats_from_match(t, m)
        mj_tick(t, now_ms, room=room, log_fn=log_fn)
        return True, None

    if a == "mjdisc":
        tile = msg.get("tile")
        riichi = bool(msg.get("riichi"))
        listen = bool(msg.get("listen"))
        if m.phase != "discard" or m.turn != i:
            return ticked, "還沒輪到你打牌"
        r = m.discard(i, tile, riichi=riichi, listen=listen)
        if not r.get("ok"):
            return ticked, r.get("error") or "無法打牌"
        if not r.get("claims_open"):
            if m.phase == "draw":
                m.draw(m.turn)
        mj_after(t, m, room=room, log_fn=log_fn)
        mj_tick(t, now_ms, room=room, log_fn=log_fn)
        return True, None

    if a == "mjclaim":
        action = msg.get("act") or msg.get("action")
        tiles = msg.get("tiles")
        if action not in ("hu", "pong", "kong", "chow", "pass"):
            return ticked, None
        r = m.claim(i, action, tiles)
        if not r.get("ok"):
            return ticked, r.get("error")
        if r.get("result") in ("pass", "chow", "pong", "kong", "hu"):
            if m.phase == "draw":
                m.draw(m.turn)
        mj_after(t, m, room=room, log_fn=log_fn)
        mj_tick(t, now_ms, room=room, log_fn=log_fn)
        return True, None

    if a == "mjhu":
        if m.phase != "discard" or m.turn != i:
            return ticked, "無法自摸"
        r = m.tsumo_hu(i)
        if not r.get("ok"):
            return ticked, r.get("error") or "無法自摸"
        mj_after(t, m, room=room, log_fn=log_fn)
        mj_tick(t, now_ms, room=room, log_fn=log_fn)
        return True, None

    if a == "mjkong":
        tile = msg.get("tile")
        kind = msg.get("kind") or "ankong"
        if m.phase != "discard" or m.turn != i:
            return ticked, None
        r = m.ankong(i, tile) if kind == "ankong" else m.kakang(i, tile)
        if not r.get("ok"):
            return ticked, r.get("error")
        mj_after(t, m, room=room, log_fn=log_fn)
        mj_tick(t, now_ms, room=room, log_fn=log_fn)
        return True, None

    if a == "mjcard":
        if m.phase != "discard" or m.turn != i:
            return ticked, "只能在自己出牌回合發動效果卡"
        r = m.use_magic_card(i, tile=msg.get("tile"))
        if not r.get("ok"):
            return ticked, r.get("error") or "無法發動效果卡"
        if log_fn:
            card = r.get("card") or {}
            log_fn(t, f"✨ {m.seats[i]['name']} 發動「{card.get('name') or '魔幻卡'}」")
        mj_after(t, m, room=room, log_fn=log_fn)
        mj_tick(t, now_ms, room=room, log_fn=log_fn)
        return True, None

    if a == "timeout":
        r = m.timeout(now_ms) or m.tick_bot(now_ms)
        if not r:
            return ticked, None
        if r.get("action") == "magic" and log_fn:
            card = (r.get("result") or {}).get("card") or {}
            bidx = r.get("bot", 0)
            log_fn(t, f"✨ {m.seats[bidx]['name']} 發動「{card.get('name') or '魔幻卡'}」")
        if m.phase == "draw":
            m.draw(m.turn)
        mj_after(t, m, room=room, log_fn=log_fn)
        mj_tick(t, now_ms, room=room, log_fn=log_fn)
        return True, None

    if a == "mjchat":
        try:
            idx = int(msg.get("idx"))
        except (TypeError, ValueError):
            return ticked, None
        if idx < 0 or idx >= MJ_CHAT_COUNT:
            return ticked, None
        g = mj_ensure_opts(t)
        prev = (g.get("chats") or {}).get(str(i))
        if prev and now_ms - (prev.get("at") or 0) < MJ_CHAT_CD_MS:
            return ticked, "講太快啦，稍等一下"
        _mj_push_chat(t, i, idx, now_ms)
        _mj_maybe_bot_reply(t, m, i, idx, now_ms)
        return True, None

    return ticked, None


MJ_CHAT_COUNT = 24
MJ_CHAT_CD_MS = 2000
MJ_CHAT_TTL_MS = 4500
MJ_BOT_CHAT_CD_MS = 9000


def _mj_push_chat(t, seat_idx, idx, now_ms):
    g = mj_ensure_opts(t)
    chats = g.setdefault("chats", {})
    seq = int(g.get("chat_seq") or 0) + 1
    g["chat_seq"] = seq
    chats[str(seat_idx)] = {"idx": idx, "seq": seq, "at": now_ms}
    return seq


def _mj_maybe_bot_reply(t, m, player_seat, player_idx, now_ms):
    g = mj_ensure_opts(t)
    if now_ms - int(g.get("last_bot_chat_at") or 0) < MJ_BOT_CHAT_CD_MS:
        return
    bots = [k for k, s in enumerate(m.seats) if k != player_seat and s.get("bot")]
    if not bots or random.random() >= 0.42:
        return
    b_seat = random.choice(bots)
    if player_idx <= 4:
        pool = [1, 15, 16, 19, 20, 23]
    elif player_idx <= 9:
        pool = [6, 13, 14, 15, 18, 20]
    elif player_idx <= 14:
        pool = [14, 15, 18, 20, 21, 23]
    elif player_idx <= 19:
        pool = [5, 6, 10, 12, 22, 23]
    else:
        pool = [11, 12, 20, 21, 22, 23]
    g["last_bot_chat_at"] = now_ms
    _mj_push_chat(t, b_seat, random.choice(pool), now_ms)


def _mj_maybe_bot_action_chat(t, m, r, now_ms):
    g = mj_ensure_opts(t)
    if m.phase in ("settle", "over") and isinstance(m.hand_result, dict) and m.hand_result.get("winner") is not None:
        w = m.hand_result["winner"]
        if isinstance(w, int) and 0 <= w < len(m.seats) and m.seats[w].get("bot") and random.random() < 0.65:
            g["last_bot_chat_at"] = now_ms
            _mj_push_chat(t, w, random.choice([10, 11, 12, 22, 23]), now_ms)
        return
    bidx = r.get("bot") if isinstance(r, dict) else None
    if not isinstance(bidx, int) or bidx < 0 or bidx >= len(m.seats) or not m.seats[bidx].get("bot"):
        return
    if now_ms - int(g.get("last_bot_chat_at") or 0) < MJ_BOT_CHAT_CD_MS:
        return
    if random.random() >= 0.14:
        return
    pool = [10, 11, 13, 14] if r.get("action") == "magic" else [0, 1, 5, 6, 8, 9, 13, 16, 17, 20, 21, 22]
    g["last_bot_chat_at"] = now_ms
    _mj_push_chat(t, bidx, random.choice(pool), now_ms)


def mj_tick(t, now_ms, room=None, log_fn=None):
    """推進 bot、宣告逾時、結算展示倒數與投票逾時。"""
    m = mj_match(t)
    if not m or t["phase"] != "playing":
        return False
    prev_bot = dict(m._bot_act_at)
    changed = False

    # 投票逾時自動取消
    if m.vote and m.vote.get("deadline") and now_ms >= m.vote["deadline"]:
        m.vote = None
        mj_ensure_opts(t)["vote"] = None
        if log_fn:
            log_fn(t, "提前結束投票逾時取消")
        changed = True

    # 結算展示倒數結束 → 自動開下一局
    if m.phase == "settle" and not m.match_over and m.settle_deadline and now_ms >= m.settle_deadline:
        _mj_start_next_hand(t, m, log_fn=log_fn)
        changed = True

    for _ in range(12):
        r = m.tick_bot(now_ms)
        if not r:
            break
        changed = True
        if r.get("action") == "magic" and log_fn:
            card = (r.get("result") or {}).get("card") or {}
            bidx = r.get("bot", 0)
            log_fn(t, f"✨ {m.seats[bidx]['name']} 發動「{card.get('name') or '魔幻卡'}」")
        if m.phase == "draw":
            m.draw(m.turn)
        _mj_maybe_bot_action_chat(t, m, r, now_ms)
        if m.phase in ("settle", "over"):
            break
    if changed:
        mj_after(t, m, room=room, log_fn=log_fn)
        return True
    if dict(m._bot_act_at) != prev_bot:
        mj_save(t, m)
    return False


def mj_view(t, cid, v):
    """附加 v['mj'] 公開畫面。"""
    g = mj_ensure_opts(t)
    role, i = _find(t, cid)
    host_idx = mj_host_idx(t) if t["phase"] == "lobby" else g.get("host", 0)
    now_ms = int(time.time() * 1000)
    active_chats = {}
    for k, c in (g.get("chats") or {}).items():
        if isinstance(c, dict) and now_ms - int(c.get("at") or 0) < MJ_CHAT_TTL_MS:
            active_chats[str(k)] = {"idx": c.get("idx"), "seq": c.get("seq"), "at": c.get("at")}
    human_cnt = sum(1 for s in t["seats"] if not s.get("bot"))
    v["mj"] = {
        "mode": g.get("mode"),
        "magic": bool(g.get("magic")),
        "brawl": bool(g.get("brawl")) or human_cnt > 4,
        "bots": int(g.get("bots") or 0),
        "base": g.get("base"),
        "unit": g.get("unit"),
        "host": host_idx if host_idx >= 0 else 0,
        "names": TILE_NAMES,
        "winds": WINDS,
        "doc": JP_HOST_SCORING_DOC if g.get("mode") == "jp13" else None,
        "scoringDoc": JP_HOST_SCORING_DOC,
        "chats": active_chats,
        "sn": now_ms,
    }
    m = mj_match(t)
    if not m:
        for k, s in enumerate(t["seats"]):
            v["seats"][k]["bot"] = bool(s.get("bot"))
            v["seats"][k]["chips"] = s.get("chips")
            v["seats"][k]["look"] = s.get("look")
        v["canStart"] = role == "seat" and i == mj_host_idx(t) and len(t["seats"]) >= 1
        return
    viewer = i if role == "seat" else -1
    pv = m.public_view(viewer if viewer >= 0 else 0)
    if viewer < 0:
        for s in pv["seats"]:
            s.pop("hand", None)
            s.pop("drawn", None)
            s.pop("furiten", None)
            s.pop("magic_card", None)
            s.pop("magic_peek", None)
            s.pop("magic_reveal", None)
            s.pop("magic_radar", None)
            s.pop("magic_safe_tiles", None)
            s.pop("magic_note", None)
        pv["can_tsumo"] = False
        pv["can_ankong"] = []
        pv["can_kakang"] = []
        pv["riichi_discards"] = []
        pv["listen_discards"] = []
        pv["discard_waits"] = {}
        pv["discard_wait_no_yaku"] = {}
        pv["waits"] = []
        pv["wait_no_yaku"] = []
    v["mj"].update(pv)
    v["mj"]["host"] = g.get("host", 0)
    for k, s in enumerate(t["seats"]):
        if k < len(v["seats"]):
            v["seats"][k]["bot"] = bool(m.seats[k].get("bot"))
            v["seats"][k]["chips"] = m.seats[k]["chips"]
            v["seats"][k]["look"] = m.seats[k].get("look")
            v["seats"][k]["n"] = len(m.seats[k]["hand"])
            v["seats"][k]["riichi"] = m.seats[k].get("riichi")
            v["seats"][k]["listen"] = m.seats[k].get("listen")
    if role == "seat" and viewer >= 0:
        v["hand"] = list(m.seats[viewer]["hand"])
    v["turn"] = m.turn
    v["phase"] = "playing" if t["phase"] == "playing" else t["phase"]
    bot_turn = m.phase == "discard" and bool(m.seats[m.turn].get("bot"))
    v["mj"]["poll"] = m.phase in ("claim", "draw", "settle") or bot_turn or bool(m.vote)


def _find(t, cid):
    for i, s in enumerate(t["seats"]):
        if s.get("cid") == cid:
            return "seat", i
    for i, s in enumerate(t["specs"]):
        if s.get("cid") == cid:
            return "spec", i
    return None, -1


MJ_MSGS = {"mjopt", "mjstart", "mjdisc", "mjclaim", "mjhu", "mjkong", "mjcard", "mjchat", "mjvote", "mjyes", "mjno", "mjnext"}
