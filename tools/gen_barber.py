"""バーバーカット（剪繩子機台）的獎品：超大鯊魚布偶（client/assets/barber/shark.png）。原創造型、程式畫。

正面坐姿、豆豆眼（純黑圓點、沒有眼白）、背鰭頂端有掛繩環——繩子就綁在那裡（環的頂端＝圖的上緣正中，barber.js 靠這點對位）。
用法：python tools/gen_barber.py
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slice_items as si

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'client', 'assets', 'barber', 'shark.png')
W, H = 112, 98
CX = W // 2

# (亮, 中, 暗, 邊線)
SKIN = ((150, 196, 236), (108, 158, 214), (78, 122, 184), (40, 62, 112))
BELLY = ((255, 255, 255), (242, 244, 250), (206, 214, 232), (112, 126, 166))
GOLD = ((255, 240, 160), (248, 200, 64), (200, 140, 30), (120, 80, 20))
EYE = (22, 22, 36)
MOUTH = (150, 62, 92)
TOOTH = (255, 255, 255)

px = [[(0, 0, 0, 0)] * W for _ in range(H)]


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


def draw():
    # 尾巴（從右後方翹出來、分叉）
    layer(poly(smooth([(78, 86), (92, 76), (98, 62), (96, 48), (105, 55), (111, 50), (110, 66), (105, 80), (92, 92), (78, 96)])), SKIN)
    # 胸鰭
    layer(poly(smooth([(26, 52), (12, 62), (2, 76), (1, 83), (9, 83), (24, 78), (32, 68)])), SKIN)
    layer(poly(smooth([(86, 52), (100, 62), (108, 72), (106, 78), (98, 79), (86, 76), (80, 66)])), SKIN)
    # 背鰭（頂端掛繩）
    layer(poly(smooth([(40, 30), (45, 18), (52, 7), (57, 4), (61, 9), (64, 20), (73, 30), (56, 34)])), SKIN)
    # 身體：上窄下寬的蛋形
    body = poly(smooth([(CX, 20), (76, 27), (89, 46), (94, 68), (88, 89), (70, 96), (CX, 97), (42, 96), (24, 89), (18, 68), (23, 46), (36, 27)]))
    layer(body, SKIN)
    # 白肚子（下半臉＋肚子）
    belly = poly(smooth([(CX, 61), (70, 59), (84, 53), (92, 66), (90, 88), (76, 99), (CX, 100), (36, 99), (22, 88), (20, 66), (28, 53), (42, 59)]))
    layer(belly, BELLY, clip=lambda x, y: body(x, y) and body(x - 1, y) and body(x + 1, y) and body(x, y + 1))
    # 豆豆眼：純黑圓點、沒有眼白
    for s in (-1, 1):
        e = ellipse(CX + s * 17, 44, 4, 4.4)
        for y in range(H):
            for x in range(W):
                if e(x, y):
                    put(x, y, EYE)
    # 腮紅
    for s in (-1, 1):
        blush = ellipse(CX + s * 27, 53, 6, 3.2)
        for y in range(H):
            for x in range(W):
                if blush(x, y):
                    put(x, y, (255, 132, 160), 130)
    # 大大的笑嘴＋一排小尖牙
    mouth = poly(smooth([(38, 63), (CX, 65), (74, 63), (70, 72), (CX, 78), (42, 72)]))
    layer(mouth, (MOUTH, MOUTH, MOUTH, (84, 30, 56)), shade=False)
    for x0 in range(42, 70, 6):
        for dy, half in ((0, 2), (1, 2), (2, 1), (3, 0)):
            for x in range(x0 + 2 - half, x0 + 3 + half):
                y = next((y for y in range(58, 80) if mouth(x, y)), None)
                if y is not None and mouth(x, y + dy + 1):
                    put(x, y + dy + 1, TOOTH)
    tongue = ellipse(CX, 76, 8, 3)
    for y in range(H):
        for x in range(W):
            if tongue(x, y) and mouth(x, y) and mouth(x, y + 1):
                put(x, y, (240, 130, 150))
    # 鰓裂
    for s in (-1, 1):
        for k in range(3):
            x = CX + s * (30 + k * 3)
            line([(x, 58 + k), (x + s * 1, 61 + k), (x, 65 + k)], SKIN[3], 190)
    # 肚子縫線
    for y in range(83, 95, 3):
        put(CX, y, (170, 180, 204))
    # 掛繩環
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
