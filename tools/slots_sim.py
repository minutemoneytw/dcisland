#!/usr/bin/env python3
"""吃角子老虎機 2.0（5×3、20 線、倍率 Wild ＋ Sticky Wild 免費遊戲）數學模擬器。

用途：驗證標準條帶（目標基礎 RTP 93.0%）與吐分條帶（暗池觸發時）的統計指標：
- 總 RTP（拆 Base Game / Free Spins）
- 基礎中獎率（Hit Rate）
- Free Spins 觸發率與平均回報倍數
- 大獎分佈（Big/Mega/Super/Jackpot）與最高單場倍率

執行：python3 tools/slots_sim.py [轉數，預設 300000]
"""

import random
import sys

SL_CODE = {
    "C": "chicken",
    "B": "bunny",
    "F": "frog",
    "S": "slime_grass",
    "G": "goblin_grass",
    "Z": "zombie_night",
    "M": "golem_machine",
    "D": "gold_dragon",
    "W": "wild",
    "T": "scatter",
}

# 5 條標準條帶（每條 48 格）：第 0/4 輪無 Wild；每輪 Scatter 1~2 顆控制觸發率 ~1/105，基礎 RTP ≈ 93.0%
SL_RAW = (
    "CCBBFFSSCCBBFGZMTCCBBFFSSGGZMDCCBBFFSSCGZTBFFSSC",  # 輪 0 (48) T=2
    "CCBBFFSSWCCBBFGZMTCCBBFFSSWGGZMDCCBBFFSSCGZBFFSW",  # 輪 1 (48) T=1, W=3
    "CCBBFFSSWCCBBFGZMTCCBBFFSSWGGZMDCCBBFFSSCGZTBFFW",  # 輪 2 (48) T=2, W=3
    "CCBBFFSSWCCBBFGZMTCCBBFFSSWGGZMDCCBBFFSSCGZBFFSW",  # 輪 3 (48) T=1, W=3
    "CCBBFFSSCCBBFGZMTCCBBFFSSGGZMDCCBBFFSSCGZTBFFSSC",  # 輪 4 (48) T=2
)

# 免費遊戲條帶（Sticky Wild 模式專用：保留適度 Wild 與低頻 Retrigger）
SL_FS_RAW = (
    "CCBBFFSSCCBBFGZMDCCBBFFSSGGZMTCCBBFFSSCGZBFFSSCC",  # 輪 0 (48) T=1
    "CCBBFFSSWCCBBFGZMDCCBBFFSSGGZMDCCBBFFSSCGZBWFFSC",  # 輪 1 (48) W=2
    "CCBBFFSSWCCBBFGZMDCCBBFFSSGGZMTCCBBFFSSCGZBWFFSC",  # 輪 2 (48) T=1, W=2
    "CCBBFFSSWCCBBFGZMDCCBBFFSSGGZMDCCBBFFSSCGZBWFFSC",  # 輪 3 (48) W=2
    "CCBBFFSSCCBBFGZMDCCBBFFSSGGZMTCCBBFFSSCGZBFFSSCC",  # 輪 4 (48) T=1
)

# 暗池吐分期高熱條帶（RTP 約 140%~155%，Wild 與 Scatter 變密、體感明顯變熱但不突兀）
SL_HOT_RAW = (
    "CCBBFFSGZMDTCBBFFSSGGZMDCCBBFGZMDTCCBBFFSSGGZMDC",  # 輪 0 (48) T=2, D=4
    "CCBBFFSWGZMDTCBBFFSWGGZMDCCBBFWGZMTCCBBFFSWGZMDC",  # 輪 1 (48) T=2, W=4, D=3
    "CCBBFFSWGZMDTCBBFFSWGGZMDCCBBFWGZMTCCBBFFSWGZMDC",  # 輪 2 (48) T=2, W=4, D=3
    "CCBBFFSWGZMDTCBBFFSWGGZMDCCBBFWGZMDCCBBFFSWGZMDC",  # 輪 3 (48) T=1, W=4, D=4
    "CCBBFFSGZMDTCBBFFSSGGZMDCCBBFGZMDTCCBBFFSSGGZMDC",  # 輪 4 (48) T=2, D=4
)

# 賠率表：×線注（線注 = 總注 ÷ 20）。鍵為連續顆數（黃金肥龍 2 連就賠）
SL_PAY = {
    "chicken":       {3: 3,  4: 10,  5: 26},
    "bunny":         {3: 4,  4: 12,  5: 36},
    "frog":          {3: 5,  4: 16,  5: 48},
    "slime_grass":   {3: 6,  4: 20,  5: 62},
    "goblin_grass":  {3: 10, 4: 32,  5: 105},
    "zombie_night":  {3: 12, 4: 44,  5: 145},
    "golem_machine": {3: 16, 4: 60,  5: 195},
    "gold_dragon":   {2: 4,  3: 27,  4: 112, 5: 390},
}

# Scatter：任意位置 3/4/5 顆 → (×總注, 免費轉數, 免費遊戲中再觸發轉數)
SL_SCATTER = {
    3: (2, 8, 5),
    4: (10, 12, 8),
    5: (50, 15, 10),
}
SL_FS_MAX = 30

# 20 條固定線（每條 5 個列索引 0=上 1=中 2=下）
SL_LINES = (
    (1, 1, 1, 1, 1), (0, 0, 0, 0, 0), (2, 2, 2, 2, 2), (0, 1, 2, 1, 0), (2, 1, 0, 1, 2),
    (0, 0, 1, 0, 0), (2, 2, 1, 2, 2), (1, 0, 0, 0, 1), (1, 2, 2, 2, 1), (0, 1, 1, 1, 0),
    (2, 1, 1, 1, 2), (2, 2, 1, 0, 0), (0, 0, 1, 2, 2), (1, 0, 1, 0, 1), (1, 2, 1, 2, 1),
    (1, 1, 0, 1, 1), (1, 1, 2, 1, 1), (0, 1, 0, 1, 0), (2, 1, 2, 1, 2), (0, 2, 0, 2, 0),
)


def make_strips(raw):
    return [tuple(SL_CODE[c] for c in s) for s in raw]


def roll_grid(strips, rng):
    stops = [rng.randrange(len(st)) for st in strips]
    grid = [[st[(stops[r] + k) % len(st)] for k in range(3)] for r, st in enumerate(strips)]
    return stops, grid


def score_grid(grid, bet):
    line_bet = bet // 20
    pay = 0
    hits = 0
    for ln in SL_LINES:
        sym = grid[0][ln[0]]
        if sym in ("scatter", "wild"):
            continue
        cnt = 1
        wc = 0
        for r in range(1, 5):
            cur = grid[r][ln[r]]
            if cur == sym:
                cnt += 1
            elif cur == "wild":
                cnt += 1
                wc += 1
            else:
                break
        mul = SL_PAY[sym].get(cnt, 0)
        if mul > 0:
            mult = 1 + wc  # 1 Wild ×2, 2 Wild ×3, 3 Wild ×4
            pay += line_bet * mul * mult
            hits += 1
    sc = sum(1 for col in grid for s in col if s == "scatter")
    sc_key = min(sc, 5)
    sc_pay = bet * SL_SCATTER[sc_key][0] if sc_key in SL_SCATTER else 0
    return pay + sc_pay, hits, sc_key


def simulate(n_spins=300000, hot=False, seed=42):
    rng = random.Random(seed)
    base_strips = make_strips(SL_HOT_RAW if hot else SL_RAW)
    fs_strips = make_strips(SL_FS_RAW)
    bet = 200
    total_bet = 0
    base_win = 0
    fs_win = 0
    base_hits = 0
    fs_triggers = 0
    fs_total_spins = 0
    max_single = 0
    max_fs_round = 0
    big = mega = super_w = jack = 0

    for _ in range(n_spins):
        total_bet += bet
        _, grid = roll_grid(base_strips, rng)
        win, hits, sc = score_grid(grid, bet)
        base_win += win
        if win > 0:
            base_hits += 1
        mult = win / bet
        if mult > max_single:
            max_single = mult
        if mult >= 150:
            jack += 1
        elif mult >= 50:
            super_w += 1
        elif mult >= 20:
            mega += 1
        elif mult >= 5:
            big += 1

        if sc in SL_SCATTER:
            fs_triggers += 1
            fs_left = SL_SCATTER[sc][1]
            fs_spent = 0
            sticky = set()
            round_win = 0
            while fs_left > 0:
                fs_left -= 1
                fs_spent += 1
                fs_total_spins += 1
                _, fg = roll_grid(fs_strips, rng)
                # 先套用既有黏性百搭，再將新轉出的 Wild 加入鎖定
                for r in range(1, 4):
                    for row in range(3):
                        if (r, row) in sticky:
                            fg[r][row] = "wild"
                        elif fg[r][row] == "wild":
                            sticky.add((r, row))
                fw, _, fsc = score_grid(fg, bet)
                round_win += fw
                if fsc in SL_SCATTER and fs_spent + fs_left < SL_FS_MAX:
                    add = min(SL_SCATTER[fsc][2], SL_FS_MAX - (fs_spent + fs_left))
                    fs_left += add
            fs_win += round_win
            rm = round_win / bet
            if rm > max_fs_round:
                max_fs_round = rm
            if rm >= 150:
                jack += 1
            elif rm >= 50:
                super_w += 1
            elif rm >= 20:
                mega += 1
            elif rm >= 5:
                big += 1

    rtp = (base_win + fs_win) / total_bet * 100
    print(f"=== {'高熱吐分條帶' if hot else '標準條帶'} ({n_spins:,} 轉) ===")
    print(f"總 RTP        : {rtp:.2f}% (Base {base_win/total_bet*100:.2f}% + FS {fs_win/total_bet*100:.2f}%)")
    print(f"Base 中獎率   : {base_hits/n_spins*100:.2f}%")
    print(f"FS 觸發次數   : {fs_triggers:,} (1/{n_spins/max(fs_triggers,1):.1f} 把, 平均每場 {fs_win/max(fs_triggers,1)/bet:.1f}x, 平均 {fs_total_spins/max(fs_triggers,1):.1f} 轉)")
    print(f"最高單轉 / FS : {max_single:.1f}x / {max_fs_round:.1f}x")
    print(f"大獎次數      : Big(5x+) {big:,} | Mega(20x+) {mega:,} | Super(50x+) {super_w:,} | Jackpot(150x+) {jack:,}")


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 300000
    simulate(n, hot=False)
    simulate(min(n, 100000), hot=True)
