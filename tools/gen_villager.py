"""村民上衣（米白襯衫＋棕色背心＋領口綁帶＋腰帶皮袋）的像素資料（2026-12-04，使用者給 AI 產生的例圖）。這是「外觀」（glam，不是職業裝備）。
**目前只是預覽草稿，還沒登記進 gen_assets.py。**

做法同 gen_work.py／gen_farmer.py：幾何（輪廓、肩寬、手）沿用男式西裝外套（gen_male.DATA 的 top 層），但只用「哪些格有像素、哪些是手」，顏色與細節自己畫：
  袖子（米白襯衫）：正面／背面＝離身體中線超過半身寬（TORSO）的部分；側面與走路＝從手連到肩膀的一條粗線（SLEEVE_R 內）。袖口手上面兩排：緊貼手的一排暗米白（捲起的袖口）、再上一排亮米白；
  背心（棕色）：袖子以外的軀幹；正面中間留一個 V 字露出襯衫（領口寬、往下收窄），V 的兩側各一道深棕邊；
  領口綁帶：正面 V 字上緣一個交叉的深棕「X」；
  腰帶：最下面幾排深棕＋淺棕上緣；正面中間一個金色扣環；右側（畫面右）掛一個小皮袋，側面／背面在身後露出一點；
  最外面一圈深棕輪廓線（手的皮膚不描）。
輸出格式同 gen_work（villager_sheets() 回 top 層）。顏色集中在最上面。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
from gen_male import DATA, WALK_COLS, ROW, fix_front_hand, fix_side_idle_hand
from gen_farmer import Grid, ramp, _SKIN_COL

CREAM = ramp((112, 98, 82), (252, 242, 226))        # 米白襯衫（0 最暗 … 6 最亮；4 ≈ 例圖袖子 (232,218,196)）
VEST = ramp((34, 24, 20), (158, 118, 88))            # 棕色背心（3 ≈ 例圖 (84,62,50)）
BELT = [(44, 30, 22), (74, 50, 32), (112, 78, 48)]   # 腰帶：最暗 / 帶身 / 上緣亮
LEATHER = [(48, 32, 24), (150, 106, 66), (190, 146, 100)]   # 皮袋
BRASS = [(150, 108, 44), (214, 168, 72), (255, 226, 138)]  # 扣環
OUTLINE = (38, 28, 24)
SKIN = 'lmn'
SKIN_COLS = {_SKIN_COL[k] for k in SKIN}
TORSO = 5.5                                           # 正面／背面：身體的半寬（外面是袖子）
SLEEVE_R = 2.1                                        # 側面／走路：手到肩膀那條線的粗細（半徑）


def _dist_seg(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy or 1)))
    return math.hypot(px - (ax + t * vx), py - (ay + t * vy))


def _hands(src):
    """皮膚像素的連通塊（≥ 5 格才算手），回傳每塊的像素集合。"""
    skin = {p for p, ch in src.items() if ch in SKIN}
    seen, comps = set(), []
    for p in sorted(skin):
        if p in seen:
            continue
        st, comp = [p], set()
        seen.add(p)
        while st:
            q = st.pop(); comp.add(q)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    n = (q[0] + dx, q[1] + dy)
                    if n in skin and n not in seen:
                        seen.add(n); st.append(n)
        if len(comp) >= 5:
            comps.append(comp)
    return comps


def villager_top(kind, x0, y0, rows, right=False, step=0):
    """回傳「資料座標」的 {(x, y): 色}。"""
    if kind == 'left' and step == 2 and rows[11].startswith('nl') and rows[17].startswith('abnnn'):
        rows = list(rows)                              # 側面走路 B：手原本是歪歪的（左上多一截、一格一格鋸齒）→ 乾淨的 4×3 拳頭＋一圈 n 邊
        for i, h in ((11, '.bbacc'), (12, '.nnnnc'), (13, 'nlllln'), (16, '.nnnnn'), (17, 'abbbcc')):
            rows[i] = h + rows[i][6:]
    g = Grid(x0, y0, rows, 'top')
    if kind == 'back' and step > 0:                    # 背面走路：甩到後面的那隻手，原圖畫成襯衫色（i）一塊 → 當手（皮膚）
        for p, ch in list(g.src.items()):
            if ch == 'i':
                g.src[p] = 'l'
    ext = g.row_ext(g.h - 1)
    c = (ext[0] + ext[1]) // 2 + 0.5                  # 下襬中線
    hands = _hands(g.src)
    segs = []
    for comp in hands:                                # 每隻手：手心 → 肩膀（中線旁 y=3）
        hx = sum(p[0] for p in comp) / len(comp); hy = min(p[1] for p in comp)
        side = -1 if hx < c else 1
        segs.append((hx, hy, c + side * (TORSO - 1) if kind != 'left' else c, 3))
    H = g.h
    belt_top = H - 4                                  # 腰帶：最後 4 排（帶身 3 排＋最下面一排暗線）
    sleeve = set()
    for (x, y), ch in g.src.items():
        if ch in SKIN:
            continue
        near = any(_dist_seg(x, y, ax, ay, bx, by) <= SLEEVE_R for ax, ay, bx, by in segs)
        if kind == 'left':
            if near and y < belt_top:
                sleeve.add((x, y))
        elif abs(x - c) > TORSO and y < belt_top + 1:                 # 背心左右邊界垂直（使用者 2026-12-04 要求）：離中線超過半身寬的才是袖子
            sleeve.add((x, y))
    # ---- 上色 ----
    for (x, y), ch in g.src.items():
        if ch in SKIN:
            g.px[(x, y)] = _SKIN_COL[ch]
            continue
        dx = x - c
        if (x, y) in sleeve:
            col = CREAM[5] if (y <= 4 or dx * (1 if kind != 'left' else -1) < -TORSO) else CREAM[4]
            if y >= belt_top - 3:
                col = CREAM[3]
        else:
            col = VEST[4] if (dx < -2 and kind != 'left') else VEST[3]
            if kind != 'left' and dx > 2:
                col = VEST[2]
            if kind == 'left':
                col = VEST[4] if y < 6 else VEST[3]
            if y <= 1:
                col = VEST[4]                          # 肩線亮一點
        g.px[(x, y)] = col
    # 袖口（手上面兩排）：緊貼手＝暗米白（捲起的袖口），再上一排亮米白
    for (x, y), ch in g.src.items():
        if ch in SKIN and (x, y - 1) in g.px and (x, y - 1) in sleeve:
            g.px[(x, y - 1)] = CREAM[2]
            if (x, y - 2) in sleeve:
                g.px[(x, y - 2)] = CREAM[5]
    # 正面：V 領露出襯衫（領口寬、往下收窄）＋兩側深棕邊＋領口綁帶
    if kind == 'front':
        a = int(c - .5); b = a + 1                     # 中線兩欄
        halfw = {4: 2, 5: 2, 6: 1, 7: 1, 8: 0}   # 領口以下露出的襯衫（往下收窄）
        skinw = {0: 2, 1: 2, 2: 2, 3: 1}                      # 領口：露出皮膚（V 字，上寬下窄）
        for y in range(0, 9):
            w = skinw.get(y, halfw.get(y))
            for x in range(a - w, b + w + 1):
                if (x, y) in g.src and (x, y) not in sleeve and g.src[(x, y)] not in SKIN:
                    g.px[(x, y)] = _SKIN_COL['m' if y == 3 else 'l'] if y in skinw else (CREAM[5] if x <= a else CREAM[4])
            for x in (a - w - 1, b + w + 1):           # V 的兩側邊
                if (x, y) in g.src and (x, y) not in sleeve and g.src[(x, y)] not in SKIN:
                    g.px[(x, y)] = VEST[0]
        for (x, y) in ((a - 1, 4), (b + 1, 4), (a, 5), (b, 5), (a - 1, 6), (b + 1, 6)):   # 領口綁帶（交叉的 X，在皮膚 V 的下面）
            if (x, y) in g.src and g.src[(x, y)] not in SKIN:
                g.px[(x, y)] = VEST[1]
    elif kind == 'left':                               # 側面：胸口露一小條襯衫（背心前緣）
        fx = min((x for (x, y) in g.src if y == 3), default=1)
        for y in range(1, 6):
            for dx in (0, 1):
                if (fx + dx, y) in g.px and (fx + dx, y) not in sleeve and g.src[(fx + dx, y)] not in SKIN:
                    g.px[(fx + dx, y)] = CREAM[5] if dx else CREAM[4]
    elif kind == 'back':                               # 背面：背心中縫（一條深棕線）
        a = int(c - .5)
        for y in range(2, belt_top):
            if (a, y) in g.src and (a, y) not in sleeve:
                g.px[(a, y)] = VEST[2]
    # 腰帶：最後 4 排（上緣亮、帶身、最下面一排暗），腰帶蓋過袖子下緣
    for (x, y), ch in g.src.items():
        if ch in SKIN or y < belt_top:
            continue
        if kind != 'left' and abs(x - c) > TORSO + .5:
            continue                                    # 手臂外側的不畫腰帶
        g.px[(x, y)] = BELT[2] if y == belt_top else BELT[0] if y == H - 1 else BELT[1]
    if kind == 'front':                                 # 扣環（中線 4 欄 × 2 排）＋右側皮袋
        a = int(c - .5)
        for x in range(a - 1, a + 3):
            for y in (belt_top + 1, belt_top + 2):
                if (x, y) in g.px:
                    g.px[(x, y)] = BRASS[1] if y == belt_top + 1 else BRASS[0]
            if (x, belt_top + 1) in g.px and x in (a, a + 1):
                g.px[(x, belt_top + 1)] = BRASS[2]
        px0 = int(c + 3)
        for x in range(px0, px0 + 3):
            for y in range(belt_top + 1, H):
                if (x, y) in g.px:
                    g.px[(x, y)] = LEATHER[1] if y < H - 1 else LEATHER[0]
            if (x, belt_top + 1) in g.px:
                g.px[(x, belt_top + 1)] = LEATHER[2]
    elif kind == 'back':                                # 背面：左右各露一點皮袋邊
        px0 = int(c + 3)
        for x in range(px0, px0 + 3):
            for y in range(belt_top + 1, H):
                if (x, y) in g.px:
                    g.px[(x, y)] = LEATHER[1] if y < H - 1 else LEATHER[0]
    else:                                               # 側面：皮袋在腰側一塊（離前面 3 格）
        xs = sorted(x for (x, y) in g.src if y == belt_top + 1)
        if len(xs) >= 6:
            for x in range(xs[0] + 3, xs[0] + 6):
                for y in range(belt_top + 1, H):
                    if (x, y) in g.px:
                        g.px[(x, y)] = LEATHER[1] if y < H - 1 else LEATHER[0]
    # 手最後蓋回去
    for (x, y), ch in g.src.items():
        if ch in SKIN:
            g.px[(x, y)] = _SKIN_COL[ch]
    out = g.out()
    ymin = min(y for (_, y) in out)
    skin_pos = {p for p, col in out.items() if col in SKIN_COLS}
    outl = set()
    for (x, y), col in out.items():                    # 最外面一圈深棕輪廓（手的皮膚不描、領口頂端兩排不描）
        if col in SKIN_COLS:
            continue
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if (x + dx, y + dy) not in out and not (dy == -1 and y <= ymin + 1):
                outl.add((x, y))
                break
    return {p: (OUTLINE if p in outl else c) for p, c in out.items()}


def villager_sheets():
    out = {'top': Img(gs.SHEET_W, gs.SHEET_H)}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            x0, y0, rows = DATA[(kind, step)]['top']
            if kind == 'front':
                rows = fix_front_hand(rows)
            elif kind == 'left' and step == 0:
                rows = fix_side_idle_hand(rows)
            tp = villager_top(kind, x0, y0, rows, right=(d == 'right'), step=step)
            for (x, y), c in tp.items():
                px = x + 16
                if d == 'right':
                    px = 63 - px
                if not (0 <= px < 64 and 0 <= y < 64):
                    continue
                for col in cols:
                    out['top'].px[row * gs.CELL + y][col * gs.CELL + px] = c
    return out
