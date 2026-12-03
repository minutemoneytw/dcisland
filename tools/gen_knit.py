"""高領毛衣外觀套裝（細框圓眼鏡／米白高領毛衣＋金色項鍊／灰黑寬鬆長褲〔褲腳反摺〕／米色厚底球鞋）的像素資料（2026-12-03，使用者給 AI 產生的例圖；
例圖的眼鏡位置不對，頭部以上忽略，眼鏡自己畫在眼睛上）。這是「外觀」（glam，不是職業裝備）。**目前只是預覽草稿，還沒登記進 gen_assets.py。**

做法同 gen_sailor.py／gen_hoodie.py（全部程式畫）：幾何沿用男式西裝（gen_male.DATA），逐字母換配色再疊特徵：
  上衣（top 層）：米白色毛衣（長袖，袖口一圈羅紋深一階，手保留）；脖子一圈高領（比脖子高、直條羅紋）；正面胸口一條金色項鍊（領口兩側往下收成 V 字，下面一顆小墜子）；下襬一排羅紋；
  褲子（bottom 層）：灰黑色寬鬆長褲（男式褲子每排左右各外擴 1 格），腰上一條皮帶（正面中間一個小金屬扣），褲腳反摺（一排深線＋一排淺色反摺邊，走路時跟著腿）；
  鞋子（shoes 層）：米色厚底球鞋（鞋面米色、鞋頭淺棕、最下面兩排鞋底：上面一排米白、最下面一排深灰），鞋面上兩個鞋帶點；
  眼鏡（hat 層）：細框圓眼鏡，畫在眼睛上——從臉層量出每一格眼睛的位置，正面兩個圓框（框內不填色，眼睛透出來）＋鼻樑橋＋兩邊鏡腳，側面一個圓框＋往後的鏡腳，背面沒有。
輸出格式同 gen_hoodie（knit_sheets(face) 回 top／bottom／shoes／hat 四層，face＝臉層 sheet，用來找眼睛）。顏色集中在最上面。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
from gen_male import DATA, WALK_COLS, ROW, CH as MCH
from gen_farmer import Grid, ramp, _SKIN_COL
from gen_sailor import _legs

CREAM = ramp((172, 148, 116), (252, 246, 232))        # 毛衣米白（0 最暗 … 6 最亮）
GOLD = (232, 190, 90)                                  # 項鍊
GOLD_L = (255, 228, 142)
PANTS = ramp((30, 32, 38), (104, 108, 118))            # 灰黑寬褲
SHOE = ramp((150, 130, 106), (246, 238, 222))          # 米色球鞋
SOLE = (44, 44, 52)                                    # 鞋底最下排
FRAME = (92, 96, 110)                                # 眼鏡細框
FRAME_D = (60, 62, 74)
SKIN = 'lmn'
C_IDX = (1, 2, 3, 3, 4, 5, 5)                          # 男式字母 a～g → 毛衣色階
P_IDX = (0, 1, 2, 3, 3, 4, 4)                          # → 褲子色階


def _is_skin(ch):
    return ch in SKIN


def knit_top(kind, x0, y0, rows, right=False):
    g = Grid(x0, y0, rows, 'top')
    ext = g.row_ext(g.h - 1)
    c = (ext[0] + ext[1]) // 2 + 0.5
    TORSO = 5.5
    for (x, y), ch in g.src.items():
        if _is_skin(ch):
            g.px[(x, y)] = _SKIN_COL[ch]
        else:
            g.px[(x, y)] = CREAM[3 if ch in 'hijk' else C_IDX[min(MCH.index(ch), 6)]]

    if kind == 'front':                                      # 男式襯衫／領帶的中線與輪廓線：毛衣沒有，抹成毛衣色
        for (x, y), ch in g.src.items():
            if not _is_skin(ch) and y >= 1 and abs(x - c) <= 3.5 and ch in 'aijk':
                g.px[(x, y)] = CREAM[3]

    if kind == 'left':                                       # 側面：襯衫前襟（胸前）那條中線的暗線抹掉；手臂輪廓不動
        for (x, y), ch in g.src.items():
            if ch == 'a' and 3 <= y <= 12 and x - min(xx for (xx, yy) in g.src if yy == y) <= 5 and (x + 1, y) in g.src and (x - 1, y) in g.src:
                g.px[(x, y)] = CREAM[3]

    def put(x, y, col):
        if (x, y) in g.src and not _is_skin(g.src[(x, y)]):
            g.px[(x, y)] = col

    # 高領：脖子（第 0 排中間的空隙）補成一圈高領，3 排高，直條羅紋（隔欄深一階），最上排最亮
    xs0 = [x for (x, y) in g.src if y == 0]
    if xs0 and kind != 'left':
        lo, hi = int(c - 4), int(c + 4)
        for y in range(0, 3):
            for x in range(lo, hi + 1):
                g.px[(x, y)] = CREAM[6 if y == 0 else (4 if (x - lo) % 2 else 3)]
            g.px[(lo, y)] = CREAM[2]; g.px[(hi, y)] = CREAM[2]
    elif kind == 'left' and xs0:
        lo, hi = min(xs0), max(xs0)
        for y in range(0, 3):
            for x in range(lo, hi + 1):
                g.px[(x, y)] = CREAM[6 if y == 0 else (4 if (x - lo) % 2 else 3)]
    # 袖口：手上面一排羅紋（深一階）
    for (x, y), ch in g.src.items():
        if _is_skin(ch) and (x, y - 1) in g.px and not _is_skin(g.src.get((x, y - 1), 'l')):
            g.px[(x, y - 1)] = CREAM[2]
            if (x, y - 2) in g.px and not _is_skin(g.src.get((x, y - 2), 'l')):
                g.px[(x, y - 2)] = CREAM[3] if x % 2 else CREAM[4]
    # 下襬羅紋
    for (x, y), ch in g.src.items():
        if y == g.h - 1 and not _is_skin(ch) and (kind == 'left' or abs(x - c) <= TORSO):
            g.px[(x, y)] = CREAM[2]
        elif y == g.h - 2 and not _is_skin(ch) and (kind == 'left' or abs(x - c) <= TORSO) and x % 2:
            g.px[(x, y)] = CREAM[3]
    # 正面：金色項鍊（領口兩側往下收成 V 字）＋墜子
    if kind == 'front':
        for i, (dx, y) in enumerate(((3, 3), (3, 4), (2, 5), (2, 6), (1, 7))):
            put(int(c - 0.5) - dx + 1, y, GOLD); put(int(c + 0.5) + dx - 1, y, GOLD)
        for dx in (0, 1):
            put(int(c - 0.5) + dx, 8, GOLD)
        put(int(c - 0.5), 9, GOLD_L); put(int(c - 0.5) + 1, 9, GOLD); put(int(c - 0.5), 10, GOLD); put(int(c - 0.5) + 1, 10, GOLD_L)
    elif kind == 'left':
        fx = min(x for (x, y) in g.src if y == 6) if any(yy == 6 for (_, yy) in g.src) else 1
        for y in range(3, 8):
            put(fx + 1, y, GOLD)
        put(fx + 1, 8, GOLD_L)
    # 正面走路第 3 格（原圖：rows[11] 以 'nlld' 開頭）：左手是一把張開的手指（碎的），改成一隻乾淨的手
    if kind == 'front' and rows[11][:4] == 'nlld':
        for (x, y), ch in list(g.src.items()):
            if _is_skin(ch) and x <= 9 and 10 <= y <= 15:
                g.src[(x, y)] = 'd'
                g.px[(x, y)] = CREAM[3]
        for x in range(3, 6):
            g.px[(x, 10)] = CREAM[2]
        for y in range(11, 15):
            for x in range(3, 6):
                g.px[(x, y)] = _SKIN_COL['m'] if (x == 5 or y == 14) else _SKIN_COL['l']
                g.src[(x, y)] = 'l'
        for (x, y) in list(g.px):
            if x < 3 and 9 <= y <= 15:
                del g.px[(x, y)]
    for (x, y), ch in g.src.items():                         # 手最後蓋回去
        if _is_skin(ch):
            g.px[(x, y)] = _SKIN_COL[ch]
    return g.out()


def knit_bottom(kind, x0, y0, rows, step=0, **kw):
    """灰黑寬鬆長褲：每排左右各外擴 1 格（側面不外擴），腰帶（正面中間一個小金屬扣），褲腳反摺：每欄最下面的 2 格＝反摺邊（淺），上面 1 格＝折線（深）。"""
    g = Grid(x0, y0, rows, 'bottom')
    for (x, y), ch in g.src.items():
        g.px[(x, y)] = PANTS[P_IDX[min(MCH.index(ch), 6)]]
    if kind != 'left':
        for y in range(g.h):
            xs = sorted(x for (x, yy) in g.src if yy == y)
            if xs:
                g.px[(xs[0] - 1, y)] = PANTS[1]; g.px[(xs[-1] + 1, y)] = PANTS[1]
    for (x, y) in list(g.px):                                # 腰帶：第 0 排
        if y == 0:
            g.px[(x, y)] = PANTS[0]
    e0 = g.row_ext(0)
    if e0 and kind == 'front':
        mid = (e0[0] + e0[1]) // 2
        g.px[(mid, 0)] = GOLD; g.px[(mid + 1, 0)] = GOLD_L
    cols = {}
    for (x, y) in g.px:
        cols.setdefault(x, []).append(y)
    for x, ys in cols.items():                               # 褲腳反摺
        ys.sort()
        g.px[(x, ys[-1])] = PANTS[5]
        if len(ys) > 1:
            g.px[(x, ys[-2])] = PANTS[4]
        if len(ys) > 2:
            g.px[(x, ys[-3])] = PANTS[0]
    return g.out()


def knit_shoes(kind, x0, y0, rows, **kw):
    """米色厚底球鞋：整個鞋子輪廓米色（最上排淺一階、前端鞋頭淺棕）、最下排深灰鞋底、鞋底上面一排米白（厚底）、鞋面上兩個鞋帶點。兩腳貼在一起的排中間 2 欄縫填深色。"""
    g = Grid(x0, y0, rows, 'shoes')
    keep, gap = set(), set()
    for y in range(g.h):
        full = [x for (x, yy) in g.src if yy == y]
        lg = _legs(full) if kind != 'left' else sorted(full)      # 側面站立兩腳重疊，不切縫
        keep |= {(x, y) for x in lg}
        gap |= {(x, y) for x in set(full) - set(lg)}
    px = {p: SOLE for p in gap}
    for (x, y) in keep:
        if (x, y + 1) not in keep:
            px[(x, y)] = SOLE                                # 鞋底最下排
        elif (x, y + 2) not in keep:
            px[(x, y)] = (60, 60, 68)                        # 鞋底第二排（深灰，跟最下排合成 2 排厚鞋底）
        elif (x, y + 3) not in keep:
            px[(x, y)] = SHOE[6]                             # 鞋底上緣的米白那排
        elif (x, y - 1) not in keep:
            px[(x, y)] = SHOE[5]                             # 鞋口最上排
        else:
            px[(x, y)] = SHOE[4]
    for y in range(g.h):                                     # 鞋頭：每排最前端 2 格淺棕（正面＝每隻腳最下面兩排的外側）
        row = sorted(x for (x, yy) in keep if yy == y)
        if not row or (x := None) is not None:
            continue
        if kind == 'left' and y < g.h - 2:
            for x in row[:2]:
                px[(x, y)] = SHOE[2]
    for grp in range(1):                                     # 鞋帶：每隻腳鞋面第 2 排各 2 個灰點
        pass
    return {(x + g.x0, y + g.y0): c for (x, y), c in px.items()}


def _eyes(face, row, col):
    """從臉層量這一格眼睛的位置：回 [(中心 x, 中心 y)]（正面 2 個、側面 1 個、背面 0 個）。眼睛＝深色像素（排除嘴巴：離最上面的深色 > 5 排的）。"""
    pts = [(x, y) for y in range(gs.CELL) for x in range(gs.CELL)
           if face.px[row * gs.CELL + y][col * gs.CELL + x] is not None and sum(face.px[row * gs.CELL + y][col * gs.CELL + x][:3]) < 330]
    if not pts:
        return []
    ymin = min(y for _, y in pts)
    eye = [(x, y) for x, y in pts if y <= ymin + 5]
    if row == gs.WALK_ROW['up']:
        return []
    mid = 31.5
    if row == gs.WALK_ROW['down']:
        L = [p for p in eye if p[0] < mid]; R = [p for p in eye if p[0] >= mid]
        out = []
        for grp in (L, R):
            if grp:
                out.append((sum(p[0] for p in grp) / len(grp), (min(p[1] for p in grp) + max(p[1] for p in grp)) / 2))
        return out
    xs = [p[0] for p in eye]
    return [(sum(xs) / len(xs), (min(p[1] for p in eye) + max(p[1] for p in eye)) / 2)]


def glasses_cell(kind, eyes, mirror=False):
    """細框圓眼鏡：圍著眼睛畫一圈（框內留空、眼睛透出來），正面兩個圓框＋鼻樑橋＋鏡腳；側面一個圓框＋往後（右）的鏡腳。mirror＝朝右（鏡像由外面處理，這裡畫朝左）。"""
    out = {}
    def ring(cx, cy, hw=2, hh=3):                            # 圓框：內寬 2hw+1、內高 2hh；外框一圈，四個角缺一格
        for dy in range(-hh - 1, hh + 1):
            for dx in range(-hw - 1, hw + 2):
                edge = dy in (-hh - 1, hh) or dx in (-hw - 1, hw + 1)
                corner = dy in (-hh - 1, hh) and dx in (-hw - 1, hw + 1)
                if edge and not corner:
                    out[(round(cx) + dx, round(cy) + dy)] = FRAME_D if (dy == hh or dx == hw + 1) else FRAME
    if kind == 'front' and len(eyes) == 2:
        (lx, ly), (rx, ry) = eyes
        ring(lx, ly); ring(rx, ry)
        by = round((ly + ry) / 2) - 2
        for x in range(round(lx) + 3, round(rx) - 2):         # 鼻樑橋
            out[(x, by)] = FRAME
        out[(round(lx) - 5, round(ly) - 2)] = FRAME; out[(round(rx) + 5, round(ry) - 2)] = FRAME   # 鏡腳露出一點
    elif kind == 'left' and eyes:
        ex, ey = eyes[0]
        ring(ex + 1, ey, hw=2, hh=3)
        for x in range(round(ex) + 4, round(ex) + 11):        # 鏡腳往後
            out[(x, round(ey) - 2)] = FRAME
    return out


def knit_sheets(face):
    fns = {'top': knit_top, 'bottom': knit_bottom, 'shoes': knit_shoes}
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in list(fns) + ['hat']}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            for nm, fn in fns.items():
                x0, y0, rows = DATA[(kind, step)][nm]
                kw = {'right': d == 'right'} if nm == 'top' else ({'step': step} if nm == 'bottom' else {})
                cells[nm] = {(x + 16, y): c for (x, y), c in fn(kind, x0, y0, rows, **kw).items() if c is not None}
            for col in cols:
                srow = gs.WALK_ROW['left'] if d == 'right' else row
                eyes = _eyes(face, srow, col)
                cells_hat = glasses_cell(kind, eyes)
                for (x, y), c in cells_hat.items():
                    px = 63 - x if d == 'right' else x
                    if 0 <= px < 64 and 0 <= y < 64:
                        out['hat'].px[row * gs.CELL + y][col * gs.CELL + px] = c
            for nm, cell in cells.items():
                for (x, y), c in cell.items():
                    px = 63 - x if d == 'right' else x
                    if not (0 <= px < 64 and 0 <= y < 64):
                        continue
                    for col in cols:
                        out[nm].px[row * gs.CELL + y][col * gs.CELL + px] = c
    return out
