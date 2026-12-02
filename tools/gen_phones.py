"""耳機街頭外觀套裝（耳罩式耳機／白色連帽外套＋音符Ｔ恤／黑色短褲／紫條長襪＋白球鞋）的像素資料（2026-12-03，使用者給例圖：頭上一副黑色耳罩式耳機〔耳罩中間紫色圓、
有音符圖示〕、淺灰白色敞開的連帽外套〔袖口紫色、上臂一塊紫色小標、背後兩條紫色直條〕、裡面白色Ｔ恤胸前一個黑色音符、黑色短褲、白色高筒襪〔紫色橫條〕、白色球鞋〔紫色點綴〕）。
這是「外觀」（glam，不是職業裝備）。

做法同 gen_hoodie.py／gen_catee.py（全部程式畫）：
  上衣（top 層）：直接用暗黑街頭外套（gen_hoodie.hoodie_top）的幾何，逐色換成淺灰白外套（黑→淺灰、灰內搭→白Ｔ恤、拉鍊→外套邊緣深一階、袖口銀邊→紫色、白十字→紫色小標），
                  再疊：正面白Ｔ恤胸前的黑色音符、背面兩條紫色直條。
  褲子（bottom 層）：黑色短褲（男式褲子的上面 6 排，大腿以下不畫，褲腳最後一排淺一階）。
  鞋子（shoes 層）：白色球鞋（男式鞋子的幾何，白色、深灰紫外框、紫色點綴）＋白色高筒襪（腿的最下面 3 排：白、紫條、白）——襪子的位置要量**真實身體圖**
                  （SCHOOL_SHEETS['body']，每格每條腿各自的最低一排），所以 phones_sheets 要傳身體層進來。
  帽子（hat 層）：耳罩式耳機（頭頂一條弧形耳機帶＋左右兩個耳罩，耳罩中間紫色圓；側面只看到一個耳罩＋往上繞過頭頂的帶子；背面同正面）。頭的範圍也是量真實身體圖。
輸出格式同 gen_catee（phones_sheets(body) 回 top／bottom／shoes／hat 四層）。顏色集中在最上面。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
from gen_male import DATA, WALK_COLS, ROW, CH as MCH
from gen_farmer import Grid, ramp
from gen_sailor import _legs
import gen_hoodie as gh

PH = ramp((14, 14, 22), (118, 120, 142))              # 耳機黑（0 最暗 … 6 最亮）
PUR = ramp((58, 48, 120), (200, 192, 248))            # 紫色點綴（換色第二色）
JK = ramp((112, 114, 134), (248, 248, 252))           # 外套淺灰白
WHT = ramp((140, 140, 158), (255, 255, 255))          # 內搭Ｔ恤白
SHT = ramp((10, 10, 16), (86, 86, 100))               # 黑色短褲
SNK = ramp((70, 68, 104), (255, 255, 255))            # 球鞋／長襪白（0＝外框深灰紫）
NOTE = ['.###',
        '.#.#',
        '.#..',
        '.#..',
        '##..',
        '##..']
SHT_IDX = (0, 1, 1, 2, 2, 3, 3)
SNK_IDX = (0, 2, 6, 5, 6, 6, 6)
JK_ROWS = {}


def _build_map():
    """暗黑街頭外套的顏色 → 新顏色（BLK 黑色階→淺灰白、TEE 灰內搭→白、SIL 銀色→拉鍊變外套深邊／袖口變紫、白十字→紫）"""
    m = {}
    for i in range(7):
        m[gh.BLK[i]] = JK[(1, 2, 3, 4, 5, 5, 6)[i]]
        m[gh.TEE[i]] = WHT[i]
    for i in (3, 4, 5, 6):
        m[gh.SIL[i]] = JK[2]
    m[gh.SIL[3]] = JK[4]                                    # 肩上那條銀色條紋不要（淺灰跟袖子同色）
    m[gh.SIL[2]] = PUR[3]                                   # 袖口那一小條銀邊 → 紫色
    m[gh.WH] = PUR[4]                                       # 袖子上的白十字 → 紫色小標
    return m


COLMAP = _build_map()


def phones_top(kind, x0, y0, rows, right=False):
    px = gh.hoodie_top(kind, x0, y0, rows, right)
    out = {p: COLMAP.get(c, c) for p, c in px.items() if c is not None}
    g = Grid(x0, y0, rows, 'top')
    ext = g.row_ext(g.h - 1)
    c = (ext[0] + ext[1]) // 2 + 0.5

    def put(x, y, col):
        if (x + g.x0, y + g.y0) in out and (x, y) in g.src:
            out[(x + g.x0, y + g.y0)] = col
    if kind == 'front':                                     # 外套敞開得更開（2026-12-03 使用者要求）：內搭白Ｔ恤那條兩側各再露出 2 格，外套邊緣深線跟著外移
        wset = set(WHT)
        for y in range(3, g.h):
            xs = sorted(x for (x, yy) in ((px_ - g.x0, py_ - g.y0) for (px_, py_) in out) if yy == y and out[(x + g.x0, y + g.y0)] in wset)
            if not xs:
                continue
            lo, hi = xs[0], xs[-1]
            for side, ed in ((-1, lo), (1, hi)):
                for k in (1, 2, 3):
                    x = ed + side * k
                    if (x + g.x0, y + g.y0) in out and (x, y) in g.src and g.src[(x, y)] not in 'lmn' and abs(x - c) <= 5.5:
                        out[(x + g.x0, y + g.y0)] = WHT[5 if side > 0 else 4] if k < 3 else JK[2]
    if kind == 'front':                                     # 胸前白Ｔ恤上一個黑色音符（內搭那一條中間）
        nx = int(c - 1.5)
        for dy, line in enumerate(NOTE):
            for dx, ch in enumerate(line):
                if ch == '#':
                    put(nx + dx, 4 + dy, PH[0])
    elif kind == 'back':                                    # 背面：兩條紫色直條（中間、腰線上方）
        for y in range(9, g.h - 3):
            for xx in (int(c - 1.5), int(c + 0.5)):
                put(xx, y, PUR[3])
    return out


def phones_bottom(kind, x0, y0, rows, step=0, **kw):
    g = Grid(x0, y0, rows, 'bottom')
    R = 6
    for (x, y), ch in g.src.items():
        if y >= R:
            continue
        g.px[(x, y)] = SHT[SHT_IDX[min(MCH.index(ch), 6)]]
    if kind != 'left' or step == 0:                         # 褲管等寬（2026-12-03 使用者要求）：每排左右對稱地裁到「這個姿勢最窄那排」的寬度，不再上寬下窄
        widths = {}
        for (x, y) in g.px:
            lo, hi = widths.get(y, (999, -999))
            widths[y] = (min(lo, x), max(hi, x))
        W = min(hi - lo + 1 for lo, hi in widths.values())
        for y, (lo, hi) in widths.items():
            cut = (hi - lo + 1 - W)
            l, r = cut // 2, cut - cut // 2
            for x in range(lo, hi + 1):
                if x < lo + l or x > hi - r:
                    g.px.pop((x, y), None)
            for x in (lo + l, hi - r):
                if (x, y) in g.px:
                    g.px[(x, y)] = SHT[1]
    y = R - 1                                               # 褲腳：最後一排淺一階，前後視角兩條腿貼在一起就切成兩條
    full = [x for (x, yy) in g.src if yy == y]
    keep = _legs(full) if kind != 'left' else full
    for x in set(full) - set(keep):
        g.px.pop((x, y), None)
    for x in keep:
        g.px[(x, y)] = SHT[4]
    if keep:
        g.px[(min(keep), y)] = SHT[2]; g.px[(max(keep), y)] = SHT[2]
    return g.out()


def phones_shoes(kind, x0, y0, rows, bot=None, **kw):
    """白色球鞋：男式鞋子的幾何，換成白色（外框深灰紫）；紫色點綴＝正面／背面鞋面兩側一點、側面鞋跟一塊。"""
    g = Grid(x0, y0, rows, 'shoes')
    px = {}
    for (x, y), ch in g.src.items():
        px[(x, y)] = SNK[SNK_IDX[min(MCH.index(ch), 6)]]
    keep = set()
    for y in range(g.h):
        full = [x for (x, yy) in g.src if yy == y]
        lg = (_legs(full) if kind != 'left' else full)
        keep |= {(x, y) for x in lg}
        if kind != 'left' and y < g.h - 1:
            for x in set(full) - set(lg):                    # 兩腳中間的縫：蓋掉身體層的棕色外框
                px[(x, y)] = SNK[0]
    if kind != 'left':                                       # 正面／背面：最下排＝鞋底一整排灰，其餘白（原本的格子花紋太碎）
        for (x, y) in keep:
            if (x, y + 1) not in keep:
                px[(x, y)] = SNK[2]
            elif px[(x, y)] != SNK[0] and (x, y + 2) in keep:
                px[(x, y)] = SNK[6]
    seen = set()
    for p in sorted(keep):
        if p in seen:
            continue
        st, comp = [p], []
        seen.add(p)
        while st:
            q = st.pop(); comp.append(q)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    n = (q[0] + dx, q[1] + dy)
                    if n in keep and n not in seen:
                        seen.add(n); st.append(n)
        xlo = min(q[0] for q in comp); xhi = max(q[0] for q in comp); yt = min(q[1] for q in comp)
        if kind == 'left':
            for q in comp:                                  # 鞋跟（右邊最後 2 欄）兩排紫色
                if q[0] >= xhi - 1 and yt + 1 <= q[1] <= yt + 2:
                    px[q] = PUR[3]
        else:
            for xx in (xlo + 1, xhi - 1):                   # 鞋面兩側各一點紫色
                if (xx, yt + 2) in keep:
                    px[(xx, yt + 2)] = PUR[3]
    return {(x + g.x0, y + g.y0): c for (x, y), c in px.items()}


def _body_cell(body, col, row):
    out = {}
    for y in range(gs.CELL):
        r = body.px[row * gs.CELL + y]
        for x in range(gs.CELL):
            c = r[col * gs.CELL + x]
            if c is not None:
                out[(x, y)] = c
    return out


def _socks(kind, bc):
    """長襪：每條腿（身體圖的連通塊）最低一排往上 5～7 排＝白、紫條、白；正面／背面兩條腿貼在一起的排，中間 2 欄留給腿縫。"""
    out = {}
    low = [(x, y) for (x, y) in bc if y >= 50]
    seen = set()
    for p in sorted(low):
        if p in seen:
            continue
        st, comp = [p], []
        seen.add(p)
        while st:
            q = st.pop(); comp.append(q)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    n = (q[0] + dx, q[1] + dy)
                    if n in bc and n not in seen and n[1] >= 50:
                        seen.add(n); st.append(n)
        cb = max(y for _, y in comp)
        cs = set(comp)
        for k, y in enumerate((cb - 7, cb - 6, cb - 5)):
            xs = sorted(x for (x, yy) in cs if yy == y)
            if not xs:
                continue
            runs, cur = [], []
            for x in xs:
                if cur and x != cur[-1] + 1:
                    runs.append(cur); cur = []
                cur.append(x)
            runs.append(cur)
            for run in runs:
                if kind != 'left' and len(run) >= 9:
                    mid = (run[0] + run[-1]) / 2
                    legs = [[x for x in run if x < mid - 1], [x for x in run if x > mid + 1]]
                    for x in run:
                        if mid - 1 <= x <= mid + 1:
                            out[(x, y)] = SNK[0]             # 腿縫：蓋掉身體層的棕色外框
                else:
                    legs = [run]
                for leg in legs:
                    for x in leg:
                        edge = x in (leg[0], leg[-1])
                        out[(x, y)] = SNK[0] if edge else (PUR[3] if k == 1 else SNK[6 if k == 0 else 5])
    return out


def _headphones(kind, bc, right):
    out = {}
    ys = [y for (x, y) in bc]
    top = min(ys)
    zone = [x for (x, y) in bc if top + 6 <= y <= top + 14]
    hl, hr = min(zone), max(zone)
    cx = (hl + hr) / 2

    def cup(x0, w, y0=None, disc=True, hi=0):
        y0 = top + 5 if y0 is None else y0
        h = 10
        for dy in range(h):
            for dx in range(w):
                corner = (dy in (0, h - 1)) and (dx in (0, w - 1))
                if corner:
                    continue
                edge = dy in (0, h - 1) or dx in (0, w - 1)
                out[(x0 + dx, y0 + dy)] = PH[0] if edge else PH[1]
        if disc:                                             # 側面：耳罩面板＝紫色圓（中間）
            for dy in range(3, 7):
                for dx in range(1, w - 1):
                    if (dy in (3, 6)) and dx in (1, w - 2) and w > 5:
                        continue
                    out[(x0 + dx, y0 + dy)] = PUR[2] if dy in (3, 6) else PUR[3]
            out[(x0 + w // 2, y0 + 4)] = PUR[6]
            for dx in range(1, w - 1):
                out[(x0 + dx, y0 + 1)] = PH[2]
        else:                                                # 正面／背面：只看到耳罩的側邊（窄條），沒有圓；中間一小段紫色邊＋上緣亮邊
            for dy in range(1, h - 1):
                out[(x0 + hi, y0 + dy)] = PH[2] if dy < 3 else PH[1]
            for dy in range(3, 7):
                out[(x0 + w - 1 - hi, y0 + dy)] = PUR[3]
    if kind in ('front', 'back'):
        a = (hr - hl) / 2 + 2.2
        cy = top + 6
        b = 9.0
        for y in range(top - 4, cy + 1):
            for x in range(int(cx - a - 2), int(cx + a + 3)):
                r2 = ((x + .5 - (cx + .5)) / a) ** 2 + ((y + .5 - cy) / b) ** 2
                if 0.46 <= r2 <= 1.08:                       # 帶子 4 格厚（2026-12-03 使用者要求再厚兩排）：外緣、內緣深色，靠內一道亮面
                    out[(x, y)] = PH[0] if (r2 > 1.0 or r2 < 0.56) else (PH[2] if r2 < 0.74 else PH[1])
        cup(hl - 3, 4, disc=False, hi=1)
        cup(hr, 4, disc=False, hi=1)
    else:
        fd = 1 if right else -1                              # 面向：左＝-1、右＝+1（帶子往臉那邊彎）
        ccx = hl + (hr - hl) * 0.55 if not right else hr - (hr - hl) * 0.55
        x0 = int(round(ccx)) - 4
        cup(x0, 8)
        bx = int(round(ccx))
        for k in range(9):                                   # 帶子從耳罩正中間（x0+2～x0+5，4 格厚）斜向前往上：每上 1 排往前 0.35 格（偏上一點），頂端微微放平
            y = top + 4 - k
            sh = fd * int(round(k * 0.35 if k < 7 else 2.5 + (k - 6) * 1.0))
            for t in range(4):
                out[(x0 + 2 + t + sh, y)] = PH[0] if t in (0, 3) else (PH[2] if t == 1 else PH[1])
    return out


def phones_sheets(body):
    fns = {'top': phones_top, 'bottom': phones_bottom, 'shoes': phones_shoes}
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in list(fns) + ['hat']}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            for nm, fn in fns.items():
                x0, y0, rows = DATA[(kind, step)][nm]
                kw = {'right': d == 'right'} if nm == 'top' else ({'step': step} if nm == 'bottom' else {'bot': DATA[(kind, step)]['bottom']})
                cells[nm] = {(x + 16, y): c for (x, y), c in fn(kind, x0, y0, rows, **kw).items() if c is not None}
            for nm, cell in cells.items():
                for (x, y), c in cell.items():
                    px = 63 - x if d == 'right' else x
                    if not (0 <= px < 64 and 0 <= y < 64):
                        continue
                    for col in cols:
                        out[nm].px[row * gs.CELL + y][col * gs.CELL + px] = c
        for col in range(9):                                 # 襪子＋耳機：量真實身體圖，每格各自畫
            bc = _body_cell(body, col, row)
            if not bc:
                continue
            for (x, y), c in _socks(kind, bc).items():
                if 0 <= x < 64 and 0 <= y < 64:
                    out['shoes'].px[row * gs.CELL + y][col * gs.CELL + x] = c
            for (x, y), c in _headphones(kind, bc, d == 'right').items():
                if 0 <= x < 64 and 0 <= y < 64:
                    out['hat'].px[row * gs.CELL + y][col * gs.CELL + x] = c
    return out
