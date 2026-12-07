"""聖誕家具（2026-12-07，使用者要求「增加一些聖誕家具，不限於 1×1」）的像素圖，程式畫。

圖的規格同其他家具（tools/gen_assets.py 的 FURN_MANIFEST）：1 格＝16 px 寬（顯示時 ×2）；高度可以比 h×16 高（高出來的部分往上伸，底邊對齊格子底）。
這個檔自帶一個很小的 Canvas（跟 gen_assets 的 Canvas 同介面：buf／set／rect／ellipse／outline／get），先只用來出預覽；登記時再接到 gen_assets 的 furniture 清單。

XMAS_ITEMS：id → (名稱, 格寬 w, 格高 h, 畫圖函式)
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


GREEN, GREEN_L, GREEN_D = hx('#2f7a3a'), hx('#4aa04a'), hx('#1f5a2c')
SNOW, SNOW_S = hx('#f4f8ff'), hx('#c4d4e8')
RED, RED_L, RED_D = hx('#c8323a'), hx('#e0525a'), hx('#8a1e28')
GOLD, GOLD_D = hx('#f0c040'), hx('#b88a20')
BROWN, BROWN_L, BROWN_D = hx('#8a5a34'), hx('#b07a44'), hx('#5a3a20')
BLUE, BLUE_L = hx('#3a6ac8'), hx('#7aa0f0')


def _box(cv, x0, y0, x1, y1, body, ribbon):
    """一個禮物盒：body 盒身、ribbon 緞帶（十字）、頂上一個蝴蝶結。"""
    cv.rect(x0, y0, x1, y1, body)
    cv.hline(x0, x1, y0, shade(body, 1.25))
    cv.vline(x1, y0, y1, shade(body, .75))
    mx = (x0 + x1) // 2
    cv.vline(mx, y0, y1, ribbon)
    my = (y0 + y1) // 2
    cv.hline(x0, x1, my, ribbon)
    cv.set(mx - 1, y0 - 1, ribbon)
    cv.set(mx + 1, y0 - 1, ribbon)
    cv.set(mx, y0 - 1, shade(ribbon, 1.2))


# ---------------------------------------------------------------------------
def xmas_tree():   # 聖誕樹：三層綠色的樹、積雪、彩球與燈串、金色星星，樹下一圈小禮物（2×2 格，圖 32×56）
    cv = Canvas(32, 56)
    cx = 15.5
    # 樹幹與花盆
    cv.rect(14, 46, 17, 50, BROWN_D)
    cv.rect(11, 50, 20, 53, RED_D)
    cv.hline(11, 20, 50, RED)
    # 三層樹冠（越下面越寬）
    layers = [(8, 22, 6.0), (17, 34, 9.5), (28, 46, 13.5)]   # (頂 y, 底 y, 底部半寬)
    for (t, b, hw) in layers:
        for y in range(t, b + 1):
            k = (y - t) / float(b - t)
            half = 1.5 + (hw - 1.5) * k
            x0, x1 = int(round(cx - half + .5)), int(round(cx + half - .5))
            cv.hline(x0, x1, y, GREEN if (y + x0) % 3 else GREEN_L)
            cv.set(x0, y, GREEN_D); cv.set(x1, y, GREEN_D)
        for x in range(int(cx - hw), int(cx + hw) + 1):   # 每層下緣：鋸齒
            if x % 2 == 0:
                cv.set(x, b + 1, GREEN_D)
    # 右側陰影
    for y in range(10, 47):
        for x in range(32):
            if cv.get(x, y) == GREEN and x > cx + 2 + (y - 10) * 0.12 and (x + y) % 2 == 0:
                cv.set(x, y, GREEN_D)
    # 積雪：每層上緣一點白
    for (t, b, hw) in layers:
        for x in range(int(cx - 2), int(cx + 3)):
            cv.set(x, t + 1, SNOW)
        cv.set(int(cx) - 3 + 1, t + 3, SNOW); cv.set(int(cx) + 3, t + 5, SNOW_S)
    # 燈串：斜斜 S 形的黃色小燈
    pts = [(13, 14), (18, 17), (11, 22), (20, 25), (9, 30), (22, 33), (7, 38), (24, 41), (6, 45), (25, 46)]
    for i, (x, y) in enumerate(pts):
        cv.set(x, y, GOLD if i % 2 == 0 else hx('#fff0a0'))
    # 彩球
    for (x, y, c) in [(15, 19, RED), (11, 27, BLUE_L), (19, 28, RED), (15, 34, GOLD), (9, 41, RED), (22, 37, BLUE_L), (14, 43, BLUE_L), (19, 44, GOLD)]:
        cv.set(x, y, c); cv.set(x + 1, y, shade(c, .8)); cv.set(x, y + 1, shade(c, .8)); cv.set(x, y, shade(c, 1.2))
    # 星星
    sx, sy = 15, 2
    for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1), (-1, 1), (2, 1), (0, -1), (1, -1), (0, 2), (1, 2), (-1, 2), (2, 2), (0, 3), (1, 3)]:
        cv.set(sx + dx, sy + 2 + dy, GOLD)
    cv.set(sx, sy + 2, hx('#fff0a0'))
    # 樹下的禮物
    _box(cv, 3, 48, 9, 54, RED, GOLD)
    _box(cv, 22, 49, 28, 54, BLUE, hx('#f4f8ff'))
    _box(cv, 25, 45, 29, 49, GOLD, RED)
    cv.outline()
    return cv


def xmas_gifts():   # 禮物堆（1×1，16×20）
    cv = Canvas(16, 20)
    _box(cv, 1, 11, 9, 18, RED, GOLD)
    _box(cv, 9, 13, 14, 18, BLUE, SNOW)
    _box(cv, 3, 4, 8, 10, GOLD, RED)
    cv.set(12, 12, hx('#fff0a0'))
    cv.outline()
    return cv


def snowman():   # 雪人：三顆雪球、紅圍巾、紅帽子、胡蘿蔔鼻（1×1，16×26）
    cv = Canvas(16, 26)
    cv.ellipse(8, 20, 6, 4.6, SNOW)
    cv.ellipse(8, 12.5, 4.4, 4, SNOW)
    cv.ellipse(8, 6.5, 3.6, 3.4, SNOW)
    for (x, y) in ((11, 21), (12, 20), (10, 22), (10, 14), (11, 13), (7, 8), (10, 7)):   # 陰影
        cv.set(x, y, SNOW_S)
    cv.rect(5, 10, 11, 11, RED); cv.rect(10, 11, 11, 15, RED); cv.set(10, 15, RED_D); cv.hline(5, 11, 11, RED_D)   # 圍巾
    cv.set(7, 6, OUT); cv.set(10, 6, OUT)          # 眼睛
    cv.set(8, 7, hx('#f08a2a')); cv.set(9, 7, hx('#f08a2a')); cv.set(10, 8, hx('#f08a2a'))   # 鼻子
    for x in (6, 7, 9, 10):
        cv.set(x, 9, OUT)                                                                       # 嘴
    cv.set(8, 13, OUT); cv.set(8, 16, OUT); cv.set(8, 19, OUT)                                   # 鈕扣
    cv.rect(5, 1, 10, 3, RED); cv.rect(4, 4, 11, 4, RED_D); cv.set(5, 1, SNOW); cv.set(10, 0, SNOW)   # 帽子
    cv.hline(1, 3, 12, BROWN_D); cv.set(1, 11, BROWN_D); cv.set(2, 10, BROWN_D)                  # 左手樹枝
    cv.hline(13, 15, 12, BROWN_D); cv.set(14, 11, BROWN_D); cv.set(15, 10, BROWN_D)              # 右手樹枝
    cv.outline()
    return cv


def gingerbread_house():   # 薑餅屋：棕色牆、白糖霜屋頂、糖果裝飾（2×2，32×40）
    cv = Canvas(32, 40)
    wall = hx('#a8683a')
    cv.rect(4, 20, 27, 37, wall)
    for y in range(22, 37, 4):
        cv.hline(4, 27, y, shade(wall, .85))
    cv.rect(4, 20, 27, 21, shade(wall, 1.15))
    # 屋頂：兩邊斜下的白色糖霜
    for y in range(6, 22):
        k = (y - 6) / 15.0
        half = 3 + 13 * k
        x0, x1 = int(round(15.5 - half)), int(round(15.5 + half))
        cv.hline(x0, x1, y, SNOW if (x0 + y) % 5 else SNOW_S)
        cv.set(x0, y, SNOW_S); cv.set(x1, y, SNOW_S)
    cv.rect(1, 19, 30, 21, SNOW)
    for x in range(1, 31, 4):   # 屋簷垂下的糖霜
        cv.set(x, 22, SNOW); cv.set(x + 1, 22, SNOW); cv.set(x + 1, 23, SNOW_S)
    # 屋頂上的糖果：紅色糖果圓點
    for (x, y, c) in [(12, 13, RED), (19, 14, GREEN_L), (9, 17, GOLD), (23, 17, RED), (16, 9, BLUE_L), (15, 17, GREEN_L)]:
        cv.rect(x, y, x + 1, y + 1, c)
    cv.set(15, 3, hx('#8a5a34'))
    # 煙囪
    cv.rect(21, 4, 25, 12, hx('#b4583e')); cv.rect(21, 4, 25, 5, SNOW)
    # 門：深棕色、金色把手、糖霜門框
    cv.rect(13, 27, 18, 37, BROWN_D); cv.rect(12, 26, 19, 26, SNOW); cv.vline(12, 26, 37, SNOW); cv.vline(19, 26, 37, SNOW); cv.set(17, 32, GOLD)
    # 窗：黃色亮亮的小窗
    for x0 in (6, 22):
        cv.rect(x0, 25, x0 + 3, 29, hx('#ffe08a')); cv.hline(x0 - 1, x0 + 4, 24, SNOW); cv.hline(x0 - 1, x0 + 4, 30, SNOW)
        cv.vline(x0 + 1, 25, 29, hx('#b88a20'))
    # 牆上的糖果柱（紅白條紋）
    for y in range(21, 37):
        cv.set(5, y, RED if (y // 2) % 2 else SNOW); cv.set(26, y, RED if (y // 2) % 2 else SNOW)
    # 門口兩顆拐杖糖
    for i in range(6):
        cv.set(9, 37 - i, RED if i % 2 else SNOW)
    cv.set(10, 32, RED); cv.set(10, 31, SNOW)
    cv.outline()
    return cv


def xmas_fireplace():   # 聖誕壁爐：磚砌、上面一條冬青花環加三隻聖誕襪，爐膛裡燒著火（2×1，32×34）
    cv = Canvas(32, 34)
    b = hx('#b4583e')
    cv.rect(2, 8, 29, 33, b)
    for y in range(10, 33, 3):
        cv.hline(2, 29, y, shade(b, .7))
        for x in range(3 + (y // 3 % 2) * 3, 29, 6):
            cv.vline(x, y - 2, y, shade(b, .7))
    cv.rect(0, 5, 31, 8, BROWN); cv.hline(0, 31, 5, BROWN_L); cv.hline(0, 31, 8, BROWN_D)   # 爐台
    cv.rect(9, 15, 22, 33, hx('#1c1214'))                                                     # 爐膛
    cv.ellipse(15.5, 29, 5.5, 3.2, hx('#e8801a')); cv.ellipse(15.5, 27, 3.4, 4.6, hx('#f8c030')); cv.set(15, 24, hx('#fff0a0')); cv.set(16, 22, hx('#f8c030'))
    cv.rect(9, 31, 22, 33, hx('#5a4a3a'))
    # 爐台上的冬青花環
    for x in range(1, 31):
        cv.set(x, 4, GREEN if x % 2 else GREEN_L)
        if x % 4 == 0: cv.set(x, 3, GREEN_D)
    for x in (6, 15, 24):
        cv.set(x, 3, RED); cv.set(x + 1, 3, RED_D)
    # 三隻聖誕襪掛在爐台前
    for (x0, c, cuff) in ((4, RED, SNOW), (14, GREEN, RED), (23, BLUE, SNOW)):
        cv.rect(x0, 9, x0 + 3, 12, cuff)
        cv.rect(x0, 13, x0 + 3, 17, c); cv.rect(x0, 18, x0 + 5, 20, c)
        cv.vline(x0 + 3, 13, 20, shade(c, .75))
        cv.set(x0 + 5, 19, shade(c, .75))
    cv.outline()
    return cv


def sleigh():   # 聖誕雪橇：紅色的雪橇、金色滑板、載著一袋禮物（3×2，48×44）
    cv = Canvas(48, 44)
    # 滑板（金色，前端捲起）
    cv.hline(4, 44, 40, GOLD_D); cv.hline(5, 43, 39, GOLD)
    for (x, y) in ((3, 39), (2, 38), (2, 37), (1, 36), (2, 35)):
        cv.set(x, y, GOLD)
    cv.set(1, 36, GOLD_D)
    for x in (14, 34):
        cv.vline(x, 34, 39, GOLD_D); cv.vline(x + 1, 34, 39, GOLD)
    # 車身：紅色的船形
    for y in range(26, 38):
        k = (y - 26) / 11.0
        x0, x1 = int(round(6 + 4 * k)), int(round(42 - 4 * k))
        cv.hline(x0, x1, y, RED if y > 28 else RED_L)
        cv.set(x1, y, RED_D); cv.set(x1 - 1, y, RED_D)
    cv.hline(5, 43, 26, RED_L); cv.hline(5, 43, 27, RED)
    cv.hline(8, 40, 31, GOLD)   # 金色飾邊
    for x in range(10, 40, 6):
        cv.set(x, 34, GOLD)
    # 車頭的捲飾
    for (x, y) in ((43, 25), (44, 24), (44, 23), (43, 22)):
        cv.set(x, y, RED); cv.set(x + 1, y, RED_D)
    # 後面的椅背
    cv.rect(6, 17, 11, 27, RED_D); cv.rect(7, 17, 10, 26, RED)
    # 禮物袋
    cv.ellipse(25, 19, 9.5, 9, hx('#8a5a34'))
    cv.ellipse(24, 18, 7, 6.5, hx('#a8703c'))
    cv.rect(21, 8, 28, 11, hx('#a8703c')); cv.hline(21, 28, 11, GOLD); cv.set(24, 9, GOLD)   # 袋口紮起來
    cv.hline(19, 30, 12, BROWN_D)
    # 袋口冒出來的禮物
    _box(cv, 17, 4, 22, 9, BLUE, SNOW)
    _box(cv, 28, 5, 33, 10, GREEN_L, RED)
    cv.rect(24, 3, 26, 5, GOLD)
    cv.outline()
    return cv


def xmas_table():   # 聖誕餐桌：紅色桌巾、烤火雞、蛋糕、蠟燭與冬青（3×2，48×34）
    cv = Canvas(48, 34)
    # 桌面（紅桌巾）
    cv.rect(1, 12, 46, 24, RED); cv.hline(1, 46, 12, RED_L); cv.hline(1, 46, 13, RED_L)
    for x in range(2, 46, 4):
        cv.set(x, 24, RED_D); cv.set(x + 1, 25, RED_D)   # 桌巾垂邊
    cv.hline(1, 46, 24, RED_D)
    cv.rect(2, 26, 5, 33, BROWN_D); cv.rect(42, 26, 45, 33, BROWN_D)   # 桌腳
    cv.rect(6, 20, 41, 22, GOLD_D)   # 金色桌旗
    cv.hline(6, 41, 20, GOLD)
    # 烤火雞（中間盤子）
    cv.ellipse(23.5, 11, 8, 4, SNOW); cv.ellipse(23.5, 10, 6.5, 4.4, hx('#c8782a')); cv.ellipse(22.5, 9, 4, 2.6, hx('#e0963a'))
    cv.set(18, 9, hx('#fff0a0')); cv.set(26, 12, hx('#8a4a1a'))
    cv.rect(29, 7, 32, 8, SNOW); cv.rect(30, 6, 31, 9, SNOW_S)   # 雞腿骨的小紙套
    cv.rect(15, 7, 17, 8, SNOW)
    # 蛋糕（左）
    cv.ellipse(9, 11, 5, 2.4, SNOW)
    cv.rect(5, 5, 12, 10, hx('#6a3a22')); cv.rect(5, 4, 12, 5, SNOW); cv.rect(4, 4, 4, 6, SNOW); cv.rect(13, 4, 13, 6, SNOW)
    cv.set(7, 3, RED); cv.set(10, 3, RED); cv.set(8, 2, GREEN)
    # 蠟燭（右）：高腳燭台
    cv.rect(38, 8, 40, 11, GOLD_D); cv.rect(38, 5, 40, 8, SNOW); cv.set(39, 3, hx('#f8c030')); cv.set(39, 4, hx('#fff0a0'))
    # 冬青葉＋果子
    for (x, y) in ((33, 12), (35, 11), (34, 13)):
        cv.set(x, y, GREEN); cv.set(x + 1, y, GREEN_L)
    cv.set(34, 12, RED_L)
    # 盤上的小禮物
    for (x, y, c) in [(3, 9, GOLD), (44, 9, BLUE_L)]:
        cv.rect(x, y, x + 2, y + 2, c); cv.set(x + 1, y, RED)
    cv.outline()
    return cv


def candy_lamp():   # 拐杖糖路燈：紅白條紋的燈柱，頂端彎成拐杖，掛著暖黃色的燈（1×1，16×34）
    cv = Canvas(16, 34)
    for y in range(11, 32):   # 燈柱
        c = RED if ((y - 11) // 2) % 2 else SNOW
        cv.set(7, y, c); cv.set(8, y, shade(c, .85))
    for y in range(8, 11):
        c = RED if ((y) // 2) % 2 else SNOW
        cv.set(7, y, c); cv.set(8, y, shade(c, .85))
    # 彎勾（往右彎）
    for (x, y, c) in [(8, 6, RED), (9, 5, SNOW), (10, 4, RED), (11, 4, SNOW), (12, 5, RED), (12, 6, SNOW)]:
        cv.set(x, y, c)
    cv.set(7, 7, SNOW)
    # 燈
    cv.rect(11, 7, 13, 10, hx('#fff0a0')); cv.set(12, 8, hx('#ffffff')); cv.hline(11, 13, 7, GOLD_D); cv.hline(11, 13, 11, GOLD_D)
    # 底座：雪堆與綠葉
    cv.ellipse(8, 31, 5, 2.2, SNOW); cv.set(4, 30, GREEN); cv.set(5, 29, GREEN_L); cv.set(11, 30, GREEN); cv.set(10, 29, RED)
    cv.outline()
    return cv


def reindeer():   # 馴鹿擺飾：棕色身體、分岔的角、紅鼻子、脖子上掛金鈴鐺（1×1，16×26）
    cv = Canvas(16, 26)
    b = hx('#9a6a3a')
    cv.rect(4, 14, 12, 20, b); cv.hline(4, 12, 14, shade(b, 1.2)); cv.vline(12, 14, 20, shade(b, .8))
    cv.ellipse(8, 17, 4.5, 3.4, b)
    for x in (4, 6, 10, 12):
        cv.rect(x, 21, x + 1, 24, shade(b, .85)); cv.set(x, 24, BROWN_D); cv.set(x + 1, 24, BROWN_D)
    cv.ellipse(8, 9, 3.4, 3.4, b)                                   # 頭
    cv.rect(6, 11, 10, 13, shade(b, 1.1))                           # 嘴鼻
    cv.set(9, 12, RED_L); cv.set(8, 12, RED_L)                      # 紅鼻子
    cv.set(6, 8, OUT); cv.set(10, 8, OUT)
    for sx, d in ((6, -1), (10, 1)):                                # 角
        for i in range(4):
            cv.set(sx + d * (i // 2), 6 - i, hx('#d8b078'))
        cv.set(sx + d * 2, 3, hx('#d8b078')); cv.set(sx + d * 3, 2, hx('#d8b078')); cv.set(sx + d * 1, 3, hx('#d8b078'))
    cv.hline(6, 10, 14, RED); cv.set(8, 15, GOLD); cv.set(8, 16, GOLD_D)   # 項圈與鈴鐺
    cv.set(12, 15, GREEN_L); cv.set(11, 14, GREEN); cv.set(12, 14, RED_L)   # 背上的冬青
    cv.outline()
    return cv


def xmas_wreath():   # 聖誕花圈（立架）：綠色圓環、紅蝴蝶結與紅果子，掛在木架上（1×1，16×28）
    cv = Canvas(16, 28)
    cv.rect(7, 18, 8, 26, BROWN_D); cv.rect(4, 26, 11, 27, BROWN)
    cv.rect(2, 22, 13, 22, BROWN_D)
    # 圓環
    for y in range(1, 20):
        for x in range(1, 15):
            d = math.hypot(x - 7.5, y - 9.5)
            if 4.4 <= d <= 7.6:
                cv.set(x, y, GREEN if (x + y) % 3 else GREEN_L)
                if d > 6.6: cv.set(x, y, GREEN_D if (x + y) % 2 else GREEN)
    for (x, y) in ((3, 5), (12, 6), (4, 14), (11, 15), (7, 2), (7, 17)):
        cv.set(x, y, RED_L); cv.set(x + 1, y, RED_D)
    # 蝴蝶結
    cv.rect(5, 15, 6, 17, RED); cv.rect(9, 15, 10, 17, RED); cv.rect(7, 15, 8, 16, RED_D); cv.set(5, 18, RED_D); cv.set(10, 18, RED_D)
    cv.outline()
    return cv


def gift_pile(c1, c2, c3, r1, r2, r3):
    """單色系的禮物堆：三個盒子用同色系（c1／c2／c3＝盒身，r1／r2／r3＝緞帶）。"""
    cv = Canvas(16, 20)
    _box(cv, 1, 11, 9, 18, c1, r1)
    _box(cv, 9, 13, 14, 18, c2, r2)
    _box(cv, 3, 4, 8, 10, c3, r3)
    cv.set(12, 12, hx('#fff0a0'))
    cv.outline()
    return cv


PURPLE, PURPLE_L = hx('#7a4ab8'), hx('#a07ae0')
PINK = hx('#e87aa8')
GIFT_VARIANTS = {   # id → (名稱, (盒身三色), (緞帶三色))
    'xmas_gifts_red': ('紅色禮物堆', (RED, RED_L, RED_D), (GOLD, SNOW, GOLD)),
    'xmas_gifts_blue': ('藍色禮物堆', (BLUE, BLUE_L, hx('#24408a')), (SNOW, GOLD, SNOW)),
    'xmas_gifts_green': ('綠色禮物堆', (GREEN_L, GREEN, GREEN_D), (RED, GOLD, RED)),
    'xmas_gifts_purple': ('紫色禮物堆', (PURPLE, PURPLE_L, hx('#4a2a7a')), (GOLD, SNOW, PINK)),
    'xmas_gifts_gold': ('金色禮物堆', (GOLD, hx('#f8d870'), GOLD_D), (RED, BLUE, RED)),
}


def snow_globe():   # 雪景球：玻璃球裡一棵小樹、一間小屋、飄著的雪，木頭底座（1×1，16×22）
    cv = Canvas(16, 22)
    glass = hx('#cfe6f8'); glass_d = hx('#9ac0e0')
    cv.ellipse(8, 8.5, 7, 7, glass)                                   # 玻璃球
    for (x, y) in ((4, 4), (5, 3), (3, 6), (11, 13), (12, 11), (12, 9)):   # 反光與厚度
        cv.set(x, y, hx('#ffffff') if x < 8 else glass_d)
    cv.ellipse(8, 13.5, 6, 2.6, SNOW)                                 # 球裡的雪地
    # 小屋（左）與小樹（右）
    cv.rect(3, 10, 7, 13, hx('#b0663a')); cv.rect(2, 9, 8, 9, RED); cv.rect(3, 8, 7, 8, RED); cv.rect(4, 7, 6, 7, RED); cv.set(5, 11, hx('#ffe08a'))
    cv.rect(11, 12, 11, 13, BROWN_D)
    for y, hw in ((8, 0), (9, 1), (10, 2), (11, 2)):
        cv.hline(11 - hw, 11 + hw, y, GREEN if y % 2 else GREEN_L)
    cv.set(11, 7, GOLD)
    for (x, y) in ((6, 5), (9, 4), (12, 6), (4, 9), (13, 9), (8, 8), (10, 10), (7, 12)):   # 飄雪
        cv.set(x, y, SNOW)
    # 底座：木頭兩層
    cv.rect(3, 15, 12, 16, BROWN_L); cv.rect(2, 17, 13, 20, BROWN); cv.hline(2, 13, 17, BROWN_L); cv.hline(2, 13, 20, BROWN_D)
    cv.set(7, 18, GOLD); cv.set(8, 18, GOLD)                          # 發條鈕／銘牌
    cv.outline()
    return cv


def snow_pile():   # 雪堆：兩個大小不同的雪丘，上面有幾顆閃亮的冰晶、旁邊一點小腳印與冬青（2×1，32×18）
    cv = Canvas(32, 18)
    cv.ellipse(10, 12, 9.5, 5.6, SNOW)
    cv.ellipse(22, 12.5, 9.5, 4.8, SNOW)
    cv.ellipse(16, 14, 14, 3.4, SNOW)
    for (x, y) in ((16, 15), (17, 15), (18, 16), (6, 14), (7, 14), (25, 15), (26, 15), (13, 16), (3, 14), (28, 14), (14, 13)):   # 陰影
        cv.set(x, y, SNOW_S)
    for x in range(3, 29):
        cv.set(x, 17, SNOW_S)
    for (x, y) in ((8, 8), (14, 10), (21, 9), (25, 11), (11, 7)):    # 亮點
        cv.set(x, y, hx('#ffffff')); cv.set(x + 1, y, SNOW)
    cv.set(5, 11, hx('#ffffff')); cv.set(19, 8, hx('#e8f4ff'))
    cv.set(23, 7, GREEN); cv.set(24, 7, GREEN_L); cv.set(24, 6, GREEN); cv.set(23, 6, RED_L)   # 雪裡露出來的一小枝冬青
    for (x, y) in ((12, 14), (14, 15), (16, 14), (18, 15)):                                    # 小腳印
        cv.set(x, y, SNOW_S); cv.set(x + 1, y, SNOW_S)
    cv.outline()
    return cv


XMAS_ITEMS = {
    'xmas_tree': ('聖誕樹', 2, 2, xmas_tree),
    'xmas_gifts': ('禮物堆', 1, 1, xmas_gifts),
    'snowman': ('雪人', 1, 1, snowman),
    'gingerbread_house': ('薑餅屋', 2, 2, gingerbread_house),
    'xmas_fireplace': ('聖誕壁爐', 2, 1, xmas_fireplace),
    'sleigh': ('聖誕雪橇', 3, 2, sleigh),
    'xmas_table': ('聖誕餐桌', 3, 2, xmas_table),
    'candy_lamp': ('拐杖糖路燈', 1, 1, candy_lamp),
    'reindeer': ('馴鹿擺飾', 1, 1, reindeer),
    'xmas_wreath': ('聖誕花圈', 1, 1, xmas_wreath),
    'snow_globe': ('雪景球', 1, 1, snow_globe),
    'snow_pile': ('雪堆', 2, 1, snow_pile),
}
for _id, (_nm, _b, _r) in GIFT_VARIANTS.items():
    XMAS_ITEMS[_id] = (_nm, 1, 1, (lambda b=_b, r=_r: gift_pile(b[0], b[1], b[2], r[0], r[1], r[2])))
