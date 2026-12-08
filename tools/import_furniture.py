"""把 `_incoming/` 的免費家具素材包（0-mem0ry）切成單件 PNG，並寫進 `client/assets/furniture/furniture.json`（2026-12-07）。

來源 sheet 與矩形都寫死在 PACKS（矩形是 tools/slice_items.py 的編號預覽量出來的 [x0, y0, x1, y1]，含邊界），
不用依賴 `_incoming/slices.json` 的編號（那個重切會變）。每件家具的各朝向圖：
  front＝朝下（dir 0）、back＝朝上（dir 2）、side＝朝左（dir 1，素材畫的側面都是臉朝左）；朝右（dir 3）＝側面左右鏡像。
各朝向（含打開的樣子）會墊成同一張畫布（置中、底邊對齊），這樣左上角對格子時各方向位置一致。
可開關的家具側面靠右對齊：打開的側面圖多出來的門／抽屜在左邊，靠右櫃身才不會跳動（朝右是鏡像）。
seat 以「離圖底幾列」記 front／back（各朝向圖高度不同時，換算成各自的列數），drop 是人往下沉幾 px。

用法：python tools/import_furniture.py       （需要 `_incoming/` 素材；`_incoming/` 不進 git）
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slice_items as si

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'client', 'assets', 'furniture')

# 素材包：代號 → (sheet 路徑〔相對 _incoming〕, {編號: (x0, y0, x1, y1)})
PACKS = {
    'classic': ('Classic_Furniture/Classic_Furniture/classic_furnitureset.png', {
        1: (230, 11, 249, 29), 2: (272, 7, 287, 27), 3: (1, 26, 30, 62), 4: (33, 33, 62, 62), 5: (68, 23, 93, 62),
        6: (102, 26, 153, 62), 7: (166, 26, 217, 62), 8: (230, 33, 281, 62), 9: (292, 8, 317, 62), 10: (324, 8, 349, 62),
        13: (306, 64, 318, 126), 14: (322, 64, 350, 126), 15: (16, 96, 31, 127), 16: (48, 103, 63, 127), 17: (80, 96, 95, 127),
        19: (195, 72, 220, 126), 20: (227, 72, 252, 126), 21: (259, 72, 284, 126), 24: (1, 141, 30, 190), 25: (33, 141, 62, 190),
        26: (82, 136, 93, 190), 27: (260, 136, 283, 190), 32: (96, 149, 127, 190), 33: (134, 152, 185, 190), 34: (198, 152, 249, 190),
        35: (295, 166, 312, 187), 40: (1, 193, 30, 223), 47: (82, 214, 94, 255), 48: (109, 214, 126, 255), 49: (135, 215, 152, 248),
        50: (167, 225, 184, 250), 51: (196, 220, 211, 255), 59: (1, 225, 30, 255), 60: (33, 225, 62, 255),
        '71L': (64, 263, 95, 330), '71R': (96, 263, 127, 330),   # 71 是兩張床疊在一起：左＝床頭朝上（看到床尾）、右＝床頭朝下
        72: (129, 272, 190, 319), 77: (198, 314, 217, 350), 80: (224, 327, 255, 350), 81: (261, 326, 282, 347), 82: (293, 326, 314, 347),
        67: (198, 261, 216, 286), 73: (228, 267, 247, 318), 74: (260, 289, 282, 319),   # 盆栽
        28: (289, 147, 301, 157), 29: (305, 147, 317, 157), 30: (321, 145, 334, 157), 31: (337, 145, 350, 157), 37: (324, 178, 331, 189),
        39: (340, 178, 347, 189), 46: (324, 193, 331, 207), 56: (322, 209, 333, 223), 58: (339, 209, 348, 223), 41: (225, 195, 238, 206),
        42: (242, 194, 251, 206), 53: (230, 210, 249, 222), 52: (226, 224, 237, 238), 61: (229, 240, 251, 254), 43: (257, 200, 286, 221),
        44: (289, 203, 302, 219), 45: (305, 200, 318, 216), 54: (272, 225, 283, 239), 55: (294, 225, 311, 238), 62: (261, 242, 270, 251),
        68: (258, 262, 268, 286),   # 小物品
    }),
    'midcentury': ('midcentury_modern_furnitureset.png', {
        59: (416, 229, 447, 287), 73: (320, 275, 335, 287), 74: (352, 267, 371, 287), 75: (384, 259, 399, 287),
        93: (416, 299, 446, 351), 100: (449, 326, 462, 351),   # 盆栽
        101: (64, 363, 78, 446), 102: (160, 356, 175, 446), 109: (4, 380, 44, 446), 110: (97, 373, 140, 446),
        113: (388, 433, 427, 478), 114: (455, 419, 471, 479), 115: (551, 419, 567, 479), 117: (484, 434, 523, 479),
    }),
    'xmas': ('Xmas/Xmas/Xmas_Decorations.png', {
        1: (291, 10, 316, 29), 2: (323, 10, 348, 29), 3: (353, 5, 367, 30), 8: (290, 32, 316, 62), 9: (323, 32, 346, 62),
        18: (290, 64, 316, 94), 10: (4, 17, 45, 95), 12: (147, 17, 188, 95), 36: (214, 97, 248, 175), 68: (214, 178, 248, 255),
        39: (113, 139, 126, 157), 41: (129, 139, 142, 155), 43: (147, 137, 157, 157),
        146: (130, 321, 191, 382),
        37: (262, 97, 296, 175), 69: (263, 178, 297, 255),
        91: (307, 249, 319, 286), 92: (323, 249, 335, 286), 93: (339, 249, 351, 286), 143: (35, 328, 59, 382), 144: (67, 328, 91, 382),
        26: (7, 102, 24, 120), 30: (7, 134, 24, 152), 27: (33, 97, 45, 126), 31: (33, 129, 45, 158), 28: (50, 101, 62, 118),
        32: (48, 129, 62, 150), 29: (75, 98, 148, 110), 34: (75, 114, 148, 126), 58: (75, 194, 148, 206), 66: (75, 210, 148, 222),
        55: (7, 198, 24, 216), 62: (7, 230, 24, 248), 56: (33, 193, 45, 222), 63: (33, 225, 45, 254), 57: (50, 197, 62, 214),
        64: (48, 225, 62, 246), 71: (113, 235, 126, 253), 73: (129, 235, 142, 251), 75: (147, 233, 157, 253), 74: (130, 256, 157, 271),
        84: (130, 272, 157, 287), 72: (113, 256, 127, 271), 112: (113, 274, 127, 287), 78: (1, 268, 14, 286), 79: (20, 268, 28, 286),
        80: (35, 272, 44, 286), 81: (49, 273, 61, 286), 82: (65, 276, 79, 286), 131: (196, 321, 205, 334), 132: (209, 322, 222, 333),
        133: (225, 321, 238, 334), 134: (243, 322, 254, 333), 135: (259, 321, 269, 334), 136: (274, 321, 285, 334), 147: (193, 337, 206, 350),
        151: (210, 337, 222, 349), 85: (166, 257, 187, 286), 86: (198, 259, 219, 286), 87: (229, 262, 252, 286), 110: (100, 290, 107, 300),
        111: (100, 306, 107, 316), 108: (81, 289, 94, 301), 109: (81, 305, 94, 317),
    }),
}

# 盆栽：(素材包, 編號, id, 中文名)。佔地依圖寬、最多 1×1（葉子可伸出去）；朝向只有兩種圖（使用者定）：下／左＝原圖、上／右＝左右鏡像
PLANTS = [
    ('classic', 67, 'bonsai', '小榕樹盆栽'),
    ('classic', 73, 'branch', '枝葉盆栽'),
    ('classic', 74, 'broadleaf', '大葉盆栽'),
    ('midcentury', 73, 'succulent', '迷你多肉'),
    ('midcentury', 74, 'aloe', '蘆薈盆栽'),
    ('midcentury', 75, 'succulent_stand', '高腳多肉盆栽'),
    ('midcentury', 59, 'palm', '棕櫚盆栽'),
    ('midcentury', 93, 'monstera', '高腳龜背芋'),
    ('midcentury', 100, 'snake_plant', '虎尾蘭盆栽'),
]

# 家具表：id（會加上包名前綴）、中文名、front／back／side 的素材編號（沒有 back 就用 front、沒有 side 也用 front）、
# top＝上面放小物品時墊高幾列（離圖底；有 seat 沒給 top 的用座面高度）、small＝小物品（可疊在家具上、不擋路）、
# 佔地以半格為單位（2026-12-08）：w 沒給就由正面圖寬算；有自己側面圖的家具 h 由側面圖寬算（轉向時寬高互換），沒有的用給定的 h；
# keep_h＝有側面圖也沿用給定的 h。frame2＝第二幀的素材編號（只有正面圖的家具用；每秒切換一次）。seat＝(front 離圖底幾列, back 離圖底幾列, drop)、
# open＝可開關家具打開時換用的素材編號（沒給的朝向沿用關著的圖）
CLASSIC = [
    dict(id='sofa_stool', name='沙發凳', front=1, side=2, h=1, seat=(11, 11, 5)),
    dict(id='armchair', name='單人沙發', front=3, back=4, side=5, h=1, seat=(16, 22, 6), side_out=5),
    dict(id='sofa', name='沙發', front=6, back=8, side=9, h=1, seat=(16, 22, 6), side_lift=16, side_out=5),
    dict(id='sofa_cushion', name='靠枕沙發', front=7, back=8, side=10, h=1, seat=(16, 22, 6), side_lift=16, side_out=5),
    dict(id='wood_chair', name='木椅', front=15, back=16, side=17, h=1, seat=(18, 22, 6)),
    dict(id='wardrobe', name='木衣櫃', front=19, back=21, side=13, h=1, open=dict(front=20, side=14), top=48),
    dict(id='bookcase', name='書櫃', front=24, back=25, side=26, h=1, top=42),
    dict(id='file_cabinet', name='木文件櫃', front=59, back=40, side=47, h=1, open=dict(front=60, side=48), top=24),
    dict(id='wood_table', name='木桌', front=32, h=1.5, top=16),
    dict(id='desk', name='辦公木桌', front=33, back=34, side=27, h=1, top=23),
    dict(id='wood_stool', name='木凳', front=35, h=1, seat=(14, 14, 5)),
    dict(id='office_chair', name='辦公木椅', front=49, back=50, side=51, h=1, seat=(19, 22, 6)),
    dict(id='low_table', name='木矮長桌', front=80, side=77, h=1, top=13),
    dict(id='low_cabinet', name='木矮櫃', front=81, h=1, open=dict(front=82), top=14),
]

# 小物品（2026-12-08）：open＝按左鍵／F 切換成的樣子；open 裡的 frame2＝只有切換後那一面會兩幀閃動（點亮的小夜燈）
CLASSIC_SMALL = [
    dict(id='coffee_cup', name='咖啡杯', front=28, open=dict(front=29), h=0.5, small=True),
    dict(id='cookie_plate', name='餅乾盤', front=30, open=dict(front=31), h=0.5, small=True),
    dict(id='goblet', name='高腳杯', front=37, open=dict(front=39), h=0.5, small=True),
    dict(id='night_lamp', name='小夜燈', front=46, open=dict(front=56, frame2=58), h=0.5, small=True),
    dict(id='desk_lamp', name='綠檯燈', front=41, h=0.5, small=True),
    dict(id='book', name='書本', front=42, open=dict(front=53), h=0.5, small=True),
    dict(id='papers', name='文件', front=52, open=dict(front=61), h=0.5, small=True),
    dict(id='painting_deer', name='麋鹿風景畫', front=43, h=0.5, small=True),
    dict(id='frame_letter', name='裱框信函', front=44, h=0.5, small=True),
    dict(id='frame_award', name='裱框獎狀', front=45, h=0.5, small=True),
    dict(id='painting_small', name='小風景畫', front=54, h=0.5, small=True),
    dict(id='frame_cert', name='橫式證書', front=55, h=0.5, small=True),
    dict(id='painting_tiny', name='迷你掛畫', front=62, h=0.5, small=True),
    dict(id='rose_vase', name='玫瑰花瓶', front=68, h=0.5, small=True),
]

MIDCENTURY = [
    dict(id='display_empty', name='木展示櫃（空）', front=109, side=101, h=1, keep_h=True, top=61),
    dict(id='display_full', name='木展示櫃（滿）', front=110, side=102, h=1, keep_h=True, top=61),
    dict(id='shelf_full', name='木置物架（滿）', front=113, side=114, h=1, top=28),
    dict(id='shelf_empty', name='木置物架（空）', front=117, side=115, h=1, top=28),
]

# 聖誕：樹固定占 1×1（只讓樹幹擋路，枝葉伸出格子），其他依圖寬
XMAS = [
    dict(id='snow_fir', name='帶雪杉木', front=10, w=1, h=1),
    dict(id='white_fir', name='覆雪杉木', front=12, w=1, h=1),
    dict(id='snowman', name='雪人', front=18, back=8, side=9, h=1),
    dict(id='snowman_small', name='小雪人', front=1, back=2, side=3, h=1),
    dict(id='tree', name='聖誕樹', front=36, w=1, h=1, frame2=37),
    dict(id='white_tree', name='白聖誕樹', front=68, w=1, h=1, frame2=69),
    dict(id='nutcracker', name='胡桃鉗', front=91, back=92, side=93, h=1),
    dict(id='tree_small', name='小聖誕樹', front=143, w=1, h=1, frame2=144),
    dict(id='teddy', name='泰迪熊', front=39, back=41, side=43, h=1, small=True),
]


# 聖誕小物品（2026-12-08 使用者指定編號）：frame2＝每秒切換的第二幀；open＝按 F 切換的另一個樣子（沿用可開關家具的機制）
XMAS_SMALL = [
    dict(id='wreath', name='聖誕花圈', front=26, frame2=30, h=0.5, small=True),
    dict(id='mini_tree', name='迷你聖誕樹', front=27, frame2=31, h=0.5, small=True),
    dict(id='stocking', name='紅聖誕襪', front=28, open=dict(front=32), h=0.5, small=True),
    dict(id='garland', name='松葉掛飾', front=29, frame2=34, h=0.5, small=True),
    dict(id='garland_white', name='雪白掛飾', front=58, frame2=66, h=0.5, small=True),
    dict(id='wreath_white', name='白色花圈', front=55, frame2=62, h=0.5, small=True),
    dict(id='mini_tree_white', name='迷你白聖誕樹', front=56, frame2=63, h=0.5, small=True),
    dict(id='stocking_blue', name='藍聖誕襪', front=57, open=dict(front=64), h=0.5, small=True),
    dict(id='teddy_white', name='白熊玩偶', front=71, back=73, side=75, h=0.5, small=True),
    dict(id='baubles', name='吊球掛飾', front=74, frame2=84, h=0.5, small=True),
    dict(id='candle', name='蠟燭', front=72, open=dict(front=112), h=0.5, small=True),
    dict(id='gift_blue_gold', name='藍金禮物盒', front=78, h=0.5, small=True),
    dict(id='gift_blue_tall', name='藍色長禮盒', front=79, h=0.5, small=True),
    dict(id='gift_white_gold', name='白金禮盒', front=80, h=0.5, small=True),
    dict(id='gift_blue_ribbon', name='藍緞帶禮盒', front=81, h=0.5, small=True),
    dict(id='gift_gold', name='金色扁禮盒', front=82, h=0.5, small=True),
    dict(id='candy_cane', name='拐杖糖', front=131, h=0.5, small=True),
    dict(id='holly', name='冬青葉', front=132, h=0.5, small=True),
    dict(id='gingerbread_man', name='薑餅人', front=133, h=0.5, small=True),
    dict(id='heart_cookie', name='愛心薑餅', front=134, h=0.5, small=True),
    dict(id='bauble_red', name='紅色吊球', front=135, h=0.5, small=True),
    dict(id='santa_hat', name='聖誕帽', front=136, h=0.5, small=True),
    dict(id='bell', name='金鈴鐺', front=147, h=0.5, small=True),
    dict(id='bow_red', name='紅蝴蝶結', front=151, h=0.5, small=True),
    dict(id='gingerbread_house', name='薑餅屋', front=85, back=86, side=87, h=0.5, small=True),
    dict(id='milk', name='牛奶', front=110, open=dict(front=111), h=0.5, small=True),
    dict(id='cookie_plate', name='餅乾盤', front=108, open=dict(front=109), h=0.5, small=True),
]


FRONT_LIFT = 4   # 正面坐姿往上（往椅背）抬幾列


def crop(rows, r):
    x0, y0, x1, y1 = r
    out = [bytearray(row[x0 * 4:(x1 + 1) * 4]) for row in rows[y0:y1 + 1]]
    # 去掉左右／上下的全透明邊（切分兩張疊在一起的床時邊界可能多留一欄）
    def empty_col(x): return all(row[x * 4 + 3] == 0 for row in out)
    def empty_row(y): return all(out[y][x * 4 + 3] == 0 for x in range(len(out[0]) // 4))
    while len(out[0]) // 4 > 1 and empty_col(0):
        out = [row[4:] for row in out]
    while len(out[0]) // 4 > 1 and empty_col(len(out[0]) // 4 - 1):
        out = [row[:-4] for row in out]
    while len(out) > 1 and empty_row(0): out = out[1:]
    while len(out) > 1 and empty_row(len(out) - 1): out = out[:-1]
    return out


def flip(img):
    return [bytearray(b''.join(bytes(row[x * 4:x * 4 + 4]) for x in range(len(row) // 4 - 1, -1, -1))) for row in img]


def size(img):
    return len(img[0]) // 4, len(img)


def pad_to(img, W, H, left=None):
    w, h = size(img)
    if left is None:
        left = (W - w) // 2
    rows = [bytearray(W * 4) for _ in range(H - h)]
    for row in img:
        r = bytearray(W * 4)
        r[left * 4:(left + w) * 4] = row
        rows.append(r)
    return rows


SCALE = 1.5   # 畫面上放大幾倍（寫進 manifest；2026-12-07 使用者要求＝原本 2 倍的 75%）


def half(img):   # 圖裡實際畫到的寬度 → 佔地格數（半格單位、四捨五入、至少半格；一格 32px）
    w, h = size(img)
    xs = [x for x in range(w) if any(row[x * 4 + 3] for row in img)]
    n = max(1, int((xs[-1] - xs[0] + 1) * SCALE / 16 + 0.5)) / 2
    return int(n) if n == int(n) else n


def build(pack, spec, src_rows, rects, items):
    def load(src):
        views = {k: crop(src_rows, rects[src[k]]) for k in ('front', 'back', 'side') if src.get(k) is not None}
        views.setdefault('back', views['front'])
        views.setdefault('side', views['front'])
        return views
    closed = load(spec)
    states = [('', closed)]
    if spec.get('open'):
        states.append(('_open', load({**{k: spec.get(k) for k in ('front', 'back', 'side')}, **spec['open']})))
    every = [v for _, views in states for v in views.values()]
    H = max(size(v)[1] for v in every)
    # 畫布高度全部一樣（seat 的列數才一致），寬度各朝向分開（畫的時候各自在佔格裡置中）；開／關兩張要同寬、櫃身不跳
    FW = max(size(views[k])[0] for _, views in states for k in ('front', 'back'))
    own_side = spec.get('side') is not None
    SW = max(size(views['side'])[0] for _, views in states)
    if spec.get('open') and own_side:   # 打開的側面門／抽屜往左多出去：畫布加寬到「關著的櫃身」仍在正中間
        body = size(closed['side'])[0]
        SW = 2 * size(states[1][1]['side'])[0] - body
    blink = spec.get('frame2') or (spec.get('open') or {}).get('frame2')
    fid = f'{pack}_{spec["id"]}'
    out = []
    for tag, views in states:
        if spec.get('open') and own_side:
            side = pad_to(views['side'], SW, H, left=(SW + size(closed['side'])[0]) // 2 - size(views['side'])[0])
        else:
            side = pad_to(views['side'], SW if own_side else FW, H)
        # 朝向 → 圖：0 前、1 朝左（側面）、2 後、3 朝右（側面鏡像）
        order = [pad_to(views['front'], FW, H), side, pad_to(views['back'], FW, H), flip(side)]
        files = []
        for suffix, v in zip(('', '_l', '_b', '_r'), order):
            rel = f'{pack}/{fid}{tag}{suffix}.png'
            if blink:   # 兩幀橫排成一張 sheet；這個狀態沒有第二幀就重複同一張（anim 是整件家具共用的）
                f2 = (spec['open'] if tag else spec).get('frame2')
                second = pad_to(crop(src_rows, rects[f2]), size(v)[0], H) if f2 else v
                v = [a + b for a, b in zip(v, second)]
            si.write_png(os.path.join(OUT, rel), size(v)[0], H, v)
            files.append(rel)
        out.append(files)
    files = out[0]
    w = spec.get('w') or half(closed['front'])
    h = half(closed['side']) if own_side and not spec.get('keep_h') and not spec.get('w') else spec['h']
    it = dict(id=fid, name=spec['name'], pack=pack, w=w, h=h, solid=not spec.get('small'), sprite=files[0])
    if spec.get('small'):
        it['small'] = True
    top = spec.get('top') or (spec['seat'][0] - 2 if spec.get('seat') else 0)
    if top:
        it['top'] = top
    if spec.get('seat'):
        f, b, drop = spec['seat']
        it.update(use='sit', seat=dict(front=H - f, back=H - b, drop=drop, frontLift=FRONT_LIFT))
        if spec.get('side_out'):
            it['seat']['sideOut'] = spec['side_out']   # 側面坐姿往面向的方向挪幾欄
        if spec.get('side_lift'):
            it['seat']['sideLift'] = spec['side_lift']   # 側面坐姿往上抬幾列
    if blink:
        it['anim'] = dict(frames=2, fps=1)   # 每秒換一張（各棵依格子錯開，見 main.js 的 cellPhase）
    it['dirs'] = files[1:]
    if own_side and it['w'] != it['h']:
        it['rotSwap'] = True   # 轉成側面時佔格的寬高互換（沒有自己側面圖的家具轉了圖也一樣，就不換）
    if len(out) > 1:
        it['open'] = out[1]   # 打開時的四個朝向（朝下／左／上／右）
    items.append(it)


BED_SIDE = os.path.join(ROOT, 'tools', 'hand', 'classic_bed_side.png')


def build_bed(pack, src_rows, rects, items):
    """單人床：直放（dir 0／2）1.5×3 格、橫放（dir 1／3）3×1.5 格（rotSwap）。睡覺：quiltRow＝直放圖從第幾列起是被子；quiltSide＝橫放（床頭在左）圖的被子矩形；headCol＝橫放時頭頂貼在第幾欄。"""
    head_up, head_down = crop(src_rows, rects['71L']), crop(src_rows, rects['71R'])
    side = si.read_png(BED_SIDE)[2]   # 使用者改過的側面（枕頭加寬、棉被交界移到第 19 欄）
    imgs = [head_up, side, head_down, flip(side)]
    fid = f'{pack}_bed'
    files = []
    for i, v in enumerate(imgs):
        rel = f'{pack}/{fid}{["", "_l", "_b", "_r"][i]}.png'
        si.write_png(os.path.join(OUT, rel), size(v)[0], size(v)[1], v)
        files.append(rel)
    items.append(dict(id=fid, name='單人床', pack=pack, w=1.5, h=3, solid=True, sprite=files[0], rotSwap=True, dirs=files[1:],
                      use='sleep', top=12, quiltRow=21, quiltSide=[19, 11, 38, 29], headCol=2))


# 地毯：(素材包, 編號, id, 中文名)。只能放在有地板的地方、不擋路、可以互相重疊（manifest 標 rug）
RUGS = [
    ('xmas', 146, 'round_rug', '聖誕圓毯'),
]


def build_rug(pack, num, rid, name, src_rows, rects, items):
    img = crop(src_rows, rects[num])
    fid = f'{pack}_{rid}'
    rel = f'{pack}/{fid}.png'
    si.write_png(os.path.join(OUT, rel), size(img)[0], size(img)[1], img)
    tall = [bytearray(b''.join(bytes(img[y][x * 4:x * 4 + 4]) for y in range(len(img)))) for x in range(size(img)[0])]   # 轉置，用 half() 量高度
    items.append(dict(id=fid, name=name, pack=pack, w=half(img), h=half(tall), solid=False, rug=True, sprite=rel))


def build_plant(pack, num, pid, name, src_rows, rects, items):
    img = crop(src_rows, rects[num])
    fid = f'{pack}_{pid}'
    files = []
    for suffix, v in zip(('', '_l', '_b', '_r'), (img, img, flip(img), flip(img))):   # 朝下、左、上、右
        rel = f'{pack}/{fid}{suffix}.png'
        si.write_png(os.path.join(OUT, rel), size(v)[0], size(v)[1], v)
        files.append(rel)
    n = min(1, half(img))
    items.append(dict(id=fid, name=name, pack=pack, w=n, h=n, solid=True, sprite=files[0], dirs=files[1:]))


def main():
    items = []
    sheets = {pack: si.read_png(os.path.join(si.INC, rel))[2] for pack, (rel, _) in PACKS.items()}
    for spec in CLASSIC + CLASSIC_SMALL:
        build('classic', spec, sheets['classic'], PACKS['classic'][1], items)
    build_bed('classic', sheets['classic'], PACKS['classic'][1], items)
    for spec in MIDCENTURY:
        build('midcentury', spec, sheets['midcentury'], PACKS['midcentury'][1], items)
    for spec in XMAS + XMAS_SMALL:
        build('xmas', spec, sheets['xmas'], PACKS['xmas'][1], items)
    for pack, num, pid, name in PLANTS:
        build_plant(pack, num, pid, name, sheets[pack], PACKS[pack][1], items)
    for pack, num, rid, name in RUGS:
        build_rug(pack, num, rid, name, sheets[pack], PACKS[pack][1], items)
    man = dict(scale=SCALE, tile=16, items=items)
    with open(os.path.join(OUT, 'furniture.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(man, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print('家具', len(items), '件')


if __name__ == '__main__':
    main()
