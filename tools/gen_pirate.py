"""海盜風格外觀套裝（三角帽＋紅頭巾／白襯衫＋深棕背心＋紅腰帶／深棕長褲／反折長靴）的像素資料（2026-12-04，使用者給的海盜例圖）。
這是「外觀」（glam，不是職業裝備）：每個職業都可以在外觀一覽選。

做法同街頭套裝 gen_street.py（沒有手畫的圖，全部程式畫）：幾何沿用男式西裝（gen_male.DATA），再疊特徵：
  上衣（top 層）：白襯衫蓬袖（袖口深棕手套）＋深棕背心（正面、背面都連到脖子，正面有金色鈕扣與亮邊；背面以頭的中心為準，走路時手臂擺動也不會斷）＋紅腰帶（金扣）；
  褲子（bottom 層）：深棕長褲；
  鞋子（shoes 層）：棕色長靴（小腿筒沿著褲管最後 6 排，最上一排是亮色反折；腳掌底薄）；
  帽子（hat 層）：深棕三角帽（橙金鑲邊、骷髏標誌，兩端幾乎垂直地翹起來；側面帽身跟頭一樣寬）＋紅頭巾（背面尾巴垂在畫面左邊）。
輸出格式同 gen_street（pirate_sheets() 回 top／bottom／shoes／hat 四層）。顏色集中在最上面。
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
from gen_male import DATA, WALK_COLS, ROW
import gen_street as st

ramp = st.ramp
CREAM = ramp((140, 122, 104), (252, 240, 222))
BROWN = ramp((34, 24, 22), (120, 90, 68))
BOOT = ramp((50, 36, 30), (150, 106, 72))
RED = ramp((104, 22, 28), (222, 64, 54))
GOLD, GOLD_D = (222, 150, 56), (164, 98, 38)
OUT = (38, 28, 26)
SKIN = 'lmn'


class G:
    def __init__(self, x0, y0, rows):
        self.x0, self.y0, self.h = x0, y0, len(rows)
        self.src, self.px = {}, {}
        for y, line in enumerate(rows):
            for x, ch in enumerate(line):
                if ch != '.':
                    self.src[(x, y)] = ch

    def ext(self, y, skip_skin=True):
        xs = [x for (x, yy), ch in self.src.items() if yy == y and not (skip_skin and ch in SKIN)]
        return (min(xs), max(xs)) if xs else None

    def out(self):
        return {(x + self.x0, y + self.y0): c for (x, y), c in self.px.items()}


def outline(px, ramps):
    keep = set()
    for r in ramps:
        keep |= set(r)
    out = dict(px)
    for (x, y), c in px.items():
        if c in keep and any((x + dx, y + dy) not in px for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
            out[(x, y)] = OUT
    return out


GLOVE = (118, 84, 60)        # 手套（不進輪廓線處理：手很細，全部畫成輪廓色會變成黑線）
GLOVE_L = (140, 100, 70)


def top_px(kind, x0, y0, rows, right=False, xc=None):
    """白襯衫蓬袖＋深棕背心：手臂與背心用「位置」分（走路時手臂擺動，不能用每排左右邊緣算）：
    正面／背面＝以身體中線為準（正面用中間的襯衫條 k 的位置，背面用頭的中心）、中線左右 4～5 格是背心、外面是袖子；
    側面＝袖子沿著「肩 → 手」的斜線（手的位置每一步都不同）。"""
    g = G(x0, y0, rows)
    h = g.h
    if kind == 'front' and rows[11][:4] == 'nlld':
        # 正面走路第 3 格：原圖的左手是一把張開的手指（nlll／nnnl 一條條細碎的皮膚），上了手套顏色會變成破碎的線（農夫套裝當初也是這樣處理）；
        # 改成一隻乾淨的手套（3 寬 4 高，x 3～5、y 11～14），夾在手與背心之間的皮膚改成身體
        for (x, y), ch in list(g.src.items()):
            if ch in SKIN and x <= 9 and 11 <= y <= 15:
                if x >= 6:
                    g.src[(x, y)] = 'd'
                else:
                    del g.src[(x, y)]
        for y in range(11, 15):
            for x in range(3, 6):
                g.src[(x, y)] = 'n'
    if kind == 'front':
        # 有一邊的手被身體擋住（正面走路第 2 格的右手）：那邊的袖子下面補一隻手套（3×3，貼著袖口外緣），不然少一隻手
        kx_ = [x for (x, y), ch in g.src.items() if ch == 'k' and 5 <= y <= 14]
        m_ = (sum(kx_) / len(kx_)) if kx_ else None
        if m_ is not None:
            for sgn in (-1, 1):
                if any(ch in SKIN and y >= 11 and (x - m_) * sgn > 4 for (x, y), ch in g.src.items()):
                    continue
                xs_ = [x for (x, y) in g.src if y == 13 and (x - m_) * sgn > 4]
                if not xs_:
                    continue
                edge = max(xs_) if sgn > 0 else min(xs_)
                for y in range(14, 17):
                    for x in range(edge - 2, edge + 1) if sgn > 0 else range(edge, edge + 3):
                        g.src[(x, y)] = 'n'
    hands = [(x, y) for (x, y), ch in g.src.items() if ch in SKIN and y >= 11]
    kxs = [x for (x, y), ch in g.src.items() if ch == 'k' and 5 <= y <= 14]
    mid = (sum(kxs) / len(kxs)) if kxs else xc          # 正面的中線
    if kind == 'back':
        mid = xc
    arm = None
    if kind == 'left':
        if hands:
            hy = min(y for x, y in hands)
            hx = sum(x for x, y in hands) / float(len(hands))
        else:
            hy, hx = 14, xc + 1
        arm = (xc, 4, hx, hy)
    for (x, y), ch in g.src.items():
        if ch in SKIN:
            g.px[(x, y)] = GLOVE if (x + y) % 3 else GLOVE_L                  # 手套
            continue
        if kind in ('front', 'back'):
            dx = abs(x - mid)
            if dx <= (3.5 if y <= 3 else 4.5):
                c = BROWN[2] if (x + y) % 5 else BROWN[3]                   # 背心（一路連到脖子）
            else:
                c = CREAM[4] if (x + y) % 5 else CREAM[5]                   # 白襯衫（肩線、蓬袖）
        else:
            if y <= 2:
                c = CREAM[5]
            else:
                sx, sy, hx, hy = arm
                f = min(1.0, max(0.0, (y - sy) / float(max(1, hy - sy))))
                ax = sx + (hx - sx) * f                                      # 手臂在這一排的中心
                in_arm = sy <= y <= hy + 1 and abs(x - ax) <= 3 and y <= h - 4        # 袖子只畫到手為止（手以下是背心）
                c = (CREAM[4] if abs(x - ax) > 1 else CREAM[3]) if in_arm else (BROWN[2] if (x + y) % 5 else BROWN[3])
        g.px[(x, y)] = c
    # 袖口：手上面一排換深色束口
    skin = {p for p, ch in g.src.items() if ch in SKIN}
    for (x, y) in skin:
        if (x, y - 1) in g.px and (x, y - 1) not in skin and g.px[(x, y - 1)] in CREAM:
            g.px[(x, y - 1)] = BROWN[1]
    # 背心鈕扣
    if kind == 'front':
        cxm = int(round(mid - 0.5))
        for y in range(7, h - 4, 3):
            g.px[(cxm, y)] = GOLD
            g.px[(cxm + 1, y)] = GOLD_D
        for y in range(1, h - 4):
            for xx in (cxm - 3, cxm + 4):
                if (xx, y) in g.px and g.px[(xx, y)] in BROWN:
                    g.px[(xx, y)] = BROWN[4]
    elif kind == 'left':
        e = g.ext(8)
        for y in range(5, h - 4, 3):
            g.px[(e[0] + 1, y)] = GOLD
    # 腰帶：紅腰巾（3 排）＋金色扣
    e = g.ext(h - 1)
    lo, hi = e[0] - 1, e[1] + 1
    ys = (h - 4, h - 3, h - 2)
    for i, y in enumerate(ys):
        for x in range(lo, hi + 1):
            g.px[(x, y)] = RED[4] if i == 0 else (RED[3] if i == 1 else RED[2])
        if kind != 'left' and i == 1:
            for x in range(lo + 1, hi, 3):
                g.px[(x, y)] = RED[5]
    cx = (lo + hi) // 2
    if kind == 'front':
        for y in ys:
            for x in (cx - 1, cx):
                g.px[(x, y)] = GOLD if y != ys[1] else GOLD_D
    elif kind == 'left':
        for y in ys:
            g.px[(lo + 2, y)] = GOLD
    for x in range(lo, hi + 1):
        g.px[(x, h - 1)] = CREAM[3]                                          # 襯衫下襬
    for (x, y) in skin:                                                      # 手套畫在腰帶前面（手在腰帶的位置）
        g.px[(x, y)] = GLOVE if (x + y) % 3 else GLOVE_L
    return outline(g.out(), (CREAM, BROWN, RED))


def bottom_px(kind, x0, y0, rows, step=0):
    g = G(x0, y0, rows)
    idx = {'a': 0, 'b': 1, 'c': 2, 'd': 2, 'e': 2, 'f': 3, 'g': 3, 'h': 4}
    for (x, y), ch in g.src.items():
        g.px[(x, y)] = BROWN[idx.get(ch, 2)] if ch != 'h' else BROWN[3]
    return outline(g.out(), (BROWN,))


def shoes_px(kind, x0, y0, rows, bottom_rows, bx0, by0):
    """長靴：小腿筒沿著褲管（走路時褲管是斜的）最後 6 排，最上一排是亮色反折；腳掌用男式鞋的形狀但底薄、鞋頭圓。"""
    g = G(x0, y0, rows)
    out = {}
    for (x, y), ch in g.src.items():
        out[(x + x0, y + y0)] = BOOT[{'a': 1, 'c': 3, 'f': 4, 'e': 3}.get(ch, 3)]
    foot = set(out)
    for (x, y) in list(foot):                                            # 底：最下面一排深色，上一排中間深
        if y == y0 + 4:
            out[(x, y)] = BOOT[0]
        elif y == y0 + 3 and (x, y + 1) in foot:
            out[(x, y)] = BOOT[2]
    b = G(bx0, by0, bottom_rows)
    n = len(bottom_rows)
    for (x, y), ch in b.src.items():
        if y < n - 6:
            continue
        X, Y = x + bx0, y + by0
        if (X, Y) in out:
            continue
        if y == n - 6:
            c = BOOT[5]                                                  # 反折的上緣
        elif y == n - 5:
            c = BOOT[4]
        else:
            c = BOOT[1] if ch in 'ab' and kind != 'left' else (BOOT[3] if (x + y) % 4 else BOOT[2])
        out[(X, Y)] = c
    # 側面：鞋頭（最左）圓一點——拿掉腳掌最上面一排的最左 1 格不動，改拿掉最下排最左的角
    return outline(out, (BOOT,))


def hat_px(kind, cx, top, right=False):
    """三角帽：深棕帽身＋橙金鑲邊、正面骷髏小標誌；前後（或左右）兩端幾乎垂直地翹起來；帽身比上一版高 1 排；紅頭巾在帽沿下面。"""
    hc = cx + (1.5 if kind == 'left' else 0.0)
    c0 = round(hc)
    out, sil = {}, set()
    flat = 12 if kind == 'left' else 13
    half = flat + 2
    for u in range(-half, half + 1):
        a = abs(u)
        yb = top + 4 - max(0, a - flat)                                  # 帽沿下緣：中間平，最外 2 格是垂直翹起來的翼
        dome = (top - 5 + round(4.0 * (a / float(flat)) ** 2.5)) if kind == 'left' else (top - 5 + round(a * a / 24.0))   # 側面：帽身跟頭一樣寬，邊緣才圓下來
        yt = min(dome, yb - 3)
        if a > flat:
            yt = top - 3 + (1 if a == half else 0)
        for y in range(yt, yb + 1):
            x = c0 + u
            col = BROWN[3] if (u + y) % 4 else BROWN[2]
            if y < top - 1 and (u + y) % 3 == 0:
                col = BROWN[4]
            out[(x, y)] = col; sil.add((x, y))
        if a <= flat + 1:
            out[(c0 + u, yb)] = GOLD if (u + c0) % 2 else GOLD_D           # 帽沿下緣橙金鑲邊
    for (x, y) in list(sil):                                             # 翹起來的兩端：外緣也鑲邊
        if abs(x - c0) > flat and (x + 1, y) not in sil or abs(x - c0) > flat and (x - 1, y) not in sil:
            out[(x, y)] = GOLD_D
    # 骷髏標誌
    if kind == 'front':
        for xx in range(c0 - 1, c0 + 2):
            for yy in range(top - 2, top + 1):
                out[(xx, yy)] = CREAM[5]
        out[(c0 - 1, top - 1)] = BROWN[0]; out[(c0 + 1, top - 1)] = BROWN[0]
        out[(c0, top + 1)] = CREAM[4]
    elif kind == 'left':
        for yy in range(top - 2, top + 1):
            for xx in (c0 - 5, c0 - 4):
                out[(xx, yy)] = CREAM[5]
        out[(c0 - 5, top - 1)] = BROWN[0]
    else:
        for y in range(top - 4, top + 3):
            out[(c0, y)] = BROWN[2]                                      # 後面的接縫
    for (x, y) in list(sil):
        if any((x + dx, y + dy) not in sil for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
            out[(x, y)] = OUT

    def rect(x, y, w, h_, c):
        for xx in range(x, x + w):
            for yy in range(y, y + h_):
                out[(xx, yy)] = c
    if kind == 'back':                                                   # 紅頭巾：繞後腦一圈，尾巴垂在畫面左邊
        rect(c0 - 9, top + 5, 18, 2, RED[3]); rect(c0 - 9, top + 5, 18, 1, RED[4])
        tx = c0 - 9
        rect(tx, top + 7, 3, 5, RED[3]); rect(tx - 2, top + 8, 2, 4, RED[2]); rect(tx + 2, top + 7, 1, 5, RED[4])
    elif kind == 'left':
        rect(c0 - 8, top + 5, 18, 2, RED[3]); rect(c0 - 8, top + 5, 18, 1, RED[4])
        rect(c0 + 8, top + 7, 3, 5, RED[3]); rect(c0 + 10, top + 8, 2, 4, RED[2]); rect(c0 + 8, top + 7, 1, 5, RED[4])
    else:
        rect(c0 + 10, top + 5, 3, 6, RED[3]); rect(c0 + 10, top + 5, 1, 6, RED[4])
        rect(c0 - 12, top + 6, 2, 4, RED[2])
    return out


def pirate_sheets():
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in ('top', 'bottom', 'shoes', 'hat')}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            x0, y0, rows = DATA[(kind, step)]['top']
            cx_, _top = st._head_box(kind, step)
            cells['top'] = top_px(kind, x0, y0, rows, right=(d == 'right'), xc=cx_ - 16 - x0 - 0.5)
            bx0, by0, brows = DATA[(kind, step)]['bottom']
            cells['bottom'] = bottom_px(kind, bx0, by0, brows, step)
            sx0, sy0, srows = DATA[(kind, step)]['shoes']
            cells['shoes'] = shoes_px(kind, sx0, sy0, srows, brows, bx0, by0)
            cx, top = st._head_box(kind, step)
            cells['hat'] = hat_px(kind, cx, top, right=(d == 'right'))
            for nm, cell in cells.items():
                for (x, y), c in cell.items():
                    if nm != 'hat':
                        x += 16
                    px = 63 - x if d == 'right' else x
                    if not (0 <= px < 64 and 0 <= y < 64) or c is None:
                        continue
                    for col in cols:
                        out[nm].px[row * gs.CELL + y][col * gs.CELL + px] = c
    return out
