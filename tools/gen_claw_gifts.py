"""把家具「紅金禮物盒」的四面圖換色，拼成日式夾娃娃機的獎品圖表（client/assets/claw/gifts.png）。

一列一種配色；每列四格依序是 正面／朝左／背面／朝右（同家具的 dir 0～3），每格 14×19。
用法：python tools/gen_claw_gifts.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slice_items as si

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'client', 'assets')
CW, CH = 14, 19
VIEWS = ['xmas_gift_red_gold', 'xmas_gift_red_gold_l', 'xmas_gift_red_gold_b', 'xmas_gift_red_gold_r']

# 原圖的顏色（亮／中／暗）：盒身（金）、緞帶（紅）
BODY = [(255, 235, 176), (255, 215, 96), (224, 165, 0)]
RIBBON = [(242, 109, 77), (200, 39, 0), (152, 11, 0)]
GOLD, RED = BODY, RIBBON
BLUE = [(150, 200, 255), (64, 132, 214), (36, 86, 158)]
GREEN = [(150, 220, 150), (60, 160, 90), (30, 110, 60)]
PINK = [(255, 214, 230), (246, 150, 188), (200, 96, 140)]
PURPLE = [(214, 190, 250), (150, 110, 208), (104, 70, 158)]
WHITE = [(255, 255, 255), (232, 236, 244), (188, 196, 214)]
COLORS = [('金盒紅緞帶', GOLD, RED), ('紅盒金緞帶', RED, GOLD), ('藍盒白緞帶', BLUE, WHITE), ('綠盒紅緞帶', GREEN, RED),
          ('粉紅盒白緞帶', PINK, WHITE), ('紫盒金緞帶', PURPLE, GOLD), ('白盒藍緞帶', WHITE, BLUE), ('白盒紅緞帶', WHITE, RED)]


def main():
    views = [si.read_png(os.path.join(ROOT, 'furniture', 'xmas', n + '.png')) for n in VIEWS]
    sheet = [bytearray(CW * len(VIEWS) * 4) for _ in range(CH * len(COLORS))]
    for row, (_, body, ribbon) in enumerate(COLORS):
        swap = dict(zip(BODY + RIBBON, body + ribbon))
        for col, (w, h, rows) in enumerate(views):
            ox, oy = col * CW + (CW - w) // 2, row * CH + CH - h
            for y in range(h):
                for x in range(w):
                    r, g, b, a = rows[y][x * 4:x * 4 + 4]
                    r, g, b = swap.get((r, g, b), (r, g, b))
                    sheet[oy + y][(ox + x) * 4:(ox + x) * 4 + 4] = bytes((r, g, b, a))
    out = os.path.join(ROOT, 'claw', 'gifts.png')
    si.write_png(out, CW * len(VIEWS), CH * len(COLORS), sheet)
    print(out, len(COLORS), '色')


if __name__ == '__main__':
    main()
