#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""麻將核心引擎（台麻 16 張／日麻 13 張）— 純 Python 標準庫。

供和平島麻將桌伺服器呼叫。不依賴外部套件。

規則摘要
--------
- **頭跳（單人和）**：多人同時可胡時，只取放槍者下家起第一位胡牌者（頭跳），
  台／日兩模式皆同，簡化籌碼結算。台麻常見一炮多響此處刻意不採。
- **日麻「照開桌算」結算映射**（見模組末 ``JP_HOST_SCORING_DOC`` 與 ``score_jp``）：
  先算標準番／符，**台數＝番數**（役滿 13、雙倍役滿 26…），**符不另加台**；
  再以開桌的「底」「一台」換成籌碼支付。
- **振聽**：任一聽牌出現在自己捨牌中則不可榮和（仍可自摸）。
- **無役不計**：日麻沒有役不可胡。
- 台麻 16 張：5 面子＋1 雀頭（摸完／胡進共 17 張）；花牌亮出並從牌牆末端補牌。
- 日麻 13 張：4 面子＋1 雀頭；另支援七對子、國士無雙。七對子台麻亦認。
"""

from __future__ import annotations

import math
import random
import time
from collections import Counter
from copy import deepcopy
from typing import Any, Dict, List, Optional, Sequence, Tuple

# ---------------------------------------------------------------------------
# 常數
# ---------------------------------------------------------------------------

WINDS = ["東", "南", "西", "北"]
MJ_ACTION_MS = 9000
MJ_TURN_MS = 20000
MJ_SETTLE_MS = 7000
MJ_BOT_MS = (600, 1000)

SUITS = ("m", "p", "s")
NUM_TILES = [f"{s}{n}" for s in SUITS for n in range(1, 10)]
HONOR_TILES = [f"z{n}" for n in range(1, 8)]  # 東南西北白發中
FLOWER_TILES = [f"f{n}" for n in range(1, 9)]  # 春夏秋冬梅蘭竹菊
ALL_TILES_NO_FLOWER = NUM_TILES + HONOR_TILES

# 花牌對應座位（春夏秋冬／梅蘭竹菊 → 東南西北）
FLOWER_SEAT = {
    "f1": 0, "f2": 1, "f3": 2, "f4": 3,
    "f5": 0, "f6": 1, "f7": 2, "f8": 3,
}

TILE_NAMES = {
    **{f"m{n}": f"{n}萬" for n in range(1, 10)},
    **{f"p{n}": f"{n}筒" for n in range(1, 10)},
    **{f"s{n}": f"{n}索" for n in range(1, 10)},
    "z1": "東", "z2": "南", "z3": "西", "z4": "北",
    "z5": "白", "z6": "發", "z7": "中",
    "f1": "春", "f2": "夏", "f3": "秋", "f4": "冬",
    "f5": "梅", "f6": "蘭", "f7": "竹", "f8": "菊",
}

# 台麻台數名稱（實作常見者）
FAN_NAMES = [
    "莊家", "連莊", "自摸", "門清", "獨聽", "海底", "河底",
    "槓上開花", "搶槓", "無字", "平胡", "斷么九", "對對胡",
    "圈風刻", "門風刻", "白板", "發財", "紅中",
    "混一色", "清一色", "混老頭", "清老頭",
    "三暗刻", "四暗刻", "五暗刻",
    "小三元", "大三元", "小四喜", "大四喜", "字一色",
    "花牌", "聽",
]

YAOCHUU = set(
    [f"{s}1" for s in SUITS] + [f"{s}9" for s in SUITS] + HONOR_TILES
)
TERMINALS = set([f"{s}1" for s in SUITS] + [f"{s}9" for s in SUITS])
GREENS = {"s2", "s3", "s4", "s6", "s8", "z6"}  # 綠一色用

JP_HOST_SCORING_DOC = """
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
"""


# ---------------------------------------------------------------------------
# 基礎工具
# ---------------------------------------------------------------------------

def is_flower(tile: str) -> bool:
    """是否為花牌（台麻專用）。"""
    return isinstance(tile, str) and tile.startswith("f") and tile in FLOWER_TILES


def is_honor(tile: str) -> bool:
    return tile.startswith("z")


def is_suited(tile: str) -> bool:
    return len(tile) == 2 and tile[0] in SUITS and tile[1].isdigit()


def tile_suit(tile: str) -> Optional[str]:
    return tile[0] if is_suited(tile) else None


def tile_num(tile: str) -> Optional[int]:
    if is_suited(tile) or (tile.startswith("z") and tile[1].isdigit()):
        return int(tile[1])
    return None


def sort_tiles(tiles: Sequence[str]) -> List[str]:
    """萬筒索→字→花；同花色按數字。"""
    order = {t: i for i, t in enumerate(NUM_TILES + HONOR_TILES + FLOWER_TILES)}
    return sorted(tiles, key=lambda t: order.get(t, 999))


def build_wall(mode: str, rng: Optional[random.Random] = None) -> List[str]:
    """組牌並洗勻。tw16＝144（含花），jp13＝136（無花）。"""
    rng = rng or random.Random()
    wall: List[str] = []
    for t in ALL_TILES_NO_FLOWER:
        wall.extend([t] * 4)
    if mode == "tw16":
        wall.extend(FLOWER_TILES)
    elif mode != "jp13":
        raise ValueError(f"未知模式: {mode}")
    rng.shuffle(wall)
    return wall


def dead_wall_size(mode: str) -> int:
    return 16 if mode == "tw16" else 14


def target_melds(mode: str) -> int:
    """胡牌所需面子數（不含雀頭）。"""
    return 5 if mode == "tw16" else 4


def closed_win_size(mode: str, open_meld_count: int = 0) -> int:
    """摸牌後／胡進後，手牌應有張數（不含已亮出的面子）。"""
    # N 面子 + 雀頭，已公開 k 面子 → 手牌 (N-k)*3 + 2
    n = target_melds(mode) - open_meld_count
    return n * 3 + 2


# ---------------------------------------------------------------------------
# 面子分解／聽牌／胡牌
# ---------------------------------------------------------------------------

def _counts(tiles: Sequence[str]) -> Counter:
    return Counter(t for t in tiles if not is_flower(t))


def _remove(c: Counter, tile: str, n: int = 1) -> None:
    c[tile] -= n
    if c[tile] <= 0:
        del c[tile]


def _can_meld_rest(c: Counter, n_melds: int) -> bool:
    """剩餘牌能否組成恰好 n_melds 個面子（順或刻）。"""
    if n_melds == 0:
        return not c
    # 找最小鍵當起點，剪枝
    tile = min(c.keys(), key=lambda t: (
        0 if t[0] == "m" else 1 if t[0] == "p" else 2 if t[0] == "s" else 3,
        tile_num(t) or 0,
        t,
    ))
    cnt = c[tile]
    # 刻子
    if cnt >= 3:
        _remove(c, tile, 3)
        if _can_meld_rest(c, n_melds - 1):
            return True
        c[tile] = c.get(tile, 0) + 3
    # 順子
    if is_suited(tile):
        s, num = tile[0], int(tile[1])
        if num <= 7:
            t2, t3 = f"{s}{num+1}", f"{s}{num+2}"
            if c.get(t2, 0) > 0 and c.get(t3, 0) > 0:
                _remove(c, tile, 1)
                _remove(c, t2, 1)
                _remove(c, t3, 1)
                if _can_meld_rest(c, n_melds - 1):
                    return True
                c[tile] = c.get(tile, 0) + 1
                c[t2] = c.get(t2, 0) + 1
                c[t3] = c.get(t3, 0) + 1
    return False


def _standard_win(hand: Sequence[str], open_melds: Sequence[dict], mode: str) -> bool:
    """標準面子＋雀頭。"""
    c = _counts(hand)
    need = target_melds(mode) - len(open_melds)
    if need < 0:
        return False
    total = sum(c.values())
    if total != need * 3 + 2:
        return False
    tiles = list(c.keys())
    for t in tiles:
        if c[t] >= 2:
            _remove(c, t, 2)
            if _can_meld_rest(c, need):
                return True
            c[t] = c.get(t, 0) + 2
    return False


def _is_seven_pairs(hand: Sequence[str], open_melds: Sequence[dict]) -> bool:
    if open_melds:
        return False
    c = _counts(hand)
    if sum(c.values()) != 14:
        return False
    if len(c) != 7:
        return False
    return all(v == 2 for v in c.values())


def _is_kokushi(hand: Sequence[str], open_melds: Sequence[dict]) -> bool:
    if open_melds:
        return False
    c = _counts(hand)
    if sum(c.values()) != 14:
        return False
    if any(t not in YAOCHUU for t in c):
        return False
    if set(c.keys()) != YAOCHUU:
        return False
    # 13 種各至少 1，其中一種 2
    return sum(1 for v in c.values() if v == 2) == 1 and all(v >= 1 for v in c.values())


def can_win(
    hand: Sequence[str],
    melds: Sequence[dict],
    mode: str,
    tile: Optional[str] = None,
) -> bool:
    """是否可胡。tile=None 表示手牌已含進張（14／17）；否則把 tile 加入再判斷。"""
    h = list(hand)
    if tile is not None:
        h = h + [tile]
    # 去掉花牌（花不進面子）
    h = [t for t in h if not is_flower(t)]
    melds = list(melds or [])
    if _standard_win(h, melds, mode):
        return True
    # 七對子：日／台皆可（台麻 16 張標準手非七對；若手牌張數為 14 仍允許）
    if _is_seven_pairs(h, melds):
        return True
    if mode == "jp13" and _is_kokushi(h, melds):
        return True
    return False


def win_waits(hand: Sequence[str], melds: Sequence[dict], mode: str) -> List[str]:
    """聽哪些牌。hand 為未摸進張的手牌。"""
    waits = []
    cand = ALL_TILES_NO_FLOWER
    for t in cand:
        if can_win(hand, melds, mode, tile=t):
            waits.append(t)
    return waits


def is_tenpai(hand: Sequence[str], melds: Sequence[dict], mode: str) -> bool:
    return bool(win_waits(hand, melds, mode))


def is_furiten(hand: Sequence[str], melds: Sequence[dict], mode: str, discards: Sequence[str]) -> bool:
    """任一聽牌曾出現在自己捨牌 → 振聽。"""
    waits = set(win_waits(hand, melds, mode))
    return bool(waits & set(discards))


# ---------------------------------------------------------------------------
# 吃碰槓
# ---------------------------------------------------------------------------

def can_chow(hand: Sequence[str], tile: str, from_left: bool) -> List[List[str]]:
    """可組成的吃面子列表（各含進張 tile）。僅上家（from_left=True）可吃。"""
    if not from_left or not is_suited(tile):
        return []
    c = _counts(hand)
    s, n = tile[0], int(tile[1])
    opts: List[List[str]] = []
    # tile 為順子左／中／右
    patterns = [
        (n, n + 1, n + 2),
        (n - 1, n, n + 1),
        (n - 2, n - 1, n),
    ]
    for a, b, d in patterns:
        if min(a, b, d) < 1 or max(a, b, d) > 9:
            continue
        need = [f"{s}{x}" for x in (a, b, d) if x != n]
        if all(c.get(t, 0) >= 1 for t in need):
            opts.append(sort_tiles([f"{s}{a}", f"{s}{b}", f"{s}{d}"]))
    # 去重
    uniq = []
    seen = set()
    for o in opts:
        key = tuple(o)
        if key not in seen:
            seen.add(key)
            uniq.append(o)
    return uniq


def can_pong(hand: Sequence[str], tile: str) -> bool:
    return _counts(hand).get(tile, 0) >= 2


def can_kong(hand: Sequence[str], tile: str, melds: Sequence[dict]) -> List[str]:
    """回傳可槓種類列表：minkong（別人打出）／ankong／kakang。

    - minkong：手上 3 張，對進張／打出的 tile
    - ankong：手上 4 張（tile 為手中那張，或 None 掃全部時由呼叫端傳具體 tile）
    - kakang：已有明刻且手上還有 1 張
    """
    kinds: List[str] = []
    c = _counts(hand)
    if c.get(tile, 0) >= 3:
        kinds.append("minkong")
    if c.get(tile, 0) >= 4:
        kinds.append("ankong")
    for m in melds or []:
        mt = m.get("type")
        tiles = m.get("tiles") or []
        if mt in ("pong", "minkong") and len(tiles) >= 3 and tiles[0] == tile and c.get(tile, 0) >= 1:
            if "kakang" not in kinds:
                kinds.append("kakang")
    return kinds


def list_ankong_tiles(hand: Sequence[str]) -> List[str]:
    """手上可暗槓的牌。"""
    c = _counts(hand)
    return [t for t, n in c.items() if n >= 4]


def list_kakang_tiles(hand: Sequence[str], melds: Sequence[dict]) -> List[str]:
    c = _counts(hand)
    out = []
    for m in melds or []:
        if m.get("type") in ("pong",) and m.get("tiles"):
            t = m["tiles"][0]
            if c.get(t, 0) >= 1:
                out.append(t)
    return out


# ---------------------------------------------------------------------------
# 役／台數分析輔助
# ---------------------------------------------------------------------------

def _meld_tiles_flat(melds: Sequence[dict]) -> List[str]:
    out: List[str] = []
    for m in melds or []:
        out.extend(m.get("tiles") or [])
    return out


def _all_tiles(hand: Sequence[str], melds: Sequence[dict]) -> List[str]:
    return [t for t in list(hand) + _meld_tiles_flat(melds) if not is_flower(t)]


def _decompose_standard(
    hand: Sequence[str], open_melds: Sequence[dict], mode: str
) -> Optional[Tuple[str, List[Tuple[str, List[str]]]]]:
    """回傳 (pair_tile, [(kind, tiles), ...])；kind 為 'chow'/'pong'。失敗回 None。"""
    c = _counts(hand)
    need = target_melds(mode) - len(open_melds)
    if need < 0 or sum(c.values()) != need * 3 + 2:
        return None

    result_holder: List[Any] = []

    def rest(cc: Counter, n: int, acc: List[Tuple[str, List[str]]]) -> bool:
        if n == 0:
            if not cc:
                result_holder.append(list(acc))
                return True
            return False
        tile = min(cc.keys(), key=lambda t: (t[0], tile_num(t) or 0, t))
        if cc[tile] >= 3:
            _remove(cc, tile, 3)
            acc.append(("pong", [tile, tile, tile]))
            if rest(cc, n - 1, acc):
                return True
            acc.pop()
            cc[tile] = cc.get(tile, 0) + 3
        if is_suited(tile):
            s, num = tile[0], int(tile[1])
            if num <= 7:
                t2, t3 = f"{s}{num+1}", f"{s}{num+2}"
                if cc.get(t2, 0) and cc.get(t3, 0):
                    _remove(cc, tile, 1)
                    _remove(cc, t2, 1)
                    _remove(cc, t3, 1)
                    acc.append(("chow", [tile, t2, t3]))
                    if rest(cc, n - 1, acc):
                        return True
                    acc.pop()
                    cc[tile] = cc.get(tile, 0) + 1
                    cc[t2] = cc.get(t2, 0) + 1
                    cc[t3] = cc.get(t3, 0) + 1
        return False

    for pair in list(c.keys()):
        if c[pair] >= 2:
            _remove(c, pair, 2)
            acc: List[Tuple[str, List[str]]] = []
            if rest(c, need, acc):
                closed = result_holder[0]
                # 加上公開面子
                open_parts = []
                for m in open_melds:
                    mt = m.get("type", "")
                    ts = list(m.get("tiles") or [])
                    if mt in ("chow",):
                        open_parts.append(("chow", ts[:3]))
                    else:
                        open_parts.append(("pong", ts[:3]))
                return pair, open_parts + closed
            c[pair] = c.get(pair, 0) + 2
    return None


def _is_closed(melds: Sequence[dict]) -> bool:
    """門清：沒有吃碰明槓（暗槓仍算門清）。"""
    for m in melds or []:
        if m.get("type") in ("chow", "pong", "minkong", "kakang"):
            return False
    return True


def _suit_set(tiles: Sequence[str]) -> set:
    return {t[0] for t in tiles if is_suited(t)}


# ---------------------------------------------------------------------------
# 台麻計台
# ---------------------------------------------------------------------------

def score_tw(
    hand: Sequence[str],
    melds: Sequence[dict],
    flowers: Sequence[str],
    ctx: dict,
) -> dict:
    """台麻計台與支付。

    ctx 鍵：winner, loser(None=自摸), dealer, renchan, seat_winds, round_wind,
    is_haitei, is_rinshan, is_chankan, listen(bool), base, unit,
    discards 可略。
    回傳 {tai, fans:[(name,n)], pay:{seat:delta}, match_over?}
    """
    winner = ctx["winner"]
    loser = ctx.get("loser")  # None → 自摸
    dealer = ctx["dealer"]
    renchan = int(ctx.get("renchan") or 0)
    base = int(ctx.get("base") or 0)
    unit = int(ctx.get("unit") or 0)
    seat_winds = ctx.get("seat_winds") or {}
    round_wind = ctx.get("round_wind") or "東"
    fans: List[Tuple[str, int]] = []

    tsumo = loser is None
    # 莊家／連莊（莊家胡牌或莊家放槍）
    if winner == dealer or (not tsumo and loser == dealer):
        fans.append(("莊家", 1))
        if renchan > 0:
            fans.append(("連莊", renchan))

    if tsumo:
        fans.append(("自摸", 1))

    if _is_closed(melds):
        fans.append(("門清", 1))

    if ctx.get("listen"):
        fans.append(("聽", 1))

    if ctx.get("is_haitei"):
        fans.append(("海底" if tsumo else "河底", 1))
    if ctx.get("is_rinshan"):
        fans.append(("槓上開花", 1))
    if ctx.get("is_chankan"):
        fans.append(("搶槓", 1))

    all_t = _all_tiles(hand, melds)
    # 獨聽
    win_tile = ctx.get("win_tile")
    if win_tile is not None:
        pre = list(hand)
        if win_tile in pre:
            pre.remove(win_tile)
        waits = win_waits(pre, melds, "tw16")
        if len(waits) == 1:
            fans.append(("獨聽", 1))

    # 無字
    if not any(is_honor(t) for t in all_t):
        fans.append(("無字", 1))

    # 面子結構
    decomp = _decompose_standard(hand, melds, "tw16")
    seven = _is_seven_pairs(hand, melds)

    if decomp:
        pair, parts = decomp
        n_pong = sum(1 for k, _ in parts if k == "pong")
        n_chow = sum(1 for k, _ in parts if k == "chow")
        # 暗刻：parts 已含所有面子（包含 ankong），只排除公開碰／明槓／加槓
        open_pong_tiles = {
            m["tiles"][0] for m in melds
            if m.get("type") in ("pong", "minkong", "kakang") and m.get("tiles")
        }
        ankou = sum(1 for k, ts in parts if k == "pong" and ts[0] not in open_pong_tiles)
        if ankou >= 5:
            fans.append(("五暗刻", 8))
        elif ankou >= 4:
            fans.append(("四暗刻", 5))
        elif ankou >= 3:
            fans.append(("三暗刻", 2))

        if n_chow == 0 and n_pong == target_melds("tw16"):
            fans.append(("對對胡", 4))

        # 圈風／門風／三元刻子
        sw = seat_winds.get(winner)
        sw_tile = f"z{WINDS.index(sw)+1}" if sw in WINDS else None
        rw_tile = f"z{WINDS.index(round_wind)+1}" if round_wind in WINDS else "z1"
        pong_tiles = {ts[0] for k, ts in parts if k == "pong"}

        # 三元／四喜
        dragons = {"z5", "z6", "z7"}
        winds_t = {"z1", "z2", "z3", "z4"}
        d_count = len(dragons & pong_tiles)
        w_count = len(winds_t & pong_tiles)
        if d_count == 3:
            fans.append(("大三元", 8))
        elif d_count == 2 and pair in dragons:
            fans.append(("小三元", 4))
        else:
            for dt, dname in (("z5", "白板"), ("z6", "發財"), ("z7", "紅中")):
                if dt in pong_tiles:
                    fans.append((dname, 1))

        if w_count == 4:
            fans.append(("大四喜", 16))
        elif w_count == 3 and pair in winds_t:
            fans.append(("小四喜", 8))
        else:
            if rw_tile in pong_tiles:
                fans.append(("圈風刻", 1))
            if sw_tile and sw_tile in pong_tiles:
                fans.append(("門風刻", 1))

        # 平胡：全順＋無字＋非獨聽（簡化：全順＋門清＋無字）
        honor_pair = is_honor(pair)
        if n_chow == target_melds("tw16") and not honor_pair and _is_closed(melds) and "無字" in [f[0] for f in fans]:
            fans.append(("平胡", 2))

        # 斷么九
        if all(t not in YAOCHUU for t in all_t):
            fans.append(("斷么九", 1))

        # 清／混老頭
        if all(t in TERMINALS for t in all_t):
            fans.append(("清老頭", 8))
        elif all(t in YAOCHUU for t in all_t) and any(is_honor(t) for t in all_t) and any(t in TERMINALS for t in all_t):
            fans.append(("混老頭", 4))

        # 字一色／清一色／混一色
        if all(is_honor(t) for t in all_t):
            fans.append(("字一色", 8))
        else:
            suits = _suit_set(all_t)
            has_honor = any(is_honor(t) for t in all_t)
            if len(suits) == 1 and not has_honor:
                fans.append(("清一色", 8))
            elif len(suits) == 1 and has_honor:
                fans.append(("混一色", 4))

    elif seven:
        if all(t not in YAOCHUU for t in all_t):
            fans.append(("斷么九", 1))
        suits = _suit_set(all_t)
        has_honor = any(is_honor(t) for t in all_t)
        if len(suits) == 1 and not has_honor:
            fans.append(("清一色", 8))
        elif len(suits) == 1 and has_honor:
            fans.append(("混一色", 4))
        if all(is_honor(t) for t in all_t):
            fans.append(("字一色", 8))

    # 花牌：每張 1 台
    fl = [f for f in (flowers or []) if is_flower(f)]
    if fl:
        fans.append(("花牌", len(fl)))

    tai = sum(n for _, n in fans)
    pay = {0: 0, 1: 0, 2: 0, 3: 0}
    amount = base + tai * unit
    if tsumo:
        dealer_extra = (1 + renchan) * unit if winner != dealer else 0
        for s in range(4):
            if s != winner:
                a = amount + (dealer_extra if s == dealer else 0)
                pay[s] -= a
                pay[winner] += a
    else:
        pay[loser] -= amount
        pay[winner] += amount

    return {"tai": tai, "fans": fans, "pay": pay}


# ---------------------------------------------------------------------------
# 日麻役與照開桌算
# ---------------------------------------------------------------------------

def _jp_yaku_and_han(
    hand: Sequence[str],
    melds: Sequence[dict],
    ctx: dict,
) -> Tuple[List[Tuple[str, int]], int, int, bool]:
    """回傳 (yaku_list, han, fu, is_yakuman)。"""
    winner = ctx["winner"]
    loser = ctx.get("loser")
    tsumo = loser is None
    dealer = ctx["dealer"]
    seat_winds = ctx.get("seat_winds") or {}
    round_wind = ctx.get("round_wind", "東")
    yaku: List[Tuple[str, int]] = []
    yakuman = 0

    all_t = _all_tiles(hand, melds)
    closed = _is_closed(melds)
    win_tile = ctx.get("win_tile")
    pre = list(hand)
    if win_tile is not None and win_tile in pre:
        pre = list(pre)
        pre.remove(win_tile)

    # 特殊形
    if _is_kokushi(hand, melds):
        return [("國士無雙", 13)], 13, 0, True
    seven = _is_seven_pairs(hand, melds)
    decomp = None if seven else _decompose_standard(hand, melds, "jp13")

    # 役滿類（簡化）
    if decomp:
        pair, parts = decomp
        pong_tiles = {ts[0] for k, ts in parts if k == "pong"}
        dragons = {"z5", "z6", "z7"}
        winds_t = {"z1", "z2", "z3", "z4"}
        if len(dragons & pong_tiles) == 3:
            yakuman += 1
            yaku.append(("大三元", 13))
        if len(winds_t & pong_tiles) == 4:
            yakuman += 1
            yaku.append(("大四喜", 13))
        elif len(winds_t & pong_tiles) == 3 and pair in winds_t:
            # 小四喜普通役或役滿（現代多為役滿）
            yakuman += 1
            yaku.append(("小四喜", 13))
        if all(is_honor(t) for t in all_t):
            yakuman += 1
            yaku.append(("字一色", 13))
        if all(t in TERMINALS for t in all_t):
            yakuman += 1
            yaku.append(("清老頭", 13))
        # 四暗刻（parts 已包含 ankong，只需排除公開碰／明槓／加槓）
        open_pong = {m["tiles"][0] for m in melds if m.get("type") in ("pong", "minkong", "kakang") and m.get("tiles")}
        ankou = sum(1 for k, ts in parts if k == "pong" and ts[0] not in open_pong)
        if ankou >= 4:
            yakuman += 1
            yaku.append(("四暗刻", 13))
        if all(t in GREENS for t in all_t):
            yakuman += 1
            yaku.append(("綠一色", 13))

    if yakuman:
        han = 13 * yakuman
        return yaku, han, 0, True

    # 一般役
    riichi = bool((ctx.get("riichi") or {}).get(winner) if isinstance(ctx.get("riichi"), dict) else ctx.get("riichi"))
    if riichi and closed:
        yaku.append(("立直", 1))
    if ctx.get("ippatsu") and riichi:
        yaku.append(("一發", 1))
    if tsumo and closed:
        yaku.append(("門前清自摸和", 1))
    if ctx.get("is_haitei"):
        yaku.append(("海底摸月" if tsumo else "河底撈魚", 1))
    if ctx.get("is_rinshan"):
        yaku.append(("嶺上開花", 1))
    if ctx.get("is_chankan"):
        yaku.append(("搶槓", 1))

    if all(t not in YAOCHUU for t in all_t):
        yaku.append(("斷么九", 1))

    # 役牌
    def seat_wind_tile(seat: int) -> Optional[str]:
        w = seat_winds.get(seat)
        if w in WINDS:
            return f"z{WINDS.index(w)+1}"
        return None

    round_tile = f"z{WINDS.index(round_wind)+1}" if round_wind in WINDS else "z1"
    sw_tile = seat_wind_tile(winner)

    pong_set = set()
    if decomp:
        pong_set = {ts[0] for k, ts in decomp[1] if k == "pong"}
    for m in melds:
        if m.get("type") in ("pong", "minkong", "ankong", "kakang") and m.get("tiles"):
            pong_set.add(m["tiles"][0])

    for d, name in (("z5", "白"), ("z6", "發"), ("z7", "中")):
        if d in pong_set:
            yaku.append((f"役牌・{name}", 1))
    if round_tile in pong_set:
        yaku.append(("役牌・場風", 1))
    if sw_tile and sw_tile in pong_set and sw_tile != round_tile:
        yaku.append(("役牌・自風", 1))
    elif sw_tile and sw_tile in pong_set and sw_tile == round_tile:
        # 連風已在場風計 1，自風再 +1
        yaku.append(("役牌・自風", 1))

    if seven:
        yaku.append(("七對子", 2))
    elif decomp:
        pair, parts = decomp
        n_chow = sum(1 for k, _ in parts if k == "chow")
        n_pong = sum(1 for k, _ in parts if k == "pong")
        # 平和
        if closed and n_chow == 4:
            honor_val = is_honor(pair) and (
                pair in ("z5", "z6", "z7") or pair == round_tile or pair == sw_tile
            )
            # 聽兩面（簡化：聽牌數>=2 且非邊嵌）
            waits = win_waits(pre, melds, "jp13") if win_tile else []
            if not honor_val and len(waits) >= 2:
                yaku.append(("平和", 1))
        # 對對和
        if n_pong == 4:
            yaku.append(("對對和", 2))
        # 三暗刻（parts 已包含 ankong）
        open_pong = {m["tiles"][0] for m in melds if m.get("type") in ("pong", "minkong", "kakang") and m.get("tiles")}
        ankou = sum(1 for k, ts in parts if k == "pong" and ts[0] not in open_pong)
        if ankou >= 3:
            yaku.append(("三暗刻", 2))
        # 一盃口
        if closed:
            chows = [tuple(sorted(ts)) for k, ts in parts if k == "chow"]
            if len(chows) - len(set(chows)) >= 1:
                yaku.append(("一盃口", 1))
            if len(chows) == 4 and len(set(chows)) == 2:
                # 二盃口取代一盃口
                yaku = [(n, h) for n, h in yaku if n != "一盃口"]
                yaku.append(("二盃口", 3))
        # 混老頭
        if all(t in YAOCHUU for t in all_t) and any(is_honor(t) for t in all_t) and any(t in TERMINALS for t in all_t):
            yaku.append(("混老頭", 2))
        # 小三元
        dragons = {"z5", "z6", "z7"}
        if len(dragons & pong_set) == 2 and pair in dragons:
            yaku.append(("小三元", 2))
        # 混一色／清一色
        suits = _suit_set(all_t)
        has_honor = any(is_honor(t) for t in all_t)
        if len(suits) == 1 and not has_honor:
            yaku.append(("清一色", 6 if closed else 5))
        elif len(suits) == 1 and has_honor:
            yaku.append(("混一色", 3 if closed else 2))
        # 一気通貫（簡化）
        for s in SUITS:
            need = [{f"{s}1", f"{s}2", f"{s}3"}, {f"{s}4", f"{s}5", f"{s}6"}, {f"{s}7", f"{s}8", f"{s}9"}]
            chow_sets = [set(ts) for k, ts in parts if k == "chow"]
            if all(any(n <= cs for cs in chow_sets) for n in need):
                yaku.append(("一気通貫", 2 if closed else 1))
                break
        # 三色同順
        for a in range(1, 8):
            need = [{f"m{a}", f"m{a+1}", f"m{a+2}"},
                    {f"p{a}", f"p{a+1}", f"p{a+2}"},
                    {f"s{a}", f"s{a+1}", f"s{a+2}"}]
            chow_sets = [set(ts) for k, ts in parts if k == "chow"]
            if all(any(n == cs for cs in chow_sets) for n in need):
                yaku.append(("三色同順", 2 if closed else 1))
                break

    # 寶牌
    dora = list(ctx.get("dora") or [])
    ura = list(ctx.get("ura") or [])
    dora_count = sum(all_t.count(d) for d in dora)
    if dora_count:
        yaku.append(("寶牌", dora_count))
    if riichi and ura:
        ura_count = sum(all_t.count(u) for u in ura)
        if ura_count:
            yaku.append(("裏寶牌", ura_count))

    han = sum(h for _, h in yaku)
    # 符（簡化）
    if seven:
        fu = 25
    else:
        fu = 20
        if tsumo:
            fu += 2
        elif closed:
            fu += 10
        if decomp:
            pair, parts = decomp
            if pair in ("z5", "z6", "z7") or pair == round_tile or pair == sw_tile:
                fu += 2
            open_pong = {m["tiles"][0] for m in melds if m.get("type") in ("pong", "minkong", "kakang") and m.get("tiles")}
            for k, ts in parts:
                if k != "pong":
                    continue
                t = ts[0]
                closed_p = t not in open_pong
                terminal = t in YAOCHUU
                if closed_p and terminal:
                    fu += 8
                elif closed_p:
                    fu += 4
                elif terminal:
                    fu += 4
                else:
                    fu += 2
            for m in melds:
                if m.get("type") == "ankong" and m.get("tiles"):
                    fu += 32 if m["tiles"][0] in YAOCHUU else 16
                if m.get("type") in ("minkong", "kakang") and m.get("tiles"):
                    fu += 16 if m["tiles"][0] in YAOCHUU else 8
        # 切上
        fu = int(math.ceil(fu / 10) * 10)
        if fu < 30 and not tsumo:
            fu = 30
        if "平和" in [n for n, _ in yaku] and tsumo:
            fu = 20
        if "平和" in [n for n, _ in yaku] and not tsumo:
            fu = 30

    return yaku, han, fu, False


def score_jp(hand: Sequence[str], melds: Sequence[dict], ctx: dict) -> dict:
    """日麻計番並「照開桌算」成籌碼支付。見 ``JP_HOST_SCORING_DOC``。

    回傳 {han, fu, yaku, tai, pay, match_over?}
    """
    yaku, han, fu, is_yk = _jp_yaku_and_han(hand, melds, ctx)
    # 無役不計（寶牌不算役）
    real_yaku = [(n, h) for n, h in yaku if n not in ("寶牌", "裏寶牌")]
    if not real_yaku and not is_yk:
        return {
            "han": 0, "fu": fu, "yaku": yaku, "tai": 0,
            "pay": {0: 0, 1: 0, 2: 0, 3: 0},
            "error": "無役",
        }

    tai = han  # 符不另加台
    winner = ctx["winner"]
    loser = ctx.get("loser")
    dealer = ctx["dealer"]
    base = int(ctx.get("base") or 0)
    unit = int(ctx.get("unit") or 0)
    pay = {0: 0, 1: 0, 2: 0, 3: 0}
    tsumo = loser is None
    winner_is_dealer = winner == dealer

    if tsumo:
        third = math.ceil(base / 3) if base else 0
        for s in range(4):
            if s == winner:
                continue
            if winner_is_dealer:
                amt = third + tai * unit
            else:
                if s == dealer:
                    amt = third + (tai + 1) * unit
                else:
                    amt = third + tai * unit
            # 至少有台時才付；台數 0 理論上無役已擋
            pay[s] -= amt
            pay[winner] += amt
    else:
        # 榮和
        if winner_is_dealer or loser == dealer:
            amt = base + (tai + 1) * unit
        else:
            amt = base + tai * unit
        pay[loser] -= amt
        pay[winner] += amt

    return {"han": han, "fu": fu, "yaku": yaku, "tai": tai, "pay": pay}


def score_exhaustive_draw(
    tenpai_seats: Sequence[int],
    base: int,
) -> Dict[int, int]:
    """流局收付：每位沒聽付 base，聽牌者均分。0 或 4 聽則全 0。"""
    pay = {0: 0, 1: 0, 2: 0, 3: 0}
    tenpai = set(tenpai_seats)
    n_t = len(tenpai)
    if n_t == 0 or n_t == 4:
        return pay
    noten = [s for s in range(4) if s not in tenpai]
    n_n = len(noten)
    # 每位沒聽付 base，總額均分給聽牌者
    total_from_one = base
    for ns in noten:
        pay[ns] -= total_from_one
    share = (total_from_one * n_n) // n_t
    rem = (total_from_one * n_n) % n_t
    for i, ts in enumerate(sorted(tenpai)):
        pay[ts] += share + (1 if i < rem else 0)
    return pay


def apply_pay_actual(chips: Dict[int, int], pay: Dict[int, int]) -> Tuple[Dict[int, int], Dict[int, int], bool]:
    """零和套用支付：輸家最多付到 0，贏家實收金額＝輸家實扣總和（多贏家依比例分）。
    回傳 (新籌碼, 實際增減, match_over)。
    """
    actual = {0: 0, 1: 0, 2: 0, 3: 0}
    total_paid = 0
    total_raw_win = 0
    for s in range(4):
        d = int(pay.get(s, 0))
        c = max(0, int(chips.get(s, 0)))
        if d < 0:
            loss = min(c, -d)
            actual[s] = -loss
            total_paid += loss
        elif d > 0:
            total_raw_win += d
    if total_raw_win > 0 and total_paid > 0:
        winners = [s for s in range(4) if int(pay.get(s, 0)) > 0]
        if len(winners) == 1:
            actual[winners[0]] = total_paid
        else:
            given = 0
            for idx, s in enumerate(winners):
                if idx == len(winners) - 1:
                    actual[s] = total_paid - given
                else:
                    share = (total_paid * int(pay.get(s, 0))) // total_raw_win
                    actual[s] = share
                    given += share
    new = {s: max(0, int(chips.get(s, 0)) + actual[s]) for s in range(4)}
    match_over = any(v <= 0 for v in new.values())
    return new, actual, match_over


def apply_pay(chips: Dict[int, int], pay: Dict[int, int]) -> Tuple[Dict[int, int], bool]:
    """套用支付，回傳 (新籌碼, match_over)。"""
    new, _actual, match_over = apply_pay_actual(chips, pay)
    return new, match_over


# ---------------------------------------------------------------------------
# 多數決
# ---------------------------------------------------------------------------

def majority_yes(yes_votes: int, human_seats: int) -> bool:
    """人類座位過半同意（嚴格大於一半）。"""
    if human_seats <= 0:
        return False
    return yes_votes > human_seats / 2.0


# ---------------------------------------------------------------------------
# 機器人（中等強度）
# ---------------------------------------------------------------------------

def _tile_usefulness(
    hand: Sequence[str],
    tile: str,
    melds: Sequence[dict],
    mode: str,
    discards: Optional[Sequence[str]] = None,
) -> int:
    """越大越該留，越小越先打。"""
    c = _counts(hand)
    score = 0
    n = c.get(tile, 0)
    if n >= 3:
        score += 50
    elif n == 2:
        score += 30
    elif n == 1 and is_suited(tile):
        s, num = tile[0], int(tile[1])
        for d in (-2, -1, 1, 2):
            nb = f"{s}{num+d}"
            if 1 <= num + d <= 9 and c.get(nb, 0):
                score += 12 if abs(d) == 1 else 7
        if num in (1, 9):
            score -= 5
    if is_honor(tile):
        if n >= 2:
            score += 20
        else:
            score -= 12
    # 若打出這張可以立刻聽牌，應該強烈優先打出（降低 usefulness）
    trial = list(hand)
    if tile in trial:
        trial.remove(tile)
        if is_tenpai(trial, melds, mode):
            waits = win_waits(trial, melds, mode)
            bonus = 120 + len(waits) * 10
            if mode == "jp13" and discards and is_furiten(trial, melds, mode, list(discards) + [tile]):
                bonus -= 45  # 盡量避開振聽
            score -= bonus
    return score


def bot_discard(
    hand: Sequence[str],
    melds: Sequence[dict],
    mode: str,
    furiten_tiles: Optional[Sequence[str]] = None,
    discards: Optional[Sequence[str]] = None,
) -> str:
    """選一張最不重要的牌打出。furiten_tiles＝已知危險牌（簡化）。"""
    h = [t for t in hand if not is_flower(t)]
    if not h:
        return hand[0]
    danger = set(furiten_tiles or [])
    scored = []
    for t in set(h):
        u = _tile_usefulness(h, t, melds, mode, discards=discards)
        if t in danger:
            u += 40  # 危險牌傾向留下（不打點）
        scored.append((u, t))
    scored.sort()  # 最小 usefulness 先打
    return scored[0][1]


def bot_should_claim(
    action: str,
    hand: Sequence[str],
    melds: Sequence[dict],
    tile: str,
    mode: str,
    **kwargs,
) -> bool:
    """中等 AI：能胡就胡；碰／槓若能改善進聽就要；吃較保守。"""
    if action == "hu":
        return True
    if action in ("pong", "minkong", "kong"):
        h = list(hand)
        if action == "pong":
            if h.count(tile) < 2:
                return False
            h.remove(tile)
            h.remove(tile)
            new_melds = list(melds) + [{"type": "pong", "tiles": [tile, tile, tile], "from": kwargs.get("from_seat")}]
            for d in set(h):
                trial = list(h)
                trial.remove(d)
                if is_tenpai(trial, new_melds, mode):
                    return True
            # 刻子／役牌傾向碰；否則約半數碰
            if is_honor(tile) or h.count(tile) >= 1:
                return True
            return random.random() < 0.45
        return True
    if action == "chow":
        # 吃：僅當吃完有望聽
        opts = can_chow(hand, tile, True)
        if not opts:
            return False
        for opt in opts:
            h = list(hand)
            for x in opt:
                if x == tile:
                    continue
                if x in h:
                    h.remove(x)
            new_melds = list(melds) + [{"type": "chow", "tiles": opt, "from": kwargs.get("from_seat")}]
            for d in set(h):
                trial = list(h)
                trial.remove(d)
                if is_tenpai(trial, new_melds, mode):
                    return True
        return random.random() < 0.25
    return False


def bot_should_riichi(
    hand: Sequence[str],
    melds: Sequence[dict],
    mode: str,
    discards: Optional[Sequence[str]] = None,
) -> bool:
    """門清聽牌且未振聽時傾向立直。"""
    if mode != "jp13":
        return False
    if not _is_closed(melds):
        return False
    if not is_tenpai(hand, melds, mode):
        return False
    if discards and is_furiten(hand, melds, mode, discards):
        return False
    waits = win_waits(hand, melds, mode)
    # 多面聽更願意；單騎較猶豫
    if len(waits) >= 2:
        return True
    return random.random() < 0.6


# ---------------------------------------------------------------------------
# 對局狀態
# ---------------------------------------------------------------------------

def _empty_seat(p: dict, chips: int) -> dict:
    return {
        "hand": [],
        "melds": [],
        "flowers": [],
        "discards": [],
        "chips": chips,
        "riichi": False,
        "riichi_discard_idx": -1,
        "listen": False,
        "ippatsu": False,
        "bot": bool(p.get("bot")),
        "name": p.get("name") or "玩家",
        "look": p.get("look"),
        "cid": p.get("cid"),
        "uid": p.get("uid"),
        "furiten": False,
        "temp_furiten": False,
        "riichi_furiten": False,
        "drawn": None,
    }


class MahjongMatch:
    """四人麻將對局狀態機輔助。

    phase: lobby / deal / draw / discard / claim / settle / over
    """

    def __init__(self):
        self.mode = "jp13"
        self.base = 100
        self.unit = 50
        self.seats: List[dict] = []
        self.wall: List[str] = []
        self.dead: List[str] = []
        self.dora_indicators: List[str] = []
        self.ura_indicators: List[str] = []
        self.turn = 0
        self.dealer = 0
        self.renchan = 0
        self.round_wind = "東"
        self.phase = "lobby"
        self.claims: List[dict] = []  # 玩家已宣告 {seat, action, tiles?}
        self.options: List[dict] = []  # 可宣告選項（尚未確認；逾時視同過）
        self.claim_deadline: int = 0
        self.turn_deadline: int = 0
        self.settle_deadline: int = 0
        self.settle_ready: List[int] = []
        self.last_discard: Optional[str] = None
        self.last_discard_seat: Optional[int] = None
        self.rinshan = False
        self.wall_empty_draw = False
        self.match_over = False
        self.hand_result: Optional[dict] = None
        self.rng = random.Random()
        self._rng_seed: Optional[int] = None
        self._bot_act_at: Dict[int, int] = {}
        self.kang_tile: Optional[str] = None  # 可搶槓
        self.vote: Optional[dict] = None  # {by, yes:set/list, no:set/list, deadline}
        self.event_seq: int = 0
        self.last_event: Optional[dict] = None

    @classmethod
    def new_match(
        cls,
        mode: str,
        base: int,
        unit: int,
        players: Sequence[dict],
        seed: Optional[int] = None,
    ) -> "MahjongMatch":
        m = cls()
        m.mode = mode
        m.base = int(base)
        m.unit = int(unit)
        if seed is not None:
            m._rng_seed = int(seed)
            m.rng = random.Random(seed)
        if len(players) != 4:
            raise ValueError("需要恰好 4 位玩家")
        m.seats = [_empty_seat(p, int(p.get("chips", base * 20))) for p in players]
        m.dealer = 0
        m.phase = "lobby"
        return m

    def to_state(self) -> dict:
        """可 JSON 序列化的狀態（Worker DO／斷線重連用）。"""
        return {
            "mode": self.mode, "base": self.base, "unit": self.unit,
            "seats": deepcopy(self.seats), "wall": list(self.wall), "dead": list(self.dead),
            "dora_indicators": list(self.dora_indicators), "ura_indicators": list(self.ura_indicators),
            "turn": self.turn, "dealer": self.dealer, "renchan": self.renchan,
            "round_wind": self.round_wind, "phase": self.phase,
            "claims": list(self.claims), "options": list(self.options),
            "claim_deadline": self.claim_deadline, "turn_deadline": self.turn_deadline,
            "settle_deadline": self.settle_deadline, "settle_ready": list(self.settle_ready),
            "last_discard": self.last_discard, "last_discard_seat": self.last_discard_seat,
            "rinshan": self.rinshan, "wall_empty_draw": self.wall_empty_draw,
            "match_over": self.match_over, "hand_result": deepcopy(self.hand_result),
            "kang_tile": self.kang_tile, "vote": deepcopy(self.vote),
            "event_seq": self.event_seq, "last_event": deepcopy(self.last_event),
            "rng_seed": self._rng_seed, "bot_act_at": dict(self._bot_act_at),
        }

    @classmethod
    def from_state(cls, st: dict) -> "MahjongMatch":
        m = cls()
        m.mode = st.get("mode", "jp13")
        m.base = int(st.get("base", 100))
        m.unit = int(st.get("unit", 50))
        m.seats = deepcopy(st.get("seats") or [])
        for s in m.seats:
            s.setdefault("riichi_discard_idx", -1)
            s.setdefault("temp_furiten", False)
            s.setdefault("riichi_furiten", False)
            s.setdefault("drawn", None)
        m.wall = list(st.get("wall") or [])
        m.dead = list(st.get("dead") or [])
        m.dora_indicators = list(st.get("dora_indicators") or [])
        m.ura_indicators = list(st.get("ura_indicators") or [])
        m.turn = int(st.get("turn", 0))
        m.dealer = int(st.get("dealer", 0))
        m.renchan = int(st.get("renchan", 0))
        m.round_wind = st.get("round_wind") or "東"
        m.phase = st.get("phase") or "lobby"
        m.claims = list(st.get("claims") or [])
        m.options = list(st.get("options") or [])
        m.claim_deadline = int(st.get("claim_deadline") or 0)
        m.turn_deadline = int(st.get("turn_deadline") or 0)
        m.settle_deadline = int(st.get("settle_deadline") or 0)
        m.settle_ready = list(st.get("settle_ready") or [])
        m.last_discard = st.get("last_discard")
        m.last_discard_seat = st.get("last_discard_seat")
        m.rinshan = bool(st.get("rinshan"))
        m.wall_empty_draw = bool(st.get("wall_empty_draw"))
        m.match_over = bool(st.get("match_over"))
        m.hand_result = deepcopy(st.get("hand_result"))
        m.kang_tile = st.get("kang_tile")
        m.vote = deepcopy(st.get("vote"))
        m.event_seq = int(st.get("event_seq") or 0)
        m.last_event = deepcopy(st.get("last_event"))
        m._rng_seed = st.get("rng_seed")
        m.rng = random.Random(m._rng_seed if m._rng_seed is not None else None)
        m._bot_act_at = {int(k): int(v) for k, v in (st.get("bot_act_at") or {}).items()}
        return m

    def _emit_event(self, seat: int, kind: str, tile: Optional[str] = None) -> None:
        self.event_seq += 1
        self.last_event = {"seq": self.event_seq, "seat": seat, "kind": kind, "tile": tile}

    def seat_wind(self, seat: int) -> str:
        """以莊家為東，順時針南東西。"""
        return WINDS[(seat - self.dealer) % 4]

    def seat_winds_map(self) -> Dict[int, str]:
        return {s: self.seat_wind(s) for s in range(4)}

    def _advance_dealer(self, keep: bool) -> None:
        if keep:
            self.renchan += 1
        else:
            self.renchan = 0
            self.dealer = (self.dealer + 1) % 4
            if self.dealer == 0:
                idx = WINDS.index(self.round_wind) if self.round_wind in WINDS else 0
                self.round_wind = WINDS[(idx + 1) % 4]

    def _clear_all_ippatsu(self) -> None:
        for s in self.seats:
            s["ippatsu"] = False

    def _is_seat_furiten(self, seat: int) -> bool:
        s = self.seats[seat]
        if s.get("temp_furiten") or s.get("riichi_furiten"):
            return True
        return is_furiten(s["hand"], s["melds"], self.mode, s["discards"])

    def _can_hu_with_yaku(
        self,
        seat: int,
        win_tile: Optional[str],
        tsumo: bool,
        loser: Optional[int] = None,
        chankan: bool = False,
    ) -> bool:
        s = self.seats[seat]
        if not can_win(s["hand"], s["melds"], self.mode, tile=None if tsumo else win_tile):
            return False
        if self.mode == "tw16":
            return True
        hand = list(s["hand"]) if tsumo else list(s["hand"]) + [win_tile]
        ctx = {
            "winner": seat,
            "loser": None if tsumo else loser,
            "dealer": self.dealer,
            "renchan": self.renchan,
            "seat_winds": self.seat_winds_map(),
            "round_wind": self.round_wind,
            "base": self.base,
            "unit": self.unit,
            "win_tile": win_tile,
            "listen": s.get("listen"),
            "riichi": {i: self.seats[i]["riichi"] for i in range(4)},
            "ippatsu": s.get("ippatsu"),
            "is_haitei": len(self.wall) == 0,
            "is_rinshan": self.rinshan if tsumo else False,
            "is_chankan": chankan,
            "dora": self._dora_tiles_from_indicators(self.dora_indicators),
            "ura": [],
        }
        res = score_jp(hand, s["melds"], ctx)
        return not res.get("error")

    def start_hand(self) -> None:
        """開局發牌。"""
        if self.match_over:
            return
        full = build_wall(self.mode, self.rng)
        dw = dead_wall_size(self.mode)
        self.dead = full[:dw]
        self.wall = full[dw:]
        self.dora_indicators = [self.dead[0]] if self.mode == "jp13" else []
        self.ura_indicators = []
        self.claims = []
        self.options = []
        self.claim_deadline = 0
        self.settle_deadline = 0
        self.settle_ready = []
        self.last_discard = None
        self.last_discard_seat = None
        self.rinshan = False
        self.wall_empty_draw = False
        self.hand_result = None
        self.kang_tile = None
        self.last_event = None
        self._bot_act_at.clear()

        start_n = 16 if self.mode == "tw16" else 13
        for s in range(4):
            seat = self.seats[s]
            seat["hand"] = []
            seat["melds"] = []
            seat["flowers"] = []
            seat["discards"] = []
            seat["riichi"] = False
            seat["riichi_discard_idx"] = -1
            seat["listen"] = False
            seat["ippatsu"] = False
            seat["furiten"] = False
            seat["temp_furiten"] = False
            seat["riichi_furiten"] = False
            seat["drawn"] = None

        for _ in range(start_n):
            for s in range(4):
                self.seats[s]["hand"].append(self.wall.pop())

        # 台麻：花牌換成牆尾
        if self.mode == "tw16":
            for s in range(4):
                self._replace_flowers(s)

        for s in range(4):
            self.seats[s]["hand"] = sort_tiles(self.seats[s]["hand"])

        self.turn = self.dealer
        self.phase = "draw"
        # 莊家先摸
        self.draw(self.dealer)

    def _live_wall_left(self) -> int:
        return len(self.wall)

    def _pop_wall_end(self) -> Optional[str]:
        """從牌牆末端（寶牌側／嶺上）補牌。"""
        if self.dead:
            # 嶺上：從死牆尾端取
            return self.dead.pop()
        if self.wall:
            return self.wall.pop(0)
        return None

    def _replace_flowers(self, seat: int) -> None:
        """把手牌中的花牌亮出，從牌牆末端補牌（補到花則繼續）。"""
        s = self.seats[seat]
        guard = 0
        while any(is_flower(t) for t in s["hand"]) and guard < 16:
            guard += 1
            flowers = [t for t in s["hand"] if is_flower(t)]
            s["hand"] = [t for t in s["hand"] if not is_flower(t)]
            for f in flowers:
                s["flowers"].append(f)
                rep = self._pop_wall_end()
                if rep is None:
                    return
                s["hand"].append(rep)

    def draw(self, seat: int) -> Optional[str]:
        """摸一張；回傳摸到的牌。台麻自動補花。"""
        if self.phase == "over" or self.match_over:
            return None
        if not self.wall:
            self.wall_empty_draw = True
            self.phase = "settle"
            self._settle_draw()
            return None
        tile = self.wall.pop()
        s = self.seats[seat]
        s["hand"].append(tile)
        s["temp_furiten"] = False
        self.turn = seat
        if self.mode == "tw16" and is_flower(tile):
            self._replace_flowers(seat)
            self._emit_event(seat, "flower", tile)
            tile = s["hand"][-1] if s["hand"] else tile
        s["drawn"] = tile
        self.phase = "discard"
        self.rinshan = False
        return tile

    def _pop_last_discard_of(self, seat: int, tile: str) -> None:
        ds = self.seats[seat]
        if ds["discards"] and ds["discards"][-1] == tile:
            popped_idx = len(ds["discards"]) - 1
            ds["discards"].pop()
            if ds.get("riichi_discard_idx") == popped_idx:
                ds["riichi_discard_idx"] = -2  # 宣言牌被鳴走：下一張打出的牌轉橫

    def discard(self, seat: int, tile: str, riichi: bool = False, listen: bool = False) -> dict:
        """打牌。回傳 {ok, claims_open?}。"""
        s = self.seats[seat]
        if tile not in s["hand"]:
            return {"ok": False, "error": "手牌無此張"}
        if s["riichi"]:
            # 已立直：只能摸切剛摸的牌
            if s.get("drawn") and s["drawn"] in s["hand"] and tile != s["drawn"]:
                return {"ok": False, "error": "立直中只能打出剛摸進的牌"}
        trial = list(s["hand"])
        trial.remove(tile)
        if riichi:
            if self.mode != "jp13" or not _is_closed(s["melds"]) or s["riichi"]:
                return {"ok": False, "error": "目前不能立直"}
            if not is_tenpai(trial, s["melds"], self.mode):
                return {"ok": False, "error": "打這張未聽牌，無法立直"}
        if listen and self.mode == "tw16" and not s["listen"]:
            if not is_tenpai(trial, s["melds"], self.mode):
                return {"ok": False, "error": "打這張未聽牌，無法宣告聽"}

        s["hand"] = sort_tiles(trial)
        s["drawn"] = None
        s["discards"].append(tile)
        self.last_discard = tile
        self.last_discard_seat = seat
        ev_kind = "discard"
        if riichi and self.mode == "jp13":
            s["riichi"] = True
            s["ippatsu"] = True
            s["riichi_discard_idx"] = len(s["discards"]) - 1
            ev_kind = "riichi"
        else:
            if s.get("riichi_discard_idx") == -2:
                s["riichi_discard_idx"] = len(s["discards"]) - 1
            if s["ippatsu"]:
                s["ippatsu"] = False
        if listen and self.mode == "tw16" and not s["listen"]:
            s["listen"] = True
            ev_kind = "listen"
        self._emit_event(seat, ev_kind, tile)
        # 更新捨牌振聽
        s["furiten"] = is_furiten(s["hand"], s["melds"], self.mode, s["discards"])

        # 蒐集可宣告選項（尚未確認）；逾時未宣告視同過
        self.options = []
        self.claims = []
        self.phase = "claim"
        now = int(time.time() * 1000)
        self.claim_deadline = now + MJ_ACTION_MS
        for i in range(4):
            if i == seat:
                continue
            hs = self.seats[i]
            if self._can_hu_with_yaku(i, tile, tsumo=False, loser=seat, chankan=False):
                if not self._is_seat_furiten(i):
                    self.options.append({"seat": i, "action": "hu", "tiles": [tile]})
            # 立直中／已聽不可吃、碰、明槓
            if hs.get("riichi") or hs.get("listen"):
                continue
            if can_pong(hs["hand"], tile):
                self.options.append({"seat": i, "action": "pong", "tiles": [tile, tile, tile]})
            kinds = can_kong(hs["hand"], tile, hs["melds"])
            if "minkong" in kinds:
                self.options.append({"seat": i, "action": "kong", "tiles": [tile] * 4})
            if i == (seat + 1) % 4:
                for opt in can_chow(hs["hand"], tile, True):
                    self.options.append({"seat": i, "action": "chow", "tiles": opt})

        if not self.options:
            self.phase = "draw"
            self.turn = (seat + 1) % 4
            self.turn_deadline = 0
            self.claim_deadline = 0
            return {"ok": True, "claims_open": False}
        return {"ok": True, "claims_open": True, "options": list(self.options)}

    def _claim_seats_pending(self) -> List[int]:
        """尚有可宣告選項、且還未表態的座位。"""
        declared = {c["seat"] for c in self.claims}
        return sorted({o["seat"] for o in self.options if o["seat"] not in declared})

    def _mark_missed_hu_furiten(self, seat: int) -> None:
        if self.mode != "jp13":
            return
        if any(o["seat"] == seat and o["action"] == "hu" for o in self.options):
            if self.seats[seat].get("riichi"):
                self.seats[seat]["riichi_furiten"] = True
            else:
                self.seats[seat]["temp_furiten"] = True

    def claim(self, seat: int, action: str, tiles: Optional[List[str]] = None) -> dict:
        """玩家宣告 hu/pong/kong/chow/pass。實際生效等 resolve_claims。"""
        if self.phase != "claim":
            return {"ok": False, "error": "非宣告階段"}
        my_opts = [o for o in self.options if o["seat"] == seat]
        if action == "pass":
            self._mark_missed_hu_furiten(seat)
            self.claims = [c for c in self.claims if c["seat"] != seat]
            self.claims.append({"seat": seat, "action": "pass"})
            if not self._claim_seats_pending():
                return self.resolve_claims()
            return {"ok": True, "pending": True}
        if action not in {o["action"] for o in my_opts}:
            return {"ok": False, "error": "不能宣告此動作"}
        if action != "hu":
            self._mark_missed_hu_furiten(seat)
        self.claims = [c for c in self.claims if c["seat"] != seat]
        entry = {"seat": seat, "action": action}
        matched = [o for o in my_opts if o["action"] == action]
        if tiles:
            want = sort_tiles(tiles)
            hit = next((o for o in matched if sort_tiles(o.get("tiles") or []) == want), None)
            if not hit:
                return {"ok": False, "error": "宣告牌組不合法"}
            entry["tiles"] = list(hit.get("tiles") or [])
        else:
            hit = matched[0] if matched else None
            if hit:
                entry["tiles"] = list(hit.get("tiles") or [])
            elif self.last_discard:
                entry["tiles"] = [self.last_discard]
        self.claims.append(entry)
        if not self._claim_seats_pending():
            return self.resolve_claims()
        return {"ok": True, "pending": True}

    def resolve_claims(self) -> dict:
        """依優先序胡＞碰／槓＞吃；胡採頭跳。只看已宣告（claims），未表態視同過。"""
        if self.phase != "claim":
            return {"ok": False, "error": "非宣告階段"}
        disc_seat = self.last_discard_seat
        tile = self.last_discard
        was_kang = bool(self.kang_tile)
        claims = [c for c in self.claims if c.get("action") != "pass"]
        # 未表態但原本能胡者也計同巡／立直振聽
        for sid in self._claim_seats_pending():
            self._mark_missed_hu_furiten(sid)
        self.claims = []
        self.options = []
        self.claim_deadline = 0
        if disc_seat is None or tile is None:
            self.kang_tile = None
            self.phase = "draw"
            return {"ok": True, "result": "none"}

        def order_key(c):
            return (c["seat"] - disc_seat - 1) % 4

        hus = sorted([c for c in claims if c["action"] == "hu"], key=order_key)
        if hus:
            win = hus[0]
            return self._do_hu(win["seat"], loser=disc_seat, win_tile=tile, tsumo=False)

        # 搶槓無人胡：加槓者補摸嶺上牌
        if was_kang:
            self.kang_tile = None
            return self._after_kong(disc_seat)

        kongs = [c for c in claims if c["action"] in ("kong", "minkong")]
        pongs = [c for c in claims if c["action"] == "pong"]
        if kongs or pongs:
            c = sorted(kongs + pongs, key=order_key)[0]
            return self._do_open_meld(c["seat"], "minkong" if c["action"] in ("kong", "minkong") else "pong", tile)

        chows = [c for c in claims if c["action"] == "chow"]
        if chows:
            c = chows[0]
            return self._do_chow(c["seat"], tile, c.get("tiles") or [])

        self.phase = "draw"
        self.turn = (disc_seat + 1) % 4
        self.turn_deadline = 0
        return {"ok": True, "result": "pass"}

    def _do_chow(self, seat: int, tile: str, tiles: List[str]) -> dict:
        s = self.seats[seat]
        use = tiles or (can_chow(s["hand"], tile, True) or [[]])[0]
        removed_tile = False
        for t in use:
            if t == tile and not removed_tile:
                removed_tile = True
                continue
            if t not in s["hand"]:
                return {"ok": False, "error": "吃牌失敗"}
            s["hand"].remove(t)
        self._pop_last_discard_of(self.last_discard_seat, tile)
        self._clear_all_ippatsu()
        s["melds"].append({"type": "chow", "tiles": sort_tiles(use), "from": self.last_discard_seat, "called": tile})
        s["hand"] = sort_tiles(s["hand"])
        s["drawn"] = None
        self.turn = seat
        self.phase = "discard"
        self.last_discard = None
        self._emit_event(seat, "chow", tile)
        return {"ok": True, "result": "chow", "seat": seat}

    def _do_open_meld(self, seat: int, typ: str, tile: str) -> dict:
        s = self.seats[seat]
        need = 3 if typ == "minkong" else 2
        have = s["hand"].count(tile)
        if have < need:
            return {"ok": False, "error": "碰槓失敗"}
        for _ in range(need):
            s["hand"].remove(tile)
        self._pop_last_discard_of(self.last_discard_seat, tile)
        self._clear_all_ippatsu()
        tiles = [tile] * (4 if typ == "minkong" else 3)
        s["melds"].append({"type": typ, "tiles": tiles, "from": self.last_discard_seat, "called": tile})
        s["hand"] = sort_tiles(s["hand"])
        s["drawn"] = None
        self.turn = seat
        self._emit_event(seat, "kong" if typ == "minkong" else "pong", tile)
        if typ == "minkong":
            return self._after_kong(seat)
        self.phase = "discard"
        self.last_discard = None
        return {"ok": True, "result": "pong", "seat": seat}

    def _after_kong(self, seat: int) -> dict:
        self.rinshan = True
        # 新寶牌指示（日麻：dead[0..4]）
        if self.mode == "jp13" and len(self.dora_indicators) < 5 and len(self.dead) > len(self.dora_indicators):
            self.dora_indicators.append(self.dead[len(self.dora_indicators)])
        tile = self._pop_wall_end()
        if tile is None:
            self._settle_draw()
            return {"ok": True, "result": "kong", "seat": seat, "draw": None}
        s = self.seats[seat]
        s["hand"].append(tile)
        if self.mode == "tw16" and is_flower(tile):
            self._replace_flowers(seat)
            self._emit_event(seat, "flower", tile)
            tile = s["hand"][-1] if s["hand"] else tile
        s["drawn"] = tile
        self.phase = "discard"
        self.turn = seat
        self.last_discard = None
        return {"ok": True, "result": "kong", "seat": seat, "draw": tile}

    def ankong(self, seat: int, tile: str) -> dict:
        s = self.seats[seat]
        if s["hand"].count(tile) < 4:
            return {"ok": False, "error": "無法暗槓"}
        if s.get("riichi"):
            # 立直暗槓：須為剛摸牌且不改變聽牌
            if s.get("drawn") != tile:
                return {"ok": False, "error": "立直中只能暗槓剛摸到的牌"}
            pre = list(s["hand"])
            pre.remove(tile)
            waits_before = set(win_waits(pre, s["melds"], self.mode))
            after_hand = [t for t in s["hand"] if t != tile]
            after_melds = list(s["melds"]) + [{"type": "ankong", "tiles": [tile] * 4, "from": None}]
            waits_after = set(win_waits(after_hand, after_melds, self.mode))
            if not waits_after or waits_after != waits_before:
                return {"ok": False, "error": "立直中暗槓不能改變聽牌"}
        for _ in range(4):
            s["hand"].remove(tile)
        self._clear_all_ippatsu()
        s["melds"].append({"type": "ankong", "tiles": [tile] * 4, "from": None})
        self._emit_event(seat, "kong", tile)
        return self._after_kong(seat)

    def kakang(self, seat: int, tile: str) -> dict:
        s = self.seats[seat]
        if s.get("riichi"):
            return {"ok": False, "error": "立直中無法加槓"}
        found = None
        for m in s["melds"]:
            if m.get("type") == "pong" and m.get("tiles") and m["tiles"][0] == tile:
                found = m
                break
        if not found or tile not in s["hand"]:
            return {"ok": False, "error": "無法加槓"}
        s["hand"].remove(tile)
        s["drawn"] = None
        found["type"] = "kakang"
        found["tiles"] = [tile] * 4
        self._clear_all_ippatsu()
        self._emit_event(seat, "kong", tile)
        self.kang_tile = tile
        self.options = []
        self.claims = []
        for i in range(4):
            if i == seat:
                continue
            if self._can_hu_with_yaku(i, tile, tsumo=False, loser=seat, chankan=True):
                if not self._is_seat_furiten(i):
                    self.options.append({"seat": i, "action": "hu", "tiles": [tile], "chankan": True})
        if self.options:
            self.phase = "claim"
            self.last_discard = tile
            self.last_discard_seat = seat
            self.claim_deadline = int(time.time() * 1000) + MJ_ACTION_MS
            return {"ok": True, "result": "kakang_wait", "options": list(self.options)}
        self.kang_tile = None
        return self._after_kong(seat)

    def tsumo_hu(self, seat: int) -> dict:
        s = self.seats[seat]
        win_tile = s.get("drawn") if s.get("drawn") in s["hand"] else (s["hand"][-1] if s["hand"] else None)
        if not can_win(s["hand"], s["melds"], self.mode, tile=None):
            return {"ok": False, "error": "不能自摸"}
        if self.mode == "jp13" and not self._can_hu_with_yaku(seat, win_tile, tsumo=True):
            return {"ok": False, "error": "無役"}
        return self._do_hu(seat, loser=None, win_tile=win_tile, tsumo=True)

    def _dora_tiles_from_indicators(self, indicators: Sequence[str]) -> List[str]:
        out = []
        for ind in indicators:
            if is_suited(ind):
                s, n = ind[0], int(ind[1])
                out.append(f"{s}{1 if n == 9 else n + 1}")
            elif ind.startswith("z"):
                n = int(ind[1])
                if n <= 4:
                    out.append(f"z{1 if n == 4 else n + 1}")
                else:
                    # 白發中
                    out.append({5: "z6", 6: "z7", 7: "z5"}[n])
        return out

    def _do_hu(self, seat: int, loser: Optional[int], win_tile: Optional[str], tsumo: bool) -> dict:
        s = self.seats[seat]
        hand = list(s["hand"])
        popped_discard = False
        if not tsumo and win_tile is not None:
            hand = hand + [win_tile]
            if loser is not None and not self.kang_tile:
                ds = self.seats[loser]
                if ds["discards"] and ds["discards"][-1] == win_tile:
                    ds["discards"].pop()
                    popped_discard = True

        ura_inds: List[str] = []
        if self.mode == "jp13" and s.get("riichi"):
            # dead[0..4] 為寶牌指示、dead[5..9] 為裏寶牌指示
            for idx in range(len(self.dora_indicators)):
                ui = 5 + idx
                if ui < len(self.dead):
                    ura_inds.append(self.dead[ui])
            self.ura_indicators = list(ura_inds)
        else:
            self.ura_indicators = []

        ctx = {
            "winner": seat,
            "loser": loser,
            "dealer": self.dealer,
            "renchan": self.renchan,
            "seat_winds": self.seat_winds_map(),
            "round_wind": self.round_wind,
            "base": self.base,
            "unit": self.unit,
            "win_tile": win_tile,
            "listen": s.get("listen"),
            "riichi": {i: self.seats[i]["riichi"] for i in range(4)},
            "ippatsu": s.get("ippatsu"),
            "is_haitei": len(self.wall) == 0,
            "is_rinshan": self.rinshan,
            "is_chankan": bool(self.kang_tile and not tsumo),
            "dora": self._dora_tiles_from_indicators(self.dora_indicators),
            "ura": self._dora_tiles_from_indicators(ura_inds) if ura_inds else [],
        }

        if self.mode == "tw16":
            result = score_tw(hand, s["melds"], s["flowers"], ctx)
        else:
            result = score_jp(hand, s["melds"], ctx)
            if result.get("error") == "無役":
                if popped_discard and loser is not None and win_tile:
                    self.seats[loser]["discards"].append(win_tile)
                if not tsumo:
                    self.phase = "draw"
                    self.turn = (self.last_discard_seat + 1) % 4 if self.last_discard_seat is not None else (seat + 1) % 4
                return {"ok": False, "error": "無役"}

        chips_before = {i: self.seats[i]["chips"] for i in range(4)}
        new_chips, actual_pay, match_over = apply_pay_actual(chips_before, result["pay"])
        for i in range(4):
            self.seats[i]["chips"] = new_chips[i]
        result["type"] = "hu"
        result["winner"] = seat
        result["loser"] = loser
        result["tsumo"] = tsumo
        result["win_tile"] = win_tile
        result["win_hand"] = sort_tiles(hand)
        result["win_melds"] = deepcopy(s["melds"])
        result["win_flowers"] = list(s["flowers"])
        if self.mode == "jp13":
            result["dora_indicators"] = list(self.dora_indicators)
            result["ura_indicators"] = list(ura_inds)
        result["pay"] = actual_pay
        result["match_over"] = match_over
        result["chips"] = new_chips
        self.match_over = match_over
        self.hand_result = result
        self.phase = "over" if match_over else "settle"
        self.settle_deadline = 0 if match_over else int(time.time() * 1000) + MJ_SETTLE_MS
        self.settle_ready = []

        self._advance_dealer(keep=(seat == self.dealer))
        self.kang_tile = None
        self._emit_event(seat, "tsumo" if tsumo else "ron", win_tile)
        return {"ok": True, "result": "hu", "seat": seat, "score": result}

    def _settle_draw(self) -> dict:
        """流局。"""
        tenpai = []
        for i in range(4):
            if is_tenpai(self.seats[i]["hand"], self.seats[i]["melds"], self.mode):
                tenpai.append(i)
        pay = score_exhaustive_draw(tenpai, self.base)
        chips_before = {i: self.seats[i]["chips"] for i in range(4)}
        new_chips, actual_pay, match_over = apply_pay_actual(chips_before, pay)
        for i in range(4):
            self.seats[i]["chips"] = new_chips[i]
        self._advance_dealer(keep=(self.dealer in tenpai))
        self.match_over = match_over
        self.hand_result = {
            "type": "draw",
            "tenpai": tenpai,
            "pay": actual_pay,
            "chips": new_chips,
            "match_over": match_over,
        }
        self.phase = "over" if match_over else "settle"
        self.settle_deadline = 0 if match_over else int(time.time() * 1000) + MJ_SETTLE_MS
        self.settle_ready = []
        self._emit_event(self.turn, "draw_end", None)
        return self.hand_result

    def settle_hand(self, **kwargs) -> dict:
        if self.hand_result:
            return self.hand_result
        return self._settle_draw()

    def replace_with_bot(self, seat: int, npc_profile: Optional[dict] = None) -> dict:
        """離席改機器人，保留手牌與籌碼。"""
        s = self.seats[seat]
        s["bot"] = True
        if npc_profile:
            s["name"] = npc_profile.get("name", s["name"])
            s["look"] = npc_profile.get("look", s["look"])
            if "cid" in npc_profile:
                s["cid"] = npc_profile["cid"]
        else:
            s["name"] = s.get("name") or f"機器人{seat+1}"
        return {"ok": True, "seat": seat, "hand": list(s["hand"])}

    def _ron_wait_has_yaku(self, seat: int, hand_pre: Sequence[str], win_tile: str) -> bool:
        if self.mode != "jp13":
            return True
        s = self.seats[seat]
        ctx = {
            "winner": seat,
            "loser": (seat + 1) % 4,
            "dealer": self.dealer,
            "renchan": self.renchan,
            "seat_winds": self.seat_winds_map(),
            "round_wind": self.round_wind,
            "base": self.base,
            "unit": self.unit,
            "win_tile": win_tile,
            "riichi": {i: self.seats[i]["riichi"] for i in range(4)},
            "ippatsu": False,
            "is_haitei": False,
            "is_rinshan": False,
            "is_chankan": False,
            "dora": [],
            "ura": [],
        }
        res = score_jp(list(hand_pre) + [win_tile], s["melds"], ctx)
        return not res.get("error")

    def public_view(self, viewer_seat: int) -> dict:
        """給某座位的公開視圖（隱藏他家手牌）。"""
        seats_view = []
        for i, s in enumerate(self.seats):
            view = {
                "melds": deepcopy(s["melds"]),
                "flowers": list(s["flowers"]),
                "discards": list(s["discards"]),
                "chips": s["chips"],
                "riichi": s["riichi"],
                "riichi_discard_idx": s.get("riichi_discard_idx", -1),
                "listen": s["listen"],
                "bot": s["bot"],
                "name": s["name"],
                "look": s["look"],
                "hand_count": len(s["hand"]),
            }
            if i == viewer_seat:
                view["hand"] = list(s["hand"])
                view["drawn"] = s.get("drawn")
                view["furiten"] = self._is_seat_furiten(i) if self.mode == "jp13" else False
            seats_view.append(view)

        can_tsumo = False
        can_ankong: List[str] = []
        can_kakang: List[str] = []
        riichi_discards: List[str] = []
        listen_discards: List[str] = []
        discard_waits: Dict[str, List[str]] = {}
        discard_wait_no_yaku: Dict[str, List[str]] = {}
        waits: List[str] = []
        wait_no_yaku: List[str] = []
        if 0 <= viewer_seat < len(self.seats):
            vs = self.seats[viewer_seat]
            if self.phase == "discard" and self.turn == viewer_seat:
                wt = vs.get("drawn") if vs.get("drawn") in vs["hand"] else (vs["hand"][-1] if vs["hand"] else None)
                can_tsumo = self._can_hu_with_yaku(viewer_seat, wt, tsumo=True)
                if vs.get("riichi"):
                    # 立直中只允許剛摸牌且不改聽的暗槓
                    d = vs.get("drawn")
                    if d and vs["hand"].count(d) >= 4:
                        pre = list(vs["hand"])
                        pre.remove(d)
                        wb = set(win_waits(pre, vs["melds"], self.mode))
                        ah = [t for t in vs["hand"] if t != d]
                        am = list(vs["melds"]) + [{"type": "ankong", "tiles": [d] * 4, "from": None}]
                        wa = set(win_waits(ah, am, self.mode))
                        if wa and wa == wb:
                            can_ankong = [d]
                else:
                    can_ankong = list_ankong_tiles(vs["hand"])
                    can_kakang = list_kakang_tiles(vs["hand"], vs["melds"])
                # 計算打出各張牌後的聽牌提示與無役警示
                closed = _is_closed(vs["melds"])
                for t in set(vs["hand"]):
                    if is_flower(t):
                        continue
                    tr = list(vs["hand"])
                    tr.remove(t)
                    ws = win_waits(tr, vs["melds"], self.mode)
                    if ws:
                        discard_waits[t] = ws
                        if self.mode == "jp13":
                            ny = [w for w in ws if not self._ron_wait_has_yaku(viewer_seat, tr, w)]
                            if ny:
                                discard_wait_no_yaku[t] = ny
                            if closed and not vs.get("riichi"):
                                riichi_discards.append(t)
                        elif self.mode == "tw16" and not vs.get("listen"):
                            listen_discards.append(t)
            else:
                waits = win_waits(vs["hand"], vs["melds"], self.mode)
                if self.mode == "jp13" and waits:
                    wait_no_yaku = [w for w in waits if not self._ron_wait_has_yaku(viewer_seat, vs["hand"], w)]

        return {
            "mode": self.mode,
            "base": self.base,
            "unit": self.unit,
            "turn": self.turn,
            "dealer": self.dealer,
            "renchan": self.renchan,
            "round_wind": self.round_wind,
            "phase": self.phase,
            "wall_left": len(self.wall),
            "dora_indicators": list(self.dora_indicators) if self.mode == "jp13" else [],
            "dora_tiles": self._dora_tiles_from_indicators(self.dora_indicators) if self.mode == "jp13" else [],
            "last_discard": self.last_discard,
            "last_discard_seat": self.last_discard_seat,
            "last_event": deepcopy(self.last_event),
            "claims": list(self.claims),
            "options": [o for o in self.options if o["seat"] == viewer_seat],
            "claim_deadline": self.claim_deadline,
            "turn_deadline": 0,
            "settle_deadline": self.settle_deadline,
            "settle_ready": list(self.settle_ready),
            "match_over": self.match_over,
            "hand_result": deepcopy(self.hand_result),
            "vote": deepcopy(self.vote),
            "seats": seats_view,
            "viewer": viewer_seat,
            "can_tsumo": can_tsumo,
            "can_ankong": can_ankong,
            "can_kakang": can_kakang,
            "riichi_discards": riichi_discards,
            "listen_discards": listen_discards,
            "discard_waits": discard_waits,
            "discard_wait_no_yaku": discard_wait_no_yaku,
            "waits": waits,
            "wait_no_yaku": wait_no_yaku,
        }

    def timeout(self, now_ms: int) -> Optional[dict]:
        """逾時：只有宣告（吃碰槓胡過）讀秒逾時自動過；不自動代打人類手牌。"""
        if self.phase == "claim" and self.claim_deadline and now_ms >= self.claim_deadline:
            for sid in self._claim_seats_pending():
                self._mark_missed_hu_furiten(sid)
                self.claims.append({"seat": sid, "action": "pass"})
            return {"action": "claim_timeout", "result": self.resolve_claims()}
        return None

    def tick_bot(self, now_ms: int) -> Optional[dict]:
        """若輪到機器人／宣告期，延遲後行動。回傳執行動作或 None。"""
        lo, hi = MJ_BOT_MS
        if self.phase == "discard" and self.seats[self.turn]["bot"]:
            if self.turn not in self._bot_act_at:
                self._bot_act_at[self.turn] = now_ms + self.rng.randint(lo, hi)
                return None
            if now_ms < self._bot_act_at[self.turn]:
                return None
            self._bot_act_at.pop(self.turn, None)
            s = self.seats[self.turn]
            wt = s.get("drawn") if s.get("drawn") in s["hand"] else (s["hand"][-1] if s["hand"] else None)
            if self._can_hu_with_yaku(self.turn, wt, tsumo=True):
                r = self.tsumo_hu(self.turn)
                if r.get("ok"):
                    return {"bot": self.turn, "action": "tsumo", "result": r}
            # 已立直：直接摸切，不拆聽
            if s.get("riichi") and s.get("drawn") and s["drawn"] in s["hand"]:
                tile = s["drawn"]
                r = self.discard(self.turn, tile, riichi=False)
                return {"bot": self.turn, "action": "discard", "tile": tile, "riichi": False, "result": r}
            tile = bot_discard(s["hand"], s["melds"], self.mode, furiten_tiles=None, discards=s["discards"])
            pre = list(s["hand"])
            if tile in pre:
                pre.remove(tile)
            riichi = False
            if self.mode == "jp13" and not s["riichi"] and bot_should_riichi(pre, s["melds"], self.mode, s["discards"]):
                riichi = True
            r = self.discard(self.turn, tile, riichi=riichi)
            return {"bot": self.turn, "action": "discard", "tile": tile, "riichi": riichi, "result": r}

        if self.phase == "claim":
            pending_bots = [sid for sid in self._claim_seats_pending() if self.seats[sid]["bot"]]
            acted = False
            last = None
            for sid in pending_bots:
                key = sid + 100
                if key not in self._bot_act_at:
                    self._bot_act_at[key] = now_ms + self.rng.randint(lo, hi)
                    continue
                if now_ms < self._bot_act_at[key]:
                    continue
                self._bot_act_at.pop(key, None)
                s = self.seats[sid]
                my_opts = [o for o in self.options if o["seat"] == sid]
                # 優先胡＞槓＞碰＞吃
                chosen = None
                for act in ("hu", "kong", "pong", "chow"):
                    hit = next((o for o in my_opts if o["action"] == act), None)
                    if not hit:
                        continue
                    if bot_should_claim(act, s["hand"], s["melds"], self.last_discard or "", self.mode,
                                        from_seat=self.last_discard_seat):
                        chosen = hit
                        break
                if chosen:
                    last = self.claim(sid, chosen["action"], chosen.get("tiles"))
                else:
                    last = self.claim(sid, "pass")
                acted = True
                if last and not last.get("pending"):
                    return {"bot": sid, "action": "claim", "result": last}
            if acted and not self._claim_seats_pending():
                return {"bot": "resolve", "result": last or self.resolve_claims()}
            # 宣告逾時
            to = self.timeout(now_ms)
            if to:
                return to
            return None

        if self.phase == "draw" and self.seats[self.turn]["bot"]:
            t = self.draw(self.turn)
            return {"bot": self.turn, "action": "draw", "tile": t}

        to = self.timeout(now_ms)
        if to:
            return to
        return None


# 匯出說明字串，供伺服器／文件引用
__all__ = [
    "WINDS", "MJ_ACTION_MS", "MJ_TURN_MS", "MJ_SETTLE_MS", "MJ_BOT_MS", "FAN_NAMES",
    "JP_HOST_SCORING_DOC", "TILE_NAMES",
    "build_wall", "is_flower", "sort_tiles",
    "can_win", "is_tenpai", "win_waits", "is_furiten",
    "can_chow", "can_pong", "can_kong",
    "score_tw", "score_jp", "score_exhaustive_draw", "apply_pay", "apply_pay_actual",
    "majority_yes",
    "bot_discard", "bot_should_claim", "bot_should_riichi",
    "MahjongMatch",
]
