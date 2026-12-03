#!/usr/bin/env python3
"""西遊拉霸（journeyslots）商用級圖示與背景 — 全程序繪製，無外部素材。

用法：
  python3 tools/gen_journeyslots_art.py
  python3 -c "from tools.gen_journeyslots_art import generate_all; generate_all()"

輸出：client/assets/games/journeyslots/
"""
from __future__ import annotations

import math
import os
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "client" / "assets" / "games" / "journeyslots"
SYM_SIZE = 256
BG_SIZE = (1280, 720)


# ── 色彩工具 ─────────────────────────────────────────────────────────


def clamp(v: float, lo: float = 0.0, hi: float = 255.0) -> int:
    return int(max(lo, min(hi, round(v))))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_rgb(c0: tuple[int, int, int], c1: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    t = max(0.0, min(1.0, t))
    return tuple(clamp(lerp(c0[i], c1[i], t)) for i in range(3))


def hex_rgb(s: str) -> tuple[int, int, int]:
    s = s.lstrip("#")
    return tuple(int(s[i : i + 2], 16) for i in (0, 2, 4))


GOLD_DARK = hex_rgb("#8a5a12")
GOLD_MID = hex_rgb("#e8b830")
GOLD_LIGHT = hex_rgb("#fff4b0")
GOLD_DEEP = hex_rgb("#5c3a08")
FRAME_INNER = hex_rgb("#1a0a14")


def radial_fill(size: int, cx: float, cy: float, r: float, inner: tuple, outer: tuple) -> Image.Image:
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            d = math.hypot(x - cx, y - cy) / r
            t = min(1.0, d)
            px[x, y] = lerp_rgb(inner, outer, t)
    return img


def linear_v_gradient(size: int, top: tuple, bottom: tuple) -> Image.Image:
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        t = y / (size - 1)
        row = lerp_rgb(top, bottom, t)
        for x in range(size):
            px[x, y] = row
    return img


def add_gloss(img: Image.Image, cx: float, cy: float, rx: float, ry: float, alpha: int = 90) -> Image.Image:
    """橢圓高光疊加。"""
    w, h = img.size
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill=(255, 255, 255, alpha))
    base = img.convert("RGBA")
    return Image.alpha_composite(base, layer)


def vignette_mask(size: int, margin: float = 0.08, shape: str = "circle") -> Image.Image:
    """圓形或圓角矩形 alpha 遮罩。"""
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    pad = int(size * margin)
    if shape == "circle":
        d.ellipse((pad, pad, size - pad, size - pad), fill=255)
    else:
        r = int(size * 0.12)
        d.rounded_rectangle((pad, pad, size - pad, size - pad), radius=r, fill=255)
    m = m.filter(ImageFilter.GaussianBlur(radius=size * 0.04))
    return m


def apply_vignette(rgba: Image.Image, margin: float = 0.06) -> Image.Image:
    w, h = rgba.size
    mask = vignette_mask(min(w, h), margin)
    if mask.size != rgba.size:
        mask = mask.resize(rgba.size, Image.Resampling.LANCZOS)
    out = rgba.copy()
    out.putalpha(ImageChops.multiply(out.split()[3], mask))
    return out


def glow_layer(size: int, cx: float, cy: float, r: float, color: tuple, blur: float) -> Image.Image:
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(*color, 200))
    if blur > 0:
        layer = layer.filter(ImageFilter.GaussianBlur(radius=blur))
    return layer


# ── 金框與底卡 ───────────────────────────────────────────────────────


def draw_ornate_frame(size: int) -> Image.Image:
    """深紅寶石底 + 多層金邊與角落飾釘。"""
    cx, cy = size / 2, size / 2
    base = radial_fill(size, cx, cy, size * 0.72, hex_rgb("#3d1020"), hex_rgb("#0a0408"))
    rgba = base.convert("RGBA")
    d = ImageDraw.Draw(rgba)
    m = size * 0.1
    # 外金框
    for i, col in enumerate((GOLD_DEEP, GOLD_DARK, GOLD_MID, GOLD_LIGHT)):
        inset = m + i * 2.5
        d.rounded_rectangle(
            (inset, inset, size - inset, size - inset),
            radius=int(size * 0.08),
            outline=col,
            width=max(1, 3 - i // 2),
        )
    # 內陰影帶
    inset2 = m + 14
    d.rounded_rectangle(
        (inset2, inset2, size - inset2, size - inset2),
        radius=int(size * 0.06),
        fill=(*FRAME_INNER, 220),
    )
    # 角釘
    nail_r = size * 0.025
    corners = ((inset + 8, inset + 8), (size - inset - 8, inset + 8), (inset + 8, size - inset - 8), (size - inset - 8, size - inset - 8))
    for nx, ny in corners:
        d.ellipse((nx - nail_r, ny - nail_r, nx + nail_r, ny + nail_r), fill=GOLD_MID, outline=GOLD_LIGHT)
        d.ellipse((nx - nail_r * 0.4, ny - nail_r * 0.5, nx + nail_r * 0.2, ny - nail_r * 0.1), fill=(*GOLD_LIGHT, 180))
    return rgba


def symbol_card(size: int = SYM_SIZE) -> tuple[Image.Image, ImageDraw.ImageDraw]:
    """回傳帶金框的底卡與在其上繪製的 Draw（內容區約 60%）。"""
    card = draw_ornate_frame(size)
    return card, ImageDraw.Draw(card)


def inner_bounds(size: int) -> tuple[float, float, float, float]:
    m = size * 0.22
    return m, m, size - m, size - m


# ── 低階符號：寶石魔怪徽 ───────────────────────────────────────────────

JEWEL_PALETTES = {
    "spider": (hex_rgb("#6020a8"), hex_rgb("#c040ff"), hex_rgb("#e8d0ff")),
    "rat": (hex_rgb("#505868"), hex_rgb("#a0b0c8"), hex_rgb("#e8f0ff")),
    "fish": (hex_rgb("#0868a8"), hex_rgb("#40c0e8"), hex_rgb("#d0f8ff")),
    "scorpion": (hex_rgb("#a82808"), hex_rgb("#ff6830"), hex_rgb("#ffd0a0")),
    "bull": (hex_rgb("#8a2010"), hex_rgb("#e85030"), hex_rgb("#ffc8a0")),
}


def draw_jewel_body(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float, pal: tuple) -> None:
    dark, mid, light = pal
    d.ellipse((cx - r, cy - r * 0.85, cx + r, cy + r * 0.85), fill=dark)
    d.ellipse((cx - r * 0.75, cy - r * 0.55, cx + r * 0.35, cy + r * 0.15), fill=mid)
    d.ellipse((cx - r * 0.35, cy - r * 0.45, cx + r * 0.05, cy - r * 0.15), fill=light)
    # 底反光
    d.arc((cx - r * 0.9, cy - r * 0.3, cx + r * 0.9, cy + r), 25, 155, fill=light, width=max(2, int(r * 0.08)))


def draw_spider(d: ImageDraw.ImageDraw, size: int) -> None:
    pal = JEWEL_PALETTES["spider"]
    cx, cy = size / 2, size / 2 + size * 0.02
    r = size * 0.14
    draw_jewel_body(d, cx, cy, r, pal)
    leg_len = size * 0.2
    for i in range(8):
        ang = math.pi * 0.15 + i * (math.pi * 0.85 / 7)
        x2 = cx + math.cos(ang) * leg_len * (1.1 if i % 2 else 0.95)
        y2 = cy + math.sin(ang) * leg_len * 0.7
        d.line((cx, cy, x2, y2), fill=GOLD_MID, width=max(2, int(size * 0.018)))
        d.ellipse((x2 - 4, y2 - 4, x2 + 4, y2 + 4), fill=pal[1])
    # 複眼
    d.ellipse((cx - r * 0.55, cy - r * 0.5, cx - r * 0.25, cy - r * 0.2), fill=hex_rgb("#ff4060"))
    d.ellipse((cx + r * 0.25, cy - r * 0.5, cx + r * 0.55, cy - r * 0.2), fill=hex_rgb("#ff4060"))


def draw_rat(d: ImageDraw.ImageDraw, size: int) -> None:
    pal = JEWEL_PALETTES["rat"]
    cx, cy = size / 2, size / 2 + size * 0.04
    r = size * 0.13
    draw_jewel_body(d, cx, cy, r, pal)
    # 耳
    ear = size * 0.09
    for sx in (-1, 1):
        ex = cx + sx * r * 0.9
        d.pieslice((ex - ear, cy - r * 1.5, ex + ear, cy - r * 0.3), 200 if sx < 0 else 340, 380 if sx < 0 else 160, fill=pal[1])
    # 口鼻
    d.ellipse((cx - r * 0.35, cy + r * 0.1, cx + r * 0.55, cy + r * 0.55), fill=pal[2])
    d.ellipse((cx + r * 0.15, cy + r * 0.25, cx + r * 0.35, cy + r * 0.45), fill=hex_rgb("#ff90a8"))
    # 尾
    pts = [(cx - r, cy), (cx - r * 1.8, cy - r * 0.5), (cx - r * 2.2, cy + r * 0.3)]
    d.line(pts, fill=GOLD_MID, width=max(2, int(size * 0.02)), joint="curve")


def draw_fish(d: ImageDraw.ImageDraw, size: int) -> None:
    pal = JEWEL_PALETTES["fish"]
    cx, cy = size / 2, size / 2
    r = size * 0.16
    d.pieslice((cx - r, cy - r * 0.7, cx + r * 1.1, cy + r * 0.85), 300, 60, fill=pal[0])
    draw_jewel_body(d, cx + r * 0.1, cy, r * 0.85, pal)
    # 尾
    tail = [(cx - r * 0.9, cy), (cx - r * 1.5, cy - r * 0.5), (cx - r * 1.5, cy + r * 0.5)]
    d.polygon(tail, fill=pal[1], outline=GOLD_DARK)
    # 背鰭
    d.polygon([(cx, cy - r * 0.7), (cx + r * 0.3, cy - r * 0.3), (cx - r * 0.2, cy - r * 0.2)], fill=pal[2])
    d.ellipse((cx + r * 0.5, cy - r * 0.15, cx + r * 0.75, cy + r * 0.1), fill=hex_rgb("#101820"))


def draw_scorpion(d: ImageDraw.ImageDraw, size: int) -> None:
    pal = JEWEL_PALETTES["scorpion"]
    cx, cy = size / 2 + size * 0.02, size / 2 + size * 0.06
    r = size * 0.12
    draw_jewel_body(d, cx, cy, r, pal)
    for sx in (-1, 1):
        d.ellipse((cx + sx * r * 1.1 - r * 0.35, cy + r * 0.4, cx + sx * r * 1.1 + r * 0.35, cy + r * 0.95), fill=pal[1])
    # 尾節
    arc_pts = []
    for t in range(20):
        a = math.pi * 1.1 - t * 0.08
        arc_pts.append((cx - r * 1.2 + math.cos(a) * r * 1.5, cy - r * 0.5 - math.sin(a) * r * 1.2))
    d.line(arc_pts, fill=GOLD_MID, width=max(3, int(size * 0.022)))
    st = arc_pts[-1]
    d.ellipse((st[0] - 8, st[1] - 8, st[0] + 8, st[1] + 8), fill=hex_rgb("#ffe040"))


def draw_bull(d: ImageDraw.ImageDraw, size: int) -> None:
    pal = JEWEL_PALETTES["bull"]
    cx, cy = size / 2, size / 2 + size * 0.05
    r = size * 0.14
    draw_jewel_body(d, cx, cy, r, pal)
    horn_len = size * 0.12
    for sx in (-1, 1):
        hx = cx + sx * r * 0.75
        d.polygon(
            [(hx, cy - r * 0.6), (hx + sx * horn_len, cy - r * 1.1), (hx + sx * horn_len * 0.5, cy - r * 0.75)],
            fill=GOLD_LIGHT,
        )
    d.ellipse((cx - r * 0.5, cy + r * 0.15, cx + r * 0.5, cy + r * 0.55), fill=pal[2])
    d.ellipse((cx - r * 0.15, cy + r * 0.35, cx + r * 0.15, cy + r * 0.55), fill=hex_rgb("#301008"))


LOW_DRAWERS = {
    "spider": draw_spider,
    "rat": draw_rat,
    "fish": draw_fish,
    "scorpion": draw_scorpion,
    "bull": draw_bull,
}


def render_low_symbol(name: str, size: int = SYM_SIZE) -> Image.Image:
    card, d = symbol_card(size)
    LOW_DRAWERS[name](d, size)
    return apply_vignette(add_gloss(card, size * 0.35, size * 0.28, size * 0.22, size * 0.12, 55))


# ── 高階符號：角色胸像 ───────────────────────────────────────────────


def portrait_base(size: int, sky: tuple, floor: tuple) -> Image.Image:
    """放射漸層背景 + 金邊圓框。"""
    cx, cy = size / 2, size / 2
    bg = radial_fill(size, cx, cy * 0.9, size * 0.65, sky, floor)
    rgba = bg.convert("RGBA")
    d = ImageDraw.Draw(rgba)
    r = size * 0.38
    d.ellipse((cx - r - 6, cy - r - 4, cx + r + 6, cy + r + 4), outline=GOLD_DEEP, width=5)
    d.ellipse((cx - r - 2, cy - r, cx + r + 2, cy + r), outline=GOLD_MID, width=3)
    d.ellipse((cx - r + 4, cy - r + 6, cx + r - 4, cy + r - 2), outline=GOLD_LIGHT, width=1)
    return rgba


def draw_sandy(d: ImageDraw.ImageDraw, size: int) -> None:
    cx, cy = size / 2, size / 2 + size * 0.06
    skin = hex_rgb("#c8a888")
    robe = hex_rgb("#486878")
    robe_hi = hex_rgb("#88b0c0")
    # 肩與袈裟
    d.chord((cx - size * 0.28, cy + size * 0.02, cx + size * 0.28, cy + size * 0.38), 0, 180, fill=robe)
    d.polygon([(cx - size * 0.22, cy), (cx, cy - size * 0.08), (cx + size * 0.22, cy)], fill=robe_hi)
    # 頭
    hr = size * 0.16
    d.ellipse((cx - hr, cy - hr * 1.35, cx + hr, cy + hr * 0.35), fill=skin)
    # 光頭高光
    d.ellipse((cx - hr * 0.5, cy - hr * 1.1, cx + hr * 0.2, cy - hr * 0.5), fill=hex_rgb("#f0dcc8"))
    # 念珠
    for i in range(7):
        ang = math.pi * 0.55 + i * 0.12
        bx = cx + math.cos(ang) * hr * 0.85
        by = cy + math.sin(ang) * hr * 0.5 + hr * 0.15
        d.ellipse((bx - 5, by - 5, bx + 5, by + 5), fill=GOLD_MID)
    # 禪杖（肩後）
    sx, sy = cx + size * 0.22, cy - size * 0.35
    d.rectangle((sx - 4, sy, sx + 4, cy + size * 0.25), fill=hex_rgb("#6a5030"))
    d.ellipse((sx - 10, sy - 12, sx + 10, sy + 8), fill=GOLD_MID, outline=GOLD_LIGHT)
    # rim light
    d.arc((cx - hr, cy - hr, cx + hr, cy + hr), 200, 340, fill=(*hex_rgb("#ffffff"), 120), width=3)


def draw_bajie(d: ImageDraw.ImageDraw, size: int) -> None:
    cx, cy = size / 2, size / 2 + size * 0.08
    pink = hex_rgb("#e8a0a8")
    pink_d = hex_rgb("#c06068")
    ear_c = hex_rgb("#f0b0b8")
    hr = size * 0.17
    d.chord((cx - size * 0.3, cy + size * 0.05, cx + size * 0.3, cy + size * 0.4), 0, 180, fill=hex_rgb("#284838"))
    d.ellipse((cx - hr, cy - hr, cx + hr, cy + hr * 0.9), fill=pink)
    for sx in (-1, 1):
        ex = cx + sx * hr * 1.05
        d.ellipse((ex - hr * 0.35, cy - hr * 1.3, ex + hr * 0.45, cy - hr * 0.35), fill=ear_c)
    d.ellipse((cx - hr * 0.45, cy - hr * 0.2, cx + hr * 0.55, cy + hr * 0.55), fill=pink_d)
    d.ellipse((cx - hr * 0.35, cy + hr * 0.05, cx - hr * 0.05, cy + hr * 0.35), fill=hex_rgb("#ff7088"))
    d.ellipse((cx + hr * 0.05, cy + hr * 0.05, cx + hr * 0.35, cy + hr * 0.35), fill=hex_rgb("#ff7088"))
    d.ellipse((cx - hr * 0.15, cy - hr * 0.55, cx + hr * 0.15, cy - hr * 0.25), fill=hex_rgb("#101010"))


def draw_wukong(d: ImageDraw.ImageDraw, size: int) -> None:
    cx, cy = size / 2, size / 2 + size * 0.05
    fur = hex_rgb("#a87848")
    fur_d = hex_rgb("#704020")
    face = hex_rgb("#f0c898")
    hr = size * 0.16
    # 紅披風暗示
    d.pieslice((cx - size * 0.32, cy - size * 0.1, cx + size * 0.32, cy + size * 0.45), 180, 360, fill=hex_rgb("#c82028"))
    d.chord((cx - size * 0.28, cy + size * 0.02, cx + size * 0.28, cy + size * 0.38), 0, 180, fill=fur_d)
    d.ellipse((cx - hr, cy - hr * 0.9, cx + hr, cy + hr), fill=face)
    # 猴毛邊
    d.arc((cx - hr * 1.1, cy - hr * 0.5, cx + hr * 1.1, cy + hr * 0.8), 180, 360, fill=fur, width=8)
    # 金箍
    d.arc((cx - hr * 0.95, cy - hr * 1.15, cx + hr * 0.95, cy - hr * 0.35), 190, 350, fill=GOLD_MID, width=6)
    d.arc((cx - hr * 0.85, cy - hr * 1.05, cx + hr * 0.55, cy - hr * 0.55), 200, 280, fill=GOLD_LIGHT, width=2)
    d.ellipse((cx - hr * 0.5, cy - hr * 0.35, cx - hr * 0.25, cy - hr * 0.1), fill=hex_rgb("#201010"))
    d.ellipse((cx + hr * 0.25, cy - hr * 0.35, cx + hr * 0.5, cy - hr * 0.1), fill=hex_rgb("#201010"))


def draw_tangseng(d: ImageDraw.ImageDraw, size: int) -> None:
    cx, cy = size / 2, size / 2 + size * 0.06
    kasaya = hex_rgb("#e8c848")
    kasaya_d = hex_rgb("#a88818")
    skin = hex_rgb("#f0d8b8")
    hr = size * 0.15
    d.chord((cx - size * 0.3, cy, cx + size * 0.3, cy + size * 0.42), 0, 180, fill=kasaya)
    d.polygon([(cx - size * 0.18, cy + size * 0.05), (cx, cy - size * 0.05), (cx + size * 0.18, cy + size * 0.05)], fill=kasaya_d)
    d.ellipse((cx - hr, cy - hr * 1.2, cx + hr, cy + hr * 0.4), fill=skin)
    # 僧帽
    d.polygon(
        [(cx - hr * 1.1, cy - hr * 0.7), (cx, cy - hr * 1.45), (cx + hr * 1.1, cy - hr * 0.7), (cx + hr * 0.5, cy - hr * 0.85), (cx - hr * 0.5, cy - hr * 0.85)],
        fill=hex_rgb("#f8f0e8"),
    )
    d.line((cx - hr * 0.9, cy - hr * 0.75, cx + hr * 0.9, cy - hr * 0.75), fill=hex_rgb("#b0a898"), width=2)
    d.ellipse((cx - hr * 0.12, cy - hr * 0.55, cx + hr * 0.12, cy - hr * 0.32), fill=hex_rgb("#302820"))


HIGH_META = {
    "sandy": (hex_rgb("#1a3040"), hex_rgb("#0a1820"), draw_sandy),
    "bajie": (hex_rgb("#402028"), hex_rgb("#180810"), draw_bajie),
    "wukong": (hex_rgb("#501810"), hex_rgb("#200808"), draw_wukong),
    "tangseng": (hex_rgb("#504010"), hex_rgb("#281808"), draw_tangseng),
}


def render_high_symbol(name: str, size: int = SYM_SIZE) -> Image.Image:
    sky, floor, drawer = HIGH_META[name]
    img = portrait_base(size, sky, floor)
    drawer(ImageDraw.Draw(img), size)
    cx, cy = size / 2, size / 2
    glow = glow_layer(size, cx, cy - size * 0.08, size * 0.42, GOLD_LIGHT, size * 0.06)
    img = Image.alpha_composite(img, glow)
    return apply_vignette(add_gloss(img, size * 0.38, size * 0.22, size * 0.18, size * 0.1, 45))


# ── 散佈：經書 ─────────────────────────────────────────────────────────


def render_sutra(size: int = SYM_SIZE) -> Image.Image:
    cx, cy = size / 2, size / 2
    base = radial_fill(size, cx, cy, size * 0.55, hex_rgb("#604010"), hex_rgb("#180c04"))
    rgba = base.convert("RGBA")
    glow = glow_layer(size, cx, cy, size * 0.35, GOLD_MID, size * 0.12)
    rgba = Image.alpha_composite(rgba, glow)
    d = ImageDraw.Draw(rgba)
    bw, bh = size * 0.38, size * 0.28
    bx, by = cx - bw / 2, cy - bh / 2 + size * 0.02
    # 書本
    d.rounded_rectangle((bx, by, bx + bw, by + bh), radius=8, fill=GOLD_DARK, outline=GOLD_LIGHT, width=3)
    d.rectangle((bx + bw * 0.08, by + bh * 0.12, bx + bw * 0.92, by + bh * 0.88), fill=hex_rgb("#fff8e0"))
    for i in range(5):
        yy = by + bh * (0.22 + i * 0.13)
        d.line((bx + bw * 0.15, yy, bx + bw * 0.85, yy), fill=hex_rgb("#c8a040"), width=2)
    d.rectangle((cx - 3, by, cx + 3, by + bh), fill=GOLD_MID)
    # 漩渦光
    for i in range(3):
        r = size * (0.15 + i * 0.08)
        d.arc((cx - r, cy - r, cx + r, cy + r), 30 + i * 40, 200 + i * 40, fill=GOLD_LIGHT, width=2)
    return apply_vignette(add_gloss(rgba, cx - bw * 0.15, by + 8, bw * 0.35, bh * 0.2, 70))


# ── 三昧火球 ───────────────────────────────────────────────────────────

FIRE_PALETTE = [
    (hex_rgb("#40e878"), hex_rgb("#a0ffe0"), hex_rgb("#e0fff0")),
    (hex_rgb("#28d0e8"), hex_rgb("#80f0ff"), hex_rgb("#d0fcff")),
    (hex_rgb("#a040f0"), hex_rgb("#d080ff"), hex_rgb("#f0d0ff")),
    (hex_rgb("#ff8030"), hex_rgb("#ffc060"), hex_rgb("#ffe8c0")),
]


def render_fire_orb(level: int, size: int = SYM_SIZE) -> Image.Image:
    """level 1..4"""
    dark, mid, light = FIRE_PALETTE[level - 1]
    cx, cy = size / 2, size / 2
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    intensity = 0.85 + level * 0.05
    outer_r = size * (0.22 + level * 0.03) * intensity
    g1 = glow_layer(size, cx, cy, outer_r * 1.35, mid, size * (0.08 + level * 0.02))
    g2 = glow_layer(size, cx, cy, outer_r * 0.75, light, size * 0.04)
    img = Image.alpha_composite(img, g1)
    img = Image.alpha_composite(img, g2)
    d = ImageDraw.Draw(img)
    d.ellipse((cx - outer_r, cy - outer_r, cx + outer_r, cy + outer_r), fill=dark, outline=light, width=2)
    d.ellipse((cx - outer_r * 0.55, cy - outer_r * 0.65, cx + outer_r * 0.15, cy - outer_r * 0.05), fill=(*light, 180))
    # 火焰舌（強度隨 level 增加）
    for i in range(level + 2):
        ang = -math.pi / 2 + (i - level / 2) * 0.35
        fl = outer_r * (1.1 + (i % 2) * 0.15)
        x2 = cx + math.cos(ang) * fl * 0.35
        y2 = cy + math.sin(ang) * fl * 0.9 - outer_r * 0.5
        d.polygon(
            [(cx + math.cos(ang) * outer_r * 0.3, cy + math.sin(ang) * outer_r * 0.2), (x2, y2), (cx + math.cos(ang + 0.2) * outer_r * 0.2, cy)],
            fill=mid,
        )
    return apply_vignette(img, margin=0.05)


# ── 爆發 FX：悟空躍火 ──────────────────────────────────────────────────


def render_journey_burst(size: int = SYM_SIZE) -> Image.Image:
    """全幅立繪感；背景透明。"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    cx, cy = size / 2, size / 2 + size * 0.08
    # 火焰環境（半透明）
    for col, r, bl in (
        (hex_rgb("#ff6020"), size * 0.48, 18),
        (hex_rgb("#ff9040"), size * 0.38, 12),
        (hex_rgb("#ffe060"), size * 0.28, 8),
    ):
        g = glow_layer(size, cx, cy + size * 0.05, r, col, bl)
        img = Image.alpha_composite(img, g)
    d = ImageDraw.Draw(img)
    # 跳躍姿態剪影 — 悟空
    scale = size / 256
    body_c = hex_rgb("#f0c090")
    suit = hex_rgb("#c82830")
    gold = GOLD_MID
    # 腿
    d.polygon([(cx - 40 * scale, cy + 60 * scale), (cx - 20 * scale, cy + 10 * scale), (cx - 55 * scale, cy + 85 * scale)], fill=suit)
    d.polygon([(cx + 25 * scale, cy + 20 * scale), (cx + 50 * scale, cy + 70 * scale), (cx + 10 * scale, cy + 50 * scale)], fill=suit)
    # 身軀 + 披風
    d.pieslice((cx - 35 * scale, cy - 30 * scale, cx + 35 * scale, cy + 50 * scale), 200, 340, fill=suit)
    d.ellipse((cx - 28 * scale, cy - 35 * scale, cx + 28 * scale, cy + 25 * scale), fill=body_c)
    # 頭 + 金箍
    d.ellipse((cx - 22 * scale, cy - 75 * scale, cx + 22 * scale, cy - 25 * scale), fill=body_c)
    d.arc((cx - 24 * scale, cy - 78 * scale, cx + 24 * scale, cy - 40 * scale), 190, 350, fill=gold, width=int(5 * scale))
    #  arms + 棒
    d.line((cx - 30 * scale, cy - 10 * scale, cx - 70 * scale, cy - 50 * scale), fill=body_c, width=int(10 * scale))
    d.line((cx + 20 * scale, cy - 15 * scale, cx + 75 * scale, cy - 55 * scale), fill=body_c, width=int(8 * scale))
    d.rectangle((cx + 70 * scale, cy - 90 * scale, cx + 82 * scale, cy + 30 * scale), fill=gold)
    # 尾焰粒子
    for i in range(12):
        ang = math.pi * 0.3 + i * 0.25
        px = cx + math.cos(ang) * size * 0.35
        py = cy + math.sin(ang) * size * 0.25 + size * 0.1
        d.ellipse((px - 6, py - 6, px + 6, py + 6), fill=hex_rgb("#ffa040"))
    rim = glow_layer(size, cx - size * 0.15, cy - size * 0.2, size * 0.12, GOLD_LIGHT, 6)
    img = Image.alpha_composite(img, rim)
    return img


# ── 背景 ───────────────────────────────────────────────────────────────


def render_background(size: tuple[int, int] = BG_SIZE) -> Image.Image:
    w, h = size
    img = Image.new("RGB", size)
    px = img.load()
    for y in range(h):
        for x in range(w):
            t = y / (h - 1)
            horiz = x / (w - 1)
            base = lerp_rgb(hex_rgb("#1a0508"), hex_rgb("#080204"), t)
            if horiz < 0.5:
                base = lerp_rgb(base, hex_rgb("#401018"), (0.5 - horiz) * 0.4)
            else:
                base = lerp_rgb(base, hex_rgb("#302010"), (horiz - 0.5) * 0.35)
            # 火焰山赤紅天光
            glow_t = max(0, 1 - math.hypot((x - w * 0.72) / (w * 0.35), (y - h * 0.35) / (h * 0.4)))
            base = lerp_rgb(base, hex_rgb("#c02818"), glow_t * 0.55)
            px[x, y] = base
    rgba = img.convert("RGBA")
    # 遠山剪影
    d = ImageDraw.Draw(rgba)
    mountain = [(0, h), (w * 0.15, h * 0.55), (w * 0.35, h * 0.62), (w * 0.55, h * 0.42), (w * 0.78, h * 0.58), (w, h * 0.48), (w, h)]
    d.polygon(mountain, fill=(20, 8, 12, 220))
    # 寺廟門樓
    tw, th = int(w * 0.22), int(h * 0.42)
    tx, ty = int(w * 0.12), int(h * 0.38)
    d.rectangle((tx, ty, tx + tw, ty + th), fill=(hex_rgb("#2a1810")[0], hex_rgb("#2a1810")[1], hex_rgb("#2a1810")[2], 240))
    roof_h = int(th * 0.18)
    d.polygon([(tx - 15, ty), (tx + tw // 2, ty - roof_h), (tx + tw + 15, ty)], fill=(hex_rgb("#8a2020")[0], hex_rgb("#8a2020")[1], hex_rgb("#8a2020")[2], 255))
    d.rectangle((tx + tw * 0.35, ty + th * 0.35, tx + tw * 0.65, ty + th), fill=(hex_rgb("#0a0606")[0], hex_rgb("#0a0606")[1], hex_rgb("#0a0606")[2], 255))
    for gx in range(tx, tx + tw, int(tw / 4)):
        d.rectangle((gx, ty + th * 0.08, gx + 8, ty + th * 0.35), fill=hex_rgb("#c8a030"))
    # 煙霧層
    smoke = Image.new("RGBA", size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(smoke)
    for i in range(8):
        sx = w * (0.3 + i * 0.08)
        sy = h * (0.25 + (i % 3) * 0.05)
        sr = w * (0.08 + (i % 4) * 0.02)
        sd.ellipse((sx - sr, sy - sr * 0.4, sx + sr, sy + sr * 0.6), fill=(80, 40, 30, 35 + i * 8))
    smoke = smoke.filter(ImageFilter.GaussianBlur(radius=12))
    rgba = Image.alpha_composite(rgba, smoke)
    # 前景火星
    d = ImageDraw.Draw(rgba)
    random_seed = 42
    for i in range(60):
        random_seed = (random_seed * 1103515245 + 12345) & 0x7FFFFFFF
        fx = random_seed % w
        fy = (random_seed // 7) % int(h * 0.85)
        c = hex_rgb("#ff8040") if i % 3 else hex_rgb("#ffc060")
        d.ellipse((fx, fy, fx + 3, fy + 3), fill=(*c, 160))
    return rgba.convert("RGB")


# ── 匯出 ───────────────────────────────────────────────────────────────


def generate_all(out_dir: Path | str | None = None) -> dict[str, Path]:
    """產生全部 journeyslots 素材，回傳檔名 → 路徑。"""
    out = Path(out_dir) if out_dir else OUT_DIR
    out.mkdir(parents=True, exist_ok=True)
    written: dict[str, Path] = {}

    for name in LOW_DRAWERS:
        path = out / f"{name}.png"
        render_low_symbol(name).save(path, "PNG")
        written[name + ".png"] = path

    for name in HIGH_META:
        path = out / f"{name}.png"
        render_high_symbol(name).save(path, "PNG")
        written[name + ".png"] = path

    sutra_path = out / "sutra.png"
    render_sutra().save(sutra_path, "PNG")
    written["sutra.png"] = sutra_path

    for lv in range(1, 5):
        fn = f"fire_{lv}.png"
        path = out / fn
        render_fire_orb(lv).save(path, "PNG")
        written[fn] = path

    burst_path = out / "journey_burst.png"
    render_journey_burst(SYM_SIZE).save(burst_path, "PNG")
    written["journey_burst.png"] = burst_path

    bg_path = out / "bg.jpg"
    render_background().save(bg_path, "JPEG", quality=88, optimize=True)
    written["bg.jpg"] = bg_path

    return written


def main() -> None:
    files = generate_all()
    print(f"已寫入 {len(files)} 個檔案 → {OUT_DIR}")
    for fn in sorted(files):
        p = files[fn]
        print(f"  {fn:22s}  {p.stat().st_size:>8,} bytes  ({p.suffix[1:].upper()})")


if __name__ == "__main__":
    main()