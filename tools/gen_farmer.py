"""農夫風格外觀套裝（草帽／芥黃襯衫配吊帶褲／吊帶工作褲／棕色工作靴）的像素資料（2026-11-30，使用者給的農夫例圖：寬簷草帽＋墨綠帽帶、
芥黃色長袖襯衫、藍色吊帶褲〔胸前一塊護胸、兩條肩帶、黃銅釦〕、棕色短靴）。這是「外觀」（glam，不是職業裝備）。**目前只是預覽草稿，還沒登記進 gen_assets.py。**

做法同 gen_street.py／gen_british.py（全部程式畫）：幾何沿用男式西裝（gen_male.DATA），逐字母換配色再疊特徵：
  上衣（top 層）：芥黃襯衫（袖口深一階、手保留）；身體中間一塊藍色吊帶褲的護胸（上緣兩條肩帶往上接到肩膀，肩帶與護胸交接處各一顆黃銅釦，
                  護胸中間一個口袋方框），下襬以下整圈換成藍色（吊帶褲的腰身）；背面＝兩條肩帶交叉成 V 字＋藍色腰身；側面＝一條肩帶斜上、護胸邊緣。
  褲子（bottom 層）：藍色牛仔布，褲管最後兩排反摺（淺一階）；鞋子（shoes 層）：棕色短靴，靴口一排淺棕；
  帽子（hat 層）：寬簷草帽——草色圓頂（斜紋編織）＋墨綠帽帶＋比頭寬 2～3 格的帽簷（邊緣一圈深棕）。
輸出格式同 gen_street（farmer_sheets() 回 top／bottom／shoes／hat 四層）。顏色集中在最上面。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
import gen_body as gb
from gen_male import DATA, WALK_COLS, ROW, CH as MCH


def ramp(dark, light, n=7):
    return [tuple(round(dark[i] + (light[i] - dark[i]) * t / (n - 1)) for i in range(3)) for t in range(n)]

MUSTARD = ramp((128, 88, 24), (252, 214, 100))        # 襯衫芥黃（0 最暗 … 6 最亮）
DENIM = ramp((22, 40, 92), (88, 130, 200))          # 吊帶褲／長褲的藍
BOOT = ramp((46, 28, 20), (176, 120, 78))           # 棕色靴
STRAW = ramp((120, 84, 30), (246, 214, 124))        # 草帽
GREEN = dict(d=(30, 60, 36), m=(50, 96, 52), l=(84, 134, 74))   # 帽帶墨綠
BRASS = dict(d=(150, 108, 44), m=(214, 168, 72), l=(255, 226, 138))
OUT = (62, 40, 18)                                  # 草帽外框
SKIN = 'lmn'
_SKIN_COL = {'l': (255, 232, 210), 'm': (222, 178, 160), 'n': (179, 152, 148)}
MUS_IDX = (1, 2, 3, 3, 4, 5, 5)                     # 男式字母 a～g → 襯衫色階
DEN_IDX = (0, 1, 2, 3, 3, 4, 4)                     # → 藍色階


class Grid:
    def __init__(self, x0, y0, rows, kind):
        self.x0, self.y0, self.kind = x0, y0, kind
        self.src, self.px = {}, {}
        for y, line in enumerate(rows):
            for x, ch in enumerate(line):
                if ch != '.':
                    self.src[(x, y)] = ch
        self.h = len(rows)

    def row_ext(self, y):
        xs = [x for (x, yy) in self.src if yy == y]
        return (min(xs), max(xs)) if xs else None

    def out(self):
        return {(x + self.x0, y + self.y0): c for (x, y), c in self.px.items()}


def _is_skin(ch):
    return ch in SKIN


def farmer_top(kind, x0, y0, rows, right=False):
    g = Grid(x0, y0, rows, 'top')
    ext = g.row_ext(g.h - 1)
    cx = (ext[0] + ext[1]) // 2                         # 下襬中線（偶數寬時偏左半格）
    ks = [x for (x, y), ch in g.src.items() if ch == 'k' and 7 <= y <= 12]
    c = sum(ks) / len(ks) if ks and kind == 'front' else cx + 0.5      # 正面：護胸對準中間那條襯衫（k）的中心，左右才對稱
    for (x, y), ch in g.src.items():
        i = MCH.index(ch)
        if _is_skin(ch):
            g.px[(x, y)] = _SKIN_COL[ch]
        elif ch in 'hijk':                              # 正面中間那條原本的襯衫：芥黃偏亮（領口）
            g.px[(x, y)] = MUSTARD[min(6, 4 + (ch in 'jk'))]
        else:
            g.px[(x, y)] = MUSTARD[MUS_IDX[min(i, 6)]]
    # 袖口：手上面一排深一階
    for (x, y), ch in g.src.items():
        if _is_skin(ch) and (x, y - 1) in g.px and not _is_skin(g.src.get((x, y - 1), 'l')):
            g.px[(x, y - 1)] = MUSTARD[1]
    TORSO = 5.5                                          # 身體的半寬（外面是手臂）
    BIB = 3.5                                            # 護胸半寬
    WAIST = g.h - 4                                      # 腰身（藍色）開始的排
    if kind == 'front':
        for (x, y), ch in g.src.items():
            dx = x - c
            if _is_skin(ch):
                continue
            if y >= WAIST and abs(dx) <= TORSO:                          # 腰身：整圈藍
                g.px[(x, y)] = DENIM[3 if dx < 0 else 2] if y > WAIST else DENIM[1]
            elif y >= 5 and abs(dx) <= BIB:                              # 護胸
                g.px[(x, y)] = DENIM[4 if dx < 0 else 3]
        lo, hi = math.ceil(c - BIB), math.floor(c + BIB)                 # 護胸最左、最右那欄（c 是半格時兩邊一樣寬：不能用 round，會四捨五入成偶數而左右不對稱）
        for y in range(5, WAIST):                                        # 護胸兩側一條深邊
            for x in (lo - 1, hi + 1):
                if (x, y) in g.px and not _is_skin(g.src.get((x, y), 'l')):
                    g.px[(x, y)] = DENIM[0]
        for y in range(1, 5):                                            # 肩帶：護胸上緣往上接到肩膀（各 2 格寬）
            for xs in ((lo, lo + 1), (hi - 1, hi)):
                for w, x in enumerate(xs):
                    if (x, y) in g.src and not _is_skin(g.src[(x, y)]):
                        g.px[(x, y)] = DENIM[3 if w == 0 else 2]
        for s in (-1, 1):                                                # 黃銅釦：肩帶和護胸交接處
            x = lo if s < 0 else hi
            if (x, 5) in g.px:
                g.px[(x, 5)] = BRASS['l']
            if (x, 6) in g.px:
                g.px[(x, 6)] = BRASS['m']
        for y in (8, 9):                                                 # 口袋方框（護胸中間偏下）
            for x in range(lo + 2, hi - 1):
                if (x, y) in g.px:
                    g.px[(x, y)] = DENIM[2] if y == 9 else DENIM[5]
        for x in range(lo + 2, hi - 1):
            if (x, 7) in g.px:
                g.px[(x, 7)] = DENIM[1]
    elif kind == 'back':
        for (x, y), ch in g.src.items():
            dx = x - c
            if _is_skin(ch):
                continue
            if y >= WAIST and abs(dx) <= TORSO:
                g.px[(x, y)] = DENIM[3 if dx < 0 else 2] if y > WAIST else DENIM[1]
        for y in range(1, WAIST):                                        # 兩條肩帶：從肩膀往內收成 V 字，一路接到腰身
            t = (y - 1) / max(1, WAIST - 2)
            for sgn in (-1, 1):
                xa = c + sgn * (3.5 - 2.0 * t)
                x0_ = int(round(xa - 1)) if sgn < 0 else int(round(xa))
                for w in (0, 1):
                    x = x0_ + w
                    if (x, y) in g.src and not _is_skin(g.src[(x, y)]):
                        g.px[(x, y)] = DENIM[3 if w == (0 if sgn < 0 else 1) else 2]
        for s in (-1, 1):                                                # 腰身上緣的釦
            x = int(round(c + s * 2.5))
            if (x, WAIST) in g.px:
                g.px[(x, WAIST)] = BRASS['m']
    else:                                                                # 側面
        fx = min(x for (x, y) in g.src if y == 6) if any(yy == 6 for (_, yy) in g.src) else 1
        for (x, y), ch in g.src.items():
            if _is_skin(ch):
                continue
            if y >= WAIST:
                g.px[(x, y)] = DENIM[3] if y > WAIST else DENIM[1]
            elif y >= 2 and x <= fx + 2:                                  # 護胸：胸前最前面的 3 欄藍色，從領口一路到腰身
                g.px[(x, y)] = DENIM[4] if x == fx else (DENIM[3] if x == fx + 1 else DENIM[2])
        for y in (1, 2):                                                  # 肩帶：護胸上緣往後（右）橫過肩膀的一小段（2 排、約 6 格）
            for x in range(fx, fx + 7):
                if (x, y) in g.src and not _is_skin(g.src[(x, y)]):
                    g.px[(x, y)] = DENIM[3] if y == 1 else DENIM[2]
        if (fx + 1, 3) in g.px:
            g.px[(fx + 1, 3)] = BRASS['l']                                # 護胸上緣的銅釦
    # 正面走路第 3 格（原圖：rows[11] 以 'nlld' 開頭）：左手是一把張開的手指（nlll／nnnl 一條條的深淺膚色，旁邊還夾著袖子），套上藍色褲子之後看起來是碎的；
    # 改成一隻乾淨的手（3 寬 4 高：淺膚色、右緣與下緣一階陰影，手腕上一排深一階袖口）
    if kind == 'front' and rows[11][:4] == 'nlld':
        for (x, y), ch in list(g.src.items()):
            if _is_skin(ch) and x <= 9 and 11 <= y <= 15:
                g.src[(x, y)] = 'd'
                if x >= 8:                                                   # 護胸範圍內的皮膚：補成護胸的藍
                    g.px[(x, y)] = DENIM[3]
                elif x >= 6:                                                 # 夾在手與護胸之間的：補成袖子／身體
                    g.px[(x, y)] = MUSTARD[3]
                else:
                    g.px.pop((x, y), None)
        for x in range(3, 6):                                                # 手接在袖子（x 2～5）正下方
            g.px[(x, 10)] = MUSTARD[1]
        for y in range(11, 15):
            for x in range(3, 6):
                g.px[(x, y)] = _SKIN_COL['m'] if (x == 5 or y == 14) else _SKIN_COL['l']
        for y in range(11, 15):                                              # 手右邊補上袖子到護胸的深邊之間的空隙
            for x in range(6, 8):
                if (x, y) not in g.px or g.px[(x, y)] in _SKIN_COL.values():
                    g.px[(x, y)] = MUSTARD[3]
    # 手最後蓋回去（正面走路第 3 格有一隻手伸到身體中間：那幾格是胸前的皮膚，在護胸上會變成破洞，改成護胸的藍）
    for (x, y), ch in g.src.items():
        if _is_skin(ch):
            if kind == 'front' and abs(x - c) <= BIB and 5 <= y < WAIST + 3:
                g.px[(x, y)] = DENIM[3 if x < c else 2]
            else:
                g.px[(x, y)] = _SKIN_COL[ch]
    return g.out()


def farmer_bottom(kind, x0, y0, rows, step=0):
    g = Grid(x0, y0, rows, 'bottom')
    n = g.h
    for (x, y), ch in g.src.items():
        i = DEN_IDX[min(MCH.index(ch), 6)]
        g.px[(x, y)] = DENIM[i]
        if y == n - 2:
            g.px[(x, y)] = DENIM[5]                       # 褲管反摺
        elif y == n - 1:
            g.px[(x, y)] = DENIM[4]
        elif y == n - 3:
            g.px[(x, y)] = DENIM[0]
    return g.out()


def farmer_shoes(kind, x0, y0, rows, **kw):
    g = Grid(x0, y0, rows, 'shoes')
    for (x, y), ch in g.src.items():
        i = MCH.index(ch)
        g.px[(x, y)] = BOOT[(0, 1, 3, 3, 4, 5, 5)[min(i, 6)]]
    for (x, y) in list(g.px):                             # 靴口：最上排淺棕
        if (x, y - 1) not in g.px:
            g.px[(x, y)] = BOOT[5]
    return g.out()


# ---------- 帽子 ----------
def _head_box(kind, step):
    x0, y0, rows = gb.DATA[(kind, step)]['body']
    xs = [x0 + x for y in range(18) for x, ch in enumerate(rows[y]) if ch != '.']
    return (min(xs) + max(xs) + 1) / 2.0, y0


def hat_pixels(kind, cx, top, right=False):
    """寬簷草帽：圓頂（6 排，往上收）＋墨綠帽帶（2 排）＋帽簷（3 排，比頭寬很多；邊緣往下垂 1 格）。簷在眉毛上方（top+5～top+7）。"""
    center = {'front': cx, 'back': cx, 'left': cx + 0.5}[kind]     # 側面：頭髮橫跨 19～45（中心 32），帽子對準它
    brim_y = top + 4                                      # 帽簷 4 排：top+4～top+7（最下面一排剛好在眉毛上方）
    sil = {}
    if kind == 'left':                                    # 側面：圓頂是一個小圓丘，帽簷是橫向的長橢圓（兩端收圓、前後各伸出去一截）
        BR, CW = 14.5, 10.0
        widths = (11.5, 14.5, 14.5, 11.5)
    else:
        BR, CW = 15.0, 9.5
        widths = (BR - 1.2, BR, BR, BR - 2.2)
    for i in range(4):
        hw = widths[i]
        for x in range(round(center - hw), round(center + hw) + 1):
            sil[(x, brim_y + i)] = ('brim', i, x - center, hw)
    if kind != 'left':
        for x in (round(center - BR - 1), round(center + BR + 1)):      # 簷緣微微下垂（側面不做）
            sil[(x, brim_y + 2)] = ('brim', 2, x - center, BR + 1)
    for i in range(2):                                    # 帽帶（貼在帽簷上面，跟圓頂底部一樣寬）
        for x in range(round(center - CW), round(center + CW) + 1):
            sil[(x, brim_y - 2 + i)] = ('band', i, x - center, CW)
    CROWN = 8
    for r in range(CROWN):                                # 圓頂：由下往上收
        t = (r + 1) / CROWN
        hw = (CW - 4.5 + 4.5 * (1 - (1 - t) ** 2)) if kind == 'left' else (5.0 + 4.7 * (t ** 0.55))
        for x in range(round(center - hw), round(center + hw) + 1):
            sil[(x, brim_y - 2 - CROWN + r)] = ('crown', r, x - center, hw)
    out = {}
    for (x, y), (part, i, dx, hw) in sil.items():
        if part == 'band':
            out[(x, y)] = GREEN['m'] if i == 0 else GREEN['d']
            if i == 0 and abs(dx) < 3 and kind == 'front':
                out[(x, y)] = GREEN['l']
        else:
            weave = (x + y) % 3                           # 草編斜紋
            base = 4 if dx < -hw * 0.2 else 3
            if part == 'crown' and i <= 1:
                base = 5
            if part == 'brim':
                base = 5 if i == 0 else (4 if i == 1 else (3 if i == 2 else 2))
            out[(x, y)] = STRAW[max(0, min(6, base + (1 if weave == 0 else (-1 if weave == 1 else 0))))]
    for (x, y) in list(sil):                              # 外框
        if any((x + dx_, y + dy_) not in sil for dx_, dy_ in ((1, 0), (-1, 0), (0, 1), (0, -1))):
            out[(x, y)] = OUT
    # 帽簷下緣的陰影（簷下一排半透明感用深一階草色）
    return out


def farmer_sheets():
    fns = {'top': farmer_top, 'bottom': farmer_bottom, 'shoes': farmer_shoes}
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in list(fns) + ['hat']}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            for nm, fn in fns.items():
                x0, y0, rows = DATA[(kind, step)][nm]
                kw = {'right': d == 'right'} if nm == 'top' else ({'step': step} if nm == 'bottom' else {})
                cells[nm] = {(x + 16, y): c for (x, y), c in fn(kind, x0, y0, rows, **kw).items() if c is not None}
            cx, top = _head_box(kind, step)
            cells['hat'] = hat_pixels(kind, cx, top, right=(d == 'right'))
            for nm, cell in cells.items():
                for (x, y), c in cell.items():
                    px = 63 - x if d == 'right' else x
                    if not (0 <= px < 64 and 0 <= y < 64):
                        continue
                    for col in cols:
                        out[nm].px[row * gs.CELL + y][col * gs.CELL + px] = c
    return out
