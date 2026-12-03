"""工作服外觀套裝（黃色安全帽／灰藍連身工裝／棕色硬皮靴）的像素資料（2026-12-03，使用者給 AI 產生的例圖）。這是「外觀」（glam，不是職業裝備）。
**目前只是預覽草稿，還沒登記進 gen_assets.py。**

做法同 gen_knit.py／gen_hoodie.py（全部程式畫）：幾何沿用男式西裝（gen_male.DATA），逐字母換配色再疊特徵：
  工裝上衣（top 層）＋工裝褲（bottom 層）：分成兩件（2026-12-03 使用者說連身的看起來不像連身）。灰藍色工裝，上身＋袖子畫在 top 層、兩條褲管畫在 bottom 層（整件的外緣輪廓線一起算）。正面中間一條卡其色拉鍊門襟、兩邊胸口各一個卡其色口袋（上緣一條車線）、領口卡其色領子、袖口一圈卡其色、
                  腰上一圈卡其色車線、膝蓋各一塊卡其色補丁；褲腳最後一排深色（蓋在靴子上）；
  硬皮靴（shoes 層）：棕色皮靴，鞋口一圈淺棕（靴筒上緣）、鞋頭一塊深棕包頭、最下面兩排深色鞋底；
  安全帽（hat 層）：黃橙色圓頂，頂上一道縱向稜線（兩側各一道暗溝），帽沿＝正面橫一條微微超出帽身、側面往前伸、背面一圈短沿；比頭大一圈蓋住頭髮。
輸出格式同 gen_hoodie（work_sheets() 回 top／bottom／shoes／hat 四層）。顏色集中在最上面。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs
from gen_male import DATA, WALK_COLS, ROW, CH as MCH
from gen_farmer import Grid, ramp, _SKIN_COL, _head_box
from gen_sailor import _legs

SLATE = ramp((46, 46, 60), (172, 172, 190))          # 灰藍工裝（0 最暗 … 6 最亮；3 ≈ 例圖的主色 (110,109,121)）
KHAKI = ramp((120, 92, 56), (236, 206, 150))          # 卡其色（拉鍊、口袋、車線、補丁）
HAT = [(96, 50, 14), (150, 82, 20), (214, 132, 36), (240, 170, 52), (250, 198, 92), (255, 224, 138), (255, 240, 184)]   # 安全帽黃橙（4 ≈ 例圖 (247,195,106)）
BOOT = ramp((54, 34, 22), (186, 140, 92))             # 皮靴棕
SKIN = 'lmn'
OUTLINE = (44, 44, 60)                                 # 工裝最外面的輪廓線（深灰藍，比近黑淺）
SKIN_COLS = {_SKIN_COL[k] for k in SKIN}
S_IDX = (1, 3, 3, 3, 3, 4, 4)                         # 男式字母 a～g → 工裝色階


def _is_skin(ch):
    return ch in SKIN


def work_top(kind, x0, y0, rows, bot, right=False, step=0):
    """連身工裝：上身＋袖＋褲管。bot＝(bx0, by0, brows)，同一格的男式褲子資料（拿來畫褲管）。回傳「資料座標」的 {(x, y): 色}。"""
    g = Grid(x0, y0, rows, 'top')
    ext = g.row_ext(g.h - 1)
    c = (ext[0] + ext[1]) // 2 + 0.5
    TORSO = 5.5
    for (x, y), ch in g.src.items():
        if _is_skin(ch):
            g.px[(x, y)] = _SKIN_COL[ch]
        else:
            g.px[(x, y)] = SLATE[3 if ch in 'hijk' else S_IDX[min(MCH.index(ch), 6)]]

    def put(x, y, col):
        if (x, y) in g.src and not _is_skin(g.src[(x, y)]):
            g.px[(x, y)] = col

    if kind == 'left':                                       # 側面：胸前那條暗線抹掉（沒有襯衫）
        for (x, y), ch in g.src.items():
            if ch == 'a' and 3 <= y <= 12 and x - min(xx for (xx, yy) in g.src if yy == y) <= 5 and (x + 1, y) in g.src and (x - 1, y) in g.src:
                g.px[(x, y)] = SLATE[3]
    if kind == 'front':                                      # 男式襯衫／領帶的中線與輪廓：抹成工裝色
        for (x, y), ch in g.src.items():
            if not _is_skin(ch) and y >= 1 and abs(x - c) <= 3.5 and ch in 'aijk':
                g.px[(x, y)] = SLATE[3]

    # 領子：脖子兩側 2 排卡其色，往下呈 V 字
    xs0 = [x for (x, y) in g.src if y == 0]
    if kind == 'front' and xs0:
        for dx in range(-4, 4):
            put(int(c - .5) + dx + (1 if dx >= 0 else 0), 0, KHAKI[3])
        for dx in (-3, 2):
            put(int(c - .5) + dx, 1, KHAKI[3])
    elif kind == 'back' and xs0:
        for dx in range(-4, 5):
            put(int(c) + dx, 0, KHAKI[3])
    elif kind == 'left' and xs0:
        for x in range(min(xs0), max(xs0) + 1):
            put(x, 0, KHAKI[3])
    # 正面：中間拉鍊門襟（2 欄卡其色，從領口到腰）＋兩邊胸口口袋
    if kind == 'front':
        for y in range(2, g.h - 2):
            put(int(c - .5), y, KHAKI[4]); put(int(c + .5), y, KHAKI[3])
        for sgn in (-1, 1):
            px0 = int(c - .5) + (sgn * 4 if sgn < 0 else sgn * 4 + 1)
            for dx in range(-1, 2):
                put(px0 + dx, 5, KHAKI[4])                   # 口袋蓋車線
                put(px0 + dx, 7, KHAKI[2])                   # 口袋底
            put(px0 - 2, 6, KHAKI[2]); put(px0 + 2, 6, KHAKI[2])
    elif kind == 'left':                                     # 側面：胸前口袋露一小塊
        fx = min((x for (x, y) in g.src if y == 6), default=1)
        for dx in range(0, 3):
            put(fx + dx, 5, KHAKI[4])
            put(fx + dx, 7, KHAKI[2])
    elif kind == 'back':                                     # 背面：肩胛一條橫車線
        for dx in range(-4, 5):
            put(int(c) + dx, 3, KHAKI[2])
    # 袖口：手上面 2 排卡其色
    for (x, y), ch in g.src.items():
        if _is_skin(ch) and (x, y - 1) in g.px and not _is_skin(g.src.get((x, y - 1), 'l')):
            g.px[(x, y - 1)] = KHAKI[3]
            if (x, y - 2) in g.px and not _is_skin(g.src.get((x, y - 2), 'l')):
                g.px[(x, y - 2)] = KHAKI[2]
    # 腰間一圈卡其色車線（最下面一排上方）
    for (x, y), ch in g.src.items():
        if y == g.h - 2 and not _is_skin(ch) and (kind == 'left' or abs(x - c) <= TORSO):
            g.px[(x, y)] = KHAKI[3]
    # 正面走路第 3 格（原圖：rows[11] 以 'nlld' 開頭）：左手是一把張開的手指（碎的），改成一隻乾淨的手
    if kind == 'front' and rows[11][:4] == 'nlld':
        for (x, y), ch in list(g.src.items()):
            if _is_skin(ch) and x <= 9 and 10 <= y <= 15:
                g.src[(x, y)] = 'd'
                g.px[(x, y)] = SLATE[3]
        for x in range(3, 6):
            g.px[(x, 10)] = KHAKI[3]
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
    out = dict(g.out())

    # ---- 褲管（取男式褲子的幾何，畫在上身下面）----
    bx0, by0, brows = bot
    gb = Grid(bx0, by0, brows, 'bottom')
    leg = {}
    for (x, y), ch in gb.src.items():
        leg[(x, y)] = SLATE[(2, 2, 3, 3, 3, 4, 4)[min(MCH.index(ch), 6)]]   # 男式褲子的暗色字母（走路時後腳的陰影）不照搬：整條腿一樣亮，只有外緣一圈暗線
    if kind != 'left':                                       # 寬鬆：每排左右各外擴 1 格
        for y in range(gb.h):
            xs = sorted(x for (x, yy) in gb.src if yy == y)
            if xs:
                leg[(xs[0] - 1, y)] = SLATE[1]; leg[(xs[-1] + 1, y)] = SLATE[1]
    for (x, y) in list(leg):                                 # 外緣一圈暗線
        if any((x + dx, y + dy) not in leg for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
            leg[(x, y)] = SLATE[1]
    cols = {}
    for (x, y) in leg:
        cols.setdefault(x, []).append(y)
    for x, ys in cols.items():                               # 褲腳：最後一排深色（壓在靴子上）、倒數第 3 排一條卡其車線
        ys.sort()
        leg[(x, ys[-1])] = SLATE[0]
        if len(ys) > 3:
            leg[(x, ys[-3])] = KHAKI[2]
    # 膝蓋補丁：褲子第 7～9 排（離腰約 1/2 處），每條腿一塊卡其色；正面／背面各兩塊，側面一塊
    ky = max(2, gb.h // 2)
    legcols = sorted({x for (x, y) in gb.src if y == ky})
    runs, cur = [], []
    for x in legcols:
        if cur and x != cur[-1] + 1:
            runs.append(cur); cur = []
        cur.append(x)
    if cur:
        runs.append(cur)
    if kind != 'back':
        for run in runs:
            mid = (run[0] + run[-1]) // 2
            for dy in (0, 1, 2):
                for dx in (-1, 0, 1):
                    p = (mid + dx, ky + dy)
                    if p in leg:
                        leg[p] = KHAKI[3] if dy < 2 else KHAKI[2]
    legpx = {(x + bx0, y + by0): col for (x, y), col in leg.items()}   # 褲管（資料座標）→ bottom 層
    merged = dict(legpx)
    merged.update(out)                                       # 上身蓋在褲管上面（g.out() 已是資料座標）→ top 層
    ymin = min(y for (_, y) in merged)
    outl = set()
    for (x, y), col in merged.items():                       # 最外面的輪廓線（2026-12-03 使用者要求明顯一點）：整件工裝（含袖、褲管）外緣一圈深灰藍；手（皮膚）不描；脖子那排（領口）上緣不描
        if col in SKIN_COLS:
            continue
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if (x + dx, y + dy) not in merged and not (dy == -1 and y <= ymin + 1):
                outl.add((x, y))
                break
    top_px = {p: (OUTLINE if p in outl else c) for p, c in out.items()}
    bot_px = {p: (OUTLINE if p in outl else c) for p, c in legpx.items()}
    return top_px, bot_px


def work_shoes(kind, x0, y0, rows, **kw):
    """硬皮靴：棕色，鞋口最上排淺棕（靴筒上緣）、鞋頭深棕包頭（最前端 3 格）、最下面兩排深色鞋底；兩腳貼在一起的排中間縫填深色（側面站立不切縫）。"""
    g = Grid(x0, y0, rows, 'shoes')
    keep, gap = set(), set()
    for y in range(g.h):
        full = [x for (x, yy) in g.src if yy == y]
        lg = _legs(full) if kind != 'left' else sorted(full)
        keep |= {(x, y) for x in lg}
        gap |= {(x, y) for x in set(full) - set(lg)}
    px = {p: BOOT[0] for p in gap}
    seen = set()
    for p0 in sorted(keep):                                   # 每隻腳（連通的鞋子輪廓）各自找最上排／最下排：走路時腳是斜的，不能用「下面沒有像素」判斷鞋底
        if p0 in seen:
            continue
        st, comp = [p0], []
        seen.add(p0)
        while st:
            q = st.pop(); comp.append(q)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    n = (q[0] + dx, q[1] + dy)
                    if n in keep and n not in seen:
                        seen.add(n); st.append(n)
        ytop = min(q[1] for q in comp); ybot = max(q[1] for q in comp)
        for (x, y) in comp:
            if y >= ybot:
                px[(x, y)] = BOOT[0]                          # 鞋底最下排
            elif y >= ybot - 1:
                px[(x, y)] = BOOT[1]                          # 鞋底第二排
            elif y <= ytop:
                px[(x, y)] = BOOT[5]                          # 靴筒上緣
            else:
                px[(x, y)] = BOOT[3]
    for y in range(g.h):                                      # 鞋頭包頭：側面＝每排最前端 3 格；正面＝每隻腳最下面第 3、4 排的中間
        row = sorted(x for (x, yy) in keep if yy == y)
        if not row or y >= g.h - 2:
            continue
        if kind == 'left' and y >= g.h - 5:
            for x in row[:3]:
                px[(x, y)] = BOOT[2]
        elif kind == 'front' and y >= g.h - 4:
            runs, cur = [], []
            for x in row:
                if cur and x != cur[-1] + 1:
                    runs.append(cur); cur = []
                cur.append(x)
            if cur:
                runs.append(cur)
            for run in runs:
                mid = (run[0] + run[-1]) // 2
                for x in (mid - 1, mid, mid + 1):
                    if x in run:
                        px[(x, y)] = BOOT[2]
    return {(x + g.x0, y + g.y0): c for (x, y), c in px.items()}


def hat_pixels(kind, cx, top, right=False, step=0):
    """黃色安全帽：圓頂 top-3 … top+6（比頭大一圈、連頭髮一起蓋住），頂上縱向稜線（正面／背面＝中間 3 欄亮、兩旁各一道暗溝；側面＝沿著帽頂一道亮線＋下方暗溝）；
    帽沿：正面＝橫一條（比帽身寬 1 格、下緣一排陰影）、側面＝往前伸 5 格、背面＝一圈短沿（帽後略翹）。"""
    hc = cx + (1.5 if kind == 'left' else 0.0)
    prof = (3.0, 5.5, 7.5, 9.0, 10.2, 11.0, 11.7, 12.2, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5)
    y0 = top - 7
    out, sil = {}, set()
    for i, w in enumerate(prof):
        y = y0 + i
        lo, hi = hc - w, hc + w
        if kind == 'left' and y < top + 2:
            hi += .5
        for x in range(round(lo), round(hi) + 1):
            sil.add((x, y))
            out[(x, y)] = HAT[4]
    ctr = round(hc)
    if kind in ('front', 'back'):
        for (x, y) in sil:                                    # 稜線：中間 3 欄亮、兩旁各一道暗溝，從帽頂到帽沿
            u = x - ctr
            if abs(u) <= 1 and y < top + 5:
                out[(x, y)] = HAT[5] if u == 0 else HAT[4]
            elif abs(u) == 2 and y < top + 5:
                out[(x, y)] = HAT[2]
        for (x, y) in sil:                                    # 左上亮面（受光）、右下暗面
            u = x - ctr
            if y < top - 3 + 3 and u < -3:
                out[(x, y)] = HAT[5]
            elif u > 8 and y > top + 1:
                out[(x, y)] = HAT[3]
    else:
        for (x, y) in sil:
            u = x - ctr
            if y == top - 5 + (0 if abs(u) < 5 else 1):
                out[(x, y)] = HAT[5]                          # 帽頂亮線
            elif y == top - 3 and abs(u) <= 8:
                out[(x, y)] = HAT[2]                          # 稜線旁暗溝
            elif u > 7 and y > top:
                out[(x, y)] = HAT[3]
    for (x, y) in list(sil):                                  # 外框
        if any((x + dx, y + dy) not in sil for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
            out[(x, y)] = HAT[1]
    by = top + 6                                              # 帽沿（最下面一排帽身那排）
    if kind == 'front':
        for x in range(round(hc - 13), round(hc + 13) + 1):
            edge = abs(x - ctr) >= 13
            out[(x, by)] = HAT[1] if edge else HAT[4]
            out[(x, by + 1)] = HAT[1] if edge else HAT[2]
    elif kind == 'left':
        for dy in (0, 1):
            for x in range(round(hc - 13 - 5), round(hc - 7)):
                out[(x, by + dy)] = HAT[4] if dy == 0 else HAT[2]
        out[(round(hc - 13 - 5), by)] = HAT[1]; out[(round(hc - 13 - 5), by + 1)] = HAT[1]
        for x in range(round(hc - 13 - 4), round(hc - 7)):
            out[(x, by + 1)] = HAT[1] if x == round(hc - 13 - 4) else HAT[2]
    else:
        for x in range(round(hc - 12), round(hc + 12) + 1):
            out[(x, by)] = HAT[1] if abs(x - ctr) >= 12 else HAT[3]
            out[(x, by + 1)] = HAT[1] if abs(x - ctr) >= 11 else HAT[2]
    return out


def work_sheets():
    out = {n: Img(gs.SHEET_W, gs.SHEET_H) for n in ['top', 'bottom', 'shoes', 'hat']}
    for d, row in gs.WALK_ROW.items():
        kind = ROW['left' if d == 'right' else d]
        for step, cols in WALK_COLS.items():
            cells = {}
            x0, y0, rows = DATA[(kind, step)]['top']
            tp, bp = work_top(kind, x0, y0, rows, DATA[(kind, step)]['bottom'], right=(d == 'right'), step=step)
            cells['top'] = {(x + 16, y): c for (x, y), c in tp.items() if c is not None}
            cells['bottom'] = {(x + 16, y): c for (x, y), c in bp.items() if c is not None}
            x0, y0, rows = DATA[(kind, step)]['shoes']
            cells['shoes'] = {(x + 16, y): c for (x, y), c in work_shoes(kind, x0, y0, rows).items() if c is not None}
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
