"""貓咪Ｔ恤夏日外觀套裝（白色貓咪圖案短袖Ｔ恤／牛仔短褲／涼鞋／太陽眼鏡）的像素資料（2026-12-02，使用者給例圖：白色短袖Ｔ恤、胸前一隻橘色貓臉、
捲邊的藍色牛仔短褲、棕色綁帶涼鞋、頭上一副黑色太陽眼鏡）。這是「外觀」（glam，不是職業裝備）。

做法同 gen_sailor.py／gen_hoodie.py（全部程式畫）：幾何沿用男式西裝（gen_male.DATA），逐字母換配色再疊特徵：
  上衣（top 層）：白色短袖Ｔ恤（袖子只到上臂，袖口一排深一階的白；袖口以下不畫，露出身體層的手臂）；圓領（領口一圈深一階）；正面胸前一隻橘色貓臉
                  （兩隻尖耳、兩顆黑眼睛、粉紅鼻子、下半淺色口鼻），側面只露出面向前方那一半貓臉（耳朵＋眼睛），背面沒有圖案；下襬一排深一階。
  褲子（bottom 層）：牛仔短褲（男式褲子只取上面 6 排，大腿以下不畫，露出身體層的腿），最後兩排是捲起來的褲腳（淺一階＋深色折線），後口袋在背面。
  鞋子（shoes 層）：棕色綁帶涼鞋——只畫鞋底（下面兩排）＋腳背上一條帶子＋腳踝一條帶子，其餘不畫，露出身體層的腳。
  帽子（hat 層）：頭上一副黑色太陽眼鏡（不是帽子，頭髮照畫）：正面＝兩片鏡片＋鼻樑＋兩側鏡腳；側面＝一片鏡片＋往後的鏡腳；背面沒有。
輸出格式同 gen_sailor（catee_sheets() 回 top／bottom／shoes／hat 四層）。顏色集中在最上面。
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
from gen_male import DATA, WALK_COLS, ROW, CH as MCH
from gen_farmer import Grid, ramp, _head_box
from gen_sailor import _legs
import gen_body as gb

TEE = ramp((156, 152, 170), (255, 255, 255))         # Ｔ恤白（偏暖灰的陰影；0 最暗 … 6 最亮）
DEN = ramp((44, 62, 98), (150, 184, 214))             # 水洗牛仔藍
CAT = ramp((120, 64, 30), (255, 214, 150))           # 貓咪橘（0 最暗 … 6 最亮；換色第二色）
CAT_EYE = (42, 26, 26)
CAT_NOSE = (240, 140, 150)
STRAP = ramp((46, 28, 24), (190, 140, 100))          # 涼鞋棕
LENS = ramp((10, 10, 14), (110, 112, 130))           # 太陽眼鏡（鏡框／鏡片的黑，最亮是反光）
SKIN = 'lmn'
TEE_IDX = (1, 3, 4, 5, 5, 6, 6)                      # 男式字母 a～g → Ｔ恤白色階
DEN_IDX = (0, 1, 2, 3, 3, 4, 4)                      # → 牛仔藍色階


def _is_skin(ch):
    return ch in SKIN


# 貓臉（正面，8 寬 7 高；o＝外框、O＝橘、L＝淺色口鼻、e＝眼、n＝鼻、.＝不畫）
CAT_FRONT = ['o......o',
             'oO....Oo',
             'oOOOOOOo',
             'oOeOOeOo',
             'oOLnnLOo',
             '.oLLLLo.',
             '..oooo..']
# 貓臉（側面，面向左，4 寬 6 高；最左一欄貼著胸前）
CAT_SIDE = ['o...',
            'oO..',
            'oOOo',
            'oeOo',
            'onLo',
            '.ooo']
CAT_COL = {'o': CAT[1], 'O': CAT[4], 'L': CAT[6], 'e': CAT_EYE, 'n': CAT_NOSE}


def _paste(g, x0, y0, art, mirror=False):
    for dy, line in enumerate(art):
        for dx, ch in enumerate(line):
            if ch == '.' or (x0 + dx, y0 + dy) not in g.src:
                continue
            g.px[(x0 + dx, y0 + dy)] = CAT_COL[ch]


def catee_top(kind, x0, y0, rows, right=False):
    g = Grid(x0, y0, rows, 'top')
    ext = g.row_ext(g.h - 1)
    c = (ext[0] + ext[1]) // 2 + 0.5
    TORSO = 5.5
    SLV = 10                                                  # 袖口那一排（以下的手臂不畫，露出身體層的手）
    for (x, y), ch in g.src.items():
        if _is_skin(ch):
            continue                                          # 手：身體層的
        g.px[(x, y)] = TEE[5 if ch in 'hijk' else TEE_IDX[min(MCH.index(ch), 6)]]
    if kind != 'left':
        for (x, y), ch in list(g.src.items()):
            if _is_skin(ch) or abs(x - c) <= TORSO:
                continue
            if y == SLV:
                g.px[(x, y)] = TEE[2]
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
                    g.px[(x, y)] = TEE[2]
                else:
                    g.px.pop((x, y), None)
    # 圓領：領口一圈深一階
    if kind == 'front':
        for x in range(int(c - 3), int(c + 4)):
            if (x, 1) in g.px:
                g.px[(x, 1)] = TEE[2]
        for x in range(int(c - 2), int(c + 3)):
            if (x, 2) in g.px and abs(x - c) < 2:
                g.px[(x, 2)] = TEE[3]
    elif kind == 'back':
        for x in range(int(c - 3), int(c + 4)):
            if (x, 1) in g.px:
                g.px[(x, 1)] = TEE[3]
    # 下襬：最後一排深一階（左右兩側的手臂除外）
    for (x, y), ch in g.src.items():
        if y == g.h - 1 and not _is_skin(ch) and (kind == 'left' or abs(x - c) <= TORSO) and (x, y) in g.px:
            g.px[(x, y)] = TEE[2]
    # 胸前的貓臉
    if kind == 'front':
        _paste(g, int(c - 3.5), 6, CAT_FRONT)
    elif kind == 'left':
        fx = min((x for (x, yy) in g.src if yy == 8), default=1)   # 胸前緣
        _paste(g, fx, 7, CAT_SIDE)
    return g.out()


def catee_bottom(kind, x0, y0, rows, step=0, **kw):
    """牛仔短褲：男式褲子的上面 6 排，最後兩排是捲起的褲腳（淺一階＋上面一條深色折線）；大腿以下不畫。"""
    g = Grid(x0, y0, rows, 'bottom')
    R = 6
    for (x, y), ch in g.src.items():
        if y >= R:
            continue
        g.px[(x, y)] = DEN[DEN_IDX[min(MCH.index(ch), 6)]]
    for y in range(R - 2, R):                                 # 捲邊：褲腳（前後視角兩條腿貼在一起就切成兩條）
        full = [x for (x, yy) in g.src if yy == y]
        keep = _legs(full) if kind != 'left' else full
        for x in set(full) - set(keep):
            g.px.pop((x, y), None)
        for x in keep:
            g.px[(x, y)] = DEN[1] if y == R - 2 else DEN[5]
        if keep:
            g.px[(min(keep), y)] = DEN[1]; g.px[(max(keep), y)] = DEN[1]
    if kind == 'back':                                        # 後口袋：兩個小方塊（深色上緣一條線）
        e = g.row_ext(0)
        if e:
            c = (e[0] + e[1]) / 2
            for sgn in (-1, 1):
                for dx in range(2, 5):
                    xx = int(c + (dx + 0.5) * sgn - 0.5 * (sgn > 0)) if False else int(round(c + sgn * (dx + .5)))
                    for y in (1, 2):
                        if (xx, y) in g.px:
                            g.px[(xx, y)] = DEN[1] if y == 1 else DEN[2]
    return g.out()


def catee_shoes(kind, x0, y0, rows, bot=None, **kw):
    """棕色綁帶涼鞋：鞋底（最下面兩排：上淺下深）＋腳背上一條帶子（第 2 排）＋腳踝一條帶子（第 1 排，兩端）；其餘不畫，露出身體層的腳。"""
    g = Grid(x0, y0, rows, 'shoes')
    keep = set()
    for y in range(g.h):
        full = [x for (x, yy) in g.src if yy == y]
        keep |= {(x, y) for x in _legs(full)}
    px = {}
    for (x, y) in keep:
        if (x, y + 1) not in keep:
            px[(x, y)] = STRAP[1]                              # 最下排：鞋底深色
        elif (x, y + 2) not in keep:
            px[(x, y)] = STRAP[4]                              # 倒數第二排：鞋底淺色
        elif (x, y + 3) not in keep:
            if kind == 'left':
                continue
            px[(x, y)] = STRAP[3]                              # 腳背的帶子（正面／背面整條）
    if kind == 'left':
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
            xs = [q[0] for q in comp]; xlo, xhi = min(xs), max(xs)
            ys = [q[1] for q in comp]; ytop = min(ys)
            for q in comp:                                      # 側面：腳背帶（腳的中段，往下 1 排）＋腳踝帶（腳的最後面）
                if px.get(q) is None and ((xlo + 3 <= q[0] <= xlo + 4 and q[1] == ytop + 2) or (q[0] >= xhi - 1 and q[1] <= ytop + 2)):
                    px[q] = STRAP[3]
    return {(x + g.x0, y + g.y0): c for (x, y), c in px.items()}


def hat_pixels(kind, cx, top, right=False, step=0):
    """太陽眼鏡（戴在頭頂上）：正面＝左右各一片 6×4 的鏡片（四角削圓）＋2 格鼻樑＋兩側往後的鏡腳；側面＝一片鏡片＋往後上方斜的鏡腳；背面沒有。"""
    out = {}
    if kind == 'back':
        return out
    if kind == 'front':
        lens = ['.#####.',
                '#######',
                '#######',
                '.#####.']
        lx = int(cx - 7.5)
        y0 = top + 2
        for k, sx in enumerate((lx, int(cx + 0.5))):
            for dy, line in enumerate(lens):
                for dx, ch in enumerate(line):
                    if ch == '#':
                        out[(sx + dx, y0 + dy)] = LENS[1] if dy else LENS[0]
            out[(sx + (1 if k == 0 else 4), y0 + 1)] = LENS[4]     # 反光
            out[(sx + (2 if k == 0 else 5), y0 + 1)] = LENS[3]
        for x in (int(cx - .5), int(cx + .5)):                   # 鼻樑
            out[(x, y0 + 1)] = LENS[0]
        out[(lx - 1, y0 + 1)] = LENS[0]; out[(lx - 2, y0 + 2)] = LENS[0]    # 鏡腳
        rx = int(cx + 0.5) + 7
        out[(rx, y0 + 1)] = LENS[0]; out[(rx + 1, y0 + 2)] = LENS[0]
    else:
        x0b, y0b, rows = gb.DATA[(kind, 0)]['body']
        row = y0b - y0b + (top + 5 - y0b)
        xs = [x0b + x for x, ch in enumerate(rows[top + 5 - y0b]) if ch != '.']
        fx = min(xs)                                              # 頭前緣
        lens = ['.####',
                '#####',
                '#####',
                '.####']
        y0 = top + 2
        for dy, line in enumerate(lens):
            for dx, ch in enumerate(line):
                if ch == '#':
                    out[(fx + dx, y0 + dy)] = LENS[1] if dy else LENS[0]
        out[(fx + 1, y0 + 1)] = LENS[4]; out[(fx + 2, y0 + 1)] = LENS[3]
        for i in range(8):                                        # 鏡腳：往後（右）、微微往下
            out[(fx + 5 + i, y0 + 1 + i // 4)] = LENS[0]
    return out


def catee_sheets():
    fns = {'top': catee_top, 'bottom': catee_bottom, 'shoes': catee_shoes}
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in list(fns) + ['hat']}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            for nm, fn in fns.items():
                x0, y0, rows = DATA[(kind, step)][nm]
                kw = {'right': d == 'right'} if nm == 'top' else ({'step': step} if nm == 'bottom' else {'bot': DATA[(kind, step)]['bottom']})
                cells[nm] = {(x + 16, y): c for (x, y), c in fn(kind, x0, y0, rows, **kw).items() if c is not None}
            cx, top = _head_box(kind, step)
            cells['hat'] = {(x, y): c for (x, y), c in hat_pixels(kind, cx, top, right=(d == 'right'), step=step).items()}
            for nm, cell in cells.items():
                for (x, y), c in cell.items():
                    px = 63 - x if d == 'right' else x
                    if not (0 <= px < 64 and 0 <= y < 64):
                        continue
                    for col in cols:
                        out[nm].px[row * gs.CELL + y][col * gs.CELL + px] = c
    return out
