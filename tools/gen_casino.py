"""和平島賭場小廳（隱藏區）的重新繪製（2026-12-07，使用者要求「用色混亂、盆栽不像盆栽、紅龍不像紅龍、霓虹字不像，重新繪製及規劃，保留華麗感」）。

配色規則（只用這幾組，不再各自亂配）：
  底＝深酒紅（WINE）＋金（GOLD）＋暖黑木（WOOD／INK）；霓虹色只出現在「機台招牌」與跑馬燈，且每塊招牌只用一個色相。
Canvas／hx／shade 自帶一份（介面同 gen_assets 的 Canvas），不依賴別的檔。座標一律是「美術像素」（1 格＝16 px，畫面再 ×2）。
"""
import math

T8 = (0, 0, 0, 0)
OUT = (40, 32, 30, 255)


def hx(s):
    s = s.lstrip('#')
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), 255)


def shade(c, k):
    return (max(0, min(255, int(c[0] * k))), max(0, min(255, int(c[1] * k))), max(0, min(255, int(c[2] * k))), 255)


class Canvas:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.buf = [[T8] * w for _ in range(h)]

    def set(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h and len(c) == 4:
            self.buf[y][x] = c

    def rect(self, x0, y0, x1, y1, c):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.set(x, y, c)

    def hline(self, x0, x1, y, c):
        self.rect(x0, y, x1, y, c)

    def vline(self, x, y0, y1, c):
        self.rect(x, y0, x, y1, c)

    def ellipse(self, cx, cy, rx, ry, c):
        for y in range(math.ceil(cy - ry), math.floor(cy + ry) + 1):
            for x in range(math.ceil(cx - rx), math.floor(cx + rx) + 1):
                if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0:
                    self.set(x, y, c)

    def get(self, x, y):
        return self.buf[y][x]

    def outline(self, oc=OUT):
        marks = []
        for y in range(self.h):
            for x in range(self.w):
                if self.buf[y][x][3] == 0:
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        xx, yy = x + dx, y + dy
                        if 0 <= xx < self.w and 0 <= yy < self.h and self.buf[yy][xx][3] != 0:
                            marks.append((x, y))
                            break
        for x, y in marks:
            self.buf[y][x] = oc

INK = hx('#100c0a')
WINE_D, WINE, WINE_L, ROSE = hx('#2a0a14'), hx('#4a1424'), hx('#62192f'), hx('#8a3050')
GOLD, GOLD_H, GOLD_D, GOLD_DD = hx('#f2c438'), hx('#fff2a0'), hx('#a86e14'), hx('#5e3c0c')
WOOD, WOOD_D, WOOD_L = hx('#3a2416'), hx('#24160e'), hx('#5a3a22')
WARM = hx('#ffe39a')
HOT = (255, 252, 236, 255)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3)) + (255,)


# ---------------------------------------------------------------- 地板
def carpet(W, H, aisle_y, aisle_h, door_x, door_w, borders, mats=()):
    """整間地毯：酒紅底＋淡菱格；橫向走道（深色、金邊、菱形）＋從門洞進來的縱向走道。
    borders＝[(y0, y1)] 幾條「金邊絨毯區」（拉霸區、牌桌區的鑲邊）。"""
    cv = Canvas(W, H)
    cv.rect(0, 0, W - 1, H - 1, WINE)
    for y in range(H):                                   # 淡菱格（斜線，每 16 px 一條）
        for x in range(W):
            if (x + y) % 16 == 0 or (x - y) % 16 == 0:
                cv.set(x, y, WINE_L)
    for y in range(8, H, 16):                            # 菱格交點的小金點
        for x in range(8, W, 32):
            cv.set(x, y, GOLD_D)
    for y0, y1 in borders:                               # 區域鑲邊：金線＋內側深線
        cv.rect(3, y0, W - 4, y0, GOLD_D); cv.rect(3, y1, W - 4, y1, GOLD_D)
        cv.rect(3, y0, 3, y1, GOLD_D); cv.rect(W - 4, y0, W - 4, y1, GOLD_D)
        cv.rect(5, y0 + 2, W - 6, y0 + 2, WINE_D); cv.rect(5, y1 - 2, W - 6, y1 - 2, WINE_D)

    def runner(x0, y0, x1, y1):                          # 走道：深底、雙金邊、中線菱形
        cv.rect(x0, y0, x1, y1, WINE_D)
        cv.rect(x0, y0, x1, y0, GOLD); cv.rect(x0, y1, x1, y1, GOLD)
        cv.rect(x0, y0, x0, y1, GOLD); cv.rect(x1, y0, x1, y1, GOLD)
        cv.rect(x0 + 2, y0 + 2, x1 - 2, y0 + 2, GOLD_D); cv.rect(x0 + 2, y1 - 2, x1 - 2, y1 - 2, GOLD_D)
        cv.rect(x0 + 2, y0 + 2, x0 + 2, y1 - 2, GOLD_D); cv.rect(x1 - 2, y0 + 2, x1 - 2, y1 - 2, GOLD_D)
    runner(2, aisle_y, W - 3, aisle_y + aisle_h - 1)
    dx0, dx1 = door_x, door_x + door_w - 1
    cv.rect(dx0, aisle_y + aisle_h - 2, dx1, H - 1, WINE_D)         # 縱向走道（蓋掉牌桌區鑲邊，接到門）
    cv.rect(dx0, aisle_y + aisle_h - 1, dx0, H - 1, GOLD); cv.rect(dx1, aisle_y + aisle_h - 1, dx1, H - 1, GOLD)
    cv.rect(dx0 + 2, aisle_y + aisle_h - 1, dx0 + 2, H - 1, GOLD_D); cv.rect(dx1 - 2, aisle_y + aisle_h - 1, dx1 - 2, H - 1, GOLD_D)

    for mx, my in mats:                                  # 機台前的地墊：金色腳墊（金邊、亮面、白熱中心）
        cv.rect(mx - 10, my - 1, mx + 9, my + 9, hx('#6a4010'))
        cv.rect(mx - 9, my, mx + 8, my + 8, hx('#e8b44a'))
        cv.rect(mx - 6, my + 2, mx + 5, my + 6, hx('#fff0a8'))
        cv.hline(mx - 9, mx + 8, my, hx('#fff6c8')); cv.hline(mx - 6, mx + 5, my + 4, (255, 252, 236, 255))
    return cv


# ---------------------------------------------------------------- 北牆
def wall(W, sconce_xs=()):
    """北牆（高 3 格＝48 px）：頂上跑馬燈（一律暖白燈泡明暗交替）、酒紅壁布、金色腰線、暗木護牆。"""
    H = 48
    cv = Canvas(W, H)
    cv.rect(0, 0, W - 1, H - 1, WOOD_D)
    # 跑馬燈：黑槽、金唇、每 6 px 一顆圓燈泡（亮／暗交替）
    cv.rect(0, 0, W - 1, 8, INK)
    cv.hline(0, W - 1, 0, GOLD_D); cv.hline(0, W - 1, 7, GOLD); cv.hline(0, W - 1, 8, GOLD_D)
    for i, x in enumerate(range(5, W - 3, 6)):
        on = i % 2 == 0
        c = WARM if on else shade(WARM, .45)
        cv.rect(x - 1, 2, x + 1, 5, shade(c, .8) if on else shade(c, .6))
        cv.rect(x, 3, x, 4, HOT if on else shade(c, 1.1))
    # 酒紅壁布：寬直條紋，條紋邊上一道細金線，每條中間一個小金花
    cv.rect(0, 9, W - 1, 31, WINE)
    for x0 in range(0, W, 16):
        cv.rect(x0 + 8, 9, x0 + 15, 31, shade(WINE, .82))
        cv.vline(x0, 9, 31, GOLD_DD)
        cv.set(x0 + 4, 20, GOLD_D); cv.set(x0 + 3, 20, WINE_L); cv.set(x0 + 5, 20, WINE_L)
        cv.set(x0 + 4, 19, WINE_L); cv.set(x0 + 4, 21, WINE_L)
        cv.set(x0 + 12, 20, GOLD_DD)
    cv.hline(0, W - 1, 9, GOLD_DD)
    # 金色腰線＋暗木護牆
    cv.rect(0, 32, W - 1, 33, GOLD_D); cv.hline(0, W - 1, 32, GOLD_H); cv.hline(0, W - 1, 33, GOLD)
    for x0 in range(0, W, 16):
        cv.rect(x0, 34, x0 + 15, 45, WOOD)
        cv.vline(x0, 34, 45, INK)
        cv.rect(x0 + 2, 36, x0 + 13, 43, shade(WOOD, .78))
        cv.hline(x0 + 2, x0 + 13, 36, WOOD_L); cv.hline(x0 + 2, x0 + 13, 43, shade(WOOD, .55))
    cv.rect(0, 46, W - 1, 47, INK); cv.hline(0, W - 1, 46, hx('#3a2418'))
    return cv


# ---------------------------------------------------------------- 霓虹招牌
_HAN = {   # 9×9 點陣字：BoutiqueBitmap 9×9（SIL OFL 1.1，見 docs/assets-license.md），只留招牌用到的字
    '大': (
        '....#....',
        '....#....',
        '#########',
        '....#....',
        '....#....',
        '....#....',
        '...#.#...',
        '..#...#..',
        '##.....##',
    ),
    '漁': (
        '#...####.',
        '.#.#..#..',
        '..#######',
        '#..#..#.#',
        '.#.######',
        '...#..#.#',
        '...######',
        '.#..#..#.',
        '#.#..#..#',
    ),
    '老': (
        '....#....',
        '.########',
        '....#..#.',
        '....#.#..',
        '#########',
        '...#.....',
        '..######.',
        '.#.#....#',
        '...######',
    ),
    '虎': (
        '....###..',
        '.########',
        '.#..#...#',
        '.######..',
        '.#..#...#',
        '#...#####',
        '#..#..#..',
        '...#..#.#',
        '.##...###',
    ),
    '小': (
        '....#....',
        '....#....',
        '.#..#..#.',
        '.#..#..#.',
        '.#..#...#',
        '#...#...#',
        '#...#...#',
        '....#....',
        '...##....',
    ),
    '瑪': (
        '....#####',
        '###.#.#..',
        '.#..#####',
        '.#..#.#..',
        '###.#.#..',
        '.#..#####',
        '.#......#',
        '###.#.#.#',
        '...#.#.##',
    ),
    '莉': (
        '..#...#..',
        '#########',
        '......#..',
        '#####...#',
        '..#...#.#',
        '#######.#',
        '..##..#.#',
        '.##.#...#',
        '#.#..#.##',
    ),
    '賽': (
        '....#....',
        '#########',
        '#..#.#..#',
        '.#######.',
        '..#...#..',
        '.#######.',
        '#.#...#.#',
        '..#####..',
        '##.....##',
    ),
    '特': (
        '..#...#..',
        '#.#.#####',
        '####..#..',
        '#.#.#####',
        '..#.....#',
        '..#######',
        '###.....#',
        '..#.#...#',
        '..#..#.##',
    ),
    '火': (
        '....#....',
        '....#...#',
        '.#..#..#.',
        '#...#.#..',
        '....#....',
        '....##...',
        '...#..#..',
        '..#....#.',
        '##......#',
    ),
    '焰': (
        '..#..####',
        '#.#..#..#',
        '#.#.#..#.',
        '#.##..#..',
        '..#.##.##',
        '.#.##...#',
        '.#..##.##',
        '#...#...#',
        '#...#####',
    ),
    '山': (
        '....#....',
        '....#....',
        '#...#...#',
        '#...#...#',
        '#...#...#',
        '#...#...#',
        '#...#...#',
        '#...#...#',
        '#########',
    ),
}


def _lit(cv, pts, hue, shadow=True):
    """把一組像素當霓虹燈管畫：燈管＝亮色，白熱燈芯在筆畫中段，右下一格暗影（不暈開）。"""
    pts = set(pts)
    if shadow:
        for x, y in pts:
            for dx, dy in ((1, 1), (1, 0), (0, 1)):
                p = (x + dx, y + dy)
                if p not in pts and cv.get(*p)[3] != 0 and cv.get(*p) == PLAQUE_C:
                    cv.set(p[0], p[1], shade(hue, .38))
    for x, y in pts:
        horiz = (x - 1, y) in pts and (x + 1, y) in pts
        vert = (x, y - 1) in pts and (x, y + 1) in pts
        cv.set(x, y, lerp(hue, HOT, .75) if (horiz or vert) else hue)


PLAQUE_C = hx('#14090d')


def sign(text, hue):
    """機台霓虹招牌：黑底金框的小牌子，中間是 9×9 點陣字（燈管一格寬、不加暗影，字才不會糊）。"""
    gw, gap = 9, 1
    tw = len(text) * (gw + gap) - gap
    W, H = tw + 12, 9 + 8
    cv = Canvas(W, H)
    cv.rect(1, 1, W - 2, H - 2, GOLD_D)                         # 金框（兩層）
    cv.rect(2, 2, W - 3, H - 3, GOLD)
    cv.hline(2, W - 3, 2, GOLD_H); cv.vline(2, 2, H - 3, GOLD_H)
    cv.rect(3, 3, W - 4, H - 4, PLAQUE_C)
    for x, y in ((1, 1), (W - 2, 1), (1, H - 2), (W - 2, H - 2)):   # 四角削掉
        cv.set(x, y, (0, 0, 0, 0))
    pts = set()
    for i, chh in enumerate(text):
        for y, row in enumerate(_HAN[chh]):
            for x, ch in enumerate(row):
                if ch == '#':
                    pts.add((6 + i * (gw + gap) + x, 4 + y))
    _lit(cv, pts, hue, shadow=False)
    cv.outline((12, 8, 10, 255))
    return cv


# ---------------------------------------------------------------- 壁燈
def sconce():
    """壁燈（牆上的小燈籠）：黑鐵牆板、短臂、金框玻璃罩裡一團暖光。比紅龍的金柱寬、顏色是暖黃，不會看成柱子。"""
    cv = Canvas(12, 22)
    cv.rect(4, 0, 7, 3, hx('#2a2420')); cv.hline(4, 7, 0, hx('#6a5c50'))
    cv.vline(5, 4, 6, GOLD_D); cv.vline(6, 4, 6, GOLD_DD)
    cv.rect(2, 7, 9, 8, GOLD); cv.hline(2, 9, 7, GOLD_H); cv.hline(2, 9, 8, GOLD_D)         # 上蓋
    cv.rect(2, 9, 9, 17, WARM)                                                                # 玻璃罩（暖光）
    cv.rect(3, 10, 8, 16, lerp(WARM, HOT, .6)); cv.rect(4, 12, 7, 15, HOT)
    cv.vline(2, 9, 17, GOLD_D); cv.vline(9, 9, 17, GOLD_D)                                    # 金框
    cv.vline(5, 9, 9, GOLD_D)
    cv.rect(3, 18, 8, 19, GOLD); cv.hline(3, 8, 18, GOLD_H); cv.hline(3, 8, 19, GOLD_D)      # 底座
    cv.set(5, 20, GOLD_D); cv.set(6, 20, GOLD_DD)
    cv.outline((16, 10, 8, 255))
    return cv


# ---------------------------------------------------------------- 紅龍（絨繩圍欄）
def rope(W, segs):
    """金色立柱＋酒紅絨繩（兩柱之間往下垂的弧線）。segs＝[(x_start, x_end)]，每段兩端各一根柱、柱距 ≤ 56 px。
    高 20 px：柱高 18、底座一格寬。"""
    H = 20
    cv = Canvas(W, H)
    vel, vel_l, vel_d = hx('#b3202e'), hx('#e8606c'), hx('#5e0f1c')
    posts_x = []
    for a, b in segs:
        n = max(1, -(-(b - a) // 52))
        xs = [round(a + (b - a) * i / n) for i in range(n + 1)]
        for i in range(n):
            x0, x1 = xs[i], xs[i + 1]
            for x in range(x0, x1 + 1):
                t = (x - x0) / max(1, x1 - x0)
                sag = 2 + int(round(4 * (1 - (2 * t - 1) ** 2)))     # 繩兩端接柱頂下方 2 px，中間垂 4 px
                y = 3 + sag
                cv.set(x, y - 1, vel_l); cv.set(x, y, vel); cv.set(x, y + 1, vel); cv.set(x, y + 2, vel_d)
        posts_x += xs

    def post(x):
        cv.rect(x - 1, 3, x + 1, 15, GOLD_D); cv.vline(x - 1, 3, 15, GOLD_H); cv.vline(x, 3, 15, GOLD)   # 柱身
        cv.rect(x - 2, 1, x + 2, 3, GOLD); cv.hline(x - 1, x + 1, 0, GOLD); cv.set(x - 1, 1, GOLD_H); cv.set(x, 0, GOLD_H)   # 圓頭
        cv.rect(x - 3, 15, x + 3, 17, GOLD_D); cv.hline(x - 3, x + 3, 15, GOLD); cv.rect(x - 2, 18, x + 2, 18, GOLD_DD)  # 底座
        cv.rect(x - 2, 7, x + 2, 8, GOLD)                                                                      # 繩環
    for x in sorted(set(posts_x)):
        post(x)
    cv.outline((16, 10, 8, 255))
    return cv
