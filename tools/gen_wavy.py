"""波浪長髮＋蝴蝶結髮型（髮型款式 h2_wavy）的像素資料（2026-11-28，使用者給的角色設定圖；同日再依指正重畫：上面是綁到後面的平順頭髮、蝴蝶結綁在那裡，
蝴蝶結以下才是波浪捲；有側分瀏海；分成兩層）。

三層（客戶端的疊法是 hairbk → body → bottom → shoes → top → hairbg → face → hair → hat）：
  hairbk（身體後面）：頭與脖子後面的頭髮——正面時是頭後面往下的一片（只有身體蓋不住的地方看得到）、側面時是整片後面的長髮（垂在背後，被身體擋住一部分）；
  hair（臉上面）：頭頂圓頂、中間的瀏海、蝴蝶結（只有側面與背面看得到）、側面耳前垂在臉旁的那一束；
  hairbg（臉下面）：後面的頭髮（兩側往下垂的長髮、後腦到腰的整片）——上半平順、蝴蝶結以下（第 21 排起）才是一波一波的捲髮。
全部用程式畫（先畫輪廓，再依規則上明暗，最後疊蝴蝶結與花）；蝴蝶結與花的顏色不在髮色表裡，換髮色時不會跟著變。
wavy_hair_sheets(sheets) 回 {'hair': Img, 'hairbg': Img, 'hairbk': Img}（832×1856，走路列；右＝左的鏡像）。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs

KEY = {'n': 'hn', 'd': 'hd', 'm': 'hm', 'l': 'hl', 'h': 'hh'}
EXTRA = {'q': (66, 22, 40), 'r': (112, 40, 62), 'R': (156, 66, 90), 'w': (252, 242, 226), 'z': (222, 204, 180), 'y': (214, 168, 92)}
WAVE_Y = 21          # 這一排起（圖的第幾排）是波浪捲髮，以上是平順的


def _lobe(y, phase, amp, period=6.0):
    """原圖的捲髮外緣：一個一個往外凸的小圓瓣（扇形、瓣與瓣之間是小凹口）——|sin| 形，週期 period 排、凸出 amp 格。"""
    return int(round(amp * abs(math.sin((y + phase) * math.pi / period))))


def _w(y, wmax=15.0):
    """下半部（WAVE_Y 起）的外緣半寬：從耳旁往下慢慢鼓出（第 28 排左右最寬）、髮尾往內收。"""
    t = (y - WAVE_Y) / float(37 - WAVE_Y)
    return wmax - 1.0 + 1.6 * math.sin(min(1.0, max(0.0, t)) * math.pi * 0.85) - (1.5 * t * t)


def _wave(r, phase, amp):
    return int(round(amp * math.sin(r * 0.42 + phase)))                      # 波長約 15 排（原本 7 排太碎）


def _shade(sil, face, hl_zone, other=(), origin=None):
    """sil＝這一層的頭髮輪廓 {(x, y)}；face＝臉的開口（邊緣畫 d 不畫 n）；other＝另一層的輪廓（邊緣不算外緣，兩層接起來不要有輪廓線）。→ {(x, y): 字母}。"""
    other = set(other)
    out = {}
    for (x, y) in sil:
        edge = any((x + dx, y + dy) not in sil and (x + dx, y + dy) not in other for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
        if y < WAVE_Y:
            if origin is not None:                                                    # 平順的上半：髮絲從蝴蝶結放射出去（依離蝴蝶結的角度分條，越遠條越寬）
                ang = math.atan2(y - origin[1], x - origin[0])
                dist = math.hypot(x - origin[0], y - origin[1])
                idx = int(round(ang / (2 * math.pi) * (22 + dist * 0.5)))
                c = 'd' if idx % 3 == 0 else ('l' if idx % 3 == 1 and (x + y) % 3 == 0 else 'm')
            else:
                c = 'd' if (x + int(round(0.6 * math.sin(y * 0.3)))) % 5 == 0 else 'm'
            if origin is None and (x * 3 + y) % 11 == 0:
                c = 'l'
        else:
            ph = x + int(round(0.8 * math.sin(y * 0.52)))                                 # 下半：髮絲大致是直的、順著外緣的圓瓣微微彎
            c = 'd' if ph % 5 == 0 else ('l' if ph % 5 == 2 and y % 4 == 0 else 'm')
        if hl_zone(x, y):
            c = 'h' if (x + y) % 3 == 0 else 'l'
        if edge:
            near_face = any((x + dx, y + dy) in face for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            c = 'd' if near_face else 'n'
        out[(x, y)] = c
    return out


def _grid(cells, w, h):
    return [''.join(cells.get((x, y), '.') for x in range(w)) for y in range(h)]


def _flower(cells, cx, cy):
    for (dx, dy) in ((-1, -2), (0, -2), (1, -2), (-2, -1), (-1, -1), (0, -1), (1, -1), (2, -1), (-2, 0), (-1, 0), (1, 0), (2, 0),
                     (-2, 1), (-1, 1), (0, 1), (1, 1), (2, 1), (-1, 2), (0, 2), (1, 2)):
        cells[(cx + dx, cy + dy)] = 'w' if (dx + dy) % 3 else 'z'
    cells[(cx, cy)] = 'y'


def _bow(cells, cx, cy, big=False):
    rx, ry = (4.2, 3.4) if big else (2.8, 2.4)
    for sgn in (-1, 1):
        ox = cx - 0.5 + sgn * (rx + 0.6)
        for y in range(int(cy - ry - 1), int(cy + ry + 2)):
            for x in range(int(ox - rx - 1), int(ox + rx + 2)):
                if ((x - ox) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0:
                    inner = ((x - ox) / (rx - 1.1)) ** 2 + ((y - cy) / max(0.8, ry - 1.1)) ** 2 <= 1.0
                    cells[(x, y)] = ('R' if (y < cy and x * sgn > ox * sgn - 1) else 'r') if inner else 'q'
    for dy in range(-1, 2):
        cells[(cx - 1, cy + dy)] = 'q' if dy else 'r'; cells[(cx, cy + dy)] = 'q' if dy else 'R'
    tl = 6 if big else 4
    for i in range(1, tl):
        for sgn in (-1, 1):
            x = cx - (1 if sgn < 0 else 0) + sgn * (i // 2)
            cells[(x, cy + 1 + i)] = 'r'
            cells[(x + sgn, cy + 1 + i)] = 'q'


def _split(sil_front, sil_bg):
    """兩層重疊的格子只留在 hair（臉上面）那層。"""
    return sil_front, set(p for p in sil_bg if p not in sil_front)


# 正面前髮（hair 層）與側面整個頭髮（hair 層，含蝴蝶結）：使用者手畫的圖（2026-11-29）
FRONT_HAIR = [
    "........nnnnnnnnnn........",
    ".....nnndlmmmdmmldnnn.....",
    "...nnmlmldlmldmmmmdddnn...",
    "..nlmlmldlmlmddmmlmmdddn..",
    ".nlmlmldlmlmmddmmmmlmdddn.",
    "nlmlmllldlmmldddmmlmmldddn",
    "nmmmmlmddmmlmmddmmmmlmmldn",
    "nmmmmmmmmmmmmmmmmmmmmmmmmn",
    "nmmmhhmmmmmmmmmmmmmmhhmmmn",
    "nmmmhhmhhmmhhhhmmhhmhhmmmn",
    "nmmmdmmhhmmhhhhmmhhmmdmmmn",
    "....mmmmm.mmmmmm.mmmmm....",
    "....dmmm..mmlmmm..mmld....",
    "....dmml..mlmmml..mlmd....",
    "....dm....lmmmlm....md....",
    "....dl......ml......md....",
    "............lm............",
]
FRONT_KEY = {c: c for c in 'nmdlh'}   # 使用者手畫的圖（2026-11-30）已經是字母地圖（n 外框、d 深、m 基本、l 淺、h 高光）
FRONT_SIDE = [
    "....nddd..................dddn....",
    ".....nmmmmmmmmmmmmmmmmmmmmmmn.....",
    ".....nmmmmmmmmmmmmmmmmmmmmmmn.....",
    ".....nmmmmmmmmmmmmmmmmmmmmmmn.....",
    ".....nmmmmmmmmmmmmmmmmmmmmmmn.....",
    "....nmmdmmmmmmmmmmmmmmmmmmdmmn....",
    "....nmmdmmmmmmmmmmmmmmmmmmdmmn....",
    "....nmmmmmmmmmmmmmmmmmmmmmmmmn....",
    "....nmmdmmmmmmmmmmmmmmmmmmdmmn....",
    "....nmmdmmmmmmmmmmmmmmmmmmdmmn....",
    "...nmmdmmmmmmmmmmmmmmmmmmmmdmmn...",
    "...nmmdmmmmmmmmmmmmmmmmmmmmdmmn...",
    "...nmmdmmmmmmmmmmmmmmmmmmmmdmmn...",
    "..nmmdmmmmmmmmmmmmmmmmmmmmmmdmmn..",
    "..nmmdmmmmmmmmmmmmmmmmmmmmmmdmmn..",
    ".nmmdmmmmmmmmmmmmmmmmmmmmmmmmdmmn.",
    ".nmmdmmmmmmmmmmmmmmmmmmmmmmmmdmmn.",
    "nlmmdmlmmmmmmmmmmmmmmmmmmmmlmdmmln",
    "nmmmdmmmmmmmmmmmmmmmmmmmmmmmmdmmmn",
    "nnmmdnmmmmmmmmmmmmmmmmmmmmmmndmmnn",
    "n.ndn.nmn................nmn.ndn.n",
    "..nn..nn..................nn..nn..",
    "..n...n....................n...n..",
]
FRONT_SIDE_OY = 11                                                # 正面兩側垂下的長髮（hairbg 層，使用者手畫）：使用者的合成圖是第 11 排起接在前髮下面
SIDE_HAIR = [
    "...........AAAAAA..............",
    "........AAABBCCBBAAA...........",
    "......AABBBBBBCCCBBBAA.........",
    ".....ACDBBBBBBBBCCCBBBA........",
    "....ACDCBBBBBBBBBBCCCBBA.......",
    "...ABBBBCCBBBBBBBBBBCCCBA......",
    "..ABBBBBBBCCCBBBBBBBBBCCCA.....",
    ".ABCCBBBBBBBBCCCCBBBBBBDCA.....",
    ".ABBBCBBBBBBBBBBCCCCBBDBBDA....",
    "ABBBBCCBBBBBBBBBBBDCCCCCDBAEEE.",
    "ABBBBBCBBBBBBBBBBBBBBBCCCCEFFEE",
    "ABBCBBCBBBBBBBBBBBBBBBBBBBEGGGE",
    "ABB.CBBCBHBBBBBBBBBBBBBBBBEGGEE",
    "AB..CBBBCCBBBBBBBBBBBBBCCCEEEE.",
    ".B...CBBBBCCCBBBBBBBBCCC..GE...",
    ".B....CBBBBBBCCCCCCCCCBB..GE...",
    "......CBBBBBBBBBBBBBBBBB..GE...",
    ".......CBBBBBBBBBBBBBBBB..GE...",
    "........CBBBBBBBBBBBBBBB.......",
    "........CBBBBBBBBBBBBBBB.......",
    "........CBBB....CBBBBBBB.......",
    "........CBBC....CBBBBBBB.......",
    "........ABBC....CBBBBB.........",
    "........ABC.....CBBBB..........",
    "........ABC.....CDBB...........",
    "........AAA.....CBB............",
    "........A......................",
    "........A......................",
]
SIDE_KEY = {'A': 'n', 'B': 'm', 'C': 'd', 'D': 'l', 'E': 'q', 'F': 'R', 'G': 'r', 'H': 'l'}


def _img_cells(lines, key, ox=0, oy=0):
    return {(x + ox, y + oy): key[ch] for y, line in enumerate(lines) for x, ch in enumerate(line) if ch != '.'}


def _gloss(grid, rects, flat):
    """頭頂的反光（2026-11-30，使用者定：跟其他髮型一樣是「五個方塊排成有弧度的一排」，位置與大小照中長髮量的）。
    flat＝(y0, y1, x0, x1)：先把這個範圍內的 d／l 髮絲清成 m（光塊周圍要乾淨才跳得出來）；rects＝[(x, y, w, h)]：只蓋在 m／l／d 上（不蓋外框、蝴蝶結），畫成 h（髮色表的高光色，換髮色會跟著變）。"""
    g = [list(r) for r in grid]
    y0, y1, x0, x1 = flat
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            if g[y][x] in 'ld':
                g[y][x] = 'm'
    for (x, y, w, h) in rects:
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                if g[yy][xx] in 'mld':
                    g[yy][xx] = 'h'
    return [''.join(r) for r in g]


GLOSS_SIDE = [(5, 8, 2, 2), (9, 9, 2, 2), (13, 9, 2, 2), (17, 9, 2, 2), (21, 8, 2, 2)]


def _dome_like_back(cf, W=34):
    """正面的頭頂（第 0～10 排）輪廓改成跟背面一樣的曲線（2026-11-30 使用者說正面上方特別扁：原圖第 1 排起就比背面寬、第 5 排起 26 格直直往下，像方盒；背面是一路加寬到第 9 排的 30 格）。
    內部紋路沿用原本的（多出來的格子用同排最近的非外框格補），外框重畫在新輪廓的上、左、右緣；第 11 排起（瀏海、髮絲）不動。"""
    off = (W - len(BACK_TOP[0])) // 2
    new = {k: v for k, v in cf.items() if k[1] >= 11}
    for y in range(11):
        xs = [x + off for x, ch in enumerate(BACK_TOP[y]) if ch != '.']
        old = {x: c for (x, yy), c in cf.items() if yy == y and c != 'n'}
        for x in range(min(xs), max(xs) + 1):
            if x in old:
                new[(x, y)] = old[x]
            else:
                near = min(old, key=lambda k: abs(k - x)) if old else None
                new[(x, y)] = old[near] if near is not None else 'm'
    for (x, y) in list(new):
        if y < 11 and any((x + dx, y + dy) not in new for dx, dy in ((-1, 0), (1, 0), (0, -1))):
            new[(x, y)] = 'n'
    return new


FRONT_EDGE = [   # 正面頭頂兩側往下延伸、跟兩側長髮接成一條連續的外緣（使用者在預覽圖上手改，2026-11-30）：第 7～15 排、x＝0～9 的左半邊（'.'＝不動），右半邊左右鏡射；畫在前髮層
    "...nmmmmmm",   # 7
    "...nmmmmhh",   # 8
    "..nmdmmmhh",   # 9
    "..nmmddmmm",   # 10
    "..nmmmddmm",   # 11
    "..nmmmmmmm",   # 12
    "..nmmmmmdd",   # 13
    "...ndddmdm",   # 14
    "...nmmmmdl",   # 15
]
FRONT_EDGE_Y0 = 7
FRONT_EDGE_FIX = {(30, 9): 'd', (27, 10): 'm', (29, 10): 'd', (27, 14): 'm', (28, 14): 'm', (29, 14): 'm', (24, 15): 'm'}   # 右半邊跟左半邊鏡射不一樣的格子（使用者手畫的，不完全對稱）


def _edge(hair, W=34):
    g = [list(r) for r in hair]
    for i, line in enumerate(FRONT_EDGE):
        y = FRONT_EDGE_Y0 + i
        for x, ch in enumerate(line):
            if ch != '.':
                g[y][x] = ch
                g[y][W - 1 - x] = ch
    for (x, y), ch in FRONT_EDGE_FIX.items():
        g[y][x] = ch
    return [''.join(r) for r in g]


def front_maps():
    W, H = 34, 40
    cx = 16.5
    fr, bg, face = set(), set(), set()
    for y in range(0, 11):                                        # 頭頂圓頂（髮際線在第 8 排：兩側的額頭／太陽穴露出來，頭髮往後綁）；頂端窄的橢圓，才圓
        hw = 15.3 * math.sqrt(max(0.0, 1 - ((10.2 - y) / 10.7) ** 2))
        for x in range(W):
            if abs(x - cx) <= hw and (y <= 8 or x < 8 or x > 25):
                fr.add((x, y))
    for x in range(8, 26):                                        # 髮際線：兩側太陽穴多一格
        if x < 10 or x > 23:
            fr.add((x, 9))
    bangs = set()
    for y in range(8, 20):                                        # 瀏海：左右各一片往外（太陽穴方向）斜垂＋中間一搓；中間與兩側之間留縫露出額頭
        for x in range(8, 26):
            if x <= 12:
                lower = 11 + (13 - x) * 1.1 - (1 if x % 2 == 0 else 0)            # 左片：越外面垂得越低
            elif x >= 21:
                lower = 11 + (x - 20) * 1.1 - (1 if x % 2 == 1 else 0)            # 右片
            elif 14 <= x <= 19:
                lower = 16.5 - abs(x - 16.5) * 0.9 - (1 if x % 3 == 0 else 0)    # 中間一搓
            else:
                continue
            if y <= lower:
                bangs.add((x, y))
    fr |= bangs
    for y in range(8, 24):                                        # 臉的開口
        for x in range(8, 26):
            if (x, y) not in fr:
                face.add((x, y))
    for y in range(9, 38):                                        # 兩側長髮（臉旁往下垂，上半平順、WAVE_Y 起捲）
        if y < WAVE_Y:
            lo = 2 + (2 if y < 14 else 0); hi = 31 - (2 if y < 14 else 0)
        else:
            lo = int(round(16.5 - _w(y) - _lobe(y, 0.0, 2.0))); hi = int(round(16.5 + _w(y) + _lobe(y, 3.0, 2.0)))
        lo_in, hi_in = 8, 25
        if y >= 26:
            lo_in, hi_in = 7 + (y - 26) // 3, 26 - (y - 26) // 3
        end = 37
        for x in range(lo, lo_in):
            if y <= end - ((x * 5) % 3):
                bg.add((x, y))
        for x in range(hi_in + 1, hi + 1):
            if y <= end - ((x * 7) % 3):
                bg.add((x, y))
    cf = _img_cells(FRONT_HAIR, FRONT_KEY, (W - len(FRONT_HAIR[0])) // 2, 0)
    cf = _dome_like_back(cf, W)
    fr = set(cf)
    face = set((x, y) for y in range(8, 24) for x in range(8, 26) if (x, y) not in fr)
    side_cells = _img_cells(FRONT_SIDE, FRONT_KEY, 0, FRONT_SIDE_OY)
    bg = set(side_cells)
    fr, bg = _split(fr, bg)
    bk = set()                                                    # 頭與脖子後面的頭髮（在身體後面，只有身體蓋不住的地方看得到）
    for y in range(8, 37):
        lo = int(round(16.5 - (13.0 if y < WAVE_Y else _w(y, 13.5)))); hi = int(round(16.5 + (13.0 if y < WAVE_Y else _w(y, 13.5))))
        for x in range(lo, hi + 1):
            if y <= 36 - ((x * 3) % 3) and (x, y) not in fr and (x, y) not in bg:
                bk.add((x, y))
    cb = {c: side_cells[c] for c in bg}
    ck = _shade(bk, face, lambda x, y: False, fr | bg, origin=(16.5, -4))
    return _edge(_grid(cf, W, H), W), _grid({}, W, H), _grid(cb, W, H)                 # 正面看不到蝴蝶結（綁在後腦）；正面只有兩層（2026-11-30 使用者定）：hair＝頭前、hairbk＝頭後（身體後面的整片後髮，使用者手畫），hairbg 不用


def side_maps():
    """臉朝左：x＝0 是頭前緣。"""
    W, H = 32, 40
    fr, bg, face = set(), set(), set()
    for y in range(0, 12):                                        # 頭頂圓頂（頂端窄的橢圓）
        hw = 14.2 * math.sqrt(max(0.0, 1 - ((11.2 - y) / 11.8) ** 2))
        for x in range(W):
            if 12.5 - hw + 2 <= x <= 12.5 + hw:
                fr.add((x, y))
    sbangs = set()
    for y in range(5, 15):                                        # 瀏海：前面（左）短短垂下，髮尖參差
        for x in range(0, 7):
            lower = 12.0 - x * 0.4 + (1 if x % 2 == 0 else 0)
            if y <= lower:
                fr.add((x, y)); sbangs.add((x, y))
    for y in range(8, 22):
        for x in range(0, 8):
            if (x, y) not in fr:
                face.add((x, y))
    for y in range(12, 28):                                       # 耳前的一束側髮（垂在臉旁，往下尖）
        for x in range(8, 11):
            if x - 8 <= (27 - y) // 4:
                fr.add((x, y))
    for y in range(9, 26):                                        # 後腦：頭的後半（耳以後）整片被頭髮蓋住，不露頭皮（原圖側面是整頭包住、只留臉）
        for x in range(8, 24 if y < 22 else 23 - (y - 21)):
            fr.add((x, y))
    for y in range(9, 38):                                        # 後面的長髮（耳後垂到腰）
        lo = 11 + (3 if y > 20 else 0)
        hi = 25 + (0 if y < WAVE_Y else _lobe(y, 1.0, 1.5, 7.0) - (y - 28 if y > 28 else 0) // 2)
        for x in range(max(0, lo), hi + 1):
            if y <= 37 - ((x * 5) % 3):
                bg.add((x, y))
    cf = _img_cells(SIDE_HAIR, SIDE_KEY)
    for _ in range(1):                                            # 使用者選的右圖：深色髮絲／橫線往下、往右各加粗 1 格，斜接處補格連起來；第 16 排起（垂下的部分）改畫直髮絲
        thick = dict(cf)
        for (x, y), k in cf.items():
            if k == 'd' and y < 16:
                for dx, dy in ((0, 1), (1, 0)):
                    if cf.get((x + dx, y + dy)) in ('m', 'l'):
                        thick[(x + dx, y + dy)] = 'd'
        cf = thick
        for _r in range(2):
            nxt = dict(cf)
            for (x, y), k in cf.items():
                if k == 'd' and y < 16:
                    for dx in (-1, 1):
                        if cf.get((x + dx, y + 1)) == 'd' and cf.get((x + dx, y)) != 'd' and cf.get((x, y + 1)) != 'd' and cf.get((x + dx, y)) in ('m', 'l'):
                            nxt[(x + dx, y)] = 'd'
            cf = nxt
        for (x, y), k in list(cf.items()):
            if y >= 16 and k in ('m', 'd', 'l'):
                cf[(x, y)] = 'd' if x % 4 == 0 else ('l' if x % 4 == 2 and y % 3 == 0 else 'm')
    fr = set(cf)
    fr, bg = _split(fr, bg)
    ck = _shade(bg, face, lambda x, y: False, fr, origin=(3, -8))     # 側面：後面的長髮整片在身體後面（hairbk）
    return _gloss(_grid(cf, W, H), GLOSS_SIDE, (7, 11, 3, 25)), _grid({}, W, H), _grid(ck, W, H)


# 背面：使用者手畫的兩張圖（2026-11-28）——BACK_TOP＝頭頂圓頂＋蝴蝶結（hair 層）、BACK_LONG＝後面的長髮（hairbg 層）
BACK_TOP = [
    "..........nnnnnnnnnn..........",
    "........nnddlmmmddlmnn........",
    "......nnmmdmmmmmdmmmmmnn......",
    ".....nmmmmmdmmmmdmmmmmmmn.....",
    "...nnmmmmmmmmmmmmmmmmmmmmnn...",
    "...nmmhhmmmmmmmmmmmmmmhhmmn...",
    "..nmmmhhmhhmmmmmmmmhhmhhmmmn..",
    ".nmmmdddqqqqdmhdmmqqqqmmmmmmn.",
    ".nlmmmdqqRRrqqmdqqrRRqqmmmmmn.",
    "ndddmmqRRRRrrqqqqrrRRRRqddmmdn",
    "nmmdddqrrrrrrqrRqrrrrrrqddddmn",
    "nmmmddqrrrrrrqqqqrrrrrrqdmmmmn",
    "nmmmlmmqqrrrqqrrqqrrrqqmmlmmln",
    "nmmlmmmmqqqqqrmdrqqqqqmmlmmlmn",
    "............qr..rq............",
    "...........qr....rq...........",
    "...........qr....rq...........",
]
BACK_TOP_KEY = {c: c for c in 'nmdlhqRr'}
BACK_LONG = [
    "....nmmdmmmmdmmmmmmmmdmmmmdmmn....",
    "....nmmdmmmmdmmmmmmmmdmmmmdmmn....",
    "...nmmdmmmmdmmmmmmmmmmdmmmmdmmn...",
    "...nmmdmmmmdmmmmmmmmmmdmmmmdmmn...",
    "...nmmdmlmmdmlmmmmmmlmdmmlmdmmn...",
    "...nmmdmmmmdmmmmmmmmmmdmmmmdmmn...",
    "....nmmdmmmmdmmmmmmmmdmmmmdmmn....",
    "....nmmdmmmmdmmmmmmmmdmmmmdmmn....",
    "....nmmdmmmmdmmmmmmmmdmmmmdmmn....",
    "....nmmdmmmmdmmmmmmmmdmmmmdmmn....",
    "....nmmdmmmmdmmmmmmmmdmmmmdmmn....",
    "...nmmdmmmmdmmmmmmmmmmdmmmmdmmn...",
    "...nmmdmmmmdmmmmmmmmmmdmmmmdmmn...",
    "...nmmdmmmmdmmmmmmmmmmdmmmmdmmn...",
    "..nmmdmmmmdmmmdmmmmdmmmdmmmmdmmn..",
    "..nmmdmmmmdmmmdmmmmdmmmdmmmmdmmn..",
    ".nmmdmmmmdmmmdmmmmmmdmmmdmmmmdmmn.",
    ".nmmdmmmmdmmmdmmmmmmdmmmdmmmmdmmn.",
    "nlmmdmlmmdmlmmmmmmmmmmlmdmmlmdmmln",
    "nmmmdmmmmdmmmmmmmmmmmmmmdmmmmdmmmn",
    "nnmmdnmmmnmmmnmmmmmmnmmmnmmmndmmnn",
    "n.ndn.nmn.nmn.nmmmmn.nmn.nmn.ndn.n",
    "..nn..nn..nn..nm..mn..nn..nn..nn..",
    "..n...n...n...n....n...n...n...n..",
]
BACK_LONG_KEY = {c: c for c in 'nmdlh'}


def back_maps():
    W, H = 34, 40
    top, lng = {}, {}
    for y, line in enumerate(BACK_TOP):
        for x, ch in enumerate(line):
            if ch != '.':
                top[(x + (34 - len(BACK_TOP[0])) // 2, y)] = BACK_TOP_KEY[ch]
    for y, line in enumerate(BACK_LONG):
        for x, ch in enumerate(line):
            if ch != '.':
                lng[(x, y + 11)] = BACK_LONG_KEY[ch]
    for x in range(10, 25):                                       # 臉層（背面第 24 排有幾格下巴）會蓋住 hairbg 的頭髮、露出一條深色橫線：這排在 hair 層補同樣的頭髮蓋掉
        if (x, 24) in lng and (x, 24) not in top:
            top[(x, 24)] = lng[(x, 24)]
    return _grid(top, W, H), _grid(lng, W, H), _grid({}, W, H)


# ---- 2026-12-02 使用者要求「整體太寬、照這些 1:1 重新畫」，並給了六張手畫的 1:1 圖（正面／背面／側面各一組：上面的前髮與下面的長髮）：
# 公主頭的三個方向改用這六張圖（取代上面舊的 FRONT_HAIR／FRONT_SIDE／BACK_TOP／BACK_LONG／SIDE_HAIR 等資料；舊資料留著沒刪，只是不再使用）。
# 字母：n 外框、d 深、m 基本、l 淺、h 高光；q／r／R 是蝴蝶結的暗紅色階（不在髮色表裡，換髮色不會變）。圖的尺寸比舊版窄（上面 26 格、下面 30 格）。
BACK_TOP_NEW = [   # 使用者手畫的 1:1 圖（26×17）
    '........nnnnnnnnnn........',
    '.......nddlmmmddlmn.......',
    '......nndmmmmmdmmmnn......',
    '.....nmmmdmmmmdmmmmmn.....',
    '...nnmmmmmmmmmmmmmmmmnn...',
    '...nmhmmmmmmmmmmmmmmhmn...',
    '..nmhhmhhmmmmmmmmhhmhhmn..',
    '.nmdddqqqqdmhdmmqqqqmmmmn.',
    '.nlmdqqRRrqqmdqqrRRqqmmmn.',
    'ndmmqRRRRrrqqqqrrRRRRqdddn',
    'nmddqrrrrrrqrRqrrrrrrqddmn',
    'nmddqrrrrrrqqqqrrrrrrqdmmn',
    'nmlmmqqrrrqqrrqqrrrqqmmlln',
    'nmmmmmqqqqqrmdrqqqqqmmlmmn',
    '..........qr..rq..........',
    '.........qr....rq.........',
    '.........qr....rq.........',
]

BACK_LONG_NEW = [   # 使用者手畫的 1:1 圖（30×24）
    '....nmmmmmdmmmmmmmmdmmmmmn....',
    '....nmmmmmdmmmmmmmmdmmmmmn....',
    '...nmmmmmdmmmmmmmmmmdmmmmmn...',
    '...nmmmmmdmmmmmmmmmmdmmmmmn...',
    '...nmmlmmdmlmmmmmmlmdmmlmmn...',
    '...nmmmmmdmmmmmmmmmmdmmmmmn...',
    '....nmmmmmdmmmmmmmmdmmmmmn....',
    '....nmmmmmdmmmmmmmmdmmmmmn....',
    '....nmmmmmdmmmmmmmmdmmmmmn....',
    '....nmmmmmdmmmmmmmmdmmmmmn....',
    '....nmmmmmdmmmmmmmmdmmmmmn....',
    '...nmmmmmdmmmmmmmmmmdmmmmmn...',
    '...nmmmmmdmmmmmmmmmmdmmmmmn...',
    '...nmmmmmdmmmmmmmmmmdmmmmmn...',
    '..nmmmmmdmmmdmmmmdmmmdmmmmmn..',
    '..nmmmmmdmmmdmmmmdmmmdmmmmmn..',
    '.nmmmmmdmmmdmmmmmmdmmmdmmmmmn.',
    '.nmmmmmdmmmdmmmmmmdmmmdmmmmmn.',
    'nldmlmmdmlmmmmmmmmmmlmdmmlmdln',
    'nmdmmmmdmmmmmmmmmmmmmmdmmmmdmn',
    'nndnmmmnmmmnmmmmmmnmmmnmmmndnn',
    'n.n.nmn.nmn.nmmmmn.nmn.nmn.n.n',
    '..nnnn..nn..nm..mn..nn..nnnn..',
    '..n.n...n...n....n...n...n.n..',
]

FRONT_TOP_NEW = [   # 使用者手畫的 1:1 圖（26×17）
    '........nnnnnnnnnn........',
    '.......ndlmmmdmmldn.......',
    '......nnldlmldmmmmnn......',
    '.....nmldlmlmddmmlmdn.....',
    '...nnmldlmlmmddmmmmlmnn...',
    '...nmllldlmmldddmmlmmdn...',
    '..nmmlmddmmlmmddmmmmlmdn..',
    '.nmmmmmmmmmmmmmmmmmmmmmmn.',
    '.nmmhhmmmmmmmmmmmmmmhhmmn.',
    'nmmmhhmhhmmhhhhmmhhmhhmmdn',
    'nmdmmmmhhmmhhhhmmhhmmmmmmn',
    'nmddmmmmm.mmmmmm.mmmmmddmn',
    'nmmmmmmm..mmlmmm..mmmmmmmn',
    'nmmmddml..mlmmml..mlddmmmn',
    '.ndmdm....lmmmlm....mdmmn.',
    '.nmmdl......ml......mdmmn.',
    '............lm............',
]

FRONT_LONG_NEW = [   # 使用者手畫的 1:1 圖（30×23）
    '....nd..................dn....',
    '.....nm...mm......mm...mn.....',
    '.....nm...mm......mm...mn.....',
    '.....nm.mmmm......mmmm.mn.....',
    '.....nm.mmmmmm..mmmmmm.mn.....',
    '....nmmmmmmmmm..mmmmmmmmmn....',
    '....nmmmmmmmmmmmmmmmmmmmmn....',
    '....nmmmmmmmmmmmmmmmmmmmmn....',
    '....nmmmmmmmmmmmmmmmmmmmmn....',
    '....nmmmmmmmmmmmmmmmmmmmmn....',
    '...nmmmmmmmmmmmmmmmmmmmmmmn...',
    '...nmmmmmmmmmmmmmmmmmmmmmmn...',
    '...nmmmmmmmmmmmmmmmmmmmmmmn...',
    '..nmmmmmmmmmmmmmmmmmmmmmmmmn..',
    '..nmmmmmmmmmmmmmmmmmmmmmmmmn..',
    '.nmmmmmmmmmmmmmmmmmmmmmmmmmmn.',
    '.nmmmmmmmmmmmmmmmmmmmmmmmmmmn.',
    'nldmlmmmmmmmmmmmmmmmmmmmmlmdln',
    'nmdmmmmmmmmmmmmmmmmmmmmmmmmdmn',
    'nndnmmmmmmmmmmmmmmmmmmmmmmndnn',
    'n.n.nmn................nmn.n.n',
    '..nnnn..................nnnn..',
    '..n.n....................n.n..',
]

SIDE_TOP_NEW = [   # 使用者手畫的 1:1 圖（27×28）
    '...........nnnnnn..........',
    '........nnnmmdddmnn........',
    '......nnmmmmmdddddnn.......',
    '.....nddmmmmmmdddddmnn.....',
    '....nddddmmmmmmmddmmmn.....',
    '...nmdmddddmmmmmmdddddnn...',
    '..nmmmmmddddddmmmmdddddn...',
    '.nmmmmmmmmmmmmmmmmmmmmmmn..',
    '.nmmmhhmmmmmmmmmmmmmmmmmn..',
    'nmmmmhhmmhhmmhhmmhhmmhmqqq.',
    'nmmmmmmmmhhmmhhmmhhmmmmRRqq',
    'nmmmmmmmmmmmmmmmmmmmmmmrrrq',
    'nmm.dddddlmmmmmmmmmmmmmrrqq',
    'nm..dddddddmmmmmmmmmmmqqqq.',
    '.m...dddddddddmmmmmmmmrq...',
    '.m....ddmmddddddddddmmrq...',
    '......mmdmmmdmmmdmmmmmrq...',
    '.......mdmmmdmmmdmmmmmrq...',
    '........dmlmdmlmdmlmlm.....',
    '........dmmmdmmmdmmmmm.....',
    '........dmmm....dmmdmm.....',
    '........dmlm....dmldlm.....',
    '........nmmm....dmmd.......',
    '........nmm.....dmmdm......',
    '........nml.....dmld.......',
    '........nnn.....dmm........',
    '........n..................',
    '........n..................',
]

SIDE_LONG_NEW = [   # 使用者手畫的 1:1 圖（13×21；2026-12-02 使用者再修了一版：比第一版短 3 排、窄 1 格）
    '.......mmmmm.',
    '.......mmmmm.',
    '.......mmmmn.',
    'nnmm...dmmmn.',
    '..nm...dmmmn.',
    '..nm...dmmmn.',
    '..nd...d.mmn.',
    '..nd...dmmln.',
    '..nd...dmmmn.',
    '..nmmmmdmmmn.',
    '..nmmmmdmmmn.',
    '..nmlmmdmlmn.',
    '..ndmmmmdmmn.',
    '..ndmmmmdmmmn',
    '..ndmmmmdmmmn',
    '..nmdmlmmdmn.',
    '..nmdmmmmdmn.',
    '..nmdmmmmdn..',
    '..ndnmmndmn..',
    '..nn.nn.nn...',
    '...n..n..n...',
]


def _blank(w):
    return ['.' * w]


def front_maps_new():
    """正面：前髮（hair 層，26 寬）＋下面接的長髮（hairbk 層，30 寬；從前髮第 11 排起，跟舊版的接法一樣）。回 (hair, hairbg, hairbk)。"""
    w = len(FRONT_LONG_NEW[0])
    return FRONT_TOP_NEW, _blank(1), ['.' * w] * 11 + FRONT_LONG_NEW


def back_maps_new():
    """背面：頭頂（hair 層，26 寬，含蝴蝶結）＋長髮（hairbg 層，30 寬；從頭頂第 11 排起）。"""
    w = len(BACK_LONG_NEW[0])
    return BACK_TOP_NEW, ['.' * w] * 11 + BACK_LONG_NEW, _blank(1)


def side_maps_new():
    """側面（臉朝左）：上面的頭髮（hair 層，27 寬×28 排）＋垂在背後的長髮（hairbk 層，13 寬×21 排；左緣離頭髮左緣 12 格、從頭髮第 17 排起：第二版比第一版少了最上面 3 排細髮絲，所以起點往下 3 排，主體位置不變）。"""
    pad = '.' * 12
    w = 12 + len(SIDE_LONG_NEW[0])
    return SIDE_TOP_NEW, _blank(1), ['.' * w] * 17 + [pad + l for l in SIDE_LONG_NEW]


def wavy_hair_sheets(sheets):
    """回傳 {'hair': Img, 'hairbg': Img, 'hairbk': Img}（對位同 gs.hair_style_sheet：圖的髮頂放在頭頂上方 5 排、正面／背面置中、側面左緣在頭前緣）。"""
    maps = {'down': front_maps_new(), 'up': back_maps_new(), 'left': side_maps_new()}
    body = sheets['body']
    outs = {'hair': Img(gs.SHEET_W, gs.SHEET_H), 'hairbg': Img(gs.SHEET_W, gs.SHEET_H), 'hairbk': Img(gs.SHEET_W, gs.SHEET_H)}
    for d, row in gs.WALK_ROW.items():
        src_d = 'left' if d == 'right' else d
        for li, name in enumerate(('hair', 'hairbg', 'hairbk')):
            mp = maps[src_d][li]
            for col in range(9):
                x0, y0 = col * gs.CELL, row * gs.CELL
                hx0, hy0 = (col * gs.CELL, gs.WALK_ROW['left'] * gs.CELL) if d == 'right' else (x0, y0)
                hm = gs.head_metrics(body, hx0, hy0)
                if hm is None:
                    continue
                htop, hcx, hfront, hback = hm
                top = htop - gs.HAIR_ABOVE - 1 + (1 if d == 'down' else 0)   # 正面的前髮與後髮整體往下一格（使用者 2026-11-30 定：先往下兩格、後來又往上一格）
                left = (hfront - 2) if src_d == 'left' else int(hcx - len(mp[0]) / 2 + .5)
                for y, line in enumerate(mp):
                    for x, ch in enumerate(line):
                        if ch == '.':
                            continue
                        px = left + x
                        if d == 'right':
                            px = 63 - px
                        yy = y0 + top + y
                        if not (0 <= yy < gs.SHEET_H and 0 <= px < gs.CELL):
                            continue
                        outs[name].px[yy][x0 + px] = gs.C[KEY[ch]] if ch in KEY else EXTRA[ch]
    _grow_dome(outs['hair'], sheets)
    return outs


DOME_ROWS = 12   # 頭頂（hair 層）從最上面算起這幾排被「拉高＋外擴到鮑伯寬度」：公主頭的頭頂比鮑伯矮 2 排、窄 1～3 格（2026-12-03 使用者要求依鮑伯頭型擴大）


def _grow_dome(hair, sheets):
    """把 hair 層每一格的頭頂拉成跟鮑伯（基本圖層 hair＋hairbg）一樣高：從該格最上面那排起 DOME_ROWS 排，列數對齊鮑伯的頂端（往上多 ~2 排，原本的排用重複排補），
    每排再外擴到鮑伯同一排的左右邊界（最外圈輪廓往外推、中間補內側顏色）；DOME_ROWS 排以下的髮絲、蝴蝶結不動。"""
    C = gs.CELL
    bob = [sheets[k] for k in ('hair', 'hairbg') if k in sheets]
    for row in range(gs.SHEET_H // C):
        for col in range(gs.SHEET_W // C):
            x0, y0 = col * C, row * C
            ys = [y for y in range(C) if any(hair.px[y0 + y][x0 + x] is not None for x in range(C))]
            if not ys:
                continue
            ytw = ys[0]
            def bext(y):
                xs = [x for b in bob for x in range(C) if b.px[y0 + y][x0 + x] is not None]
                return (min(xs), max(xs)) if xs else None
            by = [y for y in range(C) if bext(y)]
            if not by:
                continue
            ytb = by[0]
            if ytb >= ytw:
                continue
            ybot = ytb + DOME_ROWS - 1
            src = {y: [hair.px[y0 + y][x0 + x] for x in range(C)] for y in range(ytw, ybot + 1)}
            n_new, n_old = ybot - ytb + 1, ybot - ytw + 1
            new_rows = {}
            for i in range(n_new):
                y = ytb + i
                row_ = list(src[ytw + min(n_old - 1, int(round(i * (n_old - 1) / (n_new - 1))))])
                xs = [x for x in range(C) if row_[x] is not None]
                if xs:
                    L0, R0 = min(xs), max(xs)
                    be = bext(y)
                    if be:
                        dl, dr = max(0, L0 - be[0]), max(0, be[1] - R0)
                        out = [None] * C
                        for x in range(C):
                            if row_[x] is None:
                                continue
                            out[x - dl if x == L0 else (x + dr if x == R0 else x)] = row_[x]
                        for k in range(dl):
                            out[L0 - dl + 1 + k] = row_[min(L0 + 1, R0)]
                        for k in range(dr):
                            out[R0 + dr - 1 - k] = row_[max(R0 - 1, L0)]
                        row_ = out
                new_rows[y] = row_
            for y in range(ytb, ybot + 1):
                for x in range(C):
                    hair.px[y0 + y][x0 + x] = new_rows[y][x] if y in new_rows else None
