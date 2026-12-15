"""バーバーカット（剪繩子機台）的獎品：超大鯊魚布偶（client/assets/barber/shark.png）。原創造型、程式畫。

側面小鯊魚（參考使用者給的圖）、張大嘴、豆豆眼（純黑圓點、沒有眼白）；吊起來所以尾巴在上、頭朝下，尾巴最上面有掛繩環（環的頂端＝圖的上緣正中，barber.js 靠這點對位）。
用法：python tools/gen_barber.py
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slice_items as si

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'client', 'assets', 'barber', 'shark.png')
# (亮, 中, 暗, 邊線)
SKIN = ((150, 196, 236), (108, 158, 214), (78, 122, 184), (40, 62, 112))
BELLY = ((255, 255, 255), (242, 244, 250), (206, 214, 232), (112, 126, 166))
GOLD = ((255, 240, 160), (248, 200, 64), (200, 140, 30), (120, 80, 20))
EYE = (22, 22, 36)
MOUTH = (150, 62, 92)
TOOTH = (255, 255, 255)

def put(x, y, c, a=255):
    if 0 <= x < W and 0 <= y < H:
        if a < 255 and px[y][x][3]:
            o, k = px[y][x], a / 255
            px[y][x] = tuple(int(o[i] * (1 - k) + c[i] * k) for i in range(3)) + (255,)
        else:
            px[y][x] = c + (a,)


def ellipse(cx, cy, rx, ry, ang=0):
    ca, sa = math.cos(ang), math.sin(ang)

    def inside(x, y):
        dx, dy = x + .5 - cx, y + .5 - cy
        u, v = dx * ca + dy * sa, -dx * sa + dy * ca
        return (u / rx) ** 2 + (v / ry) ** 2 <= 1
    return inside


def smooth(pts, n=12):
    """封閉的 Catmull-Rom 曲線：少少幾個控制點就有圓滑的鰭。"""
    out, m = [], len(pts)
    for i in range(m):
        p0, p1, p2, p3 = (pts[(i + k - 1) % m] for k in range(4))
        for s in range(n):
            t = s / n
            out.append(tuple(.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
                                   + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in range(2)))
    return out


def poly(pts):
    def inside(x, y):
        x, y, hit = x + .5, y + .5, False
        for i, (ax, ay) in enumerate(pts):
            bx, by = pts[i - 1]
            if (ay > y) != (by > y) and x < ax + (y - ay) / (by - ay) * (bx - ax):
                hit = not hit
        return hit
    return inside


def layer(inside, pal, shade=True, clip=None):
    """畫一塊布：光從左上、邊線包一圈。clip＝只畫在這個範圍裡（白肚子不能超出身體）。"""
    hi, mid, lo, line = pal
    f = (lambda x, y: inside(x, y) and clip(x, y)) if clip else inside
    cells = [(x, y) for y in range(H) for x in range(W) if f(x, y)]
    if not cells:
        return
    xs, ys = [c[0] for c in cells], [c[1] for c in cells]
    mx, my = (min(xs) + max(xs) + 1) / 2, (min(ys) + max(ys) + 1) / 2
    r = max(max(xs) - min(xs), max(ys) - min(ys)) / 2 + .5
    for x, y in cells:
        c = mid
        if shade:
            d = ((x + .5 - mx) * .55 + (y + .5 - my) * .83) / r
            if d > .6 or (d > .46 and (x + y) % 2 == 0):
                c = lo
            elif d < -.46 or (d < -.34 and (x + y) % 2 == 0):
                c = hi
        if not (f(x - 1, y) and f(x + 1, y) and f(x, y - 1) and f(x, y + 1)):
            c = line
        put(x, y, c)


def line(pts, c, a=255):
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        n = int(max(abs(x1 - x0), abs(y1 - y0))) + 1
        for k in range(n + 1):
            put(int(round(x0 + (x1 - x0) * k / n)), int(round(y0 + (y1 - y0) * k / n)), c, a)


# ---- 造型（2026-12-15 使用者給參考圖重畫）：側面的小鯊魚、張大嘴、豆豆眼、藍背白肚；吊起來時尾巴在上、頭朝下 ----
# 下面的座標是參考圖的像素位置（頭朝右、尾巴在左），再整個旋轉＋縮小到成品大小；繩環接在尾巴最上面那一點
BLUE = (136, 184, 224)
LINE = (28, 30, 42)
FIN = (118, 168, 212)
ANG, SC = math.radians(78), .2
TAIL = [(145, 285), (125, 230), (97, 187), (92, 215), (100, 260), (80, 310), (65, 335), (100, 330), (130, 322), (150, 300)]
BODY = [(145, 285), (220, 272), (300, 262), (385, 243), (470, 217), (530, 210), (556, 232), (560, 275), (548, 330), (535, 375),
        (480, 398), (420, 408), (335, 398), (260, 378), (190, 352), (145, 322)]
DORSAL = [(298, 266), (312, 225), (322, 205), (350, 222), (386, 243), (340, 262)]
PECT = [(300, 340), (288, 385), (283, 418), (312, 402), (350, 360), (368, 335)]
PELVIC = [(360, 405), (368, 436), (395, 420), (415, 408), (385, 400)]
BELLY = [(135, 322), (250, 352), (345, 348), (395, 312), (432, 268), (470, 236), (520, 222), (580, 230), (580, 450), (135, 450)]
MOUTH = [(445, 292), (470, 264), (520, 258), (550, 276), (553, 330), (528, 368), (482, 374), (446, 346)]
TIP = TAIL[2]


def tr(p):
    x, y = p[0] - TIP[0], p[1] - TIP[1]
    return (x * math.cos(ANG) - y * math.sin(ANG)) * SC, (x * math.sin(ANG) + y * math.cos(ANG)) * SC


ALL = [tr(p) for part in (TAIL, BODY, DORSAL, PECT, PELVIC) for p in part]
W = int(2 * max(abs(x) for x, _ in ALL)) + 10
H = int(max(y for _, y in ALL)) + 12
CX = W // 2
OFF = (CX, 6)
px = [[(0, 0, 0, 0)] * W for _ in range(H)]


def T(pts):
    return [(tr(p)[0] + OFF[0], tr(p)[1] + OFF[1]) for p in pts]


def flat(pts, fill, line_c=LINE, n=8, clip=None):
    layer(poly(smooth(T(pts), n)), (fill, fill, fill, line_c), shade=False, clip=clip)


def draw():
    flat(TAIL, BLUE)
    flat(PELVIC, FIN)
    flat(PECT, FIN)
    flat(DORSAL, FIN)
    body = poly(smooth(T(BODY), 8))
    layer(body, (BLUE, BLUE, BLUE, LINE), shade=False)
    belly = poly(smooth(T(BELLY), 6))
    layer(belly, ((255, 255, 255),) * 3 + (LINE,), shade=False, clip=lambda x, y: body(x, y) and body(x - 1, y) and body(x + 1, y) and body(x, y + 1) and body(x, y - 1))
    # 嘴：深色的大洞＋粉紅舌頭＋幾顆尖牙
    mouth = poly(smooth(T(MOUTH), 6))
    layer(mouth, ((44, 40, 44),) * 3 + (LINE,), shade=False)
    mx, my = tr((492, 352))
    tongue = ellipse(mx + OFF[0], my + OFF[1], 40 * SC * 1.05, 22 * SC * 1.1, ANG)
    for y in range(H):
        for x in range(W):
            if tongue(x, y) and mouth(x, y) and mouth(x - 1, y) and mouth(x + 1, y) and mouth(x, y - 1) and mouth(x, y + 1):
                put(x, y, (255, 150, 150))
    for a, b, c in (((478, 262), (490, 262), (484, 282)), ((510, 260), (524, 262), (517, 284)), ((541, 278), (551, 290), (544, 305))):
        tooth = poly(T([a, b, c]))
        for y in range(H):
            for x in range(W):
                if tooth(x, y) and mouth(x, y):
                    put(x, y, TOOTH)
    # 豆豆眼：純黑、沒有眼白
    ex, ey = tr((418, 267))
    eye = ellipse(ex + OFF[0], ey + OFF[1], 2.2, 2.2)
    for y in range(H):
        for x in range(W):
            if eye(x, y):
                put(x, y, EYE)
    # 鰓線（三條短的）
    for k in range(3):
        line(T([(366 + k * 10, 290 + k * 2), (376 + k * 10, 312 + k * 2)]), (62, 88, 128), 200)
    # 掛繩環：接在尾巴最上面
    for x, y in ((-1, 0), (0, 0), (1, 0), (-2, 1), (2, 1), (-2, 2), (2, 2), (-2, 3), (2, 3), (-1, 4), (0, 4), (1, 4)):
        put(CX + x, y, GOLD[2])
    for x in (-1, 0, 1):
        put(CX + x, 1, GOLD[1])


def main():
    draw()
    si.write_png(OUT, W, H, [bytes(v for p in row for v in p) for row in px])
    print(os.path.normpath(OUT))


if __name__ == '__main__':
    main()
