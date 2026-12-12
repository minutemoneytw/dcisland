"""把 DibbelGames「16x16 Emotes Pack」的 Emotes.zip（每個表情一張 128×128、等於 16×16 放大 8 倍）
縮回原本的 16×16，拼成 client/assets/emotes/emotes.png（5 欄 × 5 列、每格 16px）。
用法：python tools/import_emotes.py <Emotes.zip>（不給 zip＝只在現有的 emotes.png 上重畫下面的自製格）
原本的「金幣」「星星」兩格改畫成自製的「zzZ」「:P」（2026-12-13 使用者要求），沿用素材包的對話框。
只用標準庫。emote_00～07 是泡泡長大的動畫，emote_08～32 才是 25 個表情（順序＝emotes.json 的順序，與預覽圖的排列不同）。"""
import sys, zlib, struct, zipfile, os

def read_png(b):
    assert b[:8] == b'\x89PNG\r\n\x1a\n'
    pos, idat, plte, trns = 8, b'', None, None
    while pos < len(b):
        n, t = struct.unpack('>I4s', b[pos:pos + 8]); d = b[pos + 8:pos + 8 + n]; pos += 12 + n
        if t == b'IHDR': w, h, bd, ct = struct.unpack('>IIBB', d[:10]); assert bd == 8 and d[12] == 0
        elif t == b'IDAT': idat += d
        elif t == b'PLTE': plte = d
        elif t == b'tRNS': trns = d
    raw = zlib.decompress(idat); ch = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ct]; stride = w * ch
    rows, prev = [], bytearray(stride)
    for y in range(h):
        f = raw[y * (stride + 1)]; cur = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        for i in range(stride):
            a = cur[i - ch] if i >= ch else 0; u = prev[i]; c = prev[i - ch] if i >= ch else 0
            if f == 1: cur[i] = (cur[i] + a) & 255
            elif f == 2: cur[i] = (cur[i] + u) & 255
            elif f == 3: cur[i] = (cur[i] + (a + u) // 2) & 255
            elif f == 4:
                p = a + u - c; pa, pb, pc = abs(p - a), abs(p - u), abs(p - c)
                cur[i] = (cur[i] + (a if pa <= pb and pa <= pc else u if pb <= pc else c)) & 255
        rows.append(cur); prev = cur
    def px(x, y):
        r = rows[y]
        if ct == 6: return tuple(r[x * 4:x * 4 + 4])
        if ct == 2: return (*r[x * 3:x * 3 + 3], 255)
        if ct == 3:
            i = r[x]; return (*plte[i * 3:i * 3 + 3], trns[i] if trns and i < len(trns) else 255)
        raise SystemExit('不支援的 PNG 色彩類型 %d' % ct)
    return w, h, px

def write_png(path, w, h, rgba):
    raw = b''.join(b'\x00' + bytes(rgba[y * w * 4:(y + 1) * w * 4]) for y in range(h))
    def chunk(t, d): c = struct.pack('>I', len(d)) + t + d; return c + struct.pack('>I', zlib.crc32(t + d))
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))

# 自製格：格號（emotes.json 的順序）→ (左上角 x, y, 點陣)
CUSTOM = {
    17: [(2, 7, ['XXX', '.X.', 'X..', 'XXX']), (6, 5, ['XXX', '.X.', 'X..', 'XXX']), (10, 2, ['XXXX', '...X', '..X.', '.X..', 'XXXX'])],   # zzZ
    18: [(4, 5, ['XX', '..', '..', 'XX']), (8, 3, ['XXX.', 'X..X', 'X..X', 'XXX.', 'X...', 'X...', 'X...'])],   # :P
}
COLS, N = 5, 25
out = os.path.join(os.path.dirname(__file__), '..', 'client', 'assets', 'emotes'); os.makedirs(out, exist_ok=True)
png = os.path.join(out, 'emotes.png')
sheet = bytearray(COLS * 16 * 5 * 16 * 4)
def put(k, x, y, c):
    o = ((k // COLS * 16 + y) * COLS * 16 + (k % COLS * 16 + x)) * 4; sheet[o:o + 4] = bytes(c)
if len(sys.argv) > 1:
    z = zipfile.ZipFile(sys.argv[1])
    for k in range(N):
        w, h, px = read_png(z.read('emote_%02d.png' % (8 + k))); s = w // 16
        for y in range(16):
            for x in range(16):
                put(k, x, y, px(x * s + s // 2, y * s + s // 2))
else:
    w, h, px = read_png(open(png, 'rb').read())
    for y in range(h):
        for x in range(w):
            sheet[(y * w + x) * 4:(y * w + x) * 4 + 4] = bytes(px(x, y))
for k, parts in CUSTOM.items():
    for y in range(2, 11):   # 清掉對話框裡原本的圖示
        for x in range(2, 14):
            put(k, x, y, (255, 255, 255, 255))
    for x0, y0, rows in parts:
        for dy, row in enumerate(rows):
            for dx, ch in enumerate(row):
                if ch == 'X':
                    put(k, x0 + dx, y0 + dy, (0, 0, 0, 255))
write_png(png, COLS * 16, 5 * 16, sheet)
print('ok', png)
