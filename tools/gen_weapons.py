"""新風格人物的職業武器（2026-11-27，使用者要求「重新生成武器素材，人物素材格數這麼多、武器應該更精緻」）。

舊的武器小圖只有 6×18～12×20，而且標 scale: 2 畫 2 倍（像素比人物粗一倍）。這裡每把武器都照人物的 1 倍像素重畫（人物約 53 排高），
全部「武器頭在上、握柄在下，握把在離圖底 3 格處」（引擎 drawWeaponSwing／drawWeaponWaist／drawWeaponBack 的轉軸慣例）。
光源左上：左緣亮、右緣暗；最外圈一圈暖黑輪廓（跟衣服一樣）。

輸出（Canvas 介面同 gen_assets.save：.w .h .get(x, y) → (r,g,b,a)）：
  sword（長劍，手上拿的）／sword_sheath（劍鞘裡的劍，掛在腰間時畫這張）、waraxe（戰斧，雙面斧刃）、staff（白魔法師的法杖）、
  scepter（黑魔法師的咒杖）、dagger（短刀；忍者左右腰各掛一把＝畫兩次）、lance（龍騎士的長槍）、harpbow（吟遊詩人的豎琴弓）。
"""
import math

OUT = (34, 26, 24, 255)


def ramp(dark, light, n):
    return [tuple(round(dark[i] + (light[i] - dark[i]) * t / (n - 1)) for i in range(3)) + (255,) for t in range(n)]


STEEL = ramp((92, 104, 132), (244, 248, 255), 6)       # 0 最暗 … 5 最亮
GOLD = ramp((126, 82, 40), (255, 236, 160), 5)
LEATHER = ramp((58, 38, 30), (140, 94, 64), 4)
WOOD = ramp((92, 62, 42), (196, 150, 104), 4)
IVORY = ramp((176, 164, 140), (255, 250, 236), 4)
VIOLET = ramp((36, 26, 56), (118, 90, 168), 4)
BLUE = ramp((44, 48, 108), (132, 140, 220), 4)
RED = ramp((96, 24, 34), (214, 76, 76), 4)
GEM_P = ramp((88, 40, 150), (226, 170, 255), 4)
PEARL = ramp((150, 196, 214), (255, 255, 255), 4)


class W:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.buf = [[(0, 0, 0, 0)] * w for _ in range(h)]

    def set(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.buf[y][x] = c

    def get(self, x, y):
        return self.buf[y][x]

    def rect(self, x0, y0, x1, y1, c):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.set(x, y, c)

    def line(self, x0, y0, x1, y1, c):
        n = max(abs(x1 - x0), abs(y1 - y0), 1)
        for i in range(n + 1):
            self.set(round(x0 + (x1 - x0) * i / n), round(y0 + (y1 - y0) * i / n), c)

    def disc(self, cx, cy, r, c):
        for y in range(math.floor(cy - r), math.ceil(cy + r) + 1):
            for x in range(math.floor(cx - r), math.ceil(cx + r) + 1):
                if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                    self.set(x, y, c)

    def poly(self, pts, c):
        ys = [p[1] for p in pts]
        for y in range(math.floor(min(ys)), math.ceil(max(ys)) + 1):
            xs = []
            for i in range(len(pts)):
                (xa, ya), (xb, yb) = pts[i], pts[(i + 1) % len(pts)]
                if (ya <= y + .5 < yb) or (yb <= y + .5 < ya):
                    xs.append(xa + (y + .5 - ya) * (xb - xa) / (yb - ya))
            xs.sort()
            for k in range(0, len(xs) - 1, 2):
                for x in range(round(xs[k]), round(xs[k + 1])):
                    self.set(x, y, c)

    def filled(self, x, y):
        return 0 <= x < self.w and 0 <= y < self.h and self.buf[y][x][3] > 0

    def shade_edges(self, light, dark, skip=None):
        """左邊沒有東西的像素＝亮緣；右邊沒有東西的像素＝暗緣（只動 skip 之外的像素）。"""
        src = [row[:] for row in self.buf]
        for y in range(self.h):
            for x in range(self.w):
                if src[y][x][3] == 0 or (skip and skip(x, y)):
                    continue
                if x == 0 or src[y][x - 1][3] == 0:
                    self.buf[y][x] = light
                elif x == self.w - 1 or src[y][x + 1][3] == 0:
                    self.buf[y][x] = dark

    def outline(self, oc=OUT):
        marks = []
        for y in range(self.h):
            for x in range(self.w):
                if self.buf[y][x][3] == 0 and any(self.filled(x + dx, y + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                    marks.append((x, y))
        for x, y in marks:
            self.buf[y][x] = oc


def _hilt(cv, cx, gy):
    """劍柄：護手（金）＋握柄（皮革纏帶）＋劍首。gy＝護手上緣那排。"""
    for i, row in enumerate((GOLD[4], GOLD[3], GOLD[1])):       # 護手三排：上亮下暗
        cv.rect(cx - 4, gy + i, cx + 4, gy + i, row)
    cv.set(cx - 4, gy + 1, GOLD[4]); cv.set(cx + 4, gy + 1, GOLD[1])
    cv.set(cx - 4, gy, GOLD[2]); cv.set(cx + 4, gy, GOLD[2])
    for i in range(6):                                           # 握柄 6 排：兩色交替的纏帶
        c = LEATHER[2] if i % 2 == 0 else LEATHER[0]
        cv.rect(cx - 1, gy + 3 + i, cx + 1, gy + 3 + i, c)
        cv.set(cx - 1, gy + 3 + i, LEATHER[3] if i % 2 == 0 else LEATHER[1])
    cv.rect(cx - 1, gy + 9, cx + 1, gy + 9, GOLD[3])             # 劍首
    cv.rect(cx - 2, gy + 10, cx + 2, gy + 10, GOLD[2]); cv.set(cx - 2, gy + 10, GOLD[4]); cv.set(cx - 1, gy + 10, GOLD[4])
    cv.rect(cx - 1, gy + 11, cx + 1, gy + 11, GOLD[1])


def sword():
    """長劍（騎士，拿在手上）：11×38，劍尖在上。"""
    cv = W(11, 38)
    cx = 5
    for y in range(1, 24):                                       # 劍刃：尖端 1→3→5 格寬
        hw = 0 if y < 3 else 1 if y < 6 else 2
        for x in range(cx - hw, cx + hw + 1):
            cv.set(x, y, STEEL[3])
    cv.shade_edges(STEEL[5], STEEL[1], skip=lambda x, y: y >= 24)
    for y in range(7, 22):                                       # 血槽：中線一條暗線
        cv.set(cx, y, STEEL[2])
    cv.set(cx - 1, 7, STEEL[4])
    _hilt(cv, cx, 24)
    cv.outline()
    return cv


def sword_hilt(rear=False):
    """騎士的劍，正面／背面只看得到劍柄（2026-11-27 使用者要求）：同樣 11×38 的畫布，只畫鞘口以下的護手與握柄；rear＝從背後看（左右對調）。"""
    cv = sword_sheath(hilt_only=True)
    if rear:
        for y in range(cv.h):
            cv.buf[y] = cv.buf[y][::-1]
    return cv


def sword_sheath(hilt_only=False):
    """劍鞘裡的劍（騎士，掛在腰間時畫這張）：同樣 11×38，上面是皮革劍鞘＋金色鞘口與鞘尖，只露出護手與握柄。"""
    cv = W(11, 38)
    cx = 5
    if hilt_only:   # 正面／背面只露出一小截（使用者 2026-11-27：大小縮到一半）：鞘口 1 排、護手 2 排（5 格寬）、握柄 3 排、劍首 2 排，劍首底端仍在轉軸（第 35 排）
        cv.rect(cx - 1, 28, cx + 1, 28, GOLD[3]); cv.set(cx - 1, 28, GOLD[4])
        cv.rect(cx - 2, 29, cx + 2, 29, GOLD[4]); cv.rect(cx - 2, 30, cx + 2, 30, GOLD[2]); cv.set(cx + 2, 30, GOLD[1])
        for i in range(3):
            c = LEATHER[2] if i % 2 == 0 else LEATHER[0]
            cv.rect(cx - 1, 31 + i, cx + 1, 31 + i, c); cv.set(cx - 1, 31 + i, LEATHER[3] if i % 2 == 0 else LEATHER[1])
        cv.rect(cx - 1, 34, cx + 1, 34, GOLD[3]); cv.set(cx - 1, 34, GOLD[4])
        cv.rect(cx - 1, 35, cx + 1, 35, GOLD[1])
        cv.outline()
        return cv
    for y in range(1, 24):
        cv.rect(cx - 1, y, cx + 1, y, LEATHER[1])
        cv.set(cx - 1, y, LEATHER[3]); cv.set(cx + 1, y, LEATHER[0])
    cv.rect(cx - 1, 1, cx + 1, 2, GOLD[3]); cv.set(cx - 1, 1, GOLD[4]); cv.set(cx, 0 + 1, GOLD[3])   # 鞘尖（金屬套）
    cv.rect(cx - 1, 11, cx + 1, 12, GOLD[2]); cv.set(cx - 1, 11, GOLD[4])                          # 中段的金屬環
    cv.rect(cx - 2, 21, cx + 2, 23, GOLD[3]); cv.rect(cx - 2, 21, cx - 2, 23, GOLD[4])            # 鞘口
    _hilt(cv, cx, 24)
    cv.outline()
    return cv


def waraxe():
    """戰斧（戰士）：17×44，雙面斧刃在上、紅色纏帶斧柄。"""
    cv = W(17, 44)
    cx = 8
    # 斧柄
    cv.rect(cx - 1, 12, cx + 1, 41, WOOD[2])
    cv.rect(cx - 1, 12, cx - 1, 41, WOOD[3]); cv.rect(cx + 1, 12, cx + 1, 41, WOOD[0])
    for y in range(28, 36):                                      # 紅色纏帶（握把）
        cv.rect(cx - 1, y, cx + 1, y, RED[1] if (y % 2) else RED[2])
        cv.set(cx - 1, y, RED[3]); cv.set(cx + 1, y, RED[0])
    cv.rect(cx - 1, 40, cx + 1, 41, GOLD[2]); cv.set(cx - 1, 40, GOLD[4]); cv.set(cx + 1, 41, GOLD[1])   # 柄尾金屬套
    # 斧頭：左右對稱的兩片新月形斧刃，中間是方形的斧眼
    left = [(7, 3), (4, 1), (1, 4), (0, 8), (1, 12), (4, 14), (7, 12)]
    right = [(17 - 1 - x + 1, y) for x, y in left]
    for pts in (left, right):
        cv.poly(pts, STEEL[2])
    # 斧面：外緣 2 格是磨亮的刃（左片亮、右片稍暗），裡面的斧面深一階，靠斧眼那邊再深一點
    for y in range(0, 15):
        row = [x for x in range(17) if cv.filled(x, y) and abs(x - cx) > 1]
        for side, xs in (('L', [x for x in row if x < cx]), ('R', [x for x in row if x > cx])):
            if not xs:
                continue
            xs.sort()
            outer = xs[:2] if side == 'L' else xs[-2:]
            for x in xs:
                if x in outer:
                    cv.set(x, y, STEEL[5] if (side == 'L' and x == outer[0]) else STEEL[4] if side == 'L' else STEEL[3] if x == outer[-1] else STEEL[2])
                else:
                    cv.set(x, y, STEEL[2] if side == 'L' else STEEL[1])
    cv.rect(cx - 2, 4, cx + 2, 11, STEEL[3])                     # 斧眼（中間那塊方形的金屬）
    cv.rect(cx - 1, 5, cx + 1, 10, STEEL[2])
    cv.set(cx - 1, 5, STEEL[5]); cv.set(cx - 1, 6, STEEL[4]); cv.set(cx + 1, 10, STEEL[1])
    cv.rect(cx - 1, 0, cx + 1, 3, STEEL[3]); cv.set(cx, 0, STEEL[5]); cv.set(cx - 1, 1, STEEL[4])   # 頂端的小尖
    cv.outline()
    return cv


def staff():
    """法杖（白魔法師）：11×46，象牙色杖身、金環包著珍珠。"""
    cv = W(11, 46)
    cx = 5
    cv.rect(cx - 1, 13, cx + 1, 43, IVORY[2])
    cv.rect(cx - 1, 13, cx - 1, 43, IVORY[3]); cv.rect(cx + 1, 13, cx + 1, 43, IVORY[0])
    for y in (18, 19, 34, 35):                                   # 金色箍
        cv.rect(cx - 1, y, cx + 1, y, GOLD[3]); cv.set(cx - 1, y, GOLD[4]); cv.set(cx + 1, y, GOLD[1])
    cv.rect(cx - 1, 42, cx + 1, 43, GOLD[2])                     # 杖尾
    # 杖頭：金環（外圈 r≈4.6）、裡面一顆珍珠，環的上端有一個小飾尖
    for y in range(0, 14):
        for x in range(0, 11):
            d = math.hypot(x - cx, y - 7)
            if 3.3 <= d <= 4.9:
                cv.set(x, y, GOLD[3])
    for y in range(0, 14):
        for x in range(0, 11):
            d = math.hypot(x - cx, y - 7)
            if 3.3 <= d <= 4.9 and (x - cx) + (y - 7) < -1:
                cv.set(x, y, GOLD[4])
            elif 3.3 <= d <= 4.9 and (x - cx) + (y - 7) > 3:
                cv.set(x, y, GOLD[1])
    cv.disc(cx, 7, 2.6, PEARL[1])
    cv.disc(cx - .5, 6.5, 1.7, PEARL[2])
    cv.set(cx - 1, 6, PEARL[3]); cv.set(cx - 1, 5, PEARL[3])
    cv.rect(cx - 1, 11, cx + 1, 12, GOLD[2])                     # 環底座
    cv.set(cx, 1, GOLD[4]); cv.set(cx, 0, GOLD[3])
    cv.outline()
    return cv


def scepter():
    """咒杖（黑魔法師）：11×46，暗紫杖身、金爪托著紫水晶。"""
    cv = W(11, 46)
    cx = 5
    cv.rect(cx - 1, 14, cx + 1, 43, VIOLET[1])
    cv.rect(cx - 1, 14, cx - 1, 43, VIOLET[2]); cv.rect(cx + 1, 14, cx + 1, 43, VIOLET[0])
    for y in (20, 21, 33, 34):
        cv.rect(cx - 1, y, cx + 1, y, GOLD[2]); cv.set(cx - 1, y, GOLD[4]); cv.set(cx + 1, y, GOLD[0])
    cv.rect(cx - 1, 42, cx + 1, 43, GOLD[1])
    # 金爪：左右各一條往上彎的爪，底下一個小碗
    for (x, y) in [(2, 12), (2, 11), (2, 9), (2, 7), (3, 5), (3, 4)]:
        cv.set(x, y, GOLD[3]); cv.set(10 - x, y, GOLD[2])
    for (x, y) in [(2, 7), (3, 4)]:
        cv.set(x, y, GOLD[4])
    cv.rect(cx - 2, 12, cx + 2, 13, GOLD[2]); cv.rect(cx - 2, 12, cx - 2, 13, GOLD[4])
    # 水晶（菱形）
    cv.poly([(cx, 0), (cx + 3, 4), (cx, 11), (cx - 3, 4)], GEM_P[1])
    cv.poly([(cx, 1), (cx - 2, 4), (cx, 8)], GEM_P[2])
    cv.set(cx - 1, 3, GEM_P[3]); cv.set(cx - 1, 4, GEM_P[3]); cv.set(cx, 2, GEM_P[3])
    cv.set(cx + 1, 6, GEM_P[0]); cv.set(cx, 8, GEM_P[0]); cv.set(cx + 1, 5, GEM_P[0])
    cv.outline()
    return cv


def dagger():
    """短刀（忍者，左右腰各一把）：7×22，刀尖在上。"""
    cv = W(7, 22)
    cx = 3
    for y in range(1, 13):
        hw = 0 if y < 3 else 1
        for x in range(cx - hw, cx + hw + 1):
            cv.set(x, y, STEEL[3])
    cv.shade_edges(STEEL[5], STEEL[1], skip=lambda x, y: y >= 13)
    cv.rect(cx - 2, 13, cx + 2, 13, GOLD[3]); cv.set(cx - 2, 13, GOLD[4]); cv.set(cx + 2, 13, GOLD[1])
    for i in range(5):
        c = LEATHER[2] if i % 2 == 0 else LEATHER[0]
        cv.rect(cx - 1, 14 + i, cx + 1, 14 + i, c)
        cv.set(cx - 1, 14 + i, LEATHER[3] if i % 2 == 0 else LEATHER[1])
    cv.rect(cx - 1, 19, cx + 1, 19, GOLD[2]); cv.set(cx - 1, 19, GOLD[4])
    cv.rect(cx - 1, 20, cx + 1, 20, GOLD[1])
    cv.outline()
    return cv


def dagger_hilt():
    """短刀，正面只看得到刀柄（刀身被身體擋住）：7×22 畫布，只畫護手以下。"""
    cv = W(7, 22)
    cx = 3
    cv.rect(cx - 2, 13, cx + 2, 13, GOLD[3]); cv.set(cx - 2, 13, GOLD[4]); cv.set(cx + 2, 13, GOLD[1])
    for i in range(5):
        c = LEATHER[2] if i % 2 == 0 else LEATHER[0]
        cv.rect(cx - 1, 14 + i, cx + 1, 14 + i, c)
        cv.set(cx - 1, 14 + i, LEATHER[3] if i % 2 == 0 else LEATHER[1])
    cv.rect(cx - 1, 19, cx + 1, 19, GOLD[2]); cv.set(cx - 1, 19, GOLD[4])
    cv.rect(cx - 1, 20, cx + 1, 20, GOLD[1])
    cv.outline()
    return cv


def dagger_tip():
    """短刀，背面只看得到刀尖（刀柄朝前、刀尖朝後）：7×22 畫布，只在握把轉軸（第 19 排）附近畫一小段尖頭，轉 180 度後朝下。"""
    cv = W(7, 22)
    cx = 3
    for y in range(14, 20):
        hw = 0 if y < 16 else 1
        for x in range(cx - hw, cx + hw + 1):
            cv.set(x, y, STEEL[3])
        cv.set(cx - hw, y, STEEL[5]); cv.set(cx + hw, y, STEEL[1]) if hw else None
    cv.outline()
    return cv


def rod():
    """釣竿（2026-11-30，使用者：武器重畫了，釣竿也重畫）：9×50，竿尖在上、握把在下（握把離圖底 3 格處是轉軸，同其他武器）。
    竹節竿身（上細下粗、每 8 排一節深色節）、右側導線環（越往竿尖越小）、灰色捲線器、軟木握把＋金屬尾蓋。"""
    cv = W(9, 50)
    cx = 3
    BAM = ramp((120, 84, 46), (226, 190, 128), 5)
    for y in range(0, 50):
        hw = 0 if y < 17 else 1 if y < 33 else 1
        wd = 0 if y < 17 else (1 if y < 31 else 1)
        lo, hi = cx - (0 if y < 17 else 1), cx + (0 if y < 17 else 1)
        if y < 17:
            lo = hi = cx
        for x in range(lo, hi + 1):
            cv.set(x, y, BAM[2])
        cv.set(lo, y, BAM[3])
        if hi > lo:
            cv.set(hi, y, BAM[1])
    for y in (8, 16, 24, 32, 40):                                # 竹節：深色一排
        for x in range(cx - 1, cx + 2):
            if cv.filled(x, y):
                cv.set(x, y, BAM[0])
    cv.set(cx, 0, (236, 228, 208, 255))                          # 竿尖線圈（淺米色）
    for y, w in ((4, 1), (12, 1), (21, 2), (29, 2)):             # 導線環：竿身右側的小環（越往竿尖越小）
        cv.set(cx + 1 + (1 if y > 17 else 0), y, STEEL[4])
        if w == 2:
            cv.set(cx + 2 + 1, y, STEEL[3]); cv.set(cx + 3, y + 1, STEEL[2])
    cv.rect(cx - 1, 34, cx + 1, 36, STEEL[2]); cv.set(cx - 1, 34, STEEL[4])    # 捲線器：竿身後面一圈灰色金屬、右邊突出一塊
    cv.rect(cx + 2, 34, cx + 4, 37, STEEL[3]); cv.set(cx + 2, 34, STEEL[5]); cv.rect(cx + 4, 34, cx + 4, 37, STEEL[1]); cv.set(cx + 3, 35, GOLD[3])
    for i, y in enumerate(range(39, 47)):                        # 軟木握把：兩色交替
        c = (190, 146, 98, 255) if i % 2 == 0 else (150, 108, 70, 255)
        cv.rect(cx - 1, y, cx + 1, y, c); cv.set(cx - 1, y, (214, 172, 120, 255) if i % 2 == 0 else (176, 134, 90, 255))
    cv.rect(cx - 1, 47, cx + 1, 48, STEEL[2]); cv.set(cx - 1, 47, STEEL[4])    # 握把尾蓋
    cv.set(cx, 49, STEEL[1])
    cv.outline()
    return cv


def rod_side():
    """釣竿（側面，背在背上朝左右走時畫這張）：竿身一樣細，導線環變成小凸點、捲線器變成薄薄一片圓盤。"""
    cv = W(7, 50)
    cx = 3
    BAM = ramp((120, 84, 46), (226, 190, 128), 5)
    for y in range(0, 50):
        lo, hi = (cx, cx) if y < 17 else (cx - 1, cx + 1)
        for x in range(lo, hi + 1):
            cv.set(x, y, BAM[2])
        cv.set(lo, y, BAM[3])
        if hi > lo:
            cv.set(hi, y, BAM[1])
    for y in (8, 16, 24, 32, 40):
        for x in range(cx - 1, cx + 2):
            if cv.filled(x, y):
                cv.set(x, y, BAM[0])
    cv.set(cx, 0, (236, 228, 208, 255))
    cv.rect(cx - 1, 34, cx + 1, 37, STEEL[3]); cv.rect(cx - 1, 34, cx - 1, 37, STEEL[5]); cv.rect(cx + 1, 34, cx + 1, 37, STEEL[1])
    for i, y in enumerate(range(39, 47)):
        c = (190, 146, 98, 255) if i % 2 == 0 else (150, 108, 70, 255)
        cv.rect(cx - 1, y, cx + 1, y, c); cv.set(cx - 1, y, (214, 172, 120, 255) if i % 2 == 0 else (176, 134, 90, 255))
    cv.rect(cx - 1, 47, cx + 1, 48, STEEL[2]); cv.set(cx - 1, 47, STEEL[4]); cv.set(cx, 49, STEEL[1])
    cv.outline()
    return cv


_BAM = ramp((120, 84, 46), (226, 190, 128), 5)       # rod() 竹節竿身用的色階（造型釣竿靠它找出要換色的像素）
# 造型釣竿（2026-11-30，稱號獎勵）：kind → (竿身色階 5 級, 金屬件色階 6 級, 光暈色, 一圈光暈的透明度 (近, 遠), 竿身要不要換成金屬)
ROD_STYLES = dict(
    firefly=(ramp((34, 52, 40), (126, 170, 112), 5), ramp((70, 90, 84), (210, 235, 210), 6), (190, 255, 110), (0, 0), False),
    copper=(ramp((104, 52, 28), (244, 164, 108), 5), ramp((104, 52, 28), (250, 190, 140), 6), (255, 170, 110), (80, 34), True),
    silver=(ramp((92, 100, 122), (250, 252, 255), 5), ramp((92, 100, 122), (255, 255, 255), 6), (200, 226, 255), (80, 34), True),
    gold=(ramp((128, 84, 18), (255, 240, 150), 5), ramp((128, 84, 18), (255, 246, 190), 6), (255, 226, 110), (96, 42), True),
)
PAD_X, PAD_TOP = 5, 6          # 光暈的留白：左右各 5、上面 6（下面不留，轉軸＝離圖底 3 格的位置才不會跑掉）


def rod_style(kind, side=False):
    """造型釣竿：照 rod()／rod_side() 換色＋加光暈。firefly＝深綠竿身、竿尖一顆螢火蟲似的黃綠光點（光暈只在竿尖）；
    copper／silver／gold＝竿身與金屬件換成該金屬，整支外面一圈微光，竿身亮處幾顆閃光點。"""
    base = rod_side() if side else rod()
    body, metal, halo, (a1, a2), whole = ROD_STYLES[kind]
    cork = {(190, 146, 98, 255), (150, 108, 70, 255), (214, 172, 120, 255), (176, 134, 90, 255)}
    mp = {_BAM[i]: body[i] for i in range(5)}
    for i in range(6):
        mp[STEEL[i]] = metal[i]
    cv = W(base.w + 2 * PAD_X, base.h + PAD_TOP)
    solid = set()
    for y in range(base.h):
        for x in range(base.w):
            c = base.get(x, y)
            if c[3] == 0:
                continue
            if c in cork and kind != 'firefly':
                pass
            elif c in mp:
                c = mp[c]
            cv.set(x + PAD_X, y + PAD_TOP, c); solid.add((x + PAD_X, y + PAD_TOP))
    cx = 3 + PAD_X
    if kind == 'firefly':
        # 竿尖的螢火蟲光：中心一顆亮黃綠、外面兩圈漸淡，再往外是大範圍的柔光；竿身亮處點幾顆小光點
        ty = PAD_TOP
        for yy in range(ty - 5, ty + 6):
            for xx in range(cx - 5, cx + 6):
                if (xx, yy) in solid or not (0 <= yy < cv.h):
                    continue
                d = math.hypot(xx - cx, yy - ty)
                if d <= 5:
                    cv.set(xx, yy, halo + (int(150 * (1 - d / 5.2) ** 1.6),))
        for (dx, dy), col in (((0, 0), (255, 255, 205, 255)), ((-1, 0), (214, 255, 120, 255)), ((1, 0), (214, 255, 120, 255)), ((0, -1), (214, 255, 120, 255)), ((0, 1), (170, 235, 90, 255))):
            cv.set(cx + dx, ty + dy, col); solid.add((cx + dx, ty + dy))
        for dy in (14, 26, 38):                                  # 竿身上停著的小螢火蟲
            cv.set(cx + 2, ty + dy, (214, 255, 130, 255)); cv.set(cx + 3, ty + dy, halo + (90,))
    else:
        for (x, y) in sorted(solid):                            # 微光：實心像素外一圈、兩圈
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    nx, ny = x + dx, y + dy
                    if (nx, ny) in solid or not (0 <= nx < cv.w and 0 <= ny < cv.h):
                        continue
                    a = a1 if max(abs(dx), abs(dy)) == 1 else a2
                    if cv.get(nx, ny)[3] < a:
                        cv.set(nx, ny, halo + (a,))
        for dy in (10, 20, 30):                                  # 竿身亮處的閃光點
            cv.set(cx - (0 if dy < 17 else 1), PAD_TOP + dy, (255, 255, 255, 255))
    return cv


def lance():
    """長槍（龍騎士）：13×70，槍尖在上；葉形槍頭、紅色槍纓、藍紫色槍桿與銀色箍。"""
    cv = W(13, 70)
    cx = 6
    cv.poly([(cx, 1), (cx + 3, 6), (cx + 3, 10), (cx + 1.5, 14), (cx - 1.5, 14), (cx - 3, 10), (cx - 3, 6)], STEEL[3])
    for y in range(2, 14):
        cv.set(cx - 1, y, STEEL[5] if y < 11 else STEEL[4]); cv.set(cx, y, STEEL[3]); cv.set(cx + 1, y, STEEL[2])
    for y in range(5, 11):
        cv.set(cx - 2, y, STEEL[4]); cv.set(cx + 2, y, STEEL[1]); cv.set(cx + 3, y, STEEL[0]) if y > 6 else None
    cv.rect(cx - 2, 15, cx + 2, 16, GOLD[3]); cv.rect(cx - 2, 15, cx - 2, 16, GOLD[4]); cv.rect(cx + 2, 15, cx + 2, 16, GOLD[1])   # 槍頭套筒
    # 槍纓：紅色，從套筒往兩側垂下
    for i, (x0, x1) in enumerate([(cx - 5, cx + 5), (cx - 5, cx + 5), (cx - 4, cx + 4), (cx - 4, cx + 4), (cx - 3, cx + 3), (cx - 2, cx + 2)]):
        y = 17 + i
        for x in range(x0, x1 + 1):
            if abs(x - cx) > 1:
                cv.set(x, y, RED[2] if x < cx else RED[1])
        cv.set(x0, y, RED[3]); cv.set(x1, y, RED[0])
    cv.rect(cx - 1, 17, cx + 1, 66, BLUE[1])
    cv.rect(cx - 1, 17, cx - 1, 66, BLUE[2]); cv.rect(cx + 1, 17, cx + 1, 66, BLUE[0])
    for y in (24, 25, 44, 45, 62, 63):                           # 銀色箍
        cv.rect(cx - 1, y, cx + 1, y, STEEL[3]); cv.set(cx - 1, y, STEEL[5]); cv.set(cx + 1, y, STEEL[1])
    cv.rect(cx - 1, 66, cx + 1, 67, STEEL[2]); cv.set(cx - 1, 66, STEEL[4])        # 槍尾套
    cv.set(cx, 68, STEEL[1])
    cv.outline()
    return cv


def harpbow():
    """豎琴弓（吟遊詩人）：18×32，弓身彎成豎琴的樣子（左邊的金色弓臂、右邊一條弦、中間幾條橫向的細弦）。"""
    cv = W(18, 32)
    top, bot, tx = 2, 29, 15
    pts = []
    for y in range(top, bot + 1):
        t = (y - top) / (bot - top)
        x = tx - 12 * math.sin(math.pi * t) ** 0.85
        pts.append((round(x), y))
    for (x, y) in pts:                                          # 弓臂 2 格寬
        cv.set(x, y, GOLD[3]); cv.set(x + 1, y, GOLD[2])
    for (x, y) in pts:
        cv.set(x, y, GOLD[4] if (y % 3) else GOLD[3])
    for (x, y) in pts:
        if (y - top) % 6 == 5:                                  # 弓臂的小段裝飾（暗紋）
            cv.set(x + 1, y, GOLD[1])
    cv.rect(pts[13][0] - 0, 13, pts[16][0] + 1, 17, LEATHER[2]) if False else None
    for y in range(13, 19):                                     # 握把（弓臂最凸出的地方包皮革）
        x = pts[y - top][0]
        cv.set(x, y, LEATHER[3] if y % 2 else LEATHER[2]); cv.set(x + 1, y, LEATHER[1] if y % 2 else LEATHER[0])
    cv.disc(tx, top - 0.5, 1.3, GOLD[4]); cv.disc(tx, bot + 0.5, 1.3, GOLD[3])        # 弓梢的小圓頭
    for y in range(top + 1, bot):                               # 弦（右邊那條，淺米色）
        cv.set(tx, y, (244, 236, 210, 255))
    arc_x = {y: x for (x, y) in pts}
    # 豎琴的弦：一條條「直的」弦（跟弓弦平行），夾在弓臂與右邊那條弦之間；越靠弓臂凸出的地方弦越短（跟真的豎琴一樣長短漸變）
    for x in range(min(arc_x.values()) + 3, tx - 1, 2):
        ys = [y for y in range(top + 1, bot) if arc_x[y] + 2 <= x]
        if len(ys) >= 3:
            for y in range(min(ys) + 1, max(ys)):
                cv.set(x, y, (236, 224, 190, 255) if (x // 2) % 2 == 0 else (214, 200, 164, 255))
    cv.outline()
    return cv


# ---- 側面版（2026-11-27，使用者：每把武器要有正面和側面，掛在背上側著走只看得到側面）----
# 同樣的圖高、同樣的轉軸（握把離圖底 3 格），只是畫「從側邊看」：薄的東西變成一條細線、環／水晶／斧頭變窄。光源仍在左。
def _shaft(cv, cx, y0, y1, ramp_, w=3):
    """側面的桿：跟正面一樣寬的桿（桿本來就是圓的）。"""
    cv.rect(cx - w // 2, y0, cx + w // 2, y1, ramp_[2])
    cv.rect(cx - w // 2, y0, cx - w // 2, y1, ramp_[3]); cv.rect(cx + w // 2, y0, cx + w // 2, y1, ramp_[0])


def sword_sheath_side():
    """劍鞘裡的劍（側面）：劍鞘 5 格寬（深褐皮革、金色鞘口／束環／鞘尖），護手只剩 5 格寬的厚度；圖高與轉軸同正面（11×38）。
    使用者參考圖（2026-11-27）：劍橫斜掛在腰側，劍柄朝前上、鞘尖朝後下，約離水平 37 度。"""
    cv = W(11, 38)
    cx = 5
    for y in range(2, 24):
        for dx, c in ((-2, LEATHER[3]), (-1, LEATHER[2]), (0, LEATHER[1]), (1, LEATHER[1]), (2, LEATHER[0])):
            cv.set(cx + dx, y, c)
    for dx, c in ((-1, LEATHER[2]), (0, LEATHER[1]), (1, LEATHER[0])):                       # 鞘尖收窄
        cv.set(cx + dx, 1, c)
    for y0 in (1, 9, 16):                                                                   # 金色束環（鞘尖、中段兩道）
        cv.rect(cx - 2, y0, cx + 2, y0 + 1, GOLD[3]); cv.rect(cx - 2, y0, cx - 2, y0 + 1, GOLD[4]); cv.rect(cx + 2, y0, cx + 2, y0 + 1, GOLD[1])
    cv.rect(cx - 2, 21, cx + 2, 23, GOLD[3]); cv.rect(cx - 2, 21, cx - 2, 23, GOLD[4]); cv.rect(cx + 2, 21, cx + 2, 23, GOLD[1])   # 鞘口
    cv.rect(cx - 2, 24, cx + 2, 25, GOLD[3]); cv.set(cx - 2, 24, GOLD[4]); cv.set(cx + 2, 25, GOLD[1])      # 護手（側看只剩厚度）
    for i in range(6):
        c = LEATHER[2] if i % 2 == 0 else LEATHER[0]
        cv.rect(cx - 1, 27 + i, cx + 1, 27 + i, c)
        cv.set(cx - 1, 27 + i, LEATHER[3] if i % 2 == 0 else LEATHER[1])
    cv.rect(cx - 1, 33, cx + 1, 34, GOLD[2]); cv.set(cx - 1, 33, GOLD[4])
    cv.rect(cx - 1, 35, cx + 1, 35, GOLD[1])
    cv.outline()
    return cv


def waraxe_side():
    """戰斧（側面）：斧頭只剩薄薄一片刃口（上下各一個楔形），斧眼在中間，柄同正面。"""
    cv = W(9, 44)
    cx = 4
    _shaft(cv, cx, 12, 41, WOOD)
    for y in range(28, 36):
        cv.rect(cx - 1, y, cx + 1, y, RED[1] if (y % 2) else RED[2])
        cv.set(cx - 1, y, RED[3]); cv.set(cx + 1, y, RED[0])
    cv.rect(cx - 1, 40, cx + 1, 41, GOLD[2]); cv.set(cx - 1, 40, GOLD[4]); cv.set(cx + 1, 41, GOLD[1])
    for y in range(1, 14):                                        # 斧頭側看：中間 3 格厚，上下兩端收尖，刃口那邊（左）略凸
        hw = 1 if 4 <= y <= 11 else 0
        for x in range(cx - 1 - hw, cx + 2):
            cv.set(x, y, STEEL[3])
        cv.set(cx - 1 - hw, y, STEEL[5]); cv.set(cx + 1, y, STEEL[1])
    cv.rect(cx - 1, 0, cx, 0, STEEL[4])
    cv.rect(cx - 2, 6, cx + 2, 9, STEEL[2]); cv.set(cx - 2, 6, STEEL[4]); cv.rect(cx + 2, 6, cx + 2, 9, STEEL[1])   # 斧眼的箍
    cv.outline()
    return cv


def staff_side():
    """法杖（側面）：金環側看是一個細長的橢圓，只露出一小段珍珠。"""
    cv = W(7, 46)
    cx = 3
    _shaft(cv, cx, 13, 43, IVORY)
    for y in (18, 19, 34, 35):
        cv.rect(cx - 1, y, cx + 1, y, GOLD[3]); cv.set(cx - 1, y, GOLD[4]); cv.set(cx + 1, y, GOLD[1])
    cv.rect(cx - 1, 42, cx + 1, 43, GOLD[2])
    for y in range(2, 12):                                        # 環：兩片細金邊夾著一條珍珠色
        cv.set(cx - 1, y, GOLD[4]); cv.set(cx, y, PEARL[2] if 4 <= y <= 9 else GOLD[3]); cv.set(cx + 1, y, GOLD[1])
    cv.rect(cx - 1, 11, cx + 1, 12, GOLD[2]); cv.set(cx, 1, GOLD[3]); cv.set(cx, 0, GOLD[4])
    cv.outline()
    return cv


def scepter_side():
    """咒杖（側面）：爪與水晶都變窄，水晶是細長的菱形。"""
    cv = W(7, 46)
    cx = 3
    _shaft(cv, cx, 14, 43, VIOLET)
    for y in (20, 21, 33, 34):
        cv.rect(cx - 1, y, cx + 1, y, GOLD[2]); cv.set(cx - 1, y, GOLD[4]); cv.set(cx + 1, y, GOLD[0])
    cv.rect(cx - 1, 42, cx + 1, 43, GOLD[1])
    cv.rect(cx - 1, 11, cx + 1, 13, GOLD[2]); cv.set(cx - 1, 11, GOLD[4])
    cv.poly([(cx, 0), (cx + 2, 4), (cx, 11), (cx - 2, 4)], GEM_P[1])
    cv.set(cx - 1, 3, GEM_P[3]); cv.set(cx - 1, 4, GEM_P[2]); cv.set(cx, 2, GEM_P[3]); cv.set(cx + 1, 6, GEM_P[0]); cv.set(cx, 8, GEM_P[0])
    cv.outline()
    return cv


def dagger_side():
    """短刀（側面）：刀身只剩一條細線（刃口那邊亮），護手也只剩厚度。"""
    cv = W(5, 22)
    cx = 2
    for y in range(1, 13):
        cv.set(cx, y, STEEL[4]); cv.set(cx + 1, y, STEEL[1]) if y >= 3 else None
    cv.rect(cx - 1, 13, cx + 1, 13, GOLD[3]); cv.set(cx - 1, 13, GOLD[4])
    for i in range(5):
        c = LEATHER[2] if i % 2 == 0 else LEATHER[0]
        cv.rect(cx - 1, 14 + i, cx + 1, 14 + i, c)
        cv.set(cx - 1, 14 + i, LEATHER[3] if i % 2 == 0 else LEATHER[1])
    cv.rect(cx - 1, 19, cx + 1, 19, GOLD[2]); cv.rect(cx - 1, 20, cx + 1, 20, GOLD[1])
    cv.outline()
    return cv


def lance_side():
    """長槍（側面）：槍頭變成細長的菱形（薄），槍纓垂在槍桿兩邊但窄，槍桿同正面。"""
    cv = W(9, 70)
    cx = 4
    cv.poly([(cx, 1), (cx + 2, 6), (cx + 2, 10), (cx + 1, 14), (cx - 1, 14), (cx - 2, 10), (cx - 2, 6)], STEEL[3])
    for y in range(2, 14):
        cv.set(cx - 1, y, STEEL[5] if y < 11 else STEEL[4]); cv.set(cx + 1, y, STEEL[2])
    cv.rect(cx - 1, 15, cx + 1, 16, GOLD[3]); cv.set(cx - 1, 15, GOLD[4]); cv.set(cx - 1, 16, GOLD[4])
    for i, hw in enumerate((3, 3, 2, 2, 1, 1)):                    # 槍纓：側看只看到往後飄的一小束
        y = 17 + i
        for x in range(cx - hw, cx + hw + 1):
            if abs(x - cx) > 1:
                cv.set(x, y, RED[1])
        cv.set(cx + hw, y, RED[0])
    _shaft(cv, cx, 17, 66, BLUE)
    for y in (24, 25, 44, 45, 62, 63):
        cv.rect(cx - 1, y, cx + 1, y, STEEL[3]); cv.set(cx - 1, y, STEEL[5]); cv.set(cx + 1, y, STEEL[1])
    cv.rect(cx - 1, 66, cx + 1, 67, STEEL[2]); cv.set(cx - 1, 66, STEEL[4]); cv.set(cx, 68, STEEL[1])
    cv.outline()
    return cv


def harpbow_side():
    """豎琴弓（側面）：豎琴的面對著背，側看只剩弓臂的剖面——一條帶點弧度的金色窄條，弦只剩一條淺線。"""
    cv = W(8, 32)
    top, bot = 2, 29
    for y in range(top, bot + 1):
        t = (y - top) / (bot - top)
        x = 5 - round(2.2 * math.sin(math.pi * t) ** 0.85)
        cv.set(x, y, GOLD[4] if y % 3 else GOLD[3]); cv.set(x + 1, y, GOLD[2])
        if 13 <= y <= 18:
            cv.set(x, y, LEATHER[3] if y % 2 else LEATHER[2]); cv.set(x + 1, y, LEATHER[1] if y % 2 else LEATHER[0])
        cv.set(6, y, (244, 236, 210, 255)) if x + 1 < 6 else None
    cv.disc(5, top - .5, 1.2, GOLD[4]); cv.disc(5, bot + .5, 1.2, GOLD[3])
    cv.outline()
    return cv


# ---- 採集工具（2026-12-08，使用者要求重畫、精緻度跟武器差不多）----
# 跟武器同一套畫法與轉軸（握把離圖底 3 格、握柄在圖的左右正中）。
def _tool_handle(cv, cx, y0):
    """工具的木柄（37 排高的圖到底）：木紋、皮革纏帶握把、柄尾外擴的木頭疙瘩。"""
    _shaft(cv, cx, y0, 36, WOOD)
    for y in (14, 15, 19, 23, 24):                                # 木紋
        cv.set(cx, y, WOOD[1])
    for y in range(28, 35):                                       # 皮革纏帶
        c = LEATHER[2] if y % 2 == 0 else LEATHER[0]
        cv.rect(cx - 1, y, cx + 1, y, c); cv.set(cx - 1, y, LEATHER[3] if y % 2 == 0 else LEATHER[1])
    cv.rect(cx - 2, 37, cx + 1, 38, WOOD[1]); cv.set(cx - 2, 37, WOOD[3]); cv.set(cx - 1, 37, WOOD[2]); cv.set(cx + 1, 38, WOOD[0])
    cv.rect(cx - 1, 36, cx + 1, 36, WOOD[2]); cv.set(cx - 1, 36, WOOD[3])


def axe():
    """伐木斧：17×40，單面斧刃朝右（＝揮向前方時朝外），斧身從斧眼收窄再往刃口展開、左邊是小小的斧背。"""
    cv = W(17, 40)
    cx = 8
    _tool_handle(cv, cx, 2)
    cv.poly([(10, 6), (12, 5), (14, 2), (16, 5), (16, 12), (14, 17), (12, 12), (10, 11)], STEEL[2])   # 斧身
    for y in range(2, 18):                                        # 刃口兩格磨亮、斧面上亮下暗
        xs = [x for x in range(10, 17) if cv.filled(x, y)]
        for x in xs:
            cv.set(x, y, STEEL[3] if y < 9 else STEEL[2])
        if xs and max(xs) >= 13:
            cv.set(max(xs), y, STEEL[5]); cv.set(max(xs) - 1, y, STEEL[4])
    cv.rect(10, 10, 11, 10, STEEL[1])
    cv.rect(5, 7, 5, 9, STEEL[3]); cv.set(5, 9, STEEL[1])         # 斧背
    cv.rect(cx - 2, 5, cx + 1, 11, STEEL[2])                      # 斧眼（包住木柄的金屬）
    cv.rect(cx - 2, 5, cx + 1, 5, STEEL[4]); cv.rect(cx - 2, 6, cx - 2, 10, STEEL[3]); cv.rect(cx + 1, 6, cx + 1, 11, STEEL[1]); cv.rect(cx - 2, 11, cx + 1, 11, STEEL[0])
    cv.set(cx - 1, 7, STEEL[5]); cv.set(cx, 8, STEEL[0])          # 鉚釘
    cv.outline()
    return cv


def pickaxe():
    """鎬子：23×40，兩端收尖下彎的鎬頭、中間一圈金屬箍。"""
    cv = W(23, 40)
    cx = 11
    _tool_handle(cv, cx, 3)
    for x in range(1, 22):
        d = abs(x - cx) / 10
        top = 2 + round(6 * d * d)
        th = 1 if x in (1, 21) else 2 + round(3 * (1 - d))
        for i in range(th):
            c = STEEL[4] if i == 0 else STEEL[1] if i == th - 1 else STEEL[3] if x < cx else STEEL[2]
            cv.set(x, top + i, c)
    cv.set(1, 8, STEEL[5]); cv.set(2, 7, STEEL[5]); cv.set(21, 8, STEEL[3])   # 尖端反光
    cv.rect(cx - 2, 1, cx + 2, 8, STEEL[2])                       # 鎬眼的箍
    cv.rect(cx - 2, 1, cx + 1, 1, STEEL[5]); cv.rect(cx - 2, 2, cx - 2, 7, STEEL[3]); cv.rect(cx + 2, 2, cx + 2, 8, STEEL[1]); cv.rect(cx - 2, 8, cx + 2, 8, STEEL[0])
    cv.set(cx, 4, STEEL[5]); cv.set(cx + 1, 4, STEEL[0]); cv.set(cx, 5, STEEL[0])   # 鉚釘
    cv.outline()
    return cv


ALL = dict(axe=axe, pickaxe=pickaxe, rod=rod, rod_side=rod_side, rod_firefly=lambda: rod_style('firefly'), rod_copper=lambda: rod_style('copper'), rod_silver=lambda: rod_style('silver'), rod_gold=lambda: rod_style('gold'), sword_hilt=sword_hilt, sword_hilt_rear=lambda: sword_hilt(True), dagger_hilt=dagger_hilt, dagger_tip=dagger_tip, sword_sheath_side=sword_sheath_side, waraxe_side=waraxe_side, staff_side=staff_side, scepter_side=scepter_side, dagger_side=dagger_side,
           lance_side=lance_side, harpbow_side=harpbow_side,
           sword=sword, sword_sheath=sword_sheath, waraxe=waraxe, staff=staff, scepter=scepter, dagger=dagger, lance=lance, harpbow=harpbow)


if __name__ == '__main__':      # 預覽：python tools/gen_weapons.py <輸出.png>  把所有武器並排放大 6 倍
    import sys, struct, zlib
    s = 6
    imgs = [f() for f in ALL.values()]
    H = max(i.h for i in imgs) + 2
    Wd = sum(i.w + 2 for i in imgs)
    rows = []
    for y in range(H):
        row = []
        for im in imgs:
            for x in range(im.w + 2):
                c = im.get(x - 1, y - 1) if 0 <= x - 1 < im.w and 0 <= y - 1 < im.h else (0, 0, 0, 0)
                row.append(tuple(c[:3]) if c[3] else (70, 74, 96))
        rows.append(row)
    raw = b''
    for row in rows:
        big = b''.join(bytes(p) * s for p in row)
        raw += (b'\x00' + big) * s
    def ch(t, d):
        c = struct.pack('>I', len(d)) + t + d
        return c + struct.pack('>I', zlib.crc32(t + d))
    open(sys.argv[1], 'wb').write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', Wd * s, H * s, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw, 9)) + ch(b'IEND', b''))
    print('ok', Wd * s, H * s)
