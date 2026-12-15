#!/usr/bin/env python3
"""躲貓貓競技場（ph1～ph4）的擺設：用 furniture.json 現成的擺設隨機（固定種子，結果固定）擺滿房間，寫出
client/assets/terrain/<id>/decor.json（客戶端的 decorHere 讀它：畫面、擋路、躲藏者按它變身）。
每張場同一種東西擺很多件，躲藏者才有「混在同款裡」的藏法。只用標準庫。重跑後 git diff 會看到擺設有沒有變。
用法：python tools/gen_ph_decor.py
"""
import json, math, os, random

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FURN = os.path.join(ROOT, "client", "assets", "furniture", "furniture.json")

# 房間範圍要與 gen_assets.py 的 ROOM_BOX 一致（含邊界的格）。2026-12-09 使用者要求：地圖放大兩倍（每邊 2 倍：29×21 → 58×42）、
# 擺設密度 3 倍（件數 = 原本 pool 的數量 × MULT）、擺設不擋路。
BOX = [25, 11, 82, 52]
MULT = 12   # 面積 4 倍 × 密度 3 倍
ARENAS = {
    "ph1": dict(box=BOX, seed=11, name="客廳", pool=[
        ("classic_sofa", 3), ("classic_armchair", 3), ("classic_wood_chair", 5), ("classic_wood_table", 3), ("classic_desk", 2),
        ("classic_bookcase", 3), ("classic_wardrobe", 2), ("classic_file_cabinet", 2), ("classic_low_table", 2), ("classic_wood_stool", 4),
        ("classic_bed", 2), ("classic_office_chair", 2), ("classic_low_cabinet", 2), ("stylish_floor_lamp", 3), ("classic_bonsai", 3),
        ("classic_broadleaf", 2), ("classic_branch", 2), ("stylish_tv_stand", 1)]),
    "ph2": dict(box=BOX, seed=22, name="餐廳", pool=[
        ("diner_chair_red", 4), ("diner_chair_teal", 4), ("diner_chair_pink", 3), ("diner_booth_red", 2), ("diner_booth_teal", 2),
        ("diner_table_red", 3), ("diner_table_teal", 3), ("diner_table_pink", 2), ("diner_long_table_red", 2), ("diner_stool_red", 3),
        ("diner_stool_pink", 3), ("diner_stool_teal", 2), ("diner_counter_teal", 2), ("diner_jukebox", 2), ("diner_back_counter", 1),
        ("midcentury_palm", 2), ("midcentury_monstera", 2), ("midcentury_aloe", 2)]),
    "ph3": dict(box=BOX, seed=33, name="書房", pool=[
        ("mansion_sofa", 2), ("mansion_armchair", 3), ("mansion_bookcase", 3), ("mansion_cabinet_bookcase", 2), ("mansion_grandfather_clock", 3),
        ("mansion_globe_bar", 2), ("mansion_fireplace", 1), ("mansion_chair", 4), ("mansion_low_table", 3), ("mansion_side_table", 3),
        ("mansion_swivel_chair", 2), ("graveyard_angel", 2), ("midcentury_palm", 3), ("midcentury_monstera", 2), ("midcentury_lounge_green", 2),
        ("midcentury_eames", 2), ("midcentury_sculpture", 2), ("stylish_orchid_pink", 2)]),
    "ph4": dict(box=BOX, seed=44, name="聖誕屋", pool=[   # 全部是聖誕節擺設（2026-12-15 使用者要求）
        ("xmas_tree", 3), ("xmas_tree_small", 2), ("xmas_white_tree", 2), ("xmas_snow_fir", 2), ("xmas_snowman", 2),
        ("xmas_snowman_small", 2), ("xmas_snowman_doll", 2), ("xmas_nutcracker", 2), ("xmas_teddy", 2), ("xmas_teddy_white", 1),
        ("xmas_gingerbread_house", 2), ("xmas_gingerbread_man", 2), ("xmas_gift_red_ribbon", 2), ("xmas_gift_blue_gold", 2),
        ("xmas_gift_gold", 1), ("xmas_gift_green", 2), ("xmas_gift_white_gold", 1), ("xmas_gift_round", 1), ("xmas_gift_bag", 2),
        ("xmas_poinsettia", 2), ("xmas_mini_tree", 2), ("xmas_candy_cane", 2), ("xmas_stocking", 1), ("xmas_santa_hat", 2),
        ("xmas_cookie_plate", 1), ("xmas_candle", 1)]),
}

def main():
    items = {i["id"]: i for i in json.load(open(FURN, encoding="utf-8"))["items"]}
    for aid, a in ARENAS.items():
        rnd = random.Random(a["seed"])
        x0, y0, x1, y1 = a["box"]
        taken = set()
        # 南側出生區（最下面 3 行）與北緣第一行留空，不擺東西
        def free(ix, iy, cw, ch):   # 先試不重疊的位置（不留空隙）；擺設不擋路，擠不下時才允許疊在一起
            if ix < x0 + 1 or ix + cw - 1 > x1 - 1 or iy < y0 + 1 or iy + ch - 1 > y1 - 4:
                return False
            return all((cx, cy) not in taken for cx in range(ix, ix + cw) for cy in range(iy, iy + ch))
        placed = []
        todo = [iid for iid, n in a["pool"] for _ in range(n * MULT)]
        rnd.shuffle(todo)
        for iid in todo:
            d = items[iid]
            cw, ch = max(1, math.ceil(d.get("w", 1))), max(1, math.ceil(d.get("h", 1)))
            for k in range(100):
                ix, iy = rnd.randint(x0 + 1, x1 - cw), rnd.randint(y0 + 1, y1 - 4 - ch + 1)
                if free(ix, iy, cw, ch) or k >= 80:
                    for cx in range(ix, ix + cw):
                        for cy in range(iy, iy + ch):
                            taken.add((cx, cy))
                    placed.append(dict(item=iid, x=ix + cw / 2, y=float(iy + ch)))
                    break
        placed.sort(key=lambda e: (e["y"], e["x"]))
        # 躲藏者的出生點：房間裡隨機的格子（不在最下面的出生區）
        cells = [(cx, cy) for cx in range(x0 + 1, x1) for cy in range(y0 + 1, y1 - 4)]
        rnd.shuffle(cells)
        out = {"_comment": f"躲貓貓競技場「{a['name']}」的擺設（tools/gen_ph_decor.py 產生，固定種子；不要手改，要改去改產生器）。item＝furniture.json 的擺設 id；x＝中心在第幾格、y＝底邊在第幾格；擺設不擋路（沒有 block）。spawnSeeker＝搜尋者出生格；spawnHider＝躲藏者可能的出生格。",
               "name": a["name"], "spawnSeeker": [(x0 + x1) // 2, y1 - 1], "spawnHider": [list(c) for c in cells[:40]], "items": placed}
        path = os.path.join(ROOT, "client", "assets", "terrain", aid, "decor.json")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            json.dump(out, f, ensure_ascii=False, indent=1)
            f.write("\n")
        print(f"{aid}: {len(placed)}/{len(todo)} 件")

if __name__ == "__main__":
    main()
