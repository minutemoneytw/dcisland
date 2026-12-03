"""水手服風格外觀套裝（白色短袖水手服上衣＋藏青色水手領＋紅色領結／藏青色百褶短裙／白色短襪＋棕色學生皮鞋）的像素資料（2026-12-01，使用者給例圖）。
這是「外觀」（glam，不是職業裝備）。**目前只是預覽草稿，還沒登記進 gen_assets.py。**

做法同 gen_farmer.py／gen_miko.py（全部程式畫）：幾何沿用男式西裝（gen_male.DATA），逐字母換配色再疊特徵：
  上衣（top 層）：白色上衣、短袖（袖子只到上臂，下面是手臂的皮膚，袖口一排藏青）；肩膀上藏青色的水手領（正面：兩片往胸前 V 字合起來，邊緣一條白線；
                  背面：方形大領；側面：一片領子）；V 領尖端一個紅色領結（兩片蝴蝶翼＋兩條垂尾）。
  裙子（bottom 層）：藏青色百褶短裙，從腰往下外擴（每 3 排多撐 1 格），直條褶痕，下襬一排深色；原本的褲腿拿掉（露出身體層的腿）。
  鞋子（shoes 層）：白色短襪（蓋在小腿下面 3 排）＋棕色學生皮鞋。
輸出格式同 gen_farmer（sailor_sheets() 回 top／bottom／shoes／hat 四層；hat 是空的，水手服沒有帽子）。顏色集中在最上面。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
from gen_male import DATA, WALK_COLS, ROW, CH as MCH
from gen_farmer import Grid, ramp, _SKIN_COL

WHITE = ramp((150, 158, 182), (255, 255, 255))      # 上衣白（偏冷，0 最暗 … 6 最亮）
NAVY = ramp((12, 20, 52), (70, 92, 156))             # 背帶／腰帶／裙襬的藏青
SKIRT = ramp((48, 66, 112), (150, 176, 214))          # 裙面的鋼藍（例圖：淺鋼藍打褶、褶縫藏青）
RED = ramp((84, 16, 30), (222, 64, 72))              # 領結
BROWN = ramp((38, 24, 22), (160, 120, 88))           # 皮鞋（例圖：深棕鞋面、淺棕鞋底）
SOCK = ramp((170, 176, 196), (255, 255, 255))        # 白襪
SKIN = 'lmn'
WH_IDX = (2, 3, 4, 5, 5, 6, 6)                       # 男式字母 a～g → 白色階


def _is_skin(ch):
    return ch in SKIN


def _legs(xs):
    """一排腿的欄：前後視角兩條腿貼在一起（連續 8 欄以上）就從中間切成兩條、留 2 欄縫。"""
    xs = sorted(xs)
    if len(xs) >= 8 and xs[-1] - xs[0] + 1 == len(xs):
        m = len(xs) // 2
        return xs[:m - 1] + xs[m + 1:]
    return xs


def _bow(px, cx, cy, kind='front'):
    """紅色領結（以 (cx, cy) 為結的位置）：正面／背面＝左右各一個圓圓的蝴蝶翼、中間一顆深色結、結下面兩條往外張開的短垂尾；側面＝一顆結＋一個翼＋一條垂尾。"""
    if kind == 'left':
        for dx, dy, i in ((0, -1, 3), (1, -1, 3), (2, -1, 4), (0, 0, 2), (1, 0, 1), (2, 0, 3), (0, 1, 3), (1, 1, 3), (2, 1, 4), (1, 2, 2), (1, 3, 1), (2, 3, 2)):
            px[(cx + dx, cy + dy)] = RED[i]
        return
    for sgn in (-1, 1):
        lt = RED[4] if sgn < 0 else RED[3]
        dk = RED[2]
        for dx, dy in ((1, 0), (2, -1), (2, 0), (2, 1), (3, -1), (3, 0), (3, 1)):          # 翼：靠結那格最深、往外變亮
            px[(cx + sgn * dx - (1 if sgn < 0 else 0), cy + dy)] = dk if dx == 1 else lt
    px[(cx, cy)] = RED[1]; px[(cx - 1, cy)] = RED[1]                                       # 結（2 格寬）
    for sgn in (-1, 1):                                                                     # 垂尾：結下面往外張開
        x = cx - 1 if sgn < 0 else cx
        px[(x, cy + 1)] = RED[2]
        px[(x + sgn, cy + 2)] = RED[2]; px[(x + sgn, cy + 3)] = RED[1]
        px[(x + 2 * sgn, cy + 3)] = RED[2]


def sailor_top(kind, x0, y0, rows, right=False):
    g = Grid(x0, y0, rows, 'top')
    ext = g.row_ext(g.h - 1)
    c = (ext[0] + ext[1]) // 2 + 0.5
    TORSO = 5.5
    SLV = 10                                                  # 袖口那一排（以下的手臂不畫，露出身體層的手＝同貓咪Ｔ恤）
    for (x, y), ch in g.src.items():
        if _is_skin(ch):
            continue                                          # 手：身體層的
        g.px[(x, y)] = WHITE[5 if ch in 'hijk' else WH_IDX[min(MCH.index(ch), 6)]]
    # 男式襯衫／領帶的中線與輪廓線：水手服沒有，抹成上衣色（正面中間一條亮線；側面胸前的暗線；同高領毛衣的做法）
    if kind == 'front':
        for (x, y), ch in g.src.items():
            if _is_skin(ch) or y < 1:
                continue
            if abs(x - c) <= 3.5 and ch in 'aijk':
                g.px[(x, y)] = WHITE[5]
    elif kind == 'left':
        for (x, y), ch in g.src.items():
            if ch == 'a' and 3 <= y <= 12 and x - min(xx for (xx, yy) in g.src if yy == y) <= 5 and (x + 1, y) in g.src and (x - 1, y) in g.src:
                g.px[(x, y)] = WHITE[5]
    # 短袖：袖口（SLV）一排藏青，以下身體外面的手臂不畫（2026-12-03 使用者：手看起來不對，照貓咪Ｔ恤改）
    if kind != 'left':
        for (x, y), ch in list(g.src.items()):
            if _is_skin(ch) or abs(x - c) <= TORSO:
                continue
            if y == SLV:
                g.px[(x, y)] = NAVY[3]
            elif y > SLV:
                g.px.pop((x, y), None)
    else:
        hands = [(x, y) for (x, y), ch in g.src.items() if _is_skin(ch) and y >= 13]
        if hands:
            hy0 = min(y for _, y in hands)
            for (x, y), ch in list(g.src.items()):
                if _is_skin(ch) or not (hy0 - 4 <= y < hy0) or not any(abs(x - hx) <= 2 for hx, _ in hands):
                    continue
                if y == hy0 - 4:
                    g.px[(x, y)] = NAVY[3]
                else:
                    g.px.pop((x, y), None)
    # 水手領（例圖：藏青色大領，正面是 V 字、兩片領子往胸前合到領結；背面是方領，下緣一條白邊）＋胸口紅色領結，腰間一圈藏青腰帶
    WAIST = g.h - 3
    def put(x, y, col):
        if (x, y) in g.src and not _is_skin(g.src[(x, y)]):
            g.px[(x, y)] = col
    if kind == 'front':
        for y in range(1, 6):
            v = max(0.7, 2.5 - (y - 1) * 0.5)                             # V 領開口的半寬（越往下越窄）
            outer = 5.5 - (y - 1) * 0.7                                   # 領子外緣的半寬（也越往下越窄，合成 V 字）
            for x in range(int(c - 6), int(c + 7)):
                dx = abs(x - c)
                if v <= dx <= outer:
                    put(x, y, WHITE[6] if dx > outer - 0.9 and y > 2 else NAVY[2 if x < c else 1])
        for y in range(1, 3):                                             # 領口內側：脖子下面一小塊白色內領
            for x in range(int(c - 3), int(c + 4)):
                if abs(x - c) < 2.5 and y == 2:
                    put(x, y, WHITE[4])
        _bow(g.px, int(c) + 1, 5)
    elif kind == 'back':
        for y in range(1, 6):
            for x in range(int(c - 6), int(c + 7)):
                if abs(x - c) <= TORSO - 0.5:
                    put(x, y, WHITE[6] if y == 5 else NAVY[3 if x < c else 2])
    else:
        fx = min(x for (x, y) in g.src if y == 6) if any(yy == 6 for (_, yy) in g.src) else 1
        for y in range(1, 6):
            for x in range(fx, fx + 7 - (y > 3) * 2):
                put(x, y, WHITE[6] if y == 5 else NAVY[3 if y < 4 else 2])
        _bow(g.px, fx + 1, 6, 'left')
    for (x, y), ch in g.src.items():                          # 腰帶：腰間（上衣最下面 3 排）整圈藏青（手臂除外）
        if y >= WAIST and not _is_skin(ch) and (kind == 'left' or abs(x - c) <= TORSO):
            g.px[(x, y)] = NAVY[1] if y == WAIST else NAVY[2]
    return g.out()


def sailor_bottom(kind, x0, y0, rows, step=0, **kw):
    """藏青百褶短裙：每排（腰到膝上）左右範圍取原本褲子該排的範圍並往外撐，範圍只增不減，直條褶痕，最後一排深色下襬。原本的褲腿（裙子以下）不畫。"""
    g = Grid(x0, y0, rows, 'bottom')
    R = g.h - 5                                               # 裙長（排）；再往下 2 排是光腿、最後 3 排是襪子（襪子畫在 shoes 層）
    lo = hi = None
    for y in range(R):
        e = g.row_ext(y)
        if e is None:
            continue
        a, b = e[0] - ((y + 1) // 2), e[1] + ((y + 1) // 2)
        lo = a if lo is None else min(lo, a); hi = b if hi is None else max(hi, b)
        for x in range(lo, hi + 1):
            k = (x - lo) % 4
            g.px[(x, y)] = NAVY[2] if k == 0 else (SKIRT[5] if k == 1 else (SKIRT[4] if k == 2 else SKIRT[3]))   # 褶縫藏青、褶面淺鋼藍
        g.px[(lo, y)] = NAVY[1]; g.px[(hi, y)] = NAVY[1]
        if y == R - 1:
            for x in range(lo, hi + 1):
                g.px[(x, y)] = NAVY[1]
    for y in range(R, g.h - 3):                               # 光腿（身體層沒有腿，腿是褲子層畫的）：膚色，左右邊緣一階陰影
        full = [x for (x, yy) in g.src if yy == y]
        xs = _legs(full)
        for x in xs:
            g.px[(x, y)] = _SKIN_COL['m'] if (x - 1 not in xs or x + 1 not in xs) else _SKIN_COL['l']
        for x in set(full) - set(xs):                         # 兩條腿中間的縫：身體層的腿會從那裡露出來（棕色細柱），填成腿內側的陰影
            g.px[(x, y)] = _SKIN_COL['n']
    return g.out()


def sailor_shoes(kind, x0, y0, rows, bot=None, **kw):
    """白色短襪（原本褲腿最後 3 排）＋棕色皮鞋（整個鞋子輪廓，最上排淺一階）。"""
    g = Grid(x0, y0, rows, 'shoes')
    px = {}
    if bot is not None:
        bx0, by0, brows = bot
        for r in range(len(brows) - 3, len(brows)):
            full = [bx0 + x for x, ch in enumerate(brows[r]) if ch != '.']
            for x in _legs(full):
                px[(x - x0, by0 + r - y0)] = SOCK[6 if r == len(brows) - 3 else 5]
            for x in set(full) - set(_legs(full)):             # 兩腿中間的縫：蓋住身體層露出來的腿，填襪子陰影
                px[(x - x0, by0 + r - y0)] = SOCK[2]
    keep = set()
    gap = set()
    for y in range(g.h):                                       # 前後視角兩隻腳貼在一起的排，從中間切成兩隻、留 2 欄縫（縫要蓋成深色，不然身體層的腿會露出來）
        full = [x for (x, yy) in g.src if yy == y]
        keep |= {(x, y) for x in _legs(full)}
        gap |= {(x, y) for x in set(full) - set(_legs(full))}
    for p in sorted([p for p in px if p not in keep], key=lambda p: -p[1]):   # 襪子只留「正下方緊接著是鞋子（或留下來的襪子）」的：鞋尖前面沒有鞋子的那幾格拿掉，鞋尖才是鞋子的顏色
        if (p[0], p[1] + 1) not in keep and (p[0], p[1] + 1) not in px and (p[0], p[1] + 1) not in gap:
            del px[p]
    if kind == 'left':                                         # 側面：鞋尖（腳最前面 2 欄）上方不放襪子，鞋尖要是鞋子的顏色
        comp, seen = {}, set()
        for p in sorted(keep):
            if p in seen:
                continue
            st, cs = [p], []
            seen.add(p)
            while st:
                q = st.pop(); cs.append(q)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        n = (q[0] + dx, q[1] + dy)
                        if n in keep and n not in seen:
                            seen.add(n); st.append(n)
            tip = min(q[0] for q in cs)
            for q in cs:
                comp[q] = tip
        for p in [p for p in px if p not in keep]:
            y = p[1] + 1
            while (p[0], y) in px and (p[0], y) not in keep:
                y += 1
            t = comp.get((p[0], y))
            if t is not None and p[0] < t + 2:
                px[p] = BROWN[4]                               # 鞋尖：蓋成鞋子的顏色（不能留空，會露出身體層的腿）
    for p in gap:
        px[p] = BROWN[0]
    for (x, y) in keep:                                        # 皮鞋：整塊棕色，最上排淺一階（鞋面）、最下排深色（鞋底）
        px[(x, y)] = BROWN[5] if (x, y - 1) not in keep else (BROWN[0] if (x, y + 1) not in keep else BROWN[3])
    return {(x + g.x0, y + g.y0): c for (x, y), c in px.items()}


def sailor_sheets():
    fns = {'top': sailor_top, 'bottom': sailor_bottom, 'shoes': sailor_shoes}
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in list(fns) + ['hat']}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            for nm, fn in fns.items():
                x0, y0, rows = DATA[(kind, step)][nm]
                kw = {'right': d == 'right'} if nm == 'top' else ({'step': step} if nm == 'bottom' else ({'bot': DATA[(kind, step)]['bottom']} if nm == 'shoes' else {}))
                cells[nm] = {(x + 16, y): c for (x, y), c in fn(kind, x0, y0, rows, **kw).items() if c is not None}
            for nm, cell in cells.items():
                for (x, y), c in cell.items():
                    px = 63 - x if d == 'right' else x
                    if not (0 <= px < 64 and 0 <= y < 64):
                        continue
                    for col in cols:
                        out[nm].px[row * gs.CELL + y][col * gs.CELL + px] = c
    return out
