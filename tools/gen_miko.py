"""巫女風格外觀套裝（白色頭巾帽＋紅頭帶蝴蝶結／白色寬袖上衣＋紅色袖口花紋／紅色袴／白襪黑屐）的像素資料（2026-11-30，使用者給例圖）。
這是「外觀」（glam，不是職業裝備）。**目前只是預覽草稿，還沒登記進 gen_assets.py。**

做法同 gen_farmer.py（全部程式畫）：幾何沿用男式西裝（gen_male.DATA），逐字母換配色再疊特徵：
  上衣（top 層）：粉白色和服上衣——胸前 V 字交領（內側一條紅線）、兩邊袖子往外撐成寬袖（袖口一排紅邊、袖面一朵紅色四瓣小花）、腰間一個紅色大蝴蝶結（正面）；
  褲子（bottom 層）：紅色袴——整件填成往下微微外擴的裙狀，直條褶痕，下襬一排深紅；
  鞋子（shoes 層）：上面兩排白襪、下面黑色木屐；
  帽子（hat 層）：白色圓頂頭巾帽（蓋住整個頭頂）＋一圈紅色頭帶＋側邊的紅色蝴蝶結。
輸出格式同 gen_farmer（miko_sheets() 回 top／bottom／shoes／hat 四層）。顏色集中在最上面。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
import gen_body as gb
from gen_male import DATA, WALK_COLS, ROW, CH as MCH
from gen_farmer import Grid, ramp, _SKIN_COL, _head_box

WHITE = ramp((176, 150, 156), (255, 250, 250))      # 粉白（0 最暗 … 6 最亮）
RED = ramp((84, 20, 30), (212, 66, 70))              # 紅（袴、頭帶、蝴蝶結、袖口）
BLACK = ramp((24, 20, 26), (104, 96, 104))           # 黑屐
WOOD = ramp((66, 40, 26), (184, 132, 88), 6)       # 木屐的木頭
OUT = (74, 42, 48)                                   # 帽子外框
SKIN = 'lmn'
WH_IDX = (2, 3, 4, 5, 5, 6, 6)                       # 男式字母 a～g → 粉白色階


def _is_skin(ch):
    return ch in SKIN


def _bow(px, cx, cy, big=False):
    """紅色蝴蝶結（以 (cx, cy) 為中心）：左右兩個蝴蝶翼＋中間結＋兩條垂尾。big＝腰間那個大的。"""
    w = 4 if big else 3
    for sgn in (-1, 1):
        for dx in range(1, w + 1):
            for dy in range(-(2 if big else 1), (2 if big else 1) + 1):
                if abs(dy) + dx * (.5 if big else .6) <= (2.6 if big else 2):
                    px[(cx + sgn * dx, cy + dy)] = RED[4] if sgn < 0 else RED[3]
    px[(cx, cy)] = RED[2]; px[(cx, cy - 1)] = RED[3]; px[(cx - 1, cy)] = RED[3]
    for i in range(1, (4 if big else 3)):                                   # 垂尾
        px[(cx - 1, cy + 1 + i)] = RED[2]; px[(cx, cy + 1 + i)] = RED[1]


def miko_top(kind, x0, y0, rows, right=False):
    g = Grid(x0, y0, rows, 'top')
    ext = g.row_ext(g.h - 1)
    cx = (ext[0] + ext[1]) // 2
    c = cx + 0.5
    for (x, y), ch in g.src.items():
        if _is_skin(ch):
            g.px[(x, y)] = _SKIN_COL[ch]
        elif ch in 'hijk':
            g.px[(x, y)] = WHITE[6]
        else:
            g.px[(x, y)] = WHITE[WH_IDX[min(MCH.index(ch), 6)]]
    # 袖口紅邊：手上面一排紅
    cuffs = set()
    for (x, y), ch in g.src.items():
        if _is_skin(ch) and (x, y - 1) in g.px and not _is_skin(g.src.get((x, y - 1), 'l')):
            g.px[(x, y - 1)] = RED[3]; cuffs.add((x, y - 1))
    # 寬袖：手臂（身體兩側、離中線超過 5.5 的欄）的外緣再往外撐 1～2 欄（越靠近袖口越寬）
    TORSO = 5.5
    for y in range(7, g.h):
        for side in (-1, 1):
            xs = [x for (x, yy) in g.px if yy == y and (x - c) * side > TORSO and not _is_skin(g.src.get((x, y), 'l'))]
            if not xs:
                continue
            edge = max(xs) if side > 0 else min(xs)
            k = 2 if y >= 11 else 1
            col = g.px[(edge, y)]
            for i in range(1, k + 1):
                g.px[(edge + side * i, y)] = col
    # 袖面的紅色四瓣小花：每隻袖子靠袖口上面 3 排處
    flowers = set()
    for (x, y) in list(cuffs):
        fy = y - 3
        if (x, fy) in g.px and (x - c) * (1 if x > c else -1) > TORSO and (x, fy) not in flowers:
            pass
    arms = {}
    for (x, y) in cuffs:
        arms.setdefault(0 if x < c else 1, []).append((x, y))
    for side, pts in arms.items():
        mx = sum(p[0] for p in pts) / len(pts); my = min(p[1] for p in pts) - 3
        fx, fy = int(round(mx)), int(my)
        for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1)):
            if (fx + dx, fy + dy) in g.px and not _is_skin(g.src.get((fx + dx, fy + dy), 'l')):
                g.px[(fx + dx, fy + dy)] = RED[3]
        if (fx, fy) in g.px:
            g.px[(fx, fy)] = RED[5]
    # 領子：正面是長長的 V 字交領（左右兩片衣襟在胸前交叉，一路拉到腰間；內側各一條紅線，右襟壓在左襟上面），側面是一條斜線
    WY = 10                                                                    # 腰線（袴從這裡開始，比原本的褲子高很多）
    if kind == 'front':
        cl = lambda i, sgn: (int(round(c + sgn * (3.5 - i * 3.5 / (WY - 2)))), 1 + i)
        for i in range(0, WY - 1):
            for sgn in (-1, 1):
                x, y = cl(i, sgn)
                if (x, y) in g.px and not _is_skin(g.src.get((x, y), 'l')):
                    g.px[(x, y)] = RED[3] if sgn < 0 else RED[2]
        for i in range(0, WY - 2):                                             # 兩條線之間（胸口）的衣襟：右襟壓在上面（亮一階）
            xl, y = cl(i, -1); xr, _ = cl(i, 1)
            for x in range(xl + 1, xr):
                if (x, y) in g.px and not _is_skin(g.src.get((x, y), 'l')):
                    g.px[(x, y)] = WHITE[6] if x > c - 0.5 else WHITE[5]
        _bow(g.px, int(c), WY, big=True)                                       # 腰間紅色大蝴蝶結
    elif kind == 'back':
        for x in range(int(c - 5), int(c + 6)):                                # 背面：腰間一條紅色腰帶＋一個小結
            if (x, WY) in g.px:
                g.px[(x, WY)] = RED[3]
        _bow(g.px, int(c), WY + 1)
    else:
        fx = min(x for (x, y) in g.src if y == 6) if any(yy == 6 for (_, yy) in g.src) else 1
        for i in range(0, WY - 1):                                             # 側面：胸前的交領紅線（斜著往腰間）
            xx = fx + 4 - i * 3 // (WY - 2)                                    # 面向左：紅線從右上走到左下
            if (xx, 1 + i) in g.px:
                g.px[(xx, 1 + i)] = RED[3]
        bx = max(x for (x, y) in g.src if y == WY and not _is_skin(g.src[(x, y)]))
        _bow(g.px, bx - 1, WY)                                                 # 腰後的蝴蝶結
        for x in range(fx, bx + 1):
            if (x, WY + 1) in g.px and not _is_skin(g.src.get((x, WY + 1), 'l')):
                g.px[(x, WY + 1)] = RED[3]
    # 腰線以下：身體中間的上衣拿掉（袴在那裡），只留袖子（正面：離中線超過 TORSO 的欄；側面／背面：手附近 3 格內）
    hands = [(x, y) for (x, y), ch in g.src.items() if _is_skin(ch) and y > WY]
    for (x, y) in list(g.px):
        if y <= WY + 1 or _is_skin(g.src.get((x, y), 'l')) or (x, y) in cuffs:
            continue
        keep = (abs(x - c) > TORSO) if kind == 'front' else any(abs(x - hx) <= 2 and 0 <= hy - y <= 4 for hx, hy in hands)   # 側面／背面：只留手上面 4 排內的袖子
        if not keep and not (WY < y <= WY + 1):
            del g.px[(x, y)]
    for (x, y), ch in g.src.items():
        if _is_skin(ch) and (x, y) in g.px:
            g.px[(x, y)] = _SKIN_COL[ch]
    if kind == 'left':                                                        # 側面：袖子整個重畫（腰線以下只留「手上方的一小段寬袖」：手腕一圈紅袖口＋上面一個紅十字花）
        for p in list(g.px):
            if p[1] > WY + 1 and not _is_skin(g.src.get(p, 'l')):
                del g.px[p]
        hs = {p for p in g.src if p[1] > WY and _is_skin(g.src[p]) and p in g.px}
        done = set()
        for p in sorted(hs):
            if p in done:
                continue
            st, comp = [p], []
            done.add(p)
            while st:
                q = st.pop(); comp.append(q)
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    n = (q[0] + dx, q[1] + dy)
                    if n in hs and n not in done:
                        done.add(n); st.append(n)
            if len(comp) < 6:
                continue
            hx0 = min(q[0] for q in comp); hx1 = max(q[0] for q in comp); hy0 = min(q[1] for q in comp)
            lo, hi = hx0 - 1, hx1 + 1
            mid = (lo + hi) // 2
            for y in range(hy0 - 5, hy0):
                for x in range(lo, hi + 1):
                    if (x, y) in g.px and _is_skin(g.src.get((x, y), 'l')):
                        continue
                    g.px[(x, y)] = WHITE[6] if x == lo else (WHITE[3] if x == hi else WHITE[5])
            for x in range(lo, hi + 1):                                       # 手腕袖口一圈紅
                g.px[(x, hy0 - 1)] = RED[3] if x != hi else RED[2]
            for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1)):                 # 袖面十字花
                g.px[(mid + dx, hy0 - 3 + dy)] = RED[3]
            g.px[(mid, hy0 - 3)] = RED[5]
    if kind != 'front':                                                       # 側面／背面：清掉袖口零星的小碎塊（連通 <12 格、不含手與紅色飾物的白色碎片）
        seen = set()
        for p in list(g.px):
            if p in seen or p[1] <= WY + 1:
                continue
            st, comp = [p], []
            seen.add(p)
            while st:
                q = st.pop(); comp.append(q)
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    n = (q[0] + dx, q[1] + dy)
                    if n in g.px and n not in seen:
                        seen.add(n); st.append(n)
            if len(comp) < 6 or (len(comp) < 12 and not any(_is_skin(g.src.get(q, 'l')) for q in comp)):
                for q in comp:
                    del g.px[q]
        for _ in range(2):                                                    # 袖口突出的單像素尖刺（只連到 1 個鄰格）削掉
            for p in list(g.px):
                if p[1] <= WY + 1 or p in cuffs or g.px[p][0] > 150 and g.px[p][1] < 100:
                    continue
                nb = sum((p[0] + dx, p[1] + dy) in g.px for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
                if nb <= 1:
                    del g.px[p]
    return g.out()


def miko_bottom(kind, x0, y0, rows, step=0, topy0=28):
    """紅色袴：從腰線（上衣 WY 排）一路到腳踝，每一排從最左到最右整排填紅（裙狀），往下外擴（正面／背面最多 3 欄、側面 1 欄），直條褶痕，最後一排深紅下襬。
    腰線到原本褲子第一排之間（原本沒有褲子的那一段）用第一排的左右範圍補滿。"""
    g = Grid(x0, y0, rows, 'bottom')
    n = g.h
    wy = topy0 + 10 - y0                                  # 腰線在這一層的排（負數＝在原本褲子上面）
    e0 = g.row_ext(0)
    END = n                                               # 袴一路到原本褲子的最後一排（v3 的裙襬）
    total = END - wy
    for y in range(wy, END):
        e = g.row_ext(y) if y >= 0 else e0
        if not e:
            continue
        t = y - wy
        k = (2 * t) // max(1, total - 1) if kind != 'left' else (t // max(1, total - 1))
        lo, hi = e[0] - k, e[1] + k
        for x in range(lo, hi + 1):
            i = 4 if (x - lo) % 4 == 1 else (3 if (x - lo) % 4 == 2 else 2)
            g.px[(x, y)] = RED[i]
        g.px[(lo, y)] = RED[1]; g.px[(hi, y)] = RED[1]
        if y == END - 1:
            for x in range(lo, hi + 1):
                g.px[(x, y)] = RED[1]
            if kind == 'left' and step == 1:                                  # 面左走路第二幀：最下面一排最左邊刪一格
                del g.px[(lo, y)]
    return g.out()


def _groups(xs):
    xs = sorted(xs); out, cur = [], []
    for x in xs:
        if cur and x != cur[-1] + 1:
            out.append(cur); cur = []
        cur.append(x)
    if cur:
        out.append(cur)
    return out


def _split(grp):
    """前後視角兩隻腳貼在一起（連續 8 欄以上）：從中間切成兩隻，中間留 2 欄。"""
    if len(grp) >= 8:
        m = len(grp) // 2
        return [grp[:m - 1], grp[m + 1:]]
    return [grp]


GRAY = (132, 124, 136)                                  # 白襪輪廓線（灰）

# 每隻腳固定一個木屐（2026-12-01 使用者定：不再貼著原本鞋子的輪廓畫）。字元：G 灰輪廓／W 白襪／R 鼻緒／L 木板亮／D 木板暗／T 木齒；最後一排貼腳底。
_GETA_FRONT = ['.GWWWG.',
               'GWWWWWG',
               'GWWRWWG',
               'LLLLLLL',
               'DDDDDDD',
               '.TT.TT.']
_GETA_SIDE = ['....GWWG.',     # 腳尖朝左
              '..GGWWWWG',
              '.GWWWRWWG',
              'LLLLLLLLL',
              'DDDDDDDDD',
              '.TT...TT.']
_GETA_COL = {'G': GRAY, 'W': WHITE[6], 'R': RED[3], 'L': WOOD[5], 'D': WOOD[2], 'T': WOOD[1]}


def _feet(kind, g):
    """回傳每隻腳 (中心 x, 腳底 y)。正背面：看每一欄的鞋底高度，連續同高的欄＝一隻腳（寬 <3 的零星欄丟掉）；側面：每個連通的鞋子輪廓一隻腳。"""
    cols = {}
    for (x, y) in g.src:
        cols[x] = max(cols.get(x, -1), y)
    if kind == 'left':
        seen, out = set(), []
        for p in sorted(g.src):
            if p in seen:
                continue
            st, comp = [p], []
            seen.add(p)
            while st:
                q = st.pop(); comp.append(q)
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        n = (q[0] + dx, q[1] + dy)
                        if n in g.src and n not in seen:
                            seen.add(n); st.append(n)
            xs = [c[0] for c in comp]
            out.append(((min(xs) + max(xs)) // 2, max(c[1] for c in comp)))
        return out
    runs, cur = [], []
    for x in sorted(cols):
        if cur and (x != cur[-1][0] + 1 or cols[x] != cur[-1][1]):
            runs.append(cur); cur = []
        cur.append((x, cols[x]))
    if cur:
        runs.append(cur)
    return [((r[0][0] + r[-1][0]) // 2, r[0][1]) for r in runs if len(r) >= 3]


def miko_shoes(kind, x0, y0, rows, bot=None, **kw):
    """白襪＋木屐：每隻腳固定畫一個小木屐（白襪帶灰輪廓＋紅鼻緒、木板、兩顆木齒），位置跟著原本鞋子的腳走。"""
    g = Grid(x0, y0, rows, 'shoes')
    pat = _GETA_SIDE if kind == 'left' else _GETA_FRONT
    px = {}
    for cx, by in sorted(_feet(kind, g), key=lambda f: f[1]):
        w = len(pat[0])
        for r, line in enumerate(pat):
            for i, ch in enumerate(line):
                if ch != '.':
                    px[(cx - w // 2 + i, by - (len(pat) - 1) + r)] = _GETA_COL[ch]
    return {(x + g.x0, y + g.y0): c for (x, y), c in px.items()}


def hat_pixels(kind, cx, top, right=False, step=0):
    """頭繩（不是帽子）：額頭上方 2 排紅色頭帶繞頭一圈（寬度＝頭的輪廓左右各多 1 格，蓋在頭髮上），側邊一個紅色蝴蝶結。"""
    x0, y0, rows = gb.DATA[(kind, step)]['body']
    y1 = top + 7
    out = {}
    ext = {}
    for y in (y1 - 1, y1):
        xs = [x0 + x for x, ch in enumerate(rows[y - y0]) if ch != '.'] if 0 <= y - y0 < len(rows) else []
        if not xs:
            return out
        ext[y] = (min(xs) - 1, max(xs) + 1)
    for y in (y1 - 1, y1):
        lo, hi = ext[y]
        for x in range(lo, hi + 1):
            out[(x, y)] = RED[3] if y == y1 - 1 else RED[2]
        out[(lo, y)] = RED[1]; out[(hi, y)] = RED[1]
    lo, hi = ext[y1 - 1]
    bx = {'front': hi - 1, 'back': hi - 2, 'left': hi - 3}[kind]       # 蝴蝶結：正面在右側、背面在右後側、側面在頭的後側
    by = y1 - 2 if kind != 'back' else y1 + 1
    bow = {}
    _bow(bow, bx, by)
    for p, c in bow.items():
        out[p] = c
    return out


def miko_sheets(merge=True):
    fns = {'top': miko_top, 'bottom': miko_bottom, 'shoes': miko_shoes}
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in list(fns) + ['hat']}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            for nm, fn in fns.items():
                x0, y0, rows = DATA[(kind, step)][nm]
                kw = {'right': d == 'right'} if nm == 'top' else ({'step': step, 'topy0': DATA[(kind, step)]['top'][1]} if nm == 'bottom' else ({'bot': DATA[(kind, step)]['bottom']} if nm == 'shoes' else {}))
                cells[nm] = {(x + 16, y): c for (x, y), c in fn(kind, x0, y0, rows, **kw).items() if c is not None}
            cx, top = _head_box(kind, step)
            if merge:                                                       # 預覽用：整件（含袴）合成上衣，袖子壓在袴上面
                cells['top'] = {**cells['bottom'], **cells['top']}
                cells['bottom'] = {}
            cells['hat'] = hat_pixels(kind, cx, top, right=(d == 'right'), step=step)
            for nm, cell in cells.items():
                for (x, y), c in cell.items():
                    px = 63 - x if d == 'right' else x
                    if not (0 <= px < 64 and 0 <= y < 64):
                        continue
                    for col in cols:
                        out[nm].px[row * gs.CELL + y][col * gs.CELL + px] = c
    return out
