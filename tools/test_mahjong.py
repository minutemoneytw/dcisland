#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""麻將核心自動測試：python3 tools/test_mahjong.py"""

from __future__ import annotations

import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from mahjong_core import (
    build_wall,
    is_flower,
    can_win,
    is_tenpai,
    win_waits,
    score_tw,
    score_jp,
    apply_pay,
    majority_yes,
    MahjongMatch,
    FLOWER_TILES,
    bot_discard,
)


PASS = 0
FAIL = 0
RESULTS = []


def check(name: str, cond: bool, detail: str = "") -> None:
    global PASS, FAIL
    if cond:
        PASS += 1
        RESULTS.append(f"PASS  {name}")
        print(f"PASS  {name}")
    else:
        FAIL += 1
        msg = f"FAIL  {name}" + (f" — {detail}" if detail else "")
        RESULTS.append(msg)
        print(msg)


def test_wall_sizes():
    tw = build_wall("tw16")
    jp = build_wall("jp13")
    check("1. Wall sizes tw16=144", len(tw) == 144, f"got {len(tw)}")
    check("1b. Wall sizes jp13=136", len(jp) == 136, f"got {len(jp)}")


def test_basic_wins():
    # 日麻：4 順 + 雀頭（門清 14 張）
    jp_hand = [
        "m1", "m2", "m3",
        "m4", "m5", "m6",
        "p1", "p2", "p3",
        "s1", "s2", "s3",
        "z5", "z5",
    ]
    check("2. Basic win jp13", can_win(jp_hand, [], "jp13"), "標準形應可胡")

    # 台麻：5 面子 + 雀頭（17 張）
    tw_hand = [
        "m1", "m2", "m3",
        "m4", "m5", "m6",
        "p1", "p2", "p3",
        "s1", "s2", "s3",
        "s4", "s5", "s6",
        "z5", "z5",
    ]
    check("2b. Basic win tw16", can_win(tw_hand, [], "tw16"), "16張標準形應可胡")


def test_chiitoi():
    hand = ["m1", "m1", "m3", "m3", "p5", "p5", "s7", "s7",
            "z1", "z1", "z5", "z5", "z7", "z7"]
    check("3. 七對子 win (jp)", can_win(hand, [], "jp13"))


def test_kokushi():
    hand = [
        "m1", "m9", "p1", "p9", "s1", "s9",
        "z1", "z2", "z3", "z4", "z5", "z6", "z7", "z7",
    ]
    check("4. 國士 win (jp)", can_win(hand, [], "jp13"))


def test_no_yaku():
    # 有吃、單騎客風：非門清→無平和／立直／自摸；非役牌；有么九→無斷么；
    # 刻意錯開順子數字，避免三色／一氣。
    melds = [{"type": "chow", "tiles": ["m1", "m2", "m3"], "from": 0}]
    hand = [
        "p2", "p3", "p4",
        "s5", "s6", "s7",
        "m4", "m5", "m6",
        "z2",  # 單騎南；場風東、自風西 → 非役牌
    ]
    win_hand = hand + ["z2"]
    check("5a. shape can win", can_win(win_hand, melds, "jp13"))
    ctx = {
        "winner": 2,  # 自風西
        "loser": 0,
        "dealer": 0,
        "seat_winds": {0: "東", 1: "南", 2: "西", 3: "北"},
        "round_wind": "東",
        "base": 100,
        "unit": 50,
        "win_tile": "z2",
        "riichi": {0: False, 1: False, 2: False, 3: False},
    }
    r = score_jp(win_hand, melds, ctx)
    check("5. 無役不可計 (jp)", r.get("error") == "無役" or r.get("han", 0) == 0,
          f"got {r}")


def test_tw_score_tsumo_dealer():
    # 莊家自摸：至少 莊家1 + 自摸1 = 2 台（門清等另計）
    hand = [
        "m1", "m2", "m3",
        "m4", "m5", "m6",
        "p1", "p2", "p3",
        "s1", "s2", "s3",
        "s4", "s5", "s6",
        "z5", "z5",
    ]
    base, unit = 100, 50
    ctx = {
        "winner": 0,
        "loser": None,
        "dealer": 0,
        "renchan": 0,
        "seat_winds": {0: "東", 1: "南", 2: "西", 3: "北"},
        "base": base,
        "unit": unit,
        "win_tile": "z5",
    }
    r = score_tw(hand, [], [], ctx)
    # 莊家+自摸+門清+無字 → 至少 4；支付每人 base+tai*unit
    tai = r["tai"]
    amt = base + tai * unit
    check("6. TW 自摸莊有台", tai >= 2, f"tai={tai} fans={r['fans']}")
    check(
        "6b. TW 自摸支付",
        r["pay"][0] == 3 * amt and r["pay"][1] == -amt and r["pay"][2] == -amt and r["pay"][3] == -amt,
        f"pay={r['pay']} amt={amt}",
    )


def test_jp_ron_mapping():
    # 2 番榮和閒家勝、閒家放槍 → 底+2*一台
    # 用立直+斷么（門清）達成 2 番
    hand = [
        "m2", "m3", "m4",
        "m5", "m6", "m7",
        "p2", "p3", "p4",
        "s2", "s3", "s4",
        "s6", "s6",
    ]
    base, unit = 100, 50
    ctx = {
        "winner": 1,
        "loser": 2,
        "dealer": 0,
        "seat_winds": {0: "東", 1: "南", 2: "西", 3: "北"},
        "round_wind": "東",
        "base": base,
        "unit": unit,
        "win_tile": "s6",
        "riichi": {0: False, 1: True, 2: False, 3: False},
    }
    r = score_jp(hand, [], ctx)
    check("7a. JP 至少 2 番", r.get("han", 0) >= 2, f"{r}")
    # 若剛好用 han 當台：非莊榮、非莊放 → base + han*unit
    han = r["han"]
    expect = base + han * unit
    check(
        "7. JP 2han 榮和閒家映射",
        r["pay"][2] == -expect and r["pay"][1] == expect,
        f"pay={r['pay']} expect_from_loser={-expect} han={han}",
    )


def test_jp_dealer_ron():
    # 莊家榮和 → 底+(han+1)*一台
    hand = [
        "m2", "m3", "m4",
        "m5", "m6", "m7",
        "p2", "p3", "p4",
        "s2", "s3", "s4",
        "s6", "s6",
    ]
    base, unit = 100, 50
    ctx = {
        "winner": 0,
        "loser": 2,
        "dealer": 0,
        "seat_winds": {0: "東", 1: "南", 2: "西", 3: "北"},
        "round_wind": "東",
        "base": base,
        "unit": unit,
        "win_tile": "s6",
        "riichi": {0: True, 1: False, 2: False, 3: False},
    }
    r = score_jp(hand, [], ctx)
    han = r.get("han", 0)
    expect = base + (han + 1) * unit
    check("8a. JP 莊家榮有番", han >= 1, f"{r}")
    check(
        "8. JP 莊家榮和映射",
        r["pay"][2] == -expect and r["pay"][0] == expect,
        f"pay={r['pay']} expect={expect} han={han}",
    )


def test_bankrupt():
    m = MahjongMatch.new_match(
        "jp13", 100, 50,
        [{"name": f"P{i}", "chips": 50, "bot": True} for i in range(4)],
        seed=1,
    )
    # 直接套用大額支付
    pay = {0: 200, 1: -60, 2: -70, 3: -70}
    chips = {i: m.seats[i]["chips"] for i in range(4)}
    new, over = apply_pay(chips, pay)
    # seat1: 50-60 < 0
    check("9. Bankrupt match_over", over and new[1] <= 0, f"new={new} over={over}")


def test_bot_replace():
    m = MahjongMatch.new_match(
        "jp13", 100, 50,
        [{"name": f"P{i}", "chips": 1000, "bot": False} for i in range(4)],
        seed=42,
    )
    m.start_hand()
    hand_before = list(m.seats[2]["hand"])
    r = m.replace_with_bot(2, {"name": "NPC阿福"})
    check(
        "10. leave→bot 保留手牌",
        m.seats[2]["bot"] is True
        and m.seats[2]["hand"] == hand_before
        and m.seats[2]["name"] == "NPC阿福"
        and r["hand"] == hand_before,
        f"hand {hand_before} vs {m.seats[2]['hand']}",
    )


def test_majority():
    check("11. Majority yes>half", majority_yes(2, 3) is True)  # 2 > 1.5
    check("11b. Majority not enough", majority_yes(1, 3) is False)
    check("11c. Majority exact half no", majority_yes(2, 4) is False)  # 2 > 2? no


def test_claim_priority():
    m = MahjongMatch.new_match(
        "jp13", 100, 50,
        [{"name": f"P{i}", "chips": 5000, "bot": False} for i in range(4)],
        seed=7,
    )
    # 手動佈局：seat0 打牌 z5，seat1 可碰，seat2 可胡
    m.mode = "jp13"
    m.wall = ["m1"] * 20
    m.dead = ["m9"] * 14
    m.phase = "discard"
    m.turn = 0
    m.dealer = 0
    for s in m.seats:
        s["hand"] = []
        s["melds"] = []
        s["discards"] = []
        s["flowers"] = []
        s["riichi"] = False
        s["listen"] = False
        s["furiten"] = False

    # seat0 打 z5
    m.seats[0]["hand"] = ["z5", "m1", "m2", "m3", "m4", "m5", "m6",
                          "p1", "p2", "p3", "s1", "s2", "s3", "s4"]
    # seat1 可碰 z5
    m.seats[1]["hand"] = ["z5", "z5", "m2", "m3", "m4", "p2", "p3", "p4",
                          "s2", "s3", "s4", "s6", "s7"]
    # seat2 聽 z5（對對：三組刻＋一順缺？用標準形聽白）
    # 手 13：m123 m456 p123 s123 + z5 → 聽 z5
    m.seats[2]["hand"] = [
        "m1", "m2", "m3",
        "m4", "m5", "m6",
        "p1", "p2", "p3",
        "s1", "s2", "s3",
        "z5",
    ]
    m.seats[2]["riichi"] = True  # 有役
    m.seats[3]["hand"] = ["m1"] * 13

    check("12a. seat2 可胡", can_win(m.seats[2]["hand"], [], "jp13", tile="z5"))
    r = m.discard(0, "z5")
    check("12b. 宣告開啟", r.get("claims_open"), f"{r}")
    # seat1 碰、seat2 胡；全員可宣告座位表態後會自動 resolve（未表態視同過）
    m.claim(1, "pong", ["z5", "z5", "z5"])
    out = m.claim(2, "hu", ["z5"])
    if out.get("pending"):
        out = m.resolve_claims()
    check(
        "12. Claim priority 胡 > 碰",
        out.get("result") == "hu" and out.get("seat") == 2,
        f"out={out}",
    )


def test_tenpai():
    hand = [
        "m1", "m2", "m3",
        "m4", "m5", "m6",
        "p1", "p2", "p3",
        "s1", "s2", "s3",
        "z5",
    ]
    check("13. Tenpai detection", is_tenpai(hand, [], "jp13"))
    waits = win_waits(hand, [], "jp13")
    check("13b. Wait includes z5", "z5" in waits, f"waits={waits}")


def test_flower_not_in_jp():
    jp = build_wall("jp13")
    check("14. Flower not in jp wall", not any(is_flower(t) for t in jp))
    tw = build_wall("tw16")
    flowers = [t for t in tw if is_flower(t)]
    check("14b. TW has 8 flowers", len(flowers) == 8, f"got {len(flowers)}")
    check("14c. All flower ids", set(flowers) == set(FLOWER_TILES))


def test_jp_no_yaku_no_hu_option():
    players = [{"name": f"P{i}", "bot": False, "chips": 5000} for i in range(4)]
    m = MahjongMatch.new_match("jp13", 100, 50, players, seed=11)
    m.start_hand()
    m.seats[0]["hand"] = ["z1", "m1", "m2", "m3", "p1", "p2", "p3", "s1", "s2", "s3", "m7", "m8", "m9", "p9"]
    m.seats[1]["hand"] = ["m1", "m2", "m3", "p2", "p3", "p4", "s4", "s5", "s6", "z1"]
    m.seats[1]["melds"] = [{"type": "chow", "tiles": ["p7", "p8", "p9"], "from": 0}]  # 副露無役
    m.seats[2]["hand"] = ["p2"] * 13
    m.seats[3]["hand"] = ["s2"] * 13
    m.discard(0, "z1")
    hu_opts = [o for o in m.options if o["seat"] == 1 and o["action"] == "hu"]
    check("15a. 日麻無役不給 hu 選項", len(hu_opts) == 0, f"opts={m.options}")
    # tsumo_hu 無役不改 phase
    m.phase = "discard"
    m.turn = 1
    m.seats[1]["hand"] = ["m1", "m2", "m3", "p2", "p3", "p4", "s4", "s5", "s6", "z1", "z1"]
    tr = m.tsumo_hu(1)
    check("15b. 日麻無役自摸回錯且不改 phase", (not tr.get("ok")) and m.phase == "discard" and m.turn == 1, f"tr={tr}, phase={m.phase}")


def test_riichi_lock_and_furiten():
    players = [{"name": f"P{i}", "bot": False, "chips": 5000} for i in range(4)]
    m = MahjongMatch.new_match("jp13", 100, 50, players, seed=12)
    m.start_hand()
    m.seats[0]["hand"] = ["m1", "m2", "m3", "p1", "p2", "p3", "s1", "s2", "s3", "m4", "m5", "m6", "z5", "p9"]
    m.seats[0]["riichi"] = True
    m.seats[0]["drawn"] = "p9"
    r_bad = m.discard(0, "z5")
    check("16a. 立直中不可打非摸進牌", not r_bad.get("ok"), f"{r_bad}")
    # 立直中不可碰
    m.seats[1]["hand"] = ["p9", "p9", "m2", "m3", "m4", "p2", "p3", "p4", "s2", "s3", "s4", "z1", "z2"]
    m.seats[1]["riichi"] = True
    m.discard(0, "p9")
    p_opts = [o for o in m.options if o["seat"] == 1 and o["action"] == "pong"]
    check("16b. 立直中不可碰", len(p_opts) == 0, f"opts={m.options}")


def test_kakang_chankan_pass_draws_rinshan():
    players = [{"name": f"P{i}", "bot": False, "chips": 5000} for i in range(4)]
    m = MahjongMatch.new_match("jp13", 100, 50, players, seed=13)
    m.start_hand()
    m.seats[0]["hand"] = ["m1", "m2", "m3", "p2", "p3", "p4", "s2", "s3", "s4", "z5", "z7"]
    m.seats[0]["melds"] = [{"type": "pong", "tiles": ["z7", "z7", "z7"], "from": 1}]
    m.seats[1]["hand"] = ["m1", "m2", "m3", "p1", "p2", "p3", "s1", "s2", "s3", "m4", "m5", "m6", "z7"]
    m.seats[1]["riichi"] = True
    m.seats[2]["hand"] = ["p2"] * 13
    m.seats[3]["hand"] = ["s2"] * 13
    r = m.kakang(0, "z7")
    check("17a. 加槓觸發搶槓宣告", r.get("result") == "kakang_wait", f"{r}")
    res = m.claim(1, "pass")
    check("17b. 搶槓無人胡時加槓者補摸嶺上並繼續出牌", res.get("result") == "kong" and m.turn == 0 and m.phase == "discard", f"res={res}, turn={m.turn}, phase={m.phase}")


def test_zero_sum_bankrupt():
    chips = {0: 100, 1: 5000, 2: 5000, 3: 5000}
    pay = {0: -1000, 1: 1000, 2: 0, 3: 0}
    new_c, over = apply_pay(chips, pay)
    check("18a. 破產籌碼不變負數", new_c[0] == 0 and over, f"{new_c}")
    check("18b. 零和防印錢（贏家實收 100）", new_c[1] == 5100, f"{new_c}")


def test_bot_discard_prefers_tenpai():
    hand = ["m1", "m2", "m3", "p1", "p2", "p3", "s1", "s2", "s3", "m4", "m5", "m6", "z5", "z1"]
    pick = bot_discard(hand, [], "jp13")
    check("19. AI 打出孤張進聽牌", pick in ("z1", "z5"), f"pick={pick}")


def test_ankong_not_double_counted():
    # 1 暗槓 + 1 暗刻 = 2 暗刻（不該變 3 暗刻）
    hand = ["m2", "m3", "m4", "p2", "p3", "p4", "s5", "s5", "s5", "z1", "z1"]
    melds = [{"type": "ankong", "tiles": ["m9", "m9", "m9", "m9"], "from": None}]
    res = score_jp(hand, melds, {"winner": 0, "loser": None, "dealer": 0, "seat_winds": {0: "東"}, "round_wind": "東", "base": 100, "unit": 50})
    names = [n for n, _ in res["yaku"]]
    check("20. 暗槓不重複算暗刻", "三暗刻" not in names, f"yaku={res['yaku']}")


def test_settle_phase_and_round_wind():
    players = [{"name": f"P{i}", "bot": False, "chips": 5000} for i in range(4)]
    m = MahjongMatch.new_match("jp13", 100, 50, players, seed=14)
    m.start_hand()
    m.dealer = 3
    m.round_wind = "東"
    m._advance_dealer(keep=False)
    check("21. 莊家繞完一圈場風切南", m.dealer == 0 and m.round_wind == "南", f"dealer={m.dealer}, rw={m.round_wind}")


def main():
    test_wall_sizes()
    test_basic_wins()
    test_chiitoi()
    test_kokushi()
    test_no_yaku()
    test_tw_score_tsumo_dealer()
    test_jp_ron_mapping()
    test_jp_dealer_ron()
    test_bankrupt()
    test_bot_replace()
    test_majority()
    test_claim_priority()
    test_tenpai()
    test_flower_not_in_jp()
    test_jp_no_yaku_no_hu_option()
    test_riichi_lock_and_furiten()
    test_kakang_chankan_pass_draws_rinshan()
    test_zero_sum_bankrupt()
    test_bot_discard_prefers_tenpai()
    test_ankong_not_double_counted()
    test_settle_phase_and_round_wind()

    print()
    print(f"合計: {PASS} PASS / {FAIL} FAIL / {PASS+FAIL} total")
    if FAIL:
        sys.exit(1)
    sys.exit(0)


if __name__ == "__main__":
    main()
