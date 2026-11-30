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
    "..........AAAAAAAAAA..........",
    ".......AAACDBBBCBBDCAAA.......",
    ".....AABDBDCDBDCBBBBCCCAA.....",
    "....ADBDBDCDBDBCCBBDBBCCCA....",
    "...ADBDBDCDBDBBCCBBBBDBCCCA...",
    "..ADBDBDDDCDBBDCCCBBDBBDCCCA..",
    ".ACBBBBDBCCBBDBBCCBBBBDBBDCCA.",
    "ACCBBBDBBCCBBBBDCCCBBBBBDBBCCA",
    "ACCBBBDBCCDBBBDBBBCCBBDBBBDBBA",
    "ACCBBBCCCDBBBDBBBDBCCCBBBDBBDA",
    "AABBCCBBDBBBDBBBDBBBDCCCBBBDBA",
    "......BDBBB.BBBDBB.DBBBD......",
    "......DBBB..BBDBBB..BBDB......",
    "......BBBD..BDBBBD..BDBB......",
    "......BB....DBBBDB....BB......",
    "......BD......BD......BD......",
    "..............DB..............",
]
FRONT_KEY = {'A': 'n', 'B': 'm', 'C': 'd', 'D': 'l'}
FRONT_SIDE = [
    "....ACCD..................CCCC....",
    "....ACCB..................BBCC....",
    "....ABBB..................BBBB....",
    "....ABBCB...............BBCBBA....",
    "....ABBCB...............BBCBBA....",
    "...ABBCB..................BCBBA...",
    "...ABBCB..................BCBBA...",
    "...ABBCB..................BCBBA...",
    "...ABBCB..................BCBBA...",
    "....ABBC..................CBBA....",
    "....ABBC..................CBBA....",
    "....ABBB..................BBBA....",
    "....ABBC..................CBBA....",
    "....ABBC..................CBBA....",
    "...ABBCB..................BCBBA...",
    "...ABBCB..................BCBBA...",
    "...ABBCB..................BCBBA...",
    "..ABBCBB..................BBCBBA..",
    "..ABBCBB..................BBCBBA..",
    ".ABBCBBB..................BBBCBBA.",
    ".ABBCBBB..................BBBCBBA.",
    "ADBBCBDBB................BBDBCBBDA",
    "ABBBCBBBB................BBBBCBBBA",
    "AABBCABBB................BBBACBBAA",
    "A.ACA.ABA................ABA.ACA.A",
    "..AA..AA..................AA..AA..",
    "..A...A....................A...A..",
]
FRONT_SIDE_OY = 7                                                 # 正面兩側垂下的長髮（hairbg 層，使用者手畫）：頂端藏在頭頂圓頂下面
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
    cf = _img_cells(FRONT_HAIR, FRONT_KEY, 2, 0)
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
    return _grid(cf, W, H), _grid(cb, W, H), _grid(ck, W, H)                 # 正面看不到蝴蝶結（綁在後腦）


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
    return _grid(cf, W, H), _grid({}, W, H), _grid(ck, W, H)


# 背面：使用者手畫的兩張圖（2026-11-28）——BACK_TOP＝頭頂圓頂＋蝴蝶結（hair 層）、BACK_LONG＝後面的長髮（hairbg 層）
BACK_TOP = [
    "..........AAAAAAAAAA..........",
    "........AACCDBBBCCDBAA........",
    "......AABBCCBBBCCCBBBBAA......",
    ".....ABDBBCCBDBCCBBBBBCCA.....",
    "...AACDBBBCCDBBCCBBBBCCCCAA...",
    "...ACCBBDBBCBBBCBDBBCCCDBBA...",
    "..ABCCCDBBBCCDBCDBBCCBDBBDBA..",
    ".ABBBCCCEEEECBBCBBEEEEBBBBBBA.",
    ".ADBBBCEEFFGEEBCEEGFFEEBBBBBA.",
    "ACCCBBEFFFFGGEEEEGGFFFFECCCCCA",
    "ACCCCCEGGGGGGEGFEGGGGGGECCCCCA",
    "ACCCCCEGGGGGGEEEEGGGGGGECCCCCA",
    "ABBBDBBEEGGGEEGGEEGGGEEBBDBBDA",
    "ABBDBBBBEEEEEGBCGEEEEEBBDBBDBA",
    "............EG..GE............",
    "...........EG....GE...........",
    "...........EG....GE...........",
]
BACK_TOP_KEY = {'A': 'n', 'B': 'm', 'C': 'd', 'D': 'l', 'E': 'q', 'F': 'R', 'G': 'r'}
BACK_LONG = [
    "....ABBCBBBBCBBBBBBBBCBBBBCBBA....",
    "....ABBCBBBBCBBBBBBBBCBBBBCBBA....",
    "...ABBCBBBBCBBBBBBBBBBCBBBBCBBA...",
    "...ABBCBBBBCBBBBBBBBBBCBBBBCBBA...",
    "...ABBCBDBBCBDBBBBBBDBCBBDBCBBA...",
    "...ABBCBBBBCBBBBBBBBBBCBBBBCBBA...",
    "....ABBCBBBBCBBBBBBBBCBBBBCBBA....",
    "....ABBCBBBBCBBBBBBBBCBBBBCBBA....",
    "....ABBBCBBBBCBBBBBBCBBBBCBBBA....",
    "....ABBCBBBBCBBBBBBBBCBBBBCBBA....",
    "....ABBCBBBBCBBBBBBBBCBBBBCBBA....",
    "...ABBCBBBBCBBBBBBBBBBCBBBBCBBA...",
    "...ABBCBBBBCBBBBBBBBBBCBBBBCBBA...",
    "...ABBCBBBBCBBBBBBBBBBCBBBBCBBA...",
    "..ABBCBBBBCBBBCBBBBCBBBCBBBBCBBA..",
    "..ABBCBBBBCBBBCBBBBCBBBCBBBBCBBA..",
    ".ABBCBBBBCBBBCBBBBBBCBBBCBBBBCBBA.",
    ".ABBCBBBBCBBBCBBBBBBCBBBCBBBBCBBA.",
    "ADBBCBDBBCBDBBBBBBBBBBDBCBBDBCBBDA",
    "ABBBCBBBBCBBBBBBBBBBBBBBCBBBBCBBBA",
    "AABBCABBBABBBABBBBBBABBBABBBACBBAA",
    "A.ACA.ABA.ABA.ABBBBA.ABA.ABA.ACA.A",
    "..AA..AA..AA..AB..BA..AA..AA..AA..",
    "..A...A...A...A....A...A...A...A..",
]
BACK_LONG_KEY = {'A': 'n', 'B': 'm', 'C': 'd', 'D': 'l'}


def back_maps():
    W, H = 34, 40
    top, lng = {}, {}
    for y, line in enumerate(BACK_TOP):
        for x, ch in enumerate(line):
            if ch != '.':
                top[(x + 2, y)] = BACK_TOP_KEY[ch]
    for y, line in enumerate(BACK_LONG):
        for x, ch in enumerate(line):
            if ch != '.':
                lng[(x, y + 11)] = BACK_LONG_KEY[ch]
    for x in range(10, 25):                                       # 臉層（背面第 24 排有幾格下巴）會蓋住 hairbg 的頭髮、露出一條深色橫線：這排在 hair 層補同樣的頭髮蓋掉
        if (x, 24) in lng and (x, 24) not in top:
            top[(x, 24)] = lng[(x, 24)]
    return _grid(top, W, H), _grid(lng, W, H), _grid({}, W, H)


def wavy_hair_sheets(sheets):
    """回傳 {'hair': Img, 'hairbg': Img, 'hairbk': Img}（對位同 gs.hair_style_sheet：圖的髮頂放在頭頂上方 5 排、正面／背面置中、側面左緣在頭前緣）。"""
    maps = {'down': front_maps(), 'up': back_maps(), 'left': side_maps()}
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
                top = htop - gs.HAIR_ABOVE - 1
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
    return outs
