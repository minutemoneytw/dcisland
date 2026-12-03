#!/usr/bin/env python3
"""西遊取經・火焰山 數學模擬（含展開／取經路線／西天+1；問答另估期望）。"""
from __future__ import annotations
import random
import sys
from journeyslots_table import (
    JY_W_BASE, JY_W_BASE_SUM, JY_W_FS, JY_W_FS_SUM, JY_W_FLAME, JY_W_FLAME_SUM, JY_W_HOT, JY_W_HOT_SUM,
    JY_BUY_MULT, JY_FS_INIT, JY_FS_RETRIG, JY_FS_CAP, JY_QUIZ_NEED, JY_MAX_MULT,
    jy_eval_spin, jy_apply_spin_result, jy_pick_destiny,
)

def simulate(n, label, seed=42, buy=False):
    rng = random.Random(seed)
    bet = 200
    spent = 0
    won = 0
    fs_trig = 0
    quiz_n = quiz_w = 0
    for i in range(n):
        g = {
            "fsLeft": 0, "fsTotal": 0, "fsBet": bet, "fsWin": 0, "fsMult": 0,
            "destiny": None, "route": 0, "quiz": None, "seq": 0, "last": None,
        }
        cost = bet * JY_BUY_MULT if buy else bet
        spent += cost
        ev = jy_eval_spin(g, is_buy=buy, is_fs=False, bet=bet, was_releasing=False, rng=rng)
        ap = jy_apply_spin_result(g, ev, is_buy=buy, is_fs=False, bet=bet, cost=cost)
        won += ap["creditPay"]
        if ap["quiz"] and ap["quiz"].get("mode") == "hold":
            quiz_n += 1
            # 期望：跳過 100% 領回 → 用 skip 估（保守）；答對率假設 1/3
            # 報告用「跳過」基線 + 理論問答調整另列
            won += ap["quiz"]["pot"]  # 視同 skip 領獎
        if g.get("fsLeft", 0) > 0:
            fs_trig += 1
            while g.get("fsLeft", 0) > 0:
                g["fsLeft"] -= 1
                ev2 = jy_eval_spin(g, is_buy=False, is_fs=True, bet=bet, was_releasing=False, rng=rng)
                ap2 = jy_apply_spin_result(g, ev2, is_buy=False, is_fs=True, bet=bet, cost=0)
                won += ap2["creditPay"]
            if g.get("quiz") and g["quiz"].get("mode") == "risk":
                quiz_n += 1
                # skip：不動
                g["quiz"] = None
    rtp = won / spent * 100 if spent else 0
    print(f"{label}: n={n} bet={bet} spent={spent} won={won} RTP={rtp:.2f}% FS觸發={fs_trig} ({n/max(1,fs_trig):.1f} 把/次) 問答={quiz_n}")
    return rtp

if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 80000
    print("=== 西遊取經・火焰山 sim（問答以跳過入帳估基線 RTP）===")
    simulate(n, "標準模式", seed=42, buy=False)
    simulate(max(5000, n // 5), "100×買免費", seed=7, buy=True)
