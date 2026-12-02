#!/usr/bin/env python3
"""第三台老虎機《戰神賽特・沙漠秘境》（6×5 無賠付線全盤消除＋連鎖掉落＋靈魂之火最高 ×500＋免費倍數永久累積＋100× 買免費）數學模擬器。

目標：
- 標準模式（Base + 自然 FS）長期 RTP ≈ 94.0%～95.5%（高波動）
- 購買免費遊戲（100× 總注）長期 RTP ≈ 94.0%～96.0%（避免無限套利）
- 暗池高熱吐分模式 RTP ≈ 130%～145%

執行：python3 tools/sethslots_sim.py [轉數，預設 120000]
"""

import random
import sys

# 9 種一般符號（5 低階寶石 + 4 高階古埃及神器）+ 聖甲蟲 Scatter + 靈魂之火倍數球
ST_SYMS = ("blue_gem", "green_gem", "purple_gem", "red_gem", "amber_gem", "ankh", "eye", "anubis", "pharaoh")

# 符號出現權重（Base / FS / Hot）
ST_W_BASE = (
    ("blue_gem",   17.2),
    ("green_gem",  15.8),
    ("purple_gem", 14.2),
    ("red_gem",    12.8),
    ("amber_gem",  11.2),
    ("ankh",        9.0),
    ("eye",         7.6),
    ("anubis",      6.2),
    ("pharaoh",     4.8),
    ("scarab",      1.98),
    ("orb",         0.95),
)
ST_W_FS = (
    ("blue_gem",   16.8),
    ("green_gem",  15.4),
    ("purple_gem", 14.0),
    ("red_gem",    12.4),
    ("amber_gem",  11.0),
    ("ankh",        8.8),
    ("eye",         7.5),
    ("anubis",      6.2),
    ("pharaoh",     4.8),
    ("scarab",      1.65),
    ("orb",         6.00),
)
ST_W_HOT = (
    ("blue_gem",   16.4),
    ("green_gem",  15.0),
    ("purple_gem", 13.6),
    ("red_gem",    12.2),
    ("amber_gem",  10.8),
    ("ankh",        9.2),
    ("eye",         7.9),
    ("anubis",      6.6),
    ("pharaoh",     5.2),
    ("scarab",      2.55),
    ("orb",         1.85),
)

# 全盤消除賠率表（×總注；區間 8-9 / 10-11 / 12+ 顆）
ST_PAY = {
    "blue_gem":   (0.18, 0.55,  1.60),
    "green_gem":  (0.25, 0.72,  2.30),
    "purple_gem": (0.35, 0.95,  3.40),
    "red_gem":    (0.50, 1.25,  5.00),
    "amber_gem":  (0.70, 1.65,  7.00),
    "ankh":       (1.10, 2.50, 10.50),
    "eye":        (1.60, 4.20, 15.00),
    "anubis":     (2.40, 7.20, 24.00),
    "pharaoh":    (5.00, 15.0, 45.00),
}
ST_SCATTER_PAY = {4: 3.0, 5: 5.0, 6: 100.0}

# 靈魂之火倍數球權重（最高 ×500！）
ST_ORB_VALS = (
    (2,   28.0),
    (3,   20.0),
    (4,   14.0),
    (5,   11.0),
    (6,    7.5),
    (8,    5.5),
    (10,   4.2),
    (12,   2.8),
    (15,   2.1),
    (20,   1.5),
    (25,   1.1),
    (50,   0.75),
    (100,  0.40),
    (250,  0.18),
    (500,  0.10),
)
ST_MAX_MULT = 51000.0
ST_FS_INIT = 15
ST_FS_RETRIG = 5
ST_FS_CAP = 50


def build_cum(pairs):
    tot = 0.0
    out = []
    for k, w in pairs:
        tot += w
        out.append((tot, k))
    return out, tot


CUM_BASE, TOT_BASE = build_cum(ST_W_BASE)
CUM_FS, TOT_FS = build_cum(ST_W_FS)
CUM_HOT, TOT_HOT = build_cum(ST_W_HOT)
CUM_ORB, TOT_ORB = build_cum(ST_ORB_VALS)


def pick(cum, tot, rng):
    x = rng.random() * tot
    for t, k in cum:
        if x <= t:
            return k
    return cum[-1][1]


def pay_for(sym, cnt):
    row = ST_PAY[sym]
    if cnt >= 12:
        return row[2]
    if cnt >= 10:
        return row[1]
    return row[0]


def run_spin(cum, tot, rng, is_fs=False, fs_mult=0, force_scatters=0):
    # 6 欄 × 5 列（每欄 index 0=頂端, 4=底端）
    cols = []
    orbs = []
    for c in range(6):
        col = []
        ocol = []
        for r in range(5):
            s = pick(cum, tot, rng)
            col.append(s)
            ocol.append(pick(CUM_ORB, TOT_ORB, rng) if s == "orb" else 0)
        cols.append(col)
        orbs.append(ocol)

    if force_scatters > 0:
        # 買免費遊戲：保證盤面至少 4 顆聖甲蟲（分散不同欄）
        chosen_cols = rng.sample(range(6), force_scatters)
        for c in chosen_cols:
            r = rng.randrange(5)
            cols[c][r] = "scarab"
            orbs[c][r] = 0

    tumble_sum = 0.0
    cascades = 0
    while cascades < 25:
        counts = {}
        for c in range(6):
            for r in range(5):
                s = cols[c][r]
                if s in ST_PAY:
                    counts[s] = counts.get(s, 0) + 1
        win_syms = [s for s, n in counts.items() if n >= 8]
        if not win_syms:
            break
        cascades += 1
        for s in win_syms:
            tumble_sum += pay_for(s, counts[s])
        # 消除並由上方掉落補新格
        wset = set(win_syms)
        for c in range(6):
            kept_s, kept_o = [], []
            for r in range(5):
                if cols[c][r] not in wset:
                    kept_s.append(cols[c][r])
                    kept_o.append(orbs[c][r])
            need = 5 - len(kept_s)
            new_s, new_o = [], []
            for _ in range(need):
                s = pick(cum, tot, rng)
                new_s.append(s)
                new_o.append(pick(CUM_ORB, TOT_ORB, rng) if s == "orb" else 0)
            cols[c] = new_s + kept_s
            orbs[c] = new_o + kept_o

    # 結算最終盤面上的聖甲蟲與靈魂之火倍數球
    sc_cnt = 0
    orb_sum = 0
    max_orb = 0
    for c in range(6):
        for r in range(5):
            if cols[c][r] == "scarab":
                sc_cnt += 1
            elif cols[c][r] == "orb":
                v = orbs[c][r]
                orb_sum += v
                if v > max_orb:
                    max_orb = v

    sc_pay = ST_SCATTER_PAY.get(min(6, sc_cnt), 0.0) if (not is_fs and sc_cnt >= 4) else 0.0
    new_fs_mult = fs_mult
    if tumble_sum > 0:
        if is_fs:
            if orb_sum > 0:
                new_fs_mult = fs_mult + orb_sum
                eff_mult = new_fs_mult
            else:
                eff_mult = max(1, fs_mult)
        else:
            eff_mult = max(1, orb_sum)
        spin_win = tumble_sum * eff_mult + sc_pay
    else:
        spin_win = sc_pay

    return min(ST_MAX_MULT, spin_win), sc_cnt, new_fs_mult, cascades, max_orb


def run_fs(rng, init_spins=ST_FS_INIT):
    left = init_spins
    total_spins = init_spins
    fs_mult = 0
    total_win = 0.0
    max_orb_seen = 0
    while left > 0:
        left -= 1
        w, sc, fs_mult, _, mo = run_spin(CUM_FS, TOT_FS, rng, is_fs=True, fs_mult=fs_mult)
        total_win = min(ST_MAX_MULT, total_win + w)
        if mo > max_orb_seen:
            max_orb_seen = mo
        if sc >= 3 and total_spins < ST_FS_CAP:
            add = min(ST_FS_RETRIG, ST_FS_CAP - total_spins)
            left += add
            total_spins += add
        if total_win >= ST_MAX_MULT:
            break
    return total_win, total_spins, fs_mult, max_orb_seen


def simulate(n, label, cum, tot, seed=42):
    rng = random.Random(seed)
    base_win = 0.0
    fs_win = 0.0
    hits = 0
    fs_cnt = 0
    max_single = 0.0
    max_fs = 0.0
    max_fs_mult = 0
    bigs = [0, 0, 0, 0]
    for _ in range(n):
        w, sc, _, _, _ = run_spin(cum, tot, rng, is_fs=False)
        base_win += w
        if w > 0:
            hits += 1
        if w > max_single:
            max_single = w
        tot_round = w
        if sc >= 4:
            fs_cnt += 1
            fw, _, fm, _ = run_fs(rng, ST_FS_INIT)
            fs_win += fw
            tot_round += fw
            if fw > max_fs:
                max_fs = fw
            if fm > max_fs_mult:
                max_fs_mult = fm
        if tot_round >= 150: bigs[3] += 1
        elif tot_round >= 50: bigs[2] += 1
        elif tot_round >= 20: bigs[1] += 1
        elif tot_round >= 5: bigs[0] += 1

    print(f"=== {label} ({n:,} 轉) ===")
    print(f"總 RTP        : {(base_win + fs_win) / n * 100:.2f}% (Base {base_win / n * 100:.2f}% + FS {fs_win / n * 100:.2f}%)")
    print(f"Base 中獎率   : {hits / n * 100:.2f}%")
    if fs_cnt:
        print(f"FS 觸發次數   : {fs_cnt:,} (1/{n / fs_cnt:.1f} 把, 平均 {fs_win / fs_cnt:.1f}x, 最高累積倍數 {max_fs_mult}x)")
    print(f"最高單轉 / FS : {max_single:.1f}x / {max_fs:.1f}x")
    print(f"大獎次數      : Big(5x+) {bigs[0]:,} | Mega(20x+) {bigs[1]:,} | Super(50x+) {bigs[2]:,} | Jackpot(150x+) {bigs[3]:,}")


def simulate_buy(n=20000, seed=99):
    rng = random.Random(seed)
    tot = 0.0
    max_w = 0.0
    for _ in range(n):
        w0, _, _, _, _ = run_spin(CUM_BASE, TOT_BASE, rng, is_fs=False, force_scatters=4)
        fw, _, _, _ = run_fs(rng, ST_FS_INIT)
        r = min(ST_MAX_MULT, w0 + fw)
        tot += r
        if r > max_w:
            max_w = r
    print(f"=== 購買免費遊戲 100x ({n:,} 次) ===")
    print(f"Buy RTP       : {tot / (n * 100) * 100:.2f}% (平均回收 {tot / n:.1f}x, 最高 {max_w:.1f}x)")


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 100000
    simulate(n, "戰神賽特 標準模式", CUM_BASE, TOT_BASE, seed=42)
    simulate_buy(15000, seed=99)
    simulate(n // 2, "戰神賽特 高熱吐分", CUM_HOT, TOT_HOT, seed=77)
