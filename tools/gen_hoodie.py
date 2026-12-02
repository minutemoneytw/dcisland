"""暗黑街頭風格外觀套裝（黑色連帽夾克／黑色鍊條寬褲／黑色高筒球鞋）的像素資料（2026-12-02，使用者給例圖：黑色連帽拉鍊外套〔敞開、露出灰色內搭、
連帽團在脖子上、銀色拉鍊、袖子上一個白色十字、肩袖銀色條紋〕、黑色寬鬆工作褲〔腰邊垂著銀色鍊條〕、黑色高筒球鞋〔白色鞋底與白色鞋頭〕）。
這是「外觀」（glam，不是職業裝備）。**目前只是預覽草稿，還沒登記進 gen_assets.py。**

做法同 gen_farmer.py／gen_sailor.py（全部程式畫）：幾何沿用男式西裝（gen_male.DATA），逐字母換配色再疊特徵：
  上衣（top 層）：黑色夾克；正面中間（男式原本的內襯直條）改成灰色內搭，兩側各一條銀色拉鍊；脖子一圈團起來的連帽（比夾克亮一階）；手臂上緣一條銀色條紋、
                  袖口一小條銀邊、手臂外側一個白色十字；腰間露出一圈灰色內搭下襬。背面＝大連帽＋灰色下襬；側面＝灰色內搭在胸前、連帽團在後頸。
  褲子（bottom 層）：黑色寬褲（男式褲子的左右各外擴 1 格），褲腳最後一排淺一階（堆在鞋子上），腰側垂一條銀色鍊條（U 字）；
  鞋子（shoes 層）：黑色高筒球鞋，白色鞋底（最下排）、白色鞋頭、鞋口一條銀邊。
輸出格式同 gen_sailor（hoodie_sheets() 回 top／bottom／shoes 三層；沒有帽子）。顏色集中在最上面。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
from gen_male import DATA, WALK_COLS, ROW, CH as MCH
from gen_farmer import Grid, ramp, _SKIN_COL
from gen_sailor import _legs
import gen_body as gb
from gen_farmer import _head_box

BLK = ramp((12, 12, 16), (84, 84, 94))               # 黑色夾克／褲子／球鞋（0 最暗 … 6 最亮）
TEE = ramp((92, 94, 104), (214, 216, 226))           # 灰色內搭
SIL = ramp((90, 96, 108), (212, 218, 230))           # 銀色（拉鍊、鍊條、條紋）
WH = (240, 240, 246)                                 # 白色（十字、鞋底、鞋頭）
WH_D = (168, 170, 182)
SKIN = 'lmn'
B_IDX = (0, 1, 1, 2, 2, 3, 3)                        # 男式字母 a～g → 黑色階


def _is_skin(ch):
    return ch in SKIN


def hoodie_top(kind, x0, y0, rows, right=False):
    g = Grid(x0, y0, rows, 'top')
    ext = g.row_ext(g.h - 1)
    c = (ext[0] + ext[1]) // 2 + 0.5
    TORSO = 5.5
    WAIST = g.h - 3
    for (x, y), ch in g.src.items():
        if _is_skin(ch):
            g.px[(x, y)] = _SKIN_COL[ch]
        else:
            g.px[(x, y)] = BLK[B_IDX[min(MCH.index(ch), 6)]]

    def put(x, y, col):
        if (x, y) in g.src and not _is_skin(g.src[(x, y)]):
            g.px[(x, y)] = col

    # 內搭＋拉鍊：男式原本中間的直條（hijk）改成灰色內搭，兩側各一條銀色拉鍊
    for y in range(1, g.h):
        fxl = min((x for (x, yy) in g.src if yy == 6), default=1)
        xs = [x for (x, yy), ch in g.src.items() if yy == y and ch in 'hijk' and ((kind == 'left' and x <= fxl + 4) or (kind != 'left' and abs(x - c) <= 3.5))]
        if not xs:
            continue
        lo, hi = min(xs), max(xs)
        for x in range(lo, hi + 1):
            put(x, y, TEE[5 if x >= c else 4])
        if kind == 'front':
            put(lo - 1, y, SIL[5]); put(hi + 1, y, SIL[4])
            if y % 2 == 0:                                 # 拉鍊齒：隔排亮一點
                put(lo - 1, y, SIL[6]); put(hi + 1, y, SIL[6])
    # 連帽（團在脖子上）：領口兩側往下 3 排，比夾克亮一階，邊緣一條暗線
    for y in range(0, 4):
        for (x, yy), ch in g.src.items():
            if yy != y or _is_skin(ch):
                continue
            if kind == 'front' and abs(x - c) <= 4.5 - y * .3 and ch not in 'hijk':
                g.px[(x, y)] = BLK[3 if y < 2 else 2]
            elif kind == 'back' and abs(x - c) <= 5:
                g.px[(x, y)] = BLK[3 if y < 3 else 2]
            elif kind == 'left' and ch not in 'hijk':
                g.px[(x, y)] = BLK[3 if y < 3 else 2]
    if kind == 'left':                                      # 側面：連帽團在後頸（脖子後面多出來的一坨，往上蓋到肩膀）
        for y in range(0, 9):
            row = [x for (x, yy) in g.src if yy == y]
            if row:
                bx = max(row)
                w = 4 if y < 3 else (3 if y < 6 else 2)
                for k in range(1, w + 1):
                    g.px[(bx + k, y)] = BLK[4 if y < 3 else 3]
                g.px[(bx + w, y)] = BLK[1]
                if y in (0, 8):
                    g.px[(bx + w - 1, y)] = BLK[1]
    if kind == 'back':                                      # 背面：大連帽往下到肩胛，中間一條拉繩感的暗線
        for y in range(4, 8):
            for (x, yy), ch in g.src.items():
                if yy == y and abs(x - c) <= 4 - (y - 4) * .5 and not _is_skin(ch):
                    g.px[(x, y)] = BLK[3 if y < 6 else 2]
        for y in range(3, 8):
            put(int(c - .5), y, BLK[1])
    # 手臂（身體外面、非皮膚）：上緣一條銀色條紋、袖口一小條銀邊、手臂外側一個白色十字
    if kind != 'left':
        arm = [(x, y) for (x, y), ch in g.src.items() if not _is_skin(ch) and abs(x - c) > TORSO]
        for (x, y) in arm:
            if y == 6:
                put(x, y, SIL[3])
        hand_top = {}
        for (x, y), ch in g.src.items():
            if _is_skin(ch) and abs(x - c) > TORSO - 1:
                hand_top[x] = min(hand_top.get(x, 99), y)
        for x, hy in hand_top.items():
            put(x, hy - 1, SIL[2])
        side = 1 if kind == 'front' else -1                 # 十字放在畫面右邊的那隻手臂（正面）／畫面左邊（背面）
        cands = [(x, y) for (x, y) in arm if (x - c) * side > 0 and 7 <= y <= 10]
        if cands:
            cx = sum(x for x, _ in cands) // len(cands); cy = 8
            for dx, dy in ((0, -1), (-1, 0), (0, 0), (1, 0), (0, 1)):
                put(cx + dx, cy + dy, WH)
    else:
        hands = [(x, y) for (x, y), ch in g.src.items() if _is_skin(ch) and y >= 12]
        if hands:
            hx = sum(x for x, _ in hands) // len(hands); hy0 = min(y for _, y in hands)
            for dx in range(-2, 3):
                put(hx + dx, hy0 - 1, SIL[2])                 # 袖口銀邊
            if not right:                                      # 十字只在角色的左手臂：面左走時看得到左手臂；面右走時看到的是右手臂，不畫十字
                for dx, dy in ((0, -1), (-1, 0), (0, 0), (1, 0), (0, 1)):
                    put(hx + dx, hy0 - 5 + dy, WH)
    # 正面走路第 3 格（原圖：rows[11] 以 'nlld' 開頭）：左手是一把張開的手指（碎的），改成一隻乾淨的手（3 寬 4 高，手腕上一條銀邊）
    if kind == 'front' and rows[11][:4] == 'nlld':
        for (x, y), ch in list(g.src.items()):
            if _is_skin(ch) and x <= 9 and 10 <= y <= 15:
                g.src[(x, y)] = 'd'
                g.px[(x, y)] = BLK[2]
        for x in range(3, 6):
            g.px[(x, 10)] = SIL[2]
        for y in range(11, 15):
            for x in range(3, 6):
                g.px[(x, y)] = _SKIN_COL['m'] if (x == 5 or y == 14) else _SKIN_COL['l']
                g.src[(x, y)] = 'l'
        for (x, y) in list(g.px):
            if x < 3 and 9 <= y <= 15:
                del g.px[(x, y)]
    # 腰間露出一圈灰色內搭下襬
    for (x, y), ch in g.src.items():
        if y == WAIST and not _is_skin(ch) and (kind == 'left' or abs(x - c) <= TORSO):
            g.px[(x, y)] = TEE[3]
    for (x, y), ch in g.src.items():                         # 手最後蓋回去
        if _is_skin(ch):
            g.px[(x, y)] = _SKIN_COL[ch]
    return g.out()


def hoodie_bottom(kind, x0, y0, rows, step=0, right=False, **kw):
    """黑色寬褲：男式褲子每排左右各外擴 1 格（側面站姿不外擴、走路外擴 1 格），褲腳最後兩排淺一階（堆在鞋子上），腰側一條銀色鍊條。"""
    g = Grid(x0, y0, rows, 'bottom')
    n = g.h
    for (x, y), ch in g.src.items():
        g.px[(x, y)] = BLK[B_IDX[min(MCH.index(ch), 6)]]
    if kind != 'left':
        for y in range(g.h):                                # 外擴 1 格（只擴外緣，不填滿中間的腿縫）
            xs = sorted(x for (x, yy) in g.src if yy == y)
            if xs:
                g.px[(xs[0] - 1, y)] = BLK[1]; g.px[(xs[-1] + 1, y)] = BLK[1]
    # 鍊條（只在角色的右腿，2026-12-02 使用者要求）：腰側垂下來一個 U 字；正面＝畫面左邊那條腿、背面＝畫面右邊、側面只有面右走時（看到右腿）才有
    e0 = g.row_ext(0)
    if e0:
        if kind == 'front':
            pts = [(e0[0] + 1, 0), (e0[0], 1), (e0[0], 2), (e0[0] + 1, 3), (e0[0] + 2, 4), (e0[0] + 3, 4), (e0[0] + 4, 3)]
        elif kind == 'back':
            pts = [(e0[1] - 1, 0), (e0[1], 1), (e0[1], 2), (e0[1] - 1, 3), (e0[1] - 2, 4), (e0[1] - 3, 4), (e0[1] - 4, 3)]
        elif right:
            pts = [(e0[0] + 1, 0), (e0[0] + 1, 1), (e0[0], 2), (e0[0] + 1, 3), (e0[0] + 2, 4), (e0[0] + 3, 4)]
        else:
            pts = []
        for k, (x, y) in enumerate(pts):
            if (x, y) in g.px:
                g.px[(x, y)] = SIL[5 if k % 2 == 0 else 3]
    return g.out()


def hoodie_shoes(kind, x0, y0, rows, bot=None, **kw):
    """黑色高筒球鞋：整個鞋子輪廓黑色、最下排白色鞋底、鞋頭白色（正面＝前端中間、側面＝腳尖那幾欄）。兩腳貼在一起的排中間留 2 欄深色縫。
    鞋口那條淺色線（褲腳與鞋子的交界）跟著腿的斜度一起斜（2026-12-02 使用者要求）：用褲子最後幾排的左右位置量出每隻腳的腿斜率，線垂直於腿；線以上的鞋面像素補成褲腳的黑色。"""
    g = Grid(x0, y0, rows, 'shoes')
    keep, gap = set(), set()
    for y in range(g.h):
        full = [x for (x, yy) in g.src if yy == y]
        keep |= {(x, y) for x in _legs(full)}
        gap |= {(x, y) for x in set(full) - set(_legs(full))}
    px = {}
    for p in gap:
        px[p] = BLK[0]
    for (x, y) in keep:
        px[(x, y)] = WH if (x, y + 1) not in keep else BLK[2]
    # 每隻腳（連通的鞋子輪廓）的鞋口線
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
        xs = [q[0] for q in comp]; xlo, xhi = min(xs), max(xs); ytop = min(q[1] for q in comp)
        slope = 0.0                                          # 腿的斜率：褲子最後 6 排裡，每排取離這隻腳最近的那一段連續像素，中心 x 隨 y 的變化（往右下斜＞0）
        xcf = (xlo + xhi) / 2
        if bot is not None:
            bx0, by0, brows = bot
            cs = []
            for r in range(max(0, len(brows) - 6), len(brows)):
                xs_r = sorted(bx0 + x - x0 for x, ch in enumerate(brows[r]) if ch != '.')
                runs, cur = [], []
                for x in xs_r:
                    if cur and x != cur[-1] + 1:
                        runs.append(cur); cur = []
                    cur.append(x)
                if cur:
                    runs.append(cur)
                if runs:
                    run = min(runs, key=lambda q: abs((q[0] + q[-1]) / 2 - xcf))
                    cs.append((by0 + r - y0, (run[0] + run[-1]) / 2))
            if len(cs) >= 3:
                slope = (cs[-1][1] - cs[0][1]) / max(1, cs[-1][0] - cs[0][0])
        xc = (xlo + xhi) / 2
        pcols = set()                                        # 褲管接觸這隻腳的欄（白線只畫在這些欄，鞋頭上方不畫）
        if bot is not None:
            bx0, by0, brows = bot
            for r in range(max(0, len(brows) - 2), len(brows)):
                pcols |= {bx0 + x - x0 for x, ch in enumerate(brows[r]) if ch != '.'}
        k = 0.0 if abs(slope) < .06 else (-1.0 if slope > 0 else 1.0)   # 腿往左下斜（slope<0）→ 線往右下斜（k>0）；腿往右下斜 → 線往右上斜（k<0）；站立（腿是直的）→ 水平
        if k == 0.0:
            for x in range(xlo, xhi + 1):                     # 水平的線只畫在褲管接觸腳的那幾欄（鞋頭上方不畫）
                if x in pcols or (x - 1 in pcols and x + 1 in pcols):
                    if (x, ytop) in keep:
                        px[(x, ytop)] = SIL[5]
        else:
            # 走路時的白線（2026-12-02 照使用者自己修的圖）：1 格寬的 45° 斜線，從腳上緣（褲腳那一排，比鞋面高 1 排）斜下去直到碰到鞋底；
            # 往右下斜的那隻腳從左邊起（xlo+3），往右上斜的那隻腳從右邊起（xhi-3，起點 3 格寬的短橫）
            if k > 0:
                pts = [(xlo + 3 + i, ytop - 1 + i) for i in range(8)]
            else:
                pts = [(xhi - 2 + j, ytop - 1) for j in range(3)] + [(xhi - 3 - i, ytop + i) for i in range(8)]
            for (x, y) in pts:
                if y >= g.h - 1:                             # 到鞋底就停
                    break
                if y < ytop or (x, y) in keep:
                    px[(x, y)] = SIL[5]
    # 鞋頭：最下面第 2、3 排（鞋底上面）腳尖端白色
    for y in range(g.h - 3, g.h - 1):
        row = sorted(x for (x, yy) in keep if yy == y)
        if not row:
            continue
        if kind == 'left':
            for x in row[:3]:
                px[(x, y)] = WH_D if y == g.h - 3 else WH
        else:
            lo, hi = row[0], row[-1]
            if hi - lo >= 4:
                for x in range((lo + hi) // 2 - 1, (lo + hi) // 2 + 2):
                    px[(x, y)] = WH_D if y == g.h - 3 else WH
    return {(x + g.x0, y + g.y0): c for (x, y), c in px.items()}


def hat_pixels(kind, cx, top, right=False, step=0):
    """黑色鴨舌帽（2026-12-02 使用者要求跟頭一樣大：連頭髮一起蓋住，寬度同街頭毛帽 gen_street.hat_pixels 的圓頂輪廓，再額外凸出帽沿）：
    圓頂 top-3 … top+6（上窄下寬）、純色沒有花紋；帽沿在額頭上緣——正面是橫的（下緣一排陰影、兩端微微上翹）、側面往前伸出 5 格、背面沒有帽沿（帽後一個調節扣）。"""
    hc = cx + (1.5 if kind == 'left' else 0.0)
    prof = (3.0, 5.5, 7.5, 9.0, 10.2, 11.0, 11.7, 12.2, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5)   # 半寬：跟頭（連頭髮）一樣寬約 25 格；2026-12-02 使用者要求帽子再高 4 格（頂端往上多 4 排）
    y0 = top - 7
    out, sil = {}, set()
    for i, w in enumerate(prof):
        y = y0 + i
        lo, hi = hc - w, hc + w
        if kind == 'left' and y < top + 2:                   # 側面：帽頂往後（右）垮一點
            hi += .5
        for x in range(round(lo), round(hi) + 1):
            sil.add((x, y))
            u = x - round(hc)
            out[(x, y)] = BLK[2]                              # 純色，不要花紋／接縫（2026-12-02 使用者要求）
    for (x, y) in list(sil):                                  # 外框
        if any((x + dx, y + dy) not in sil for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
            out[(x, y)] = BLK[1]
    by = top + 7                                              # 帽沿
    if kind == 'front':
        for x in range(round(hc - 13), round(hc + 13) + 1):
            edge = abs(x - round(hc)) >= 12
            out[(x, by - (1 if edge else 0))] = BLK[2]
            out[(x, by + (0 if edge else 1))] = BLK[0] if not edge else BLK[1]
    elif kind == 'left':
        for dy in (0, 1):
            for x in range(round(hc - 13 - 5), round(hc - 7)):
                out[(x, by + dy - 1)] = BLK[2 if dy == 0 else 0]
    else:
        out[(round(hc), by - 2)] = SIL[3]                     # 帽後調節扣
        for x in range(round(hc - 12), round(hc + 12) + 1):
            out[(x, by - 1)] = BLK[1]
    return out


def hoodie_sheets():
    fns = {'top': hoodie_top, 'bottom': hoodie_bottom, 'shoes': hoodie_shoes}
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in list(fns) + ['hat']}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            for nm, fn in fns.items():
                x0, y0, rows = DATA[(kind, step)][nm]
                kw = {'right': d == 'right'} if nm == 'top' else ({'step': step, 'right': d == 'right'} if nm == 'bottom' else {'bot': DATA[(kind, step)]['bottom']})
                cells[nm] = {(x + 16, y): c for (x, y), c in fn(kind, x0, y0, rows, **kw).items() if c is not None}
            cx, top = _head_box(kind, step)
            cells['hat'] = {(x + 0, y): c for (x, y), c in hat_pixels(kind, cx, top, right=(d == 'right'), step=step).items()}
            for nm, cell in cells.items():
                for (x, y), c in cell.items():
                    px = 63 - x if d == 'right' else x
                    if not (0 <= px < 64 and 0 <= y < 64):
                        continue
                    for col in cols:
                        out[nm].px[row * gs.CELL + y][col * gs.CELL + px] = c
    return out
