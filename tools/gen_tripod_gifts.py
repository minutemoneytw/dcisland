"""把家具「金色扁禮盒」換色，拼成轉燈收竿機（トライポッド）的獎品圖表（client/assets/claw/tripod.png）。

直排，一列一種配色，每格 15×11（四面圖都一樣，只取正面）。
用法：python tools/gen_tripod_gifts.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slice_items as si

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'client', 'assets')
# 原圖的顏色（中／暗／亮）：盒身（金）、緞帶（銀）
BODY = [(255, 200, 36), (208, 148, 9), (255, 229, 154)]
RIBBON = [(242, 234, 228), (210, 202, 196), (255, 255, 255)]
GOLD, SILVER = BODY, RIBBON
RED = [(214, 52, 40), (158, 24, 16), (248, 124, 100)]
BLUE = [(64, 132, 214), (36, 86, 158), (150, 200, 255)]
GREEN = [(60, 160, 90), (30, 110, 60), (150, 220, 150)]
PINK = [(246, 150, 188), (200, 96, 140), (255, 214, 230)]
PURPLE = [(150, 110, 208), (104, 70, 158), (214, 190, 250)]
TEAL = [(60, 190, 190), (30, 134, 140), (160, 236, 230)]
# 順序要跟 claw.json 的 machines.tripod.prizes 一致
COLORS = [('金盒銀緞帶', GOLD, SILVER), ('紅盒金緞帶', RED, GOLD), ('藍盒銀緞帶', BLUE, SILVER), ('綠盒紅緞帶', GREEN, RED),
          ('粉紅盒銀緞帶', PINK, SILVER), ('紫盒金緞帶', PURPLE, GOLD), ('銀盒藍緞帶', SILVER, BLUE), ('青盒銀緞帶', TEAL, SILVER)]


def main():
    w, h, rows = si.read_png(os.path.join(ROOT, 'furniture', 'xmas', 'xmas_gift_gold.png'))
    sheet = [bytearray(w * 4) for _ in range(h * len(COLORS))]
    for row, (_, body, ribbon) in enumerate(COLORS):
        swap = dict(zip(BODY + RIBBON, body + ribbon))
        for y in range(h):
            for x in range(w):
                r, g, b, a = rows[y][x * 4:x * 4 + 4]
                r, g, b = swap.get((r, g, b), (r, g, b))
                sheet[row * h + y][x * 4:x * 4 + 4] = bytes((r, g, b, a))
    out = os.path.join(ROOT, 'claw', 'tripod.png')
    si.write_png(out, w, h * len(COLORS), sheet)
    print(out, w, h, len(COLORS), '色')


if __name__ == '__main__':
    main()
