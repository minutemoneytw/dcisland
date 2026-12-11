"""把家具「泰迪熊」的四面圖換色，拼成 3D 夾娃娃機原型用的熊圖表（client/assets/claw/bears.png）。

一列一個顏色；每列四格依序是 正面／朝左／背面／朝右（同家具的 dir 0～3），每格 16×22、置中、底邊對齊。
用法：python tools/gen_claw_bears.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slice_items as si

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'client', 'assets')
CW, CH = 16, 22
VIEWS = ['xmas_teddy', 'xmas_teddy_l', 'xmas_teddy_b', 'xmas_teddy_r']

# 原圖的顏色：毛（亮／中／暗）、口鼻與腳掌（亮／暗）、領巾（亮／暗）
SRC = [(178, 117, 72), (144, 84, 39), (118, 59, 15), (254, 210, 121), (202, 160, 74), (200, 39, 0), (152, 11, 0)]
COLORS = [
    ('棕色', SRC),
    ('奶油', [(240, 224, 190), (214, 192, 152), (182, 156, 116), (255, 246, 222), (222, 204, 168), (52, 112, 200), (34, 78, 150)]),
    ('粉紅', [(244, 160, 190), (218, 120, 158), (186, 88, 128), (255, 226, 234), (228, 186, 200), (150, 80, 200), (110, 52, 154)]),
    ('天藍', [(130, 184, 234), (96, 148, 206), (68, 114, 170), (222, 240, 255), (178, 204, 230), (240, 190, 40), (190, 142, 20)]),
    ('薄荷', [(136, 214, 170), (100, 180, 138), (70, 142, 106), (228, 250, 236), (186, 220, 200), (232, 90, 110), (180, 58, 80)]),
    ('薰衣草', [(180, 152, 226), (148, 118, 198), (114, 86, 162), (238, 230, 255), (200, 188, 232), (90, 190, 120), (58, 142, 86)]),
    ('灰色', [(160, 164, 176), (128, 132, 146), (96, 100, 114), (232, 234, 240), (190, 194, 206), (230, 80, 60), (176, 48, 34)]),
    ('蜂蜜', [(236, 178, 70), (206, 144, 40), (168, 110, 22), (255, 232, 170), (226, 196, 128), (60, 150, 90), (36, 108, 62)]),
]


def main():
    views = [si.read_png(os.path.join(ROOT, 'furniture', 'xmas', n + '.png')) for n in VIEWS]
    sheet = [bytearray(CW * len(VIEWS) * 4) for _ in range(CH * len(COLORS))]
    for row, (_, pal) in enumerate(COLORS):
        swap = dict(zip(SRC, pal))
        for col, (w, h, rows) in enumerate(views):
            ox, oy = col * CW + (CW - w) // 2, row * CH + CH - h
            for y in range(h):
                for x in range(w):
                    r, g, b, a = rows[y][x * 4:x * 4 + 4]
                    r, g, b = swap.get((r, g, b), (r, g, b))
                    sheet[oy + y][(ox + x) * 4:(ox + x) * 4 + 4] = bytes((r, g, b, a))
    out = os.path.join(ROOT, 'claw', 'bears.png')
    si.write_png(out, CW * len(VIEWS), CH * len(COLORS), sheet)
    print(out, len(COLORS), '色')


if __name__ == '__main__':
    main()
