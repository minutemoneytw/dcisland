"""推幣機的硬幣與禮物盒圖表（client/assets/pusher/pieces.png）。

一列四格、每格 22×22：金幣／銀幣／紅幣／禮物盒。硬幣的「上面中心」在格內 (11, 9)，禮物盒的底面中心在 (11, 16)
（client/js/pusher.js 的 ANCHOR 要一致）。用法：python tools/gen_pusher.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slice_items as si

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'client', 'assets', 'pusher', 'pieces.png')
CELL = 22
INK = (18, 20, 28)
# (底色, 亮面, 側邊)
COINS = [
    ((233, 183, 58), (255, 229, 138), (168, 116, 28)),   # 金
    ((185, 196, 214), (238, 243, 251), (111, 123, 147)),  # 銀
    ((224, 82, 74), (255, 157, 143), (151, 38, 44)),      # 紅
]


class Cell:
    def __init__(self):
        self.px = [[None] * CELL for _ in range(CELL)]

    def set(self, x, y, c):
        if 0 <= x < CELL and 0 <= y < CELL:
            self.px[y][x] = c

    def rect(self, x0, y0, x1, y1, c):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.set(x, y, c)

    def ellipse(self, cx, cy, rx, ry, c):
        for y in range(cy - ry, cy + ry + 1):
            for x in range(cx - rx, cx + rx + 1):
                if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0:
                    self.set(x, y, c)


def coin(base, lite, side):
    c = Cell()
    c.ellipse(11, 12, 8, 5, INK)
    c.ellipse(11, 11, 7, 4, side)
    c.ellipse(11, 9, 8, 5, INK)
    c.ellipse(11, 9, 7, 4, base)
    c.ellipse(11, 9, 4, 2, lite)
    c.ellipse(12, 9, 3, 1, base)
    return c


def gift():
    c = Cell()
    red, top, gold, shadow = (216, 67, 74), (240, 118, 112), (255, 215, 106), (151, 38, 44)
    c.rect(2, 4, 20, 20, INK)
    c.rect(3, 10, 19, 19, red)
    c.rect(3, 18, 19, 19, shadow)
    c.rect(3, 5, 19, 9, top)
    c.rect(9, 5, 13, 19, gold)
    c.rect(3, 13, 19, 14, gold)
    c.rect(6, 1, 10, 4, INK)
    c.rect(12, 1, 16, 4, INK)
    c.rect(7, 2, 9, 4, gold)
    c.rect(13, 2, 15, 4, gold)
    return c


def main():
    cells = [coin(*k) for k in COINS] + [gift()]
    rows = [bytearray(CELL * len(cells) * 4) for _ in range(CELL)]
    for i, c in enumerate(cells):
        for y in range(CELL):
            for x in range(CELL):
                if c.px[y][x]:
                    rows[y][(i * CELL + x) * 4:(i * CELL + x) * 4 + 4] = bytes((*c.px[y][x], 255))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    si.write_png(OUT, CELL * len(cells), CELL, rows)
    print(OUT)


if __name__ == '__main__':
    main()
