#!/usr/bin/env python3
"""吃角子老虎機 2 號《大漁滿載・豐收祭》（5×4、20 線、賞金魚收集＋漁夫升階＋神釣/水雷逆轉）數學模擬器。

用途：驗證標準條帶（目標基礎 RTP 93.0%）與暗池高熱吐分條帶的統計指標。
執行：python3 tools/fishslots_sim.py [轉數，預設 200000]
"""

import random
import sys

FSL_CODE = {
    "P": "pearl_starfish",
    "C": "conch",
    "O": "octopus",
    "U": "pufferfish",
    "L": "lobster",
    "K": "king_crab",
    "T": "golden_turtle",
    "W": "starlight_whale",
    "F": "money_fish",
    "S": "flag",
    "M": "fisherman",
}

# 5 條標準條帶（每條 60 格；每輪 1~2 面大漁旗 S，5×4 視窗觸發率 ~1/108）
FSL_RAW = (
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCSOOKTW",  # 輪 0 (60) S=2
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCOSOKTW",  # 輪 1 (60) S=2
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCCOOKTW",  # 輪 2 (60) S=1
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCOSOKTW",  # 輪 3 (60) S=2
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTSPPCCOOUUFPPCCOOKTW",  # 輪 4 (60) S=1
)

# 免費遊戲條帶（每條 60 格：輪 0/1/2/4 各 1 位漁夫 M，每轉平均 ~0.27 位漁夫，升階金字塔爽度佳）
FSL_FS_RAW = (
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTMFPPCCOOUUPPCCOOLKW",  # 輪 0 (60) M=1, F=3
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTMFPPCCOOUUPPCCOOLKW",  # 輪 1 (60) M=1, F=3
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTMFPPCCOOUUPPCCOOLKW",  # 輪 2 (60) M=1, F=3
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTWPPCCOOUUFPPCCOOLKW",  # 輪 3 (60) M=0, F=3
    "PPCCOOUPPCCOOUULLKKTWWFPPCCOOUUFPCCOOLLKTMFPPCCOOUUPPCCOOLKW",  # 輪 4 (60) M=1, F=3
)

# 暗池吐分期高熱條帶（大漁旗與高階海鮮較密，RTP 約 135%~150%）
FSL_HOT_RAW = (
    "PPCCOOULKTSWWFPPCCOOUUFLKTSWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",  # 輪 0 (60) S=2
    "PPCCOOULKTSWWFPPCCOOUUFLKTSWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",  # 輪 1 (60) S=2
    "PPCCOOULKTSWWFPPCCOOUUFLKTSWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",  # 輪 2 (60) S=2
    "PPCCOOULKTSWWFPPCCOOUUFLKTWWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",  # 輪 3 (60) S=1
    "PPCCOOULKTSWWFPPCCOOUUFLKTSWPPCCOOULKTWWFPPCCOOUUFLKTWPPCCOW",  # 輪 4 (60) S=2
)

# 賠率表：×線注（線注 = 總注 ÷ 20）
FSL_PAY = {
    "pearl_starfish":  {3: 8,  4: 26,  5: 85},
    "conch":           {3: 10, 4: 34,  5: 105},
    "octopus":         {3: 11, 4: 40,  5: 130},
    "pufferfish":      {3: 14, 4: 50,  5: 165},
    "money_fish":      {3: 10, 4: 36,  5: 115},
    "lobster":         {3: 25, 4: 90,  5: 300},
    "king_crab":       {3: 32, 4: 115, 5: 400},
    "golden_turtle":   {3: 45, 4: 160, 5: 540},
    "starlight_whale": {2: 11, 3: 75,  4: 300, 5: 1000},
}

# 賞金魚標籤權重：(魚種圖, ×總注倍數, 權重)
FSL_FISH_VALS = (
    ("clownfish",     1,   50),
    ("clownfish",     2,   30),
    ("rainbow_koi",   5,   12),
    ("sailfish",      10,  5.0),
    ("goldfish_king", 25,  2.3),
    ("goldfish_king", 50,  0.7),
    ("goldfish_king", 100, 0.2),
)
FSL_FISH_W_SUM = sum(w for _, _, w in FSL_FISH_VALS)

# Scatter 大漁旗：3/4/5 面 → 免費轉數
FSL_SCATTER_FS = {3: 10, 4: 15, 5: 20}
FSL_STAGE_MULTS = (1, 2, 3, 10)  # 漁夫收集 0~3 / 4~7 / 8~11 / 12+

# 5×4 視窗的 20 條固定線（每條 5 個列索引 0~3）
FSL_LINES = (
    (0, 0, 0, 0, 0), (1, 1, 1, 1, 1), (2, 2, 2, 2, 2), (3, 3, 3, 3, 3),
    (0, 1, 2, 1, 0), (3, 2, 1, 2, 3), (1, 2, 3, 2, 1), (2, 1, 0, 1, 2),
    (0, 0, 1, 2, 3), (3, 3, 2, 1, 0), (0, 1, 1, 1, 0), (3, 2, 2, 2, 3),
    (1, 0, 0, 0, 1), (2, 3, 3, 3, 2), (0, 1, 0, 1, 0), (3, 2, 3, 2, 3),
    (1, 2, 1, 2, 1), (2, 1, 2, 1, 2), (0, 2, 3, 2, 0), (3, 1, 0, 1, 3),
)


def make_strips(raw):
    return [tuple(FSL_CODE[c] for c in s) for s in raw]


def roll_fish_val(rng):
    x = rng.random() * FSL_FISH_W_SUM
    for sp, mul, w in FSL_FISH_VALS:
        x -= w
        if x <= 0:
            return sp, mul
    return FSL_FISH_VALS[0][0], FSL_FISH_VALS[0][1]


def roll_grid(strips, rng):
    stops = [rng.randrange(len(st)) for st in strips]
    grid = [[st[(stops[r] + k) % len(st)] for k in range(4)] for r, st in enumerate(strips)]
    fvals = [[roll_fish_val(rng)[1] if grid[r][row] == "money_fish" else 0 for row in range(4)] for r in range(5)]
    return stops, grid, fvals


def score_lines(grid, bet):
    line_bet = bet // 20
    pay = 0
    hits = 0
    for ln in FSL_LINES:
        # 找基準符號（漁夫 M 可當 Wild，但若全線從頭開始皆為漁夫則當星光巨鯨或忽略）
        sym = None
        for r in range(5):
            cur = grid[r][ln[r]]
            if cur == "flag":
                sym = None
                break
            if cur != "fisherman":
                sym = cur
                break
        if sym is None:
            continue
        cnt = 0
        for r in range(5):
            cur = grid[r][ln[r]]
            if cur == sym or cur == "fisherman":
                cnt += 1
            else:
                break
        mul = FSL_PAY[sym].get(cnt, 0)
        if mul > 0:
            pay += line_bet * mul
            hits += 1
    return pay, hits


def simulate(n_spins=200000, hot=False, seed=77):
    rng = random.Random(seed)
    base_strips = make_strips(FSL_HOT_RAW if hot else FSL_RAW)
    fs_strips = make_strips(FSL_FS_RAW)
    bet = 200
    total_bet = base_win = fs_win = base_hits = fs_triggers = fs_spins = 0
    max_single = max_fs = 0
    big = mega = super_w = jack = 0
    stage_reach = [0, 0, 0, 0]

    for _ in range(n_spins):
        total_bet += bet
        _, grid, _ = roll_grid(base_strips, rng)
        win, _ = score_lines(grid, bet)
        base_win += win
        if win > 0:
            base_hits += 1
        m = win / bet
        if m > max_single:
            max_single = m
        if m >= 150: jack += 1
        elif m >= 50: super_w += 1
        elif m >= 20: mega += 1
        elif m >= 5: big += 1

        sc = sum(1 for col in grid for s in col if s == "flag")
        sc_key = min(sc, 5)
        if sc_key in FSL_SCATTER_FS:
            fs_triggers += 1
            fs_left = FSL_SCATTER_FS[sc_key]
            men_total = 0
            stage = 0
            round_win = 0
            while fs_left > 0:
                fs_left -= 1
                fs_spins += 1
                _, fg, fv = roll_grid(fs_strips, rng)
                men = [(r, rw) for r in range(5) for rw in range(4) if fg[r][rw] == "fisherman"]
                fishes = [(r, rw) for r in range(5) for rw in range(4) if fg[r][rw] == "money_fish"]
                # 逆轉機制：有漁夫沒魚 → 水雷炸出 2~3 隻魚；無漁夫但有 ≥3 隻魚 → 神釣出 1 位漁夫
                if men and not fishes and rng.random() < 0.35:
                    cands = [(r, rw) for r in range(5) for rw in range(4) if fg[r][rw] != "fisherman"]
                    for r, rw in rng.sample(cands, min(rng.randint(2, 3), len(cands))):
                        fg[r][rw] = "money_fish"
                        fv[r][rw] = roll_fish_val(rng)[1]
                    fishes = [(r, rw) for r in range(5) for rw in range(4) if fg[r][rw] == "money_fish"]
                elif not men and len(fishes) >= 3 and rng.random() < 0.14:
                    cands = [(r, rw) for r in range(5) for rw in range(4) if fg[r][rw] != "money_fish"]
                    if cands:
                        r, rw = rng.choice(cands)
                        fg[r][rw] = "fisherman"
                        men = [(r, rw)]

                lpay, _ = score_lines(fg, bet)
                cpay = 0
                if men:
                    men_total += len(men)
                    mult = FSL_STAGE_MULTS[stage]
                    if fishes:
                        fish_sum = sum(fv[r][rw] * bet for r, rw in fishes)
                        cpay = fish_sum * len(men) * mult
                    # 檢查升階（每滿 4 位漁夫升 1 階，最高 Lv.4，每階 +10 轉）
                    new_stage = min(3, men_total // 4)
                    if new_stage > stage:
                        fs_left += (new_stage - stage) * 10
                        stage = new_stage
                round_win += lpay + cpay

            stage_reach[stage] += 1
            fs_win += round_win
            rm = round_win / bet
            if rm > max_fs: max_fs = rm
            if rm >= 150: jack += 1
            elif rm >= 50: super_w += 1
            elif rm >= 20: mega += 1
            elif rm >= 5: big += 1

    rtp = (base_win + fs_win) / total_bet * 100
    print(f"=== 大漁豐收 {'高熱吐分' if hot else '標準條帶'} ({n_spins:,} 轉) ===")
    print(f"總 RTP        : {rtp:.2f}% (Base {base_win/total_bet*100:.2f}% + FS {fs_win/total_bet*100:.2f}%)")
    print(f"Base 中獎率   : {base_hits/n_spins*100:.2f}%")
    print(f"FS 觸發次數   : {fs_triggers:,} (1/{n_spins/max(fs_triggers,1):.1f} 把, 平均 {fs_win/max(fs_triggers,1)/bet:.1f}x, 平均 {fs_spins/max(fs_triggers,1):.1f} 轉)")
    print(f"FS 達階分佈   : Lv1:{stage_reach[0]} Lv2(×2):{stage_reach[1]} Lv3(×3):{stage_reach[2]} Lv4(×10):{stage_reach[3]}")
    print(f"最高單轉 / FS : {max_single:.1f}x / {max_fs:.1f}x")
    print(f"大獎次數      : Big(5x+) {big:,} | Mega(20x+) {mega:,} | Super(50x+) {super_w:,} | Jackpot(150x+) {jack:,}")


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 200000
    simulate(n, hot=False)
    simulate(min(n, 80000), hot=True)
