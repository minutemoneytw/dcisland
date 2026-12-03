"""外觀最外面的輪廓線加深（2026-12-03，使用者要求：巫女服、水手服上衣、高領毛衣、耳機連帽外套的輪廓線明顯一點，「用主色加深一點點就好」）。

做法：每一格（64×64）把指定圖層（例如 top，巫女服是 top＋bottom）的像素合起來當「整件衣服的剪影」，剪影外緣一圈（上下左右有鄰格在剪影外面）的非皮膚像素，
顏色乘上 k（預設 0.78）＝同一個顏色加深一點點；不另外選色。皮膚（手）不描；脖子那幾排（剪影最上面 2 排）的上緣不描（領口接脖子，不要多一條線）。
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gen_school as gs
from gen_farmer import _SKIN_COL

SKIN_COLS = {tuple(c[:3]) for c in _SKIN_COL.values()}


def darken(sheets, names=('top',), k=0.78, cell=None):
    """就地修改 sheets（{圖層名: Img}）裡 names 這幾層：每一格的剪影外緣加深。回 sheets。"""
    cell = cell or gs.CELL
    imgs = [sheets[n] for n in names if n in sheets]
    if not imgs:
        return sheets
    H, W = imgs[0].h if hasattr(imgs[0], 'h') else len(imgs[0].px), imgs[0].w if hasattr(imgs[0], 'w') else len(imgs[0].px[0])
    for r in range(H // cell):
        for c in range(W // cell):
            sil = {}
            for img in imgs:
                for y in range(cell):
                    row = img.px[r * cell + y]
                    for x in range(cell):
                        col = row[c * cell + x]
                        if col is not None:
                            sil[(x, y)] = col
            if not sil:
                continue
            ymin = min(y for (_, y) in sil)
            edge = set()
            for (x, y), col in sil.items():
                if tuple(col[:3]) in SKIN_COLS:
                    continue
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    if (x + dx, y + dy) not in sil and not (dy == -1 and y <= ymin + 1):
                        edge.add((x, y))
                        break
            for img in imgs:
                for (x, y) in edge:
                    col = img.px[r * cell + y][c * cell + x]
                    if col is not None:
                        img.px[r * cell + y][c * cell + x] = tuple(int(v * k) for v in col[:3]) + tuple(col[3:])
    return sheets
