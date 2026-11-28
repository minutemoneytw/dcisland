"""波浪長髮＋蝴蝶結髮型（髮型款式 h2_wavy）的像素資料（2026-11-28，使用者給的角色設定圖：淺棕色長捲髮、側分瀏海、頭頂一側別一朵米白花、
酒紅色蝴蝶結〔正面在花後面、側面在後腦上方、背面在後腦正中央〕、髮尾一波一波垂到腰）。

全部用程式畫（先畫輪廓與波浪，再依規則上明暗，最後疊蝴蝶結與花），輸出同 gen_school.hair_style_sheet：只有 hair 層（832×1856，走路列；右＝左的鏡像）。
蝴蝶結與花的顏色不在髮色表裡，所以換髮色時不會跟著變（跟髮色換色規則只換 n／d／m／l／h 這幾個髮色）。
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chibi_pilot import Img
import gen_school as gs

KEY = {'n': 'hn', 'd': 'hd', 'm': 'hm', 'l': 'hl', 'h': 'hh'}
EXTRA = {'q': (66, 22, 40), 'r': (112, 40, 62), 'R': (156, 66, 90), 'w': (252, 242, 226), 'z': (222, 204, 180), 'y': (214, 168, 92), 'u': (150, 100, 70)}


def _wave(r, phase, amp=1.4):
    return int(round(amp * math.sin(r * 0.85 + phase)))


def _shade(sil, face, mid_x, hl_zone):
    """sil＝頭髮輪廓 {(x, y)}、face＝臉的開口（不畫頭髮的位置，只用來決定邊緣是 n 還是 d）→ {(x, y): 字母}。"""
    out = {}
    for (x, y) in sil:
        edge = any((x + dx, y + dy) not in sil for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
        c = 'm'
        if (x + int(round(1.3 * math.sin(y * 0.45)))) % 4 == 0:
            c = 'd'                                       # 髮絲的暗線（直向、跟著波浪微微彎）
        elif (x * 2 + y) % 9 == 0:
            c = 'l'
        if hl_zone(x, y):
            c = 'h' if (x + y) % 3 == 0 else 'l'          # 頭頂左上的反光
        if edge:
            near_face = any((x + dx, y + dy) in face for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            c = 'd' if near_face else 'n'
        out[(x, y)] = c
    return out


def _grid(cells, w, h):
    return [''.join(cells.get((x, y), '.') for x in range(w)) for y in range(h)]


def _flower(cells, cx, cy):
    """米白色的花（5 瓣＋金色花心，5×5）。"""
    for (dx, dy) in ((-1, -2), (0, -2), (1, -2), (-2, -1), (-1, -1), (0, -1), (1, -1), (2, -1), (-2, 0), (-1, 0), (1, 0), (2, 0),
                     (-2, 1), (-1, 1), (0, 1), (1, 1), (2, 1), (-1, 2), (0, 2), (1, 2)):
        cells[(cx + dx, cy + dy)] = 'w' if (dx + dy) % 3 else 'z'
    cells[(cx, cy)] = 'y'


def _bow(cells, cx, cy, big=False, side=False):
    """酒紅色蝴蝶結：左右兩個橢圓的圈＋中間的結＋兩條往下的尾巴。big＝背面的大蝴蝶結。"""
    rx, ry = (4.2, 3.4) if big else (2.8, 2.4)
    for sgn in (-1, 1):
        ox = cx - 0.5 + sgn * (rx + 0.6)
        for y in range(int(cy - ry - 1), int(cy + ry + 2)):
            for x in range(int(ox - rx - 1), int(ox + rx + 2)):
                if ((x - ox) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1.0:
                    inner = ((x - ox) / (rx - 1.1)) ** 2 + ((y - cy) / max(0.8, ry - 1.1)) ** 2 <= 1.0
                    cells[(x, y)] = ('R' if (y < cy and x * sgn > ox * sgn - 1) else 'r') if inner else 'q'
    for dy in range(-1, 2):                                 # 中間的結
        cells[(cx - 1, cy + dy)] = 'q' if dy else 'r'; cells[(cx, cy + dy)] = 'q' if dy else 'R'
    tl = 6 if big else 4
    for i in range(1, tl):                                   # 尾巴（往左右下方分開）
        for sgn in (-1, 1):
            x = cx - (1 if sgn < 0 else 0) + sgn * (i // 2)
            cells[(x, cy + 1 + i)] = 'r'
            cells[(x + sgn, cy + 1 + i)] = 'q'


def front_map():
    W, H = 34, 40
    cx = 16.5
    sil, face = set(), set()
    # 頭頂圓頂（第 0～10 排）：半寬 9 → 15
    for y in range(0, 11):
        hw = 9 + 6 * math.sqrt(max(0.0, 1 - ((10 - y) / 10.0) ** 2))
        for x in range(W):
            if abs(x - cx) <= hw:
                sil.add((x, y))
    # 側分瀏海：額頭（第 5～12 排）中間部分被瀏海蓋住，往右（畫面右）斜掃，瀏海下緣從左低右高
    for y in range(5, 13):
        for x in range(8, 26):
            if y <= 15 - (x - 8) * 0.55:
                sil.add((x, y))
    # 瀏海之下是臉：不畫頭髮（臉的開口）
    for y in range(8, 22):
        for x in range(8, 26):
            if (x, y) not in sil:
                face.add((x, y))
    # 兩側長髮：第 9 排起往下，內緣貼臉（x＝8 / 25 外 1 格），外緣一波一波，下緣 37 排左右
    for y in range(9, 38):
        t = (y - 9) / 28.0
        lo = int(round(1 - 0.0 * t + _wave(y, 0.0, 1.2)))
        hi = 32 + _wave(y, 1.6, 1.2)
        lo_in, hi_in = 8, 25
        if y >= 24:
            lo_in, hi_in = 7 + (y - 24) // 4, 26 - (y - 24) // 4        # 往下髮束靠攏、變尖
        end = 37 + _wave(0, 0)
        for x in range(lo, lo_in):
            if y <= end - ((x * 5) % 3):
                sil.add((x, y))
        for x in range(hi_in + 1, hi + 1):
            if y <= end - ((x * 7) % 3):
                sil.add((x, y))
    cells = _shade(sil, face, cx, lambda x, y: y < 6 and x < cx - 2 and (x + y) % 2 == 0)
    _bow(cells, 26, 8)                                   # 蝴蝶結在右側額角（花的後面）
    for dx in range(-1, 4):
        pass
    _flower(cells, 24, 7)
    return _grid(cells, W, H)


def side_map():
    """臉朝左：x＝0 是頭前緣。"""
    W, H = 32, 40
    sil, face = set(), set()
    for y in range(0, 12):                                    # 頭頂圓頂：從前額（x＝1）到後腦（x＝24）
        hw = 11 + 3 * math.sqrt(max(0.0, 1 - ((11 - y) / 11.0) ** 2))
        for x in range(W):
            if 12.5 - hw + 2 <= x <= 12.5 + hw:
                sil.add((x, y))
    for y in range(5, 12):                                    # 瀏海：蓋在額頭上，往前（左）下垂
        for x in range(0, 8):
            if y <= 11 - x * 0.35:
                sil.add((x, y))
    for y in range(8, 22):                                    # 臉的開口（前面）
        for x in range(0, 8):
            if (x, y) not in sil:
                face.add((x, y))
    for y in range(9, 38):                                    # 後面的長髮（從耳後垂到腰）
        t = (y - 9) / 28.0
        lo = 11 + (3 if y > 20 else 0) - _wave(y, 0.3, 1.0)
        hi = 25 + _wave(y, 1.2, 1.5) - (y - 24) // 4 if y > 24 else 25 + _wave(y, 1.2, 1.5)
        for x in range(max(0, lo), hi + 1):
            if y <= 37 - ((x * 5) % 3):
                sil.add((x, y))
    for y in range(12, 25):                                   # 耳前的一束側髮（垂在臉旁，往下尖）
        for x in range(8, 11):
            if x - 8 <= (24 - y) // 3:
                sil.add((x, y))
    cells = _shade(sil, face, 12, lambda x, y: y < 6 and x < 12 and (x + y) % 2 == 0)
    _bow(cells, 20, 12, side=True)                            # 蝴蝶結在後腦上方
    _flower(cells, 15, 6)
    return _grid(cells, W, H)


def back_map():
    W, H = 34, 40
    cx = 16.5
    sil, face = set(), set()
    for y in range(0, 14):
        hw = 9 + 6 * math.sqrt(max(0.0, 1 - ((13 - y) / 13.0) ** 2))
        for x in range(W):
            if abs(x - cx) <= hw:
                sil.add((x, y))
    for y in range(11, 38):                                   # 整片長髮到腰，下緣一波一波
        lo = 1 + _wave(y, 0.0, 1.2) + (1 if y > 28 else 0)
        hi = 32 + _wave(y, 1.6, 1.2) - (1 if y > 28 else 0)
        for x in range(lo, hi + 1):
            if y <= 37 - ((x * 5) % 4):
                sil.add((x, y))
    cells = _shade(sil, face, cx, lambda x, y: y < 5 and x < cx - 2 and (x + y) % 2 == 0)
    _bow(cells, 17, 10, big=True)                             # 後腦正中央的大蝴蝶結
    return _grid(cells, W, H)


def wavy_hair_sheet(sheets):
    """回傳 Img(832×1856)：波浪長髮＋蝴蝶結的 hair 層（對位同 gs.hair_style_sheet：圖的髮頂放在頭頂上方 5 排、正面／背面置中、側面左緣在頭前緣）。"""
    maps = {'down': front_map(), 'up': back_map(), 'left': side_map()}
    body = sheets['body']
    out = Img(gs.SHEET_W, gs.SHEET_H)
    for d, row in gs.WALK_ROW.items():
        src_d = 'left' if d == 'right' else d
        mp = maps[src_d]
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
                    out.px[yy][x0 + px] = gs.C[KEY[ch]] if ch in KEY else EXTRA[ch]
    return out
