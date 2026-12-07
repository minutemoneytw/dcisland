"""原本家具的放大重畫版（2026-12-07，使用者要求「桌子、鋼琴、壁爐、長椅改成合適的大小並重畫」）：全部 2×1 格（圖 32 px 寬）。
Canvas／配色沿用 gen_xmas（介面同 gen_assets 的 Canvas）。
FURN2_ITEMS：id → (w, h, 畫圖函式)
"""
import gen_xmas as gx
from gen_xmas import Canvas, hx, shade

BR = hx('#b4583e')


def table():   # 桌子：木桌，厚桌面＋裙板，四隻桌腳（2×1，32×24）
    w = hx('#a57c4e')
    cv = Canvas(32, 24)
    cv.rect(1, 5, 30, 9, w)
    cv.hline(1, 30, 5, shade(w, 1.3)); cv.hline(1, 30, 6, shade(w, 1.12))
    for x in range(3, 30, 5):                       # 木紋
        cv.hline(x, x + 2, 7, shade(w, .92))
    cv.hline(1, 30, 9, shade(w, .72))
    cv.rect(3, 10, 28, 11, shade(w, .8)); cv.hline(3, 28, 11, shade(w, .65))          # 桌面下的裙板
    for x0 in (2, 26):                               # 前面兩隻桌腳（粗）
        cv.rect(x0, 10, x0 + 3, 22, shade(w, .85)); cv.vline(x0, 10, 22, shade(w, 1.05)); cv.vline(x0 + 3, 10, 22, shade(w, .65)); cv.hline(x0, x0 + 3, 22, shade(w, .55))
    for x0 in (8, 22):                               # 後面兩隻（細、顏色更暗）
        cv.rect(x0, 12, x0 + 1, 20, shade(w, .62))
    cv.outline()
    return cv


def piano():   # 鋼琴：寬的黑色直立式鋼琴，譜架上一張樂譜、琴鍵、踏板（2×1，32×32）
    k = hx('#22222a')
    cv = Canvas(32, 32)
    cv.rect(1, 1, 30, 18, k)
    cv.rect(1, 1, 30, 3, shade(k, 1.9)); cv.hline(1, 30, 1, shade(k, 2.4))                  # 琴蓋的亮邊
    cv.rect(3, 5, 28, 15, shade(k, 1.25))                                                    # 面板
    cv.rect(7, 6, 24, 13, hx('#f0e6c8'))                                                     # 譜架上的樂譜
    for y in (8, 10, 12):
        cv.hline(9, 22, y, hx('#6a6a72'))
    for x in (10, 13, 16, 19, 21):
        cv.set(x, 9, k); cv.set(x + 1, 11, k)
    cv.rect(0, 19, 31, 21, shade(k, 1.4)); cv.hline(0, 31, 19, shade(k, 2.0))               # 琴鍵蓋
    cv.rect(2, 22, 29, 25, hx('#f4f0e4'))                                                    # 白鍵
    for x in range(5, 29, 3):
        cv.vline(x, 22, 25, hx('#c4c0b4'))
    for x in (4, 7, 13, 16, 19, 25, 28):                                                     # 黑鍵
        cv.rect(x, 22, x + 1, 24, k)
    cv.rect(2, 26, 29, 26, shade(k, .9))
    cv.rect(2, 27, 4, 30, shade(k, .8)); cv.rect(27, 27, 29, 30, shade(k, .8))             # 琴腳
    cv.rect(14, 27, 17, 28, hx('#c0a050'))                                                   # 踏板（金色）
    cv.outline()
    return cv


def fireplace():   # 壁爐：磚砌、石頭底座、爐台，爐膛裡燒著火（2×1，32×30）
    cv = Canvas(32, 30)
    cv.rect(2, 5, 29, 28, BR)
    for y in range(7, 28, 3):
        cv.hline(2, 29, y, shade(BR, .7))
        for x in range(3 + (y // 3 % 2) * 3, 29, 6):
            cv.vline(x, y - 2, y, shade(BR, .7))
    stone = hx('#8a8a92')
    cv.rect(0, 26, 31, 29, stone); cv.hline(0, 31, 26, shade(stone, 1.25)); cv.hline(0, 31, 29, shade(stone, .65))   # 石頭底座
    cv.rect(0, 2, 31, 5, hx('#8a5a34')); cv.hline(0, 31, 2, hx('#b07a44')); cv.hline(0, 31, 5, hx('#5a3a20'))      # 爐台
    cv.rect(9, 12, 22, 26, hx('#1c1214'))                                                                           # 爐膛
    cv.ellipse(15.5, 23, 5.5, 3.2, hx('#e8801a')); cv.ellipse(15.5, 21, 3.4, 4.6, hx('#f8c030')); cv.set(15, 18, hx('#fff0a0')); cv.set(16, 16, hx('#f8c030'))
    cv.rect(9, 24, 22, 26, hx('#5a4a3a')); cv.hline(10, 21, 24, hx('#7a6a50'))                                      # 柴
    cv.set(5, 1, hx('#d8c070')); cv.set(26, 1, hx('#d8c070'))
    cv.outline()
    return cv


def park_bench():   # 長椅：兩人座的公園木長椅，三條椅背板、鐵扶手與鐵腳（2×1，32×20）
    w = hx('#b8864e'); iron = hx('#4a4e58')
    cv = Canvas(32, 20)
    for y in (2, 5, 8):                                                                       # 椅背三條板
        cv.rect(2, y, 29, y + 1, w); cv.hline(2, 29, y, shade(w, 1.25)); cv.hline(2, 29, y + 1, shade(w, .8))
    cv.rect(1, 2, 3, 13, iron); cv.rect(28, 2, 30, 13, iron)                                   # 兩側立柱（兼扶手）
    cv.rect(0, 11, 31, 13, w); cv.hline(0, 31, 11, shade(w, 1.3)); cv.hline(0, 31, 13, shade(w, .65))   # 椅面
    for x in (10, 21):
        cv.vline(x, 11, 13, shade(w, .8))                                                     # 板縫
    cv.rect(3, 14, 5, 18, iron); cv.rect(26, 14, 28, 18, iron); cv.rect(14, 14, 17, 17, shade(iron, .85))   # 椅腳
    cv.outline()
    return cv


FURN2_ITEMS = {
    'table': (2, 1, table),
    'piano': (2, 1, piano),
    'fireplace': (2, 1, fireplace),
    'park_bench': (2, 1, park_bench),
}


# ---------------------------------------------------------------------------
# 朝左／右（dir 1／3）：2×1 的家具轉過來變 1×2（manifest rotSwap），長邊沿著畫面上下。畫成「從斜上方看」：長長的頂面往上延伸、靠近畫面下方的那一端露出端面（高度）。
# 圖寬 16；朝右＝朝左的鏡像（由 gen_assets 的 furn_variants 處理）。
# ---------------------------------------------------------------------------
def _top(cv, x0, x1, y0, y1, c, hi=True):
    cv.rect(x0, y0, x1, y1, c)
    if hi:
        cv.vline(x0, y0, y1, shade(c, 1.25)); cv.hline(x0, x1, y0, shade(c, 1.15)); cv.vline(x1, y0, y1, shade(c, .75))


def table_side():   # 桌子（端面）：桌面往上延伸 32、近端露出桌面厚度與兩隻腳（16×46）
    w = hx('#a57c4e'); cv = Canvas(16, 46)
    _top(cv, 1, 14, 0, 31, w)
    for y in range(4, 31, 6):
        cv.hline(3, 12, y, shade(w, .92))                         # 木紋
    cv.rect(1, 32, 14, 35, shade(w, .8)); cv.hline(1, 14, 32, shade(w, 1.05)); cv.hline(1, 14, 35, shade(w, .6))   # 桌面厚度（近端）
    for x0 in (1, 12):
        cv.rect(x0, 36, x0 + 2, 44, shade(w, .8)); cv.vline(x0, 36, 44, shade(w, 1.0)); cv.hline(x0, x0 + 2, 44, shade(w, .55))
    cv.outline(); return cv


def piano_side():   # 鋼琴（端面）：黑色琴蓋往上延伸 32，左緣一排琴鍵，近端是黑色側板與琴腳（16×48）
    k = hx('#22222a'); cv = Canvas(16, 48)
    _top(cv, 2, 14, 0, 31, k)
    cv.vline(3, 2, 29, hx('#f4f0e4'))                              # 琴鍵（從上面看）
    for y in range(4, 29, 3):
        cv.set(3, y, k)
    cv.rect(6, 3, 12, 14, hx('#f0e6c8')); cv.hline(7, 11, 6, hx('#6a6a72')); cv.hline(7, 11, 9, hx('#6a6a72'))   # 譜架上的樂譜
    cv.rect(2, 32, 14, 42, shade(k, 1.3)); cv.hline(2, 14, 32, shade(k, 2.0)); cv.vline(2, 32, 42, shade(k, 1.7)); cv.vline(14, 32, 42, shade(k, .8))   # 近端側板
    cv.rect(3, 43, 5, 46, shade(k, .8)); cv.rect(11, 43, 13, 46, shade(k, .8)); cv.rect(7, 44, 9, 45, hx('#c0a050'))   # 琴腳與踏板
    cv.outline(); return cv


def fireplace_side():   # 壁爐（端面）：爐台往上延伸 32，近端是磚砌的側面與石頭底座（16×46）
    cv = Canvas(16, 46); wood = hx('#8a5a34')
    _top(cv, 1, 14, 0, 31, wood)
    for y in range(3, 31, 5):
        cv.hline(2, 13, y, shade(wood, .85))
    cv.rect(2, 4, 13, 12, hx('#7a4030')); cv.rect(3, 5, 12, 11, BR)    # 爐台上面露出的煙囪磚
    for y in (7, 10): cv.hline(3, 12, y, shade(BR, .7))
    cv.rect(2, 32, 13, 42, BR)
    for y in range(34, 42, 3):
        cv.hline(2, 13, y, shade(BR, .7))
        for x in range(3 + (y // 3 % 2) * 3, 13, 6): cv.vline(x, y - 2, y, shade(BR, .7))
    stone = hx('#8a8a92'); cv.rect(0, 42, 15, 45, stone); cv.hline(0, 15, 42, shade(stone, 1.25)); cv.hline(0, 15, 45, shade(stone, .65))
    cv.outline(); return cv


def bench_side():   # 長椅（端面）：椅面往上延伸 32，右邊一條高起來的椅背，近端是椅腳與扶手（16×40）
    w = hx('#b8864e'); iron = hx('#4a4e58'); cv = Canvas(16, 40)
    _top(cv, 3, 11, 2, 31, w)
    for y in range(8, 31, 7):
        cv.hline(3, 11, y, shade(w, .75))                          # 板縫
    _top(cv, 11, 14, 0, 29, shade(w, .9))                          # 椅背（右側高起來的一條）
    cv.rect(3, 32, 11, 34, shade(w, .8)); cv.hline(3, 11, 32, shade(w, 1.1)); cv.hline(3, 11, 34, shade(w, .6))   # 近端的椅面厚度
    cv.rect(2, 28, 3, 38, iron); cv.rect(12, 28, 14, 38, iron)    # 近端的扶手立柱
    cv.rect(4, 35, 5, 38, iron); cv.rect(9, 35, 10, 38, iron)
    cv.outline(); return cv


FURN2_SIDES = {'table': table_side, 'piano': piano_side, 'fireplace': fireplace_side, 'park_bench': bench_side}
