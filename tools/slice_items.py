"""外部家具素材包切片工具（2026-12-07，使用者要求把舊家具換成 `_incoming/` 的免費素材包）。

做三件事（純標準庫）：
  1. 找出每張 sheet 上的「單件物件」（連通區塊，容許 GAP 像素的縫隙，邊界再貼齊 16 格）；
  2. 輸出每張 sheet 的編號預覽圖（原圖放大、每件畫框＋編號），給使用者挑；
  3. 把切點寫成 JSON（`_incoming/slices.json`），之後匯入程式直接讀。

用法：python tools/slice_items.py [--gap 1] [輸出資料夾，預設 _incoming/preview]
"""
import json
import os
import struct
import sys
import zlib

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
INC = os.path.join(ROOT, '_incoming')

# 要處理的 sheet（16×16 版、不帶陰影）：(素材包代號, 中文名, 相對 _incoming 的路徑)
SHEETS = [
    ('classic', '經典', 'Classic_Furniture/Classic_Furniture/classic_furnitureset.png'),
    ('coastal', '海濱', 'Coastal_Furniture/Coastal_Furniture/coastal_furnitureset.png'),
    ('mansion', '豪華宅邸', 'FancyMansion_Furniture/FancyMansion_Furniture/fancy_mansion_furnitureset.png'),
    ('rustic', '鄉村', 'Rustic_Furniture/Rustic_Furniture/rustic_furnitureset.png'),
    ('stylish', '時尚', 'Stylish_Furniture/Stylish_Furniture/stylish_furnitureset.png'),
    ('stylish_mod', '時尚（組合式）', 'Stylish_Furniture/Stylish_Furniture/stylish_modularfurniture.png'),
    ('midcentury', '中世紀現代', 'midcentury_modern_furnitureset.png'),
    ('makeshift', '克難', 'makeshift_furnitureset.png'),
    ('diner', '50年代餐廳', '50s_Diner/50s_Diner/50sdiner_set.png'),
    ('kitchen', '專業廚房', 'professional_kitchen/professional_kitchen/professional_kitchen.png'),
    ('bath_clean', '公共廁所（乾淨）', 'Public_Bathroom/Public_Bathroom/clean_publicbathroom_set.png'),
    ('bath_dirty', '公共廁所（骯髒）', 'Public_Bathroom/Public_Bathroom/dirty_publicbathroom_set.png'),
    ('bath_retro', '復古浴室', 'Retro_Bathroom/Retro_Bathroom/retro_bathroom_set.png'),
    ('workshop', '末日工坊', 'PostApoc_Workshop/PostApoc_Workshop/PostApoc_Workshop.png'),
    ('messy', '雜亂（家具）', 'Messy Asset Pack/Messy Asset Pack/Messy 16x16 Grid/Messy_Furniture_16x16.png'),
    ('messy_ext', '雜亂（戶外）', 'Messy Asset Pack/Messy Asset Pack/Messy 16x16 Grid/Messy_Exterior_16x16.png'),
    ('office', '末日辦公室（家具）', 'Post Apoc Office - Asset Pack/Post Apoc Office - Asset Pack/Post Apoc - Office 16x16 Grid/Office_Furniture_16x16.png'),
    ('office_ext', '末日辦公室（戶外）', 'Post Apoc Office - Asset Pack/Post Apoc Office - Asset Pack/Post Apoc - Office 16x16 Grid/Office_Exterior_16x16.png'),
    ('shelter', '末日避難所（家具）', 'Post Apoc Shelter - Asset Pack/Post Apoc Shelter - Asset Pack/Post Apoc - Shelter 16x16 Grid/Shelter_Furniture_16x16.png'),
    ('shelter_ext', '末日避難所（戶外）', 'Post Apoc Shelter - Asset Pack/Post Apoc Shelter - Asset Pack/Post Apoc - Shelter 16x16 Grid/Shelter_Exterior_16x16.png'),
    ('camping', '露營', 'Camping_Set/Camping_Set/Camping_Furnitureset.png'),
    ('graveyard', '墓園', 'Graveyard/Graveyard/Graveyard_Set.png'),
    ('xmas', '聖誕', 'Xmas/Xmas/Xmas_Decorations.png'),
    ('planter_base', '花器：底座', 'Garden_Planters/Garden_Planters/Garden_Planters_PlantBases.png'),
    ('planter_blue', '花器：藍桶', 'Garden_Planters/Garden_Planters/Garden_Planters_BlueBarrel.png'),
    ('planter_oil', '花器：油桶', 'Garden_Planters/Garden_Planters/Garden_Planters_OilBarrel.png'),
    ('planter_bucket', '花器：塑膠桶', 'Garden_Planters/Garden_Planters/Garden_Planters_PlasticBucket.png'),
    ('planter_tire', '花器：輪胎', 'Garden_Planters/Garden_Planters/Garden_Planters_RubberTire.png'),
    ('planter_toilet', '花器：馬桶', 'Garden_Planters/Garden_Planters/Garden_Planters_Toilet.png'),
]


# 手動切線：{素材包代號: [(x, y0, y1)…]}——在 y0～y1 這一段內，x 這條垂直線兩側的像素不算相連（用來把黏在家具邊上的牆／地板磚分開）
CUTS = {
    'kitchen': [(448, 440, 576)],
}


# ---------------- PNG 讀寫 ----------------
def read_png(path):
    d = open(path, 'rb').read()
    pos, idat = 8, b''
    while pos + 8 <= len(d):
        ln = struct.unpack('>I', d[pos:pos + 4])[0]
        typ, chunk = d[pos + 4:pos + 8], d[pos + 8:pos + 8 + ln]
        if typ == b'IHDR':
            w, h, bit, color = struct.unpack('>IIBB', chunk[:10])
            if bit != 8 or color not in (2, 6):
                raise ValueError(f'{path}: 只支援 8-bit RGB／RGBA（bit={bit} color={color}）')
        elif typ == b'IDAT':
            idat += chunk
        pos += 12 + ln
    bpp = 4 if color == 6 else 3
    raw = zlib.decompress(idat)
    stride = w * bpp
    rows, prev = [], bytearray(stride)
    p = 0
    for _ in range(h):
        f = raw[p]
        cur = bytearray(raw[p + 1:p + 1 + stride])
        p += 1 + stride
        for i in range(stride):
            a = cur[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            if f == 1:
                cur[i] = (cur[i] + a) & 255
            elif f == 2:
                cur[i] = (cur[i] + b) & 255
            elif f == 3:
                cur[i] = (cur[i] + ((a + b) >> 1)) & 255
            elif f == 4:
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                cur[i] = (cur[i] + pr) & 255
        rows.append(cur)
        prev = cur
    if bpp == 3:
        rows = [bytearray(b''.join(bytes(r[x * 3:x * 3 + 3]) + b'\xff' for x in range(w))) for r in rows]
    return w, h, rows   # rows：每列 RGBA 連續位元組


def write_png(path, w, h, rows):
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))
    raw = b''.join(b'\x00' + bytes(r) for r in rows)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
                + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


# ---------------- 切片 ----------------
def find_items(w, h, rows, gap=1, min_px=6, cuts=()):
    """連通區塊（8 向、容許 gap 像素縫隙）→ [(x0, y0, x1, y1)]（含 x1／y1），依「由上到下、由左到右」排序"""
    alpha = [[rows[y][x * 4 + 3] > 8 for x in range(w)] for y in range(h)]
    seen = [[False] * w for _ in range(h)]
    boxes = []
    for y in range(h):
        for x in range(w):
            if alpha[y][x] and not seen[y][x]:
                st = [(x, y)]
                seen[y][x] = True
                x0 = x1 = x
                y0 = y1 = y
                n = 0
                while st:
                    cx, cy = st.pop()
                    n += 1
                    x0, x1, y0, y1 = min(x0, cx), max(x1, cx), min(y0, cy), max(y1, cy)
                    for dy in range(-gap, gap + 1):
                        for dx in range(-gap, gap + 1):
                            nx, ny = cx + dx, cy + dy
                            if 0 <= nx < w and 0 <= ny < h and alpha[ny][nx] and not seen[ny][nx] and not any(y0c <= cy <= y1c and ((cx < c <= nx) or (nx < c <= cx)) for c, y0c, y1c in cuts):
                                seen[ny][nx] = True
                                st.append((nx, ny))
                if n >= min_px:
                    boxes.append((x0, y0, x1, y1))
    # 閱讀順序：先依列帶（y 中心／16）再依 x
    boxes.sort(key=lambda b: ((b[1] + b[3]) // 2 // 24, b[0]))
    return boxes


# ---------------- 預覽（框＋編號）----------------
_DIG = {
    '0': ('111', '101', '101', '101', '111'), '1': ('010', '110', '010', '010', '111'),
    '2': ('111', '001', '111', '100', '111'), '3': ('111', '001', '111', '001', '111'),
    '4': ('101', '101', '111', '001', '001'), '5': ('111', '100', '111', '001', '111'),
    '6': ('111', '100', '111', '101', '111'), '7': ('111', '001', '010', '010', '010'),
    '8': ('111', '101', '111', '101', '111'), '9': ('111', '101', '111', '001', '111'),
}


def preview(w, h, rows, boxes, scale=3):
    W, H = w * scale, h * scale
    bg = [bytearray(W * 4) for _ in range(H)]
    for y in range(H):   # 深灰棋盤格，透明處看得出來
        r = bg[y]
        for x in range(W):
            v = 46 if ((x // 12) + (y // 12)) % 2 == 0 else 54
            r[x * 4:x * 4 + 4] = bytes((v, v, v + 4, 255))
    for y in range(h):
        for x in range(w):
            px = rows[y][x * 4:x * 4 + 4]
            if px[3] > 8:
                for sy in range(scale):
                    row = bg[y * scale + sy]
                    for sx in range(scale):
                        row[(x * scale + sx) * 4:(x * scale + sx) * 4 + 4] = bytes(px[:3]) + b'\xff'
    colors = [(255, 90, 90), (90, 220, 120), (90, 160, 255), (255, 210, 70), (230, 110, 255), (70, 230, 230)]

    def put(x, y, c):
        if 0 <= x < W and 0 <= y < H:
            bg[y][x * 4:x * 4 + 4] = bytes(c) + b'\xff'
    for i, (x0, y0, x1, y1) in enumerate(boxes):
        c = colors[i % len(colors)]
        X0, Y0, X1, Y1 = x0 * scale - 1, y0 * scale - 1, (x1 + 1) * scale, (y1 + 1) * scale
        for x in range(X0, X1 + 1):
            put(x, Y0, c); put(x, Y1, c)
        for y in range(Y0, Y1 + 1):
            put(X0, y, c); put(X1, y, c)
        label = str(i + 1)   # 編號：框內左上角，黑底白字（2 倍大）
        lw = len(label) * 8 + 2
        for yy in range(Y0 + 1, Y0 + 13):
            for xx in range(X0 + 1, X0 + 1 + lw):
                put(xx, yy, (0, 0, 0))
        for k, chh in enumerate(label):
            for ry, line in enumerate(_DIG[chh]):
                for rx, bit in enumerate(line):
                    if bit == '1':
                        for dy in range(2):
                            for dx in range(2):
                                put(X0 + 2 + k * 8 + rx * 2 + dx, Y0 + 2 + ry * 2 + dy, (255, 255, 255))
    return W, H, bg


def main():
    args = sys.argv[1:]
    gap = 1
    if '--gap' in args:
        i = args.index('--gap')
        gap = int(args[i + 1])
        del args[i:i + 2]
    out = args[0] if args else os.path.join(INC, 'preview')
    result = {}
    for pid, name, rel in SHEETS:
        path = os.path.join(INC, rel)
        if not os.path.exists(path):
            print('找不到', rel)
            continue
        w, h, rows = read_png(path)
        boxes = find_items(w, h, rows, gap, cuts=CUTS.get(pid, ()))
        result[pid] = dict(name=name, file=rel.replace('\\', '/'), w=w, h=h, items=[list(b) for b in boxes])
        W, H, img = preview(w, h, rows, boxes)
        write_png(os.path.join(out, pid + '.png'), W, H, img)
        print(f'{pid:14s} {name:12s} {len(boxes):4d} 件')
    with open(os.path.join(INC, 'slices.json'), 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False)
    print('共', sum(len(v['items']) for v in result.values()), '件')


if __name__ == '__main__':
    main()
