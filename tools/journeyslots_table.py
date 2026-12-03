# 西遊取經・火焰山（t92／journeyslots）— 與 worker/src/journeyslots.js 同一套
# 供 tools/dev_server.py 與 tools/journeyslots_sim.py 使用。

from __future__ import annotations
import random

JY_BETS = [20, 100, 200, 1000, 2000, 10000]
JY_BUY_MULT = 100
JY_MAX_MULT = 51000
JY_FS_INIT = 15
JY_FS_RETRIG = 5
JY_FS_CAP = 50
JY_QUIZ_NEED = 10
JY_DISCIPLES = ["sandy", "bajie", "wukong", "tangseng"]
JY_STATIONS = ["長安", "五行山", "高老莊", "火焰山", "西天"]
JY_MSGS = {"jyspin", "jybuy", "jyquiz", "jyskip", "jydemo"}
JY_TEST_CHIPS = 5_000_000

JY_W_BASE = [
    ("spider", 17.2), ("rat", 15.8), ("fish", 14.2), ("scorpion", 12.8), ("bull", 11.2),
    ("sandy", 9.0), ("bajie", 7.6), ("wukong", 6.2), ("tangseng", 4.8), ("sutra", 2.22), ("fire", 0.95),
]
JY_W_FS = [
    ("spider", 17.2), ("rat", 15.8), ("fish", 14.4), ("scorpion", 12.8), ("bull", 11.4),
    ("sandy", 8.4), ("bajie", 7.0), ("wukong", 5.5), ("tangseng", 4.1), ("sutra", 1.38), ("fire", 1.70),
]
JY_W_FLAME = [
    ("spider", 16.8), ("rat", 15.4), ("fish", 14.0), ("scorpion", 12.5), ("bull", 11.1),
    ("sandy", 8.2), ("bajie", 6.8), ("wukong", 5.3), ("tangseng", 3.9), ("sutra", 1.32), ("fire", 2.15),
]
JY_W_HOT = [
    ("spider", 16.4), ("rat", 15.0), ("fish", 13.6), ("scorpion", 12.2), ("bull", 10.8),
    ("sandy", 9.2), ("bajie", 7.9), ("wukong", 6.6), ("tangseng", 5.2), ("sutra", 2.55), ("fire", 1.85),
]
JY_PAY = {
    "spider": (0.18, 0.55, 1.60),
    "rat": (0.25, 0.72, 2.30),
    "fish": (0.35, 0.95, 3.40),
    "scorpion": (0.50, 1.25, 5.00),
    "bull": (0.70, 1.65, 7.00),
    "sandy": (1.10, 2.50, 10.50),
    "bajie": (1.60, 4.20, 15.00),
    "wukong": (2.40, 7.20, 24.00),
    "tangseng": (5.00, 15.0, 45.00),
}
JY_SCATTER_PAY = {4: 3.0, 5: 5.0, 6: 100.0}
JY_FIRE_VALS = [
    (2, 28.0), (3, 20.0), (4, 14.0), (5, 11.0), (6, 7.5), (8, 5.5), (10, 4.2), (12, 2.8),
    (15, 2.1), (20, 1.5), (25, 1.1), (50, 0.75), (100, 0.40), (250, 0.18), (500, 0.10),
]
JY_QUIZ = [
    {"q": "誰向鐵扇公主借芭蕉扇？", "opts": ["孫悟空", "豬八戒", "沙僧"], "a": 0},
    {"q": "唐僧俗家姓什麼？", "opts": ["陳", "江", "唐"], "a": 0},
    {"q": "孫悟空的兵器是？", "opts": ["九齒釘耙", "如意金箍棒", "降妖寶杖"], "a": 1},
    {"q": "豬八戒的兵器是？", "opts": ["金箍棒", "九齒釘耙", "月牙鏟"], "a": 1},
    {"q": "沙僧原先在天庭是？", "opts": ["捲簾大將", "天蓬元帥", "齊天大聖"], "a": 0},
    {"q": "五行山下壓的是誰？", "opts": ["紅孩兒", "孫悟空", "牛魔王"], "a": 1},
    {"q": "火焰山的火來自？", "opts": ["太上老君爐磚", "龍王怒火", "雷公電母"], "a": 0},
    {"q": "白龍馬前身是？", "opts": ["東海龍王三太子", "西海龍王", "井龍王"], "a": 0},
    {"q": "取經一共多少難？", "opts": ["三十六難", "七十二難", "八十一難"], "a": 2},
    {"q": "誰會七十二變？", "opts": ["豬八戒", "孫悟空", "沙僧"], "a": 1},
    {"q": "鐵扇公主的丈夫是？", "opts": ["牛魔王", "黃袍怪", "金角大王"], "a": 0},
    {"q": "紅孩兒的父親是？", "opts": ["獅駝王", "牛魔王", "青牛精"], "a": 1},
    {"q": "高老莊招親的妖怪是？", "opts": ["豬八戒", "黃袍怪", "白骨精"], "a": 0},
    {"q": "三打白骨精打的是誰？", "opts": ["白骨精", "蜘蛛精", "鼠精"], "a": 0},
    {"q": "誰被封為鬥戰勝佛？", "opts": ["唐僧", "孫悟空", "沙僧"], "a": 1},
    {"q": "誰被封為淨壇使者？", "opts": ["豬八戒", "沙僧", "白龍馬"], "a": 0},
    {"q": "緊箍咒是誰給唐僧的？", "opts": ["觀音菩薩", "如來佛", "太上老君"], "a": 0},
    {"q": "盤絲洞的妖怪是？", "opts": ["蜘蛛精", "蝎子精", "蜈蚣精"], "a": 0},
    {"q": "車遲國鬥法對手是？", "opts": ["虎力等三妖道", "黃風怪", "金角銀角"], "a": 0},
    {"q": "真假美猴王裡假的是？", "opts": ["六耳獼猴", "通臂猿猴", "赤尻馬猴"], "a": 0},
]

def _sum(t):
    return sum(w for _, w in t)

JY_W_BASE_SUM = _sum(JY_W_BASE)
JY_W_FS_SUM = _sum(JY_W_FS)
JY_W_FLAME_SUM = _sum(JY_W_FLAME)
JY_W_HOT_SUM = _sum(JY_W_HOT)
JY_FIRE_SUM = _sum(JY_FIRE_VALS)


def jy_pick(table, total, rng=None):
    r = rng.random() if rng else random.random()
    x = r * total
    for k, w in table:
        x -= w
        if x <= 0:
            return k
    return table[-1][0]


def jy_pay_mult(sym, cnt):
    row = JY_PAY.get(sym)
    if not row:
        return 0
    return row[2] if cnt >= 12 else row[1] if cnt >= 10 else row[0]


def jy_apply_expand(cols, orbs, destiny):
    for c in range(6):
        if not any(cols[c][r] == "sutra" for r in range(5)):
            continue
        for r in range(5):
            if cols[c][r] == "fire":
                continue
            cols[c][r] = destiny
            orbs[c][r] = 0


def jy_run_tumble(table, total, bet, force_scatters=0, destiny=None, expand=False, rng=None):
    rng = rng or random.Random()
    cols, orbs = [], []
    for c in range(6):
        col, ocol = [], []
        for r in range(5):
            s = jy_pick(table, total, rng)
            col.append(s)
            ocol.append(jy_pick(JY_FIRE_VALS, JY_FIRE_SUM, rng) if s == "fire" else 0)
        cols.append(col)
        orbs.append(ocol)
    if force_scatters > 0:
        idx = list(range(6))
        rng.shuffle(idx)
        for k in range(min(6, force_scatters)):
            c = idx[k]
            r = rng.randrange(5)
            cols[c][r] = "sutra"
            orbs[c][r] = 0

    initial_sc_cells = [[c, r] for c in range(6) for r in range(5) if cols[c][r] == "sutra"]
    initial_sc = len(initial_sc_cells)

    steps = []
    tumble_pay = 0
    expand_cols = []
    if expand and destiny:
        before = [any(cols[c][r] == "sutra" for r in range(5)) for c in range(6)]
        cand = [c for c in range(6) if before[c]]
        rng.shuffle(cand)
        expand_cols = cand[:1]
        for c in expand_cols:
            for r in range(5):
                if cols[c][r] == "fire":
                    continue
                cols[c][r] = destiny
                orbs[c][r] = 0
    for _ in range(25):
        counts = {}
        for c in range(6):
            for r in range(5):
                s = cols[c][r]
                if s in JY_PAY:
                    counts[s] = counts.get(s, 0) + 1
        win_syms = [s for s, n in counts.items() if n >= 8]
        if not win_syms:
            break
        wins = []
        step_pay = 0
        for s in win_syms:
            cells = [[c, r] for c in range(6) for r in range(5) if cols[c][r] == s]
            p = round(bet * jy_pay_mult(s, len(cells)))
            step_pay += p
            wins.append({"sym": s, "cnt": len(cells), "pay": p, "cells": cells})
        tumble_pay += step_pay
        steps.append({
            "grid": [col[:] for col in cols],
            "orbs": [ocol[:] for ocol in orbs],
            "wins": wins,
            "stepPay": step_pay,
            "expandCols": expand_cols[:],
            "destiny": destiny,
        })
        wset = set(win_syms)
        for c in range(6):
            ks, ko = [], []
            for r in range(5):
                if cols[c][r] not in wset:
                    ks.append(cols[c][r])
                    ko.append(orbs[c][r])
            need = 5 - len(ks)
            ns, no = [], []
            for _k in range(need):
                s = jy_pick(table, total, rng)
                ns.append(s)
                no.append(jy_pick(JY_FIRE_VALS, JY_FIRE_SUM, rng) if s == "fire" else 0)
            cols[c] = ns + ks
            orbs[c] = no + ko

    fire_cells = []
    fire_sum = 0
    for c in range(6):
        for r in range(5):
            if cols[c][r] == "fire" and orbs[c][r] > 0:
                fire_cells.append([c, r, orbs[c][r]])
                fire_sum += orbs[c][r]
    return {
        "steps": steps,
        "finalGrid": cols,
        "finalOrbs": orbs,
        "tumblePay": tumble_pay,
        "orbSum": fire_sum,
        "orbCells": fire_cells,
        "scCells": initial_sc_cells,
        "initialSc": initial_sc,
        "destiny": destiny,
        "expandCols": expand_cols,
    }


def jy_station_of(progress):
    p = max(0, int(progress or 0))
    return {"idx": p % 5, "name": JY_STATIONS[p % 5]}


def jy_pick_destiny(rng=None):
    r = rng or random
    return JY_DISCIPLES[r.randrange(len(JY_DISCIPLES))]


def jy_pick_quiz(rng=None):
    r = rng or random
    i = r.randrange(len(JY_QUIZ))
    row = JY_QUIZ[i]
    return {"id": i, "q": row["q"], "opts": list(row["opts"]), "a": row["a"]}


def jy_start(t, mary_owners):
    o = mary_owners[random.randrange(len(mary_owners))]
    t["g"] = {
        "owner": o["id"], "seq": 0, "last": None, "credits": [],   # 與 worker jyStart／sethslots 對齊（本機 bj_credit 直接入帳，仍留欄位）
        "fsLeft": 0, "fsTotal": 0, "fsBet": 200, "fsWin": 0, "fsMult": 0,
        "destiny": None, "route": 0, "quiz": None,
    }
    t["result"] = None
    t["phase"] = "playing"
    t["turn"] = 0
    for s in t["seats"]:
        s["ready"] = False
        s["left"] = False
        s["spent"] = 0
        s["paid"] = 0
        s["won"] = 0


def jy_view_patch(g):
    st = jy_station_of(g.get("route") or 0)
    quiz = g.get("quiz")
    return {
        "owner": g.get("owner"),
        "seq": g.get("seq") or 0,
        "last": g.get("last"),
        "bets": JY_BETS,
        "buyMult": JY_BUY_MULT,
        "pay": JY_PAY,
        "stations": JY_STATIONS,
        "fs": {
            "left": g.get("fsLeft") or 0,
            "total": g.get("fsTotal") or 0,
            "bet": g.get("fsBet") or 200,
            "win": g.get("fsWin") or 0,
            "mult": g.get("fsMult") or 0,
            "destiny": g.get("destiny"),
            "route": g.get("route") or 0,
            "station": st["name"],
            "stationIdx": st["idx"],
        },
        "quiz": {"pot": quiz["pot"], "bet": quiz["bet"], "q": quiz["q"], "opts": quiz["opts"]} if quiz else None,
    }


def jy_eval_spin(g, *, is_buy, is_fs, bet, was_releasing, rng=None):
    rng = rng or random.Random()
    st_info = jy_station_of(g.get("route") or 0) if is_fs else {"idx": -1, "name": None}
    if is_fs:
        if st_info["idx"] == 3:
            wtable, wtot = JY_W_FLAME, JY_W_FLAME_SUM
        else:
            wtable, wtot = JY_W_FS, JY_W_FS_SUM
    elif was_releasing and not is_buy:
        wtable, wtot = JY_W_HOT, JY_W_HOT_SUM
    else:
        wtable, wtot = JY_W_BASE, JY_W_BASE_SUM

    destiny = None
    if is_fs:
        destiny = g.get("destiny") or jy_pick_destiny(rng)
        g["destiny"] = destiny

    res = jy_run_tumble(wtable, wtot, bet, force_scatters=4 if is_buy else 0, destiny=destiny, expand=bool(is_fs), rng=rng)
    sc_cnt = res["initialSc"]
    sc_pay = round(bet * JY_SCATTER_PAY.get(min(6, sc_cnt), 0)) if (not is_fs and sc_cnt >= 4) else 0
    fs_before = g.get("fsMult") or 0
    fs_after = fs_before
    eff = 1
    west_bonus = 0
    pay = sc_pay
    if res["tumblePay"] > 0:
        if is_fs:
            if res["orbSum"] > 0:
                fs_after = fs_before + res["orbSum"]
            else:
                fs_after = max(1, fs_before)
            if st_info["idx"] == 4:
                west_bonus = 1
                fs_after += 1
            fs_after = min(80, fs_after)  # 功德倍數上限，避免展開＋累積爆表
            eff = max(1, fs_after)
        else:
            eff = max(1, res["orbSum"])
        pay = int(min(bet * JY_MAX_MULT, res["tumblePay"] * eff + sc_pay))
    return {
        "res": res, "pay": pay, "scCnt": sc_cnt, "scPay": sc_pay,
        "fsMultBefore": fs_before, "fsMultAfter": fs_after, "effMult": eff,
        "westBonus": west_bonus, "station": st_info, "destiny": destiny,
    }


def jy_apply_spin_result(g, evaled, *, is_buy, is_fs, bet, cost):
    res = evaled["res"]
    pay = evaled["pay"]
    sc_cnt = evaled["scCnt"]
    sc_pay = evaled["scPay"]
    fs_before = evaled["fsMultBefore"]
    fs_after = evaled["fsMultAfter"]
    eff = evaled["effMult"]
    west_bonus = evaled["westBonus"]
    station = evaled["station"]
    destiny = evaled["destiny"]

    if is_fs:
        g["fsMult"] = fs_after

    fs_award = 0
    fs_ended = False
    fs_total_win = 0
    if not is_fs:
        if sc_cnt >= 4:
            fs_award = JY_FS_INIT
            g["fsLeft"] = fs_award
            g["fsTotal"] = fs_award
            g["fsBet"] = bet
            g["fsWin"] = sc_pay
            g["fsMult"] = 0
            g["destiny"] = jy_pick_destiny()
            g["route"] = 0
    else:
        g["fsWin"] = (g.get("fsWin") or 0) + pay
        if sc_cnt >= 3 and g["fsTotal"] < JY_FS_CAP:
            add = min(JY_FS_RETRIG, JY_FS_CAP - g["fsTotal"])
            g["fsLeft"] += add
            g["fsTotal"] += add
            fs_award = add
        g["route"] = (g.get("route") or 0) + 1
        if g["fsLeft"] == 0:
            fs_ended = True
            fs_total_win = g["fsWin"]
            g["destiny"] = None

    credit_pay = pay
    quiz = None
    if fs_ended and fs_total_win >= bet * JY_QUIZ_NEED:
        q = jy_pick_quiz()
        g["quiz"] = {"pot": fs_total_win, "bet": bet, "id": q["id"], "q": q["q"], "opts": q["opts"], "a": q["a"], "mode": "risk"}
        quiz = g["quiz"]
    elif (not is_fs) and fs_award == 0 and pay >= bet * JY_QUIZ_NEED:
        q = jy_pick_quiz()
        g["quiz"] = {"pot": pay, "bet": bet, "id": q["id"], "q": q["q"], "opts": q["opts"], "a": q["a"], "mode": "hold"}
        quiz = g["quiz"]
        credit_pay = 0

    last = {
        "bet": bet, "cost": cost, "isBuy": is_buy, "isFs": is_fs,
        "steps": res["steps"], "finalGrid": res["finalGrid"], "finalOrbs": res["finalOrbs"],
        "tumblePay": res["tumblePay"], "orbSum": res["orbSum"], "orbCells": res["orbCells"],
        "effMult": eff, "fsMultBefore": fs_before, "fsMultAfter": fs_after,
        "scCount": sc_cnt, "scCells": res["scCells"], "scPay": sc_pay,
        "pay": pay, "fsAward": fs_award, "fsEnded": fs_ended, "fsTotalWin": fs_total_win,
        "westBonus": west_bonus, "destiny": destiny or g.get("destiny"),
        "station": station.get("name"), "stationIdx": station.get("idx"), "route": g.get("route") or 0,
        "expandCols": res.get("expandCols") or [],
        "quiz": {"pot": quiz["pot"], "q": quiz["q"], "opts": quiz["opts"], "mode": quiz.get("mode") or "hold"} if quiz else None,
    }
    g["last"] = last
    g["seq"] = (g.get("seq") or 0) + 1
    return {"last": last, "creditPay": credit_pay, "fsAward": fs_award, "fsEnded": fs_ended, "fsTotalWin": fs_total_win, "quiz": quiz}


def jy_sim_fs_remain(g, rng=None):
    rng = rng or random.Random()
    pot = 0
    if not ((g.get("fsLeft") or 0) > 0):
        return pot
    bet = g.get("fsBet") or 200
    left = g["fsLeft"]
    total = g.get("fsTotal") or left
    fs_mult = g.get("fsMult") or 0
    destiny = g.get("destiny") or jy_pick_destiny(rng)
    while left > 0:
        left -= 1
        st = jy_station_of(g.get("route") or 0)
        wtable, wtot = (JY_W_FLAME, JY_W_FLAME_SUM) if st["idx"] == 3 else (JY_W_FS, JY_W_FS_SUM)
        res = jy_run_tumble(wtable, wtot, bet, destiny=destiny, expand=True, rng=rng)
        sc_cnt = res["initialSc"]
        if res["tumblePay"] > 0:
            if res["orbSum"] > 0:
                fs_mult += res["orbSum"]
            if st["idx"] == 4:
                fs_mult += 1
            eff = max(1, fs_mult)
            pot += int(min(bet * JY_MAX_MULT, res["tumblePay"] * eff))
        if sc_cnt >= 3 and total < JY_FS_CAP:
            add = min(JY_FS_RETRIG, JY_FS_CAP - total)
            left += add
            total += add
        g["route"] = (g.get("route") or 0) + 1
    g["fsLeft"] = 0
    g["fsMult"] = fs_mult
    g["destiny"] = None
    return pot


def jy_resolve_quiz(g, choice):
    quiz = g.get("quiz")
    if not quiz:
        return {"ok": False, "err": "沒有問答"}
    pot = int(quiz["pot"] or 0)
    mode = quiz.get("mode") or "hold"
    if choice is None:
        result = "skip"
        delta = pot if mode == "hold" else 0
    elif int(choice) == quiz["a"]:
        result = "win"
        delta = pot * 2 if mode == "hold" else pot
    else:
        result = "lose"
        delta = 0 if mode == "hold" else -pot
    g["quiz"] = None
    if g.get("last") is not None:
        g["last"]["quizResult"] = result
    g["seq"] = (g.get("seq") or 0) + 1
    return {"ok": True, "result": result, "delta": delta, "pot": pot, "mode": mode}



def jy_build_showcase(bet=200):
    destiny = "wukong"
    grid = [
        ["spider", "rat", "fish", "scorpion", "bull"],
        ["sutra", "wukong", "wukong", "wukong", "wukong"],
        ["sandy", "bajie", "wukong", "tangseng", "fire"],
        ["sutra", "spider", "rat", "fish", "scorpion"],
        ["bull", "sandy", "bajie", "tangseng", "spider"],
        ["rat", "fish", "scorpion", "bull", "sandy"],
    ]
    orbs = [[50 if s == "fire" else 0 for s in col] for col in grid]
    expanded = [col[:] for col in grid]
    expanded_orbs = [col[:] for col in orbs]
    for r in range(5):
        expanded[1][r] = destiny
        expanded_orbs[1][r] = 0
    cells = [[c, r] for c in range(6) for r in range(5) if expanded[c][r] == destiny]
    step_pay = round(bet * jy_pay_mult(destiny, len(cells)))
    steps = [{
        "grid": [c[:] for c in expanded],
        "orbs": [c[:] for c in expanded_orbs],
        "wins": [{"sym": destiny, "cnt": len(cells), "pay": step_pay, "cells": cells}],
        "stepPay": step_pay,
        "expandCols": [1],
        "destiny": destiny,
    }]
    pay = min(bet * JY_MAX_MULT, step_pay * 50)
    return {
        "bet": bet, "cost": 0, "isBuy": False, "isFs": True, "steps": steps,
        "finalGrid": expanded, "finalOrbs": expanded_orbs,
        "tumblePay": step_pay, "orbSum": 50, "orbCells": [[2, 4, 50]], "effMult": 50,
        "fsMultBefore": 0, "fsMultAfter": 50, "scCount": 2, "scCells": [[1, 0], [3, 0]], "scPay": 0,
        "pay": pay, "fsAward": 0, "fsEnded": False, "fsTotalWin": 0, "westBonus": 0,
        "destiny": destiny, "station": "火焰山", "stationIdx": 3, "route": 3, "expandCols": [1],
        "quiz": None, "demo": True,
    }


def jy_apply_demo(g, mode, bet=200):
    m = str(mode or "")
    if m == "topup":
        return {"ok": True, "mode": m}
    if m == "fs":
        g["fsLeft"] = JY_FS_INIT
        g["fsTotal"] = JY_FS_INIT
        g["fsBet"] = bet
        g["fsWin"] = 0
        g["fsMult"] = 0
        g["destiny"] = jy_pick_destiny()
        g["route"] = 0
        g["quiz"] = None
        g["last"] = {
            "bet": bet, "cost": 0, "isBuy": True, "isFs": False, "steps": [],
            "finalGrid": None, "finalOrbs": None, "tumblePay": 0, "orbSum": 0, "orbCells": [],
            "effMult": 1, "fsMultBefore": 0, "fsMultAfter": 0, "scCount": 4, "scCells": [],
            "scPay": round(bet * 3), "pay": round(bet * 3), "fsAward": JY_FS_INIT,
            "fsEnded": False, "fsTotalWin": 0, "westBonus": 0, "destiny": g["destiny"],
            "station": JY_STATIONS[0], "stationIdx": 0, "route": 0, "expandCols": [],
            "quiz": None, "demo": True,
        }
        g["seq"] = (g.get("seq") or 0) + 1
        return {"ok": True, "mode": m}
    if m == "showcase":
        g["fsLeft"] = max(g.get("fsLeft") or 0, 5)
        g["fsTotal"] = max(g.get("fsTotal") or 0, 5)
        g["fsBet"] = bet
        g["destiny"] = g.get("destiny") or "wukong"
        g["route"] = 3
        g["fsMult"] = 50
        g["quiz"] = None
        g["last"] = jy_build_showcase(bet)
        g["seq"] = (g.get("seq") or 0) + 1
        return {"ok": True, "mode": m}
    if m == "quiz":
        pot = max(bet * JY_QUIZ_NEED, bet * 20)
        q = jy_pick_quiz()
        g["quiz"] = {"pot": pot, "bet": bet, "id": q["id"], "q": q["q"], "opts": q["opts"], "a": q["a"], "mode": "hold"}
        if not g.get("last"):
            g["last"] = {"bet": bet, "pay": pot, "demo": True}
        g["last"]["quiz"] = {"pot": pot, "q": q["q"], "opts": q["opts"], "mode": "hold"}
        g["seq"] = (g.get("seq") or 0) + 1
        return {"ok": True, "mode": m}
    if m == "burst":
        last = jy_build_showcase(bet)
        last["pay"] = bet * 200
        last["effMult"] = 100
        last["fsMultAfter"] = 100
        g["last"] = last
        g["fsMult"] = 100
        g["seq"] = (g.get("seq") or 0) + 1
        return {"ok": True, "mode": m}
    return {"ok": False, "err": "未知測試指令"}
