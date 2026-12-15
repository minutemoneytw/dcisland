"""把家具「紅金禮物盒」的四面圖換色，拼成日式夾娃娃機的獎品圖表（client/assets/claw/gifts.png）。

一列一種配色；每列四格依序是 正面／朝左／背面／朝右（同家具的 dir 0～3），每格 14×19。
另外畫一張立體盒子的貼圖表（giftbox.png，櫃子裡架在竿子上的那一盒用；版面要跟 client/js/bridge.js 的 TEX 一致）：
每列一種配色，依序是 頂面 18×34、側面 34×12、端面 18×12。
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


FACE_W, FACE_L, FACE_H = 18, 34, 12   # 盒子的寬、長、高（同 bridge.js 的 HALF×2）


def face(sheet, x0, y0, w, h, body, ribbon, bands, bow=False):
    """一面：盒身底色＋外框與受光邊；bands＝緞帶（'v' 直、'h' 橫，都在正中）；bow＝中央打蝴蝶結。"""
    def put(x, y, c):
        sheet[y0 + y][(x0 + x) * 4:(x0 + x) * 4 + 4] = bytes(c + (255,))

    def rect(a, b, c, d, color):
        for y in range(b, d + 1):
            for x in range(a, c + 1):
                put(x, y, color)

    light, mid, dark = body
    rl, rm, rd = ribbon
    rect(0, 0, w - 1, h - 1, dark)
    rect(1, 1, w - 2, h - 2, mid)
    rect(1, 1, w - 2, 1, light)
    rect(1, 1, 1, h - 2, light)
    cx, cy = w // 2, h // 2
    if 'v' in bands:
        rect(cx - 2, 0, cx + 1, h - 1, rm)
        rect(cx - 2, 0, cx - 2, h - 1, rl)
        rect(cx + 1, 0, cx + 1, h - 1, rd)
    if 'h' in bands:
        rect(0, cy - 2, w - 1, cy + 1, rm)
        rect(0, cy - 2, w - 1, cy - 2, rl)
        rect(0, cy + 1, w - 1, cy + 1, rd)
    if bow:
        for side in (-1, 1):   # 兩個蝴蝶結耳朵＋下垂的尾巴
            px = lambda dx: cx + dx - 1 if side < 0 else cx - dx
            for dy, a, b in ((-4, 3, 5), (-3, 2, 6), (-2, 1, 6), (-1, 1, 5), (0, 1, 3)):
                for dx in range(a, b + 1):
                    put(px(dx), cy + dy, rd if dx in (a, b) or dy == -4 else rm)
            put(px(3), cy - 3, rl)
            put(px(4), cy - 3, rl)
            for i in range(1, 5):
                put(px(i), cy + i, rm)
                put(px(i + 1), cy + i, rd)
        rect(cx - 2, cy - 2, cx + 1, cy + 1, rd)
        rect(cx - 1, cy - 1, cx, cy, rl)


def faces():
    width = FACE_W + FACE_L + FACE_W
    sheet = [bytearray(width * 4) for _ in range(FACE_L * len(COLORS))]
    for row, (_, body, ribbon) in enumerate(COLORS):
        y = row * FACE_L
        face(sheet, 0, y, FACE_W, FACE_L, body, ribbon, 'vh', bow=True)
        for x0, w in ((FACE_W, FACE_L), (FACE_W + FACE_L, FACE_W)):
            face(sheet, x0, y, w, FACE_H, body, ribbon, 'v')
            for x in range(1, w - 1):   # 盒蓋的接縫
                px = sheet[y + 3][(x0 + x) * 4:(x0 + x) * 4 + 3]
                sheet[y + 3][(x0 + x) * 4:(x0 + x) * 4 + 3] = bytes(v * 3 // 4 for v in px)
    out = os.path.join(ROOT, 'claw', 'giftbox.png')
    si.write_png(out, width, FACE_L * len(COLORS), sheet)
    print(out, len(COLORS), '色')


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
    faces()


if __name__ == '__main__':
    main()
