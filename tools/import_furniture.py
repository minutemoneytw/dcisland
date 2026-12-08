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
    'stylish': ('Stylish_Furniture/Stylish_Furniture/stylish_furnitureset.png', {
        16: (386, 66, 398, 94), 17: (401, 66, 413, 94), 22: (368, 105, 383, 126), 23: (387, 102, 395, 126), 24: (403, 112, 412, 126),
        25: (416, 82, 431, 126), 36: (18, 202, 61, 238), 37: (66, 202, 109, 238), 38: (114, 202, 157, 238), 45: (32, 251, 47, 302),
        46: (55, 251, 79, 302), 47: (87, 251, 111, 302), 48: (115, 266, 158, 302), 77: (117, 344, 138, 382), 78: (146, 349, 168, 382),
        79: (181, 361, 202, 382), 87: (117, 390, 138, 414), 88: (151, 386, 168, 414), 89: (181, 390, 202, 414), 97: (117, 425, 138, 446),
        98: (151, 421, 168, 446), 99: (181, 425, 202, 446), 70: (369, 336, 382, 382), 71: (385, 336, 398, 382), 55: (117, 304, 136, 319),
        56: (150, 304, 169, 319), 42: (340, 226, 348, 253), 43: (402, 213, 429, 249), 44: (357, 228, 394, 253), 59: (339, 295, 348, 317),
        60: (356, 299, 362, 316), 61: (372, 299, 378, 316), 52: (370, 263, 381, 285), 53: (386, 261, 397, 285), 72: (402, 325, 413, 350),
        73: (418, 325, 429, 350), 92: (273, 385, 334, 446), 93: (337, 385, 382, 446), 90: (400, 352, 431, 447),
        1: (5, 5, 42, 45), 2: (53, 5, 90, 45), 3: (96, 6, 127, 45), 4: (149, 5, 218, 45), 5: (229, 5, 298, 45),
        6: (306, 0, 334, 63), 7: (339, 0, 378, 70), 8: (388, 10, 443, 61), 9: (53, 48, 74, 89), 10: (5, 64, 42, 90),
        11: (83, 71, 108, 94), 12: (118, 65, 136, 94), 13: (144, 48, 159, 126), 14: (162, 65, 205, 126), 15: (208, 48, 223, 126),
        18: (226, 70, 269, 126), 19: (281, 90, 295, 127), 20: (312, 87, 327, 127), 21: (344, 96, 359, 127), 31: (209, 154, 270, 189),
        32: (273, 154, 334, 189), 33: (347, 144, 366, 206), 39: (180, 192, 219, 254), 57: (192, 261, 207, 334), 49: (276, 256, 315, 318),
        41: (276, 192, 315, 254), 58: (227, 261, 255, 334), 67: (275, 326, 300, 350), 82: (288, 356, 303, 382), 69: (339, 326, 364, 350),
        68: (307, 326, 332, 350), 83: (315, 356, 335, 382), 80: (208, 352, 223, 383),
        '81L': (226, 352, 240, 383), '81B': (240, 352, 255, 383), '81F': (256, 352, 271, 383),   # 81 是黏在一起的三個面：左側、背面、正面
        '91R': (208, 403, 223, 444), '91L': (224, 403, 239, 444), '91B': (240, 403, 255, 444), '91F': (256, 403, 271, 444),   # 91 一格裡四個面
    }),
    'rustic': ('Rustic_Furniture/Rustic_Furniture/rustic_furnitureset.png', {
        1: (6, 14, 25, 30), 2: (48, 8, 63, 29), 3: (71, 0, 88, 31), 4: (96, 6, 127, 28), 5: (165, 17, 174, 30),
        6: (177, 4, 186, 14), 7: (289, 5, 318, 26), 8: (321, 3, 350, 28), 10: (197, 25, 222, 62), 11: (230, 27, 281, 62),
        12: (357, 9, 382, 62), 13: (14, 53, 33, 84), 14: (80, 54, 95, 85), 15: (97, 38, 126, 60), 16: (295, 34, 346, 62),
        17: (46, 60, 65, 85), 21: (104, 85, 135, 126), 22: (152, 85, 183, 126), 23: (193, 70, 222, 126), 24: (225, 70, 254, 126),
        25: (257, 70, 286, 126), 26: (289, 88, 318, 126), 27: (321, 88, 350, 126), 28: (353, 89, 382, 126), 29: (64, 131, 79, 158),
        30: (83, 133, 92, 158), 31: (99, 145, 107, 158), 32: (129, 130, 143, 158), 33: (146, 140, 157, 158), 34: (163, 145, 172, 158),
        35: (201, 128, 223, 191), 36: (241, 128, 255, 191), 37: (257, 133, 286, 190), 38: (357, 134, 378, 158), 39: (8, 155, 39, 223),
        40: (72, 160, 103, 223), 41: (298, 145, 319, 191), 42: (337, 145, 351, 191), 43: (357, 166, 378, 190), 44: (129, 176, 190, 223),
        45: (197, 196, 218, 222), 46: (229, 196, 250, 221), 47: (261, 198, 282, 221), 48: (304, 195, 319, 223), 49: (337, 204, 350, 221),
        50: (369, 198, 382, 222), 51: (1, 240, 30, 287), 52: (33, 240, 62, 287), 53: (144, 231, 159, 287), 54: (176, 231, 191, 287),
        55: (193, 225, 254, 286), 57: (322, 240, 349, 287), 58: (354, 240, 381, 287), 59: (65, 243, 94, 287), 60: (97, 242, 126, 287),
        '9F': (128, 27, 159, 62), '9B': (160, 31, 191, 62),   # 9 是黏在一起的單人沙發正面、背面（背面那半上緣避開 5 號小畫）
        'floor': (291, 269, 306, 284),   # 56 右下的木地板裡裁 16×16（兩排木板、接縫錯開）
    }),
    'coastal': ('Coastal_Furniture/Coastal_Furniture/coastal_furnitureset.png', {
        1: (5, 24, 58, 62), 2: (69, 24, 122, 62), 3: (133, 32, 186, 62), 4: (196, 8, 221, 62), 5: (228, 8, 253, 62),
        7: (388, 21, 413, 62), 8: (420, 21, 445, 62), 10: (17, 88, 30, 124), 12: (112, 96, 127, 127), 13: (144, 102, 159, 127),
        14: (176, 96, 191, 127), 17: (289, 96, 318, 127), 18: (321, 96, 350, 127), 19: (369, 82, 382, 127), 20: (394, 82, 414, 127),
        21: (417, 96, 446, 127), 22: (67, 140, 92, 190), 23: (99, 140, 124, 190), 24: (131, 140, 156, 190), 25: (163, 140, 188, 190),
        26: (193, 134, 206, 190), 27: (225, 134, 250, 190), 28: (338, 145, 350, 190), 29: (360, 139, 378, 190), 30: (423, 144, 442, 159),
        31: (7, 151, 24, 187), 32: (32, 165, 63, 188), 33: (257, 154, 286, 190), 34: (289, 154, 318, 190), 35: (401, 148, 414, 190),
        38: (390, 214, 441, 249), 39: (0, 219, 31, 287), 40: (33, 240, 94, 287), 41: (96, 224, 127, 287), 42: (134, 234, 153, 254),
        43: (166, 234, 185, 254), 44: (213, 228, 250, 286), 45: (272, 215, 287, 286), 46: (309, 224, 346, 286), 47: (368, 215, 383, 286),
        48: (134, 266, 153, 286), 49: (177, 262, 189, 286), 50: (400, 258, 447, 285), 51: (17, 313, 62, 350), 52: (81, 313, 126, 350),
        53: (135, 298, 158, 350), 54: (167, 298, 190, 350), 55: (199, 320, 216, 351), 56: (272, 320, 287, 351), 61: (231, 327, 248, 351),
        62: (6, 370, 24, 382), 63: (38, 369, 58, 382), 64: (67, 370, 75, 382), 65: (80, 371, 95, 382), 66: (98, 362, 109, 382),
        67: (115, 370, 125, 381), 68: (131, 371, 140, 382), 69: (146, 354, 157, 382), 70: (161, 360, 175, 382), 71: (179, 369, 189, 382),
        72: (210, 371, 222, 381), 73: (226, 371, 238, 381), 74: (240, 371, 255, 382), 75: (257, 370, 270, 382), 77: (289, 369, 302, 382),
        78: (305, 368, 318, 383), 79: (321, 358, 350, 379), 80: (354, 369, 365, 382), 81: (369, 362, 382, 381), 84: (434, 358, 444, 382),
        '6A': (256, 25, 287, 62), '6G': (288, 25, 319, 62), '6B': (352, 25, 383, 62),   # 6 是四張黏在一起：空的、灰靠枕、藍靠枕（不用）、背面
        '11L': (32, 85, 63, 126), '11R': (64, 85, 95, 126),   # 11 是兩張桌子
        'floor': (419, 333, 434, 348),   # 60 右下的木地板裡裁 16×16
    }),
    'midcentury': ('midcentury_modern_furnitureset.png', {
        59: (416, 229, 447, 287), 73: (320, 275, 335, 287), 74: (352, 267, 371, 287), 75: (384, 259, 399, 287),
        93: (416, 299, 446, 351), 100: (449, 326, 462, 351),   # 盆栽
        101: (64, 363, 78, 446), 102: (160, 356, 175, 446), 109: (4, 380, 44, 446), 110: (97, 373, 140, 446),
        113: (388, 433, 427, 478), 114: (455, 419, 471, 479), 115: (551, 419, 567, 479), 117: (484, 434, 523, 479),
        1: (3, 23, 28, 62), 2: (67, 27, 94, 62), 3: (99, 23, 124, 62), 4: (163, 27, 190, 62), 5: (195, 23, 220, 62),
        6: (259, 27, 286, 62), 7: (288, 25, 303, 61), 8: (353, 32, 366, 63), 9: (449, 1, 510, 62), 11: (35, 34, 60, 62),
        12: (131, 34, 156, 62), 13: (227, 34, 252, 62), 14: (320, 40, 351, 61), 15: (385, 35, 404, 62), 16: (417, 35, 436, 62),
        17: (449, 65, 510, 126), 18: (3, 97, 44, 127), 19: (67, 97, 108, 127), 20: (129, 84, 142, 126), 21: (161, 97, 180, 126),
        22: (193, 97, 212, 126), 23: (225, 97, 244, 126), 24: (272, 96, 287, 127), 25: (298, 96, 319, 127), 26: (332, 76, 350, 126),
        27: (358, 76, 382, 126), 28: (384, 101, 399, 126), 29: (420, 84, 444, 126), 30: (514, 102, 524, 123), 31: (527, 102, 542, 123),
        32: (545, 102, 555, 123), 33: (6, 139, 41, 189), 34: (130, 144, 158, 190), 35: (422, 146, 442, 159), 36: (449, 129, 510, 190),
        37: (514, 146, 526, 158), 38: (70, 152, 105, 190), 39: (167, 160, 184, 188), 40: (195, 163, 220, 188), 41: (225, 155, 262, 189),
        42: (289, 156, 326, 190), 43: (353, 156, 390, 190), 44: (416, 180, 431, 191), 45: (514, 177, 526, 189), 46: (546, 178, 558, 190),
        47: (353, 194, 381, 222), 48: (384, 197, 415, 220), 49: (1, 217, 46, 254), 50: (65, 217, 110, 254), 51: (131, 197, 156, 254),
        55: (355, 227, 396, 252), 56: (451, 195, 508, 252), 57: (513, 209, 528, 223), 58: (545, 210, 557, 222), 60: (512, 241, 527, 255),
        61: (544, 241, 559, 255), 62: (4, 257, 23, 283), 63: (36, 256, 57, 287), 64: (70, 257, 89, 286), 65: (98, 267, 109, 287),
        66: (130, 267, 141, 287), 67: (162, 267, 173, 287), 68: (194, 261, 211, 287), 69: (215, 261, 232, 287), 70: (236, 261, 253, 287),
        71: (257, 269, 271, 287), 72: (290, 273, 301, 287), 76: (451, 259, 493, 316), 77: (512, 273, 527, 287), 78: (544, 273, 559, 287),
        79: (360, 304, 381, 319), 80: (392, 304, 413, 319), 81: (0, 309, 31, 350), 82: (39, 308, 56, 341), 83: (71, 320, 88, 344),
        84: (102, 310, 117, 343), 85: (135, 308, 152, 341), 86: (167, 320, 184, 344), 87: (198, 310, 213, 343), 88: (230, 308, 247, 341),
        89: (262, 320, 279, 344), 90: (293, 310, 308, 343), 91: (324, 308, 332, 319), 92: (340, 308, 348, 319), 94: (512, 299, 543, 350),
        95: (544, 299, 575, 350), 96: (322, 336, 333, 351), 97: (353, 336, 366, 351), 98: (387, 338, 396, 351), 99: (403, 342, 412, 351),
        103: (192, 370, 239, 407), 104: (256, 384, 303, 415), 105: (327, 361, 351, 413), 106: (384, 370, 431, 407), 107: (448, 384, 495, 415),
        108: (519, 361, 543, 413), 111: (192, 434, 239, 471), 112: (327, 425, 351, 477), 116: (256, 448, 303, 479),
        'floor': (512, 0, 543, 31),   # 10 左上的拼花地板（編織紋週期 32px，整塊用）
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
        42: (130, 160, 157, 175), 54: (130, 176, 157, 191), 47: (1, 172, 14, 190), 48: (20, 172, 28, 190), 49: (35, 176, 44, 190),
        50: (49, 177, 61, 190), 51: (65, 180, 79, 190), 52: (82, 177, 102, 190), 145: (101, 327, 120, 346), 154: (227, 338, 237, 349),
        155: (242, 338, 253, 349), 156: (242, 353, 254, 365), 157: (257, 337, 270, 350), 158: (257, 353, 270, 366), 159: (273, 353, 286, 366),
        160: (274, 338, 286, 349), 176: (210, 369, 221, 382), 178: (226, 370, 237, 381), 179: (241, 369, 254, 382), 180: (257, 370, 270, 381),
        181: (273, 370, 286, 382),
    }),
    'diner': ('50s_Diner/50s_Diner/50sdiner_set.png', {
        1: (16, 25, 31, 59), 2: (48, 26, 63, 61), 3: (80, 32, 95, 60), 4: (99, 26, 124, 63), 5: (131, 33, 172, 62), 6: (181, 17, 202, 62),
        7: (209, 17, 222, 43), 10: (213, 52, 234, 123), 11: (7, 73, 30, 126), 12: (36, 87, 77, 126), 13: (84, 99, 125, 124), 14: (129, 97, 142, 123),
        15: (149, 84, 202, 123), 16: (181, 145, 202, 190), 17: (358, 132, 441, 171), 18: (16, 153, 31, 187), 19: (48, 154, 63, 189), 20: (80, 160, 95, 188),
        21: (99, 154, 124, 191), 22: (131, 161, 172, 190), 24: (213, 180, 234, 251), 25: (358, 180, 441, 219), 26: (7, 201, 30, 254), 27: (36, 215, 77, 254),
        28: (84, 227, 125, 252), 29: (129, 225, 142, 251), 30: (149, 212, 202, 251), 31: (357, 224, 378, 254), 32: (387, 224, 412, 238), 33: (423, 231, 439, 247),
        34: (387, 240, 412, 254), 35: (358, 261, 441, 283), 36: (16, 281, 31, 315), 37: (48, 282, 63, 317), 38: (80, 288, 95, 316), 39: (99, 282, 124, 319),
        40: (131, 289, 172, 318), 41: (181, 273, 202, 318), 42: (358, 292, 377, 316), 43: (390, 292, 409, 316), 44: (420, 288, 442, 318), 46: (358, 320, 378, 334),
        47: (389, 322, 410, 349), 48: (418, 323, 445, 348), 49: (7, 329, 30, 382), 50: (149, 340, 202, 379), 51: (213, 308, 234, 379), 52: (353, 337, 366, 350),
        53: (353, 353, 366, 366), 54: (369, 337, 382, 350), 55: (369, 353, 382, 366), 56: (36, 343, 77, 382), 57: (84, 355, 125, 380), 58: (129, 353, 142, 379),
        59: (353, 369, 366, 382), 75: (130, 384, 142, 414), 76: (145, 385, 158, 413), 77: (165, 390, 172, 412), 78: (178, 391, 188, 412), 79: (195, 386, 220, 414),
        80: (226, 386, 253, 414), 81: (258, 385, 271, 398), 82: (258, 401, 271, 414), 83: (274, 385, 286, 398), 84: (274, 401, 286, 414), 85: (288, 384, 300, 415),
        86: (304, 384, 319, 431), 87: (322, 385, 350, 414), 88: (352, 384, 367, 415), 95: (1, 410, 14, 445), 96: (17, 410, 30, 445), 97: (44, 401, 62, 446),
        98: (67, 402, 92, 445), 99: (100, 403, 123, 445), 100: (129, 416, 141, 446), 101: (145, 417, 158, 445), 102: (160, 416, 175, 430), 104: (273, 416, 287, 429),
        105: (292, 417, 299, 431), 106: (324, 418, 330, 430), 108: (354, 417, 365, 430), 129: (180, 426, 187, 445), 130: (196, 426, 203, 445), 131: (212, 426, 219, 445),
        133: (257, 432, 270, 445), 134: (272, 431, 287, 446), 135: (291, 434, 301, 444), 136: (307, 434, 317, 444), 137: (324, 433, 331, 446), 138: (336, 433, 342, 445),
        139: (344, 434, 350, 446), 140: (352, 434, 367, 444), 141: (371, 433, 379, 446), '103a': (224, 416, 239, 430), '103b': (240, 416, 255, 430), '103c': (256, 416, 271, 430),
        '132a': (224, 432, 239, 446), '132b': (240, 432, 255, 446), 'neon_diner': (387, 354, 428, 366), 'neon_icecream': (387, 371, 445, 381), 'neon_coffee': (384, 387, 431, 397), 'neon_milkshakes': (370, 403, 445, 413),
        'neon_pies': (371, 419, 397, 429), 'neon_fries': (407, 419, 441, 429), 'neon_burgers': (388, 435, 442, 445), 'floor_black': (352, 0, 367, 15), 'floor_teal': (400, 0, 415, 15), 'floor_orange': (352, 32, 367, 47),
        'floor_pink': (400, 32, 415, 47),
    }),
    'mansion': ('FancyMansion_Furniture/FancyMansion_Furniture/fancy_mansion_furnitureset.png', {
        1: (71, 36, 88, 59), 2: (97, 22, 126, 63), 3: (129, 32, 158, 63), 4: (162, 19, 188, 63), 8: (359, 26, 376, 60), 11: (384, 39, 415, 60),
        16: (134, 67, 153, 90), 17: (167, 69, 184, 90), 18: (192, 66, 223, 93), 19: (225, 68, 254, 91), 20: (260, 65, 283, 95), 21: (292, 65, 315, 95),
        32: (232, 116, 247, 151), 33: (264, 123, 279, 149), 34: (294, 122, 309, 153), 36: (326, 128, 345, 159), 39: (390, 128, 406, 159), 41: (358, 137, 377, 159),
        42: (1, 181, 62, 223), 43: (65, 192, 126, 223), 44: (134, 167, 158, 223), 53: (4, 252, 43, 319), 54: (68, 249, 107, 319), 55: (144, 248, 159, 319),
        56: (228, 256, 267, 319), 57: (304, 251, 319, 319), 59: (164, 259, 203, 319), 60: (323, 288, 375, 319), 61: (387, 266, 412, 318), 62: (6, 327, 25, 382),
        63: (67, 331, 92, 382), 69: (387, 335, 412, 382), 70: (35, 347, 60, 382), 74: (195, 343, 236, 382), 75: (259, 343, 300, 382), 79: (289, 391, 350, 472),
    }),
    'graveyard': ('Graveyard/Graveyard/Graveyard_Set.png', {
        40: (66, 225, 141, 303), 50: (16, 225, 63, 303),   # 50 的框原本連到下面的大提燈，只裁天使像
        57: (67, 313, 76, 335), '58a': (83, 313, 92, 335), '58b': (83, 336, 92, 350),   # 58 是提燈和蠟燭黏在一起
        59: (99, 313, 108, 335), 66: (68, 338, 74, 350), 67: (98, 338, 109, 351), 68: (114, 336, 125, 351),
        82: (67, 356, 76, 366), 83: (83, 354, 92, 366), '84a': (96, 353, 111, 367), '84b': (112, 353, 127, 367),
    }),
}

# 盆栽：(素材包, 編號, id, 中文名)。佔地依圖寬、最多 1×1（葉子可伸出去）；朝向只有兩種圖（使用者定）：下／左＝原圖、上／右＝左右鏡像
PLANTS = [
    ('classic', 67, 'bonsai', '小榕樹盆栽'),
    ('classic', 73, 'branch', '枝葉盆栽'),
    ('classic', 74, 'broadleaf', '大葉盆栽'),
    ('stylish', 16, 'orchid_pink', '粉蝴蝶蘭'),
    ('stylish', 17, 'orchid_white', '白蝴蝶蘭'),
    ('stylish', 22, 'grass_pot', '線葉盆栽'),
    ('stylish', 23, 'bamboo', '富貴竹'),
    ('stylish', 24, 'mini_green', '迷你綠植'),
    ('stylish', 25, 'tall_leaf', '高長葉盆栽'),
    ('rustic', 29, 'cactus_arm', '分枝仙人掌'),
    ('rustic', 30, 'cactus_tall', '直柱仙人掌'),
    ('rustic', 31, 'cactus_ball', '小仙人球'),
    ('rustic', 32, 'snake_plant', '虎尾蘭'),
    ('rustic', 33, 'white_aloe', '白盆蘆薈'),
    ('rustic', 34, 'sprout', '白盆小苗'),
    ('coastal', 69, 'tall_snake', '高虎尾蘭'),
    ('coastal', 70, 'grey_pot', '灰盆綠植'),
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
# side_seat＝(座位中心在側面圖第幾欄, 離圖底幾列)：側面坐姿的臀部對到這一點（沙發用）。
# front_down＝正面坐姿往下幾 px（沒給用 main.js 的 SIT_FRONT_DOWN；沒椅背的凳子給 0，跟背面同高）。
# side_nudge／back_nudge＝側面／背面坐姿再挪幾格（x, y；1 格＝2px，負＝往左／往上；側面以朝左為準，朝右自動鏡像）。
# keep_h＝有側面圖也沿用給定的 h。frame2＝第二幀的素材編號（只有正面圖的家具用；每秒切換一次）。seat＝(front 離圖底幾列, back 離圖底幾列, drop)、
# open＝可開關家具打開時換用的素材編號（沒給的朝向沿用關著的圖）
CLASSIC = [
    dict(id='sofa_stool', name='沙發凳', front=1, side=2, h=1, seat=(11, 11, 5), side_seat=(11, 6), front_down=0),
    dict(id='armchair', name='單人沙發', front=3, back=4, side=5, h=1, seat=(16, 26, 6), side_seat=(9, 17)),
    dict(id='sofa', name='沙發', front=6, back=8, side=9, h=1, seat=(16, 26, 6), side_seat=(10, 23)),
    dict(id='sofa_cushion', name='靠枕沙發', front=7, back=8, side=10, h=1, seat=(16, 26, 6), side_seat=(10, 23)),
    dict(id='wood_chair', name='木椅', front=15, back=16, side=17, h=1, seat=(18, 22, 6)),
    dict(id='wardrobe', name='木衣櫃', front=19, back=21, side=13, h=1, open=dict(front=20, side=14), top=48),
    dict(id='bookcase', name='書櫃', front=24, back=25, side=26, h=1, top=42),
    dict(id='file_cabinet', name='木文件櫃', front=59, back=40, side=47, h=1, open=dict(front=60, side=48), top=24),
    dict(id='wood_table', name='木桌', front=32, h=1.5, top=16),
    dict(id='desk', name='辦公木桌', front=33, back=34, side=27, h=1, top=23),
    dict(id='wood_stool', name='木凳', front=35, h=1, seat=(14, 14, 5), side_seat=(12, 9), front_down=0),
    dict(id='office_chair', name='辦公木椅', front=49, back=50, side=51, h=1, seat=(19, 22, 6)),
    dict(id='low_table', name='木矮長桌', front=80, side=77, h=1, top=13),
    dict(id='low_cabinet', name='木矮櫃', front=81, h=1, open=dict(front=82), top=14),
]

# 小物品（2026-12-08）：open＝按左鍵／F 切換成的樣子（有滿／空之分的，front 一律放滿的）；open 裡的 frame2＝只有切換後那一面會兩幀閃動（點亮的小夜燈）
CLASSIC_SMALL = [
    dict(id='coffee_cup', name='咖啡杯', front=29, open=dict(front=28), h=0.5, small=True),
    dict(id='cookie_plate', name='餅乾盤', front=30, open=dict(front=31), h=0.5, small=True),
    dict(id='goblet', name='高腳杯', front=39, open=dict(front=37), h=0.5, small=True),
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

# 時尚（黑白）素材包（2026-12-08）
STYLISH = [
    dict(id='armchair', name='黑色單人沙發', front=1, back=2, side=3, h=1, seat=(16, 26, 6), side_seat=(8, 21)),
    dict(id='sofa', name='黑色沙發', front=4, back=5, side=6, h=1, seat=(16, 26, 6), side_seat=(10, 34)),
    dict(id='black_table', name='黑玻璃長桌', front=8, side=7, h=1, top=18),
    dict(id='glass_table', name='玻璃茶几', front=10, side=9, h=1, top=10),
    dict(id='pouf', name='黑色腳凳', front=11, side=12, h=1, seat=(14, 14, 5), side_seat=(8, 15), front_down=0),
    dict(id='shelf_filled', name='黑框置物架', front=14, side=13, h=1, top=50),
    dict(id='shelf', name='黑框空架', front=18, side=15, h=1, top=50),
    dict(id='chair', name='黑色餐椅', front=20, back=21, side=19, h=1, seat=(18, 20, 6)),
    dict(id='tv_stand', name='黑色電視櫃', front=31, back=32, side=33, h=1, top=24),
    dict(id='wardrobe', name='黑色衣櫃', front=39, side=57, back=49, h=1, open=dict(front=41, side=58), top=56),
    dict(id='nightstand', name='黑色床頭櫃', front=67, side=82, back=69, h=1, open=dict(front=68, side=83), top=19),
    # 音響：四個朝向各有自己的圖（right＝朝右那張，沒給的家具用側面鏡像）
    dict(id='speaker', name='小音響', front='81F', side='81L', back='81B', right=80, h=1),
    dict(id='speaker_tall', name='落地音響', front='91F', side='91L', back='91B', right='91R', h=1),
    dict(id='cabinet', name='黑色矮櫃', front=36, side=45, back=48, h=0.5, open=dict(front=37, side=46), top=24),
    dict(id='record_cabinet', name='黑色唱片櫃', front=36, side=45, back=48, h=0.5, open=dict(front=38, side=47), top=24),
    dict(id='turntable_lid', name='掀蓋唱盤機', front=77, side=78, back=79, h=1, open=dict(front=87, side=88, back=89)),
    dict(id='turntable', name='唱盤機', front=97, side=98, back=99, h=1),
    dict(id='floor_lamp', name='立燈', front=70, h=0.5, open=dict(front=71)),
]
STYLISH_SMALL = [
    dict(id='cushion_red', name='紅黑靠枕', front=55, h=0.5, small=True),
    dict(id='cushion_white', name='白灰靠枕', front=56, h=0.5, small=True),
    dict(id='rose_glass', name='玫瑰細花瓶', front=42, h=0.5, small=True),
    dict(id='painting_heart', name='愛心迷宮畫', front=43, h=0.5, small=True),
    dict(id='painting_stripe', name='紅黑抽象畫', front=44, h=0.5, small=True),
    dict(id='champagne', name='香檳', front=59, h=0.5, small=True),
    dict(id='flute', name='香檳杯', front=61, open=dict(front=60), h=0.5, small=True),
    dict(id='candlesticks', name='雙燭台', front=52, open=dict(front=53), h=0.5, small=True),
    dict(id='table_lamp', name='圓罩檯燈', front=72, open=dict(front=73), h=0.5, small=True),
]

# 鄉村素材包（2026-12-08）；沙發、腳凳、椅子的骨架跟經典包一樣，座位數字沿用
RUSTIC = [
    dict(id='armchair', name='皮革單人沙發', front='9F', back='9B', side=10, h=1, seat=(16, 26, 6), side_seat=(9, 17)),
    dict(id='sofa', name='皮革沙發', front=11, back=16, side=12, h=1, seat=(16, 26, 6), side_seat=(10, 23)),
    dict(id='ottoman', name='皮革腳凳', front=1, side=2, h=1, seat=(11, 11, 5), side_seat=(11, 6), front_down=0),
    dict(id='chair', name='鄉村木椅', front=13, back=17, side=14, h=1, seat=(18, 22, 6), side_nudge=(-1, 1)),
    dict(id='stool', name='鄉村矮凳', front=49, h=0.5, seat=(11, 11, 5), side_seat=(10, 6), front_down=0, side_nudge=(-1, -3), back_nudge=(0, -3)),
    dict(id='stool_tall', name='鄉村高腳凳', front=50, h=0.5, seat=(18, 18, 5), side_seat=(10, 13), front_down=0, side_nudge=(-1, -3), back_nudge=(0, -3)),
    dict(id='side_table', name='鄉村長几', front=4, side=3, h=1, top=14),
    dict(id='table', name='鄉村方桌', front=21, h=1.5, top=24),
    dict(id='table_cloth', name='格紋餐桌', front=22, h=1.5, top=24),
    dict(id='wardrobe', name='鄉村衣櫃', front=25, side=36, back=37, h=1, open=dict(front=23, side=35), top=50),
    dict(id='wardrobe_empty', name='鄉村空衣櫃', front=25, side=36, back=37, h=1, open=dict(front=24, side=35), top=50),
    dict(id='dresser', name='鄉村抽屜櫃', front=27, side=42, back=28, h=1, open=dict(front=26, side=41), top=23),
    dict(id='nightstand', name='鄉村床頭櫃', front=46, side=48, back=47, h=1, open=dict(front=45), top=17),
    dict(id='hutch', name='鄉村櫥櫃（空）', front=51, side=53, back=59, h=1, top=44),
    dict(id='hutch_full', name='鄉村櫥櫃（滿）', front=52, side=54, back=60, h=1, top=44),
]
RUSTIC_SMALL = [
    dict(id='painting_tall', name='直幅草原小畫', front=5, h=0.5, small=True),
    dict(id='painting_mini', name='迷你草原畫', front=6, h=0.5, small=True),
    dict(id='painting_cow', name='乳牛畫', front=7, h=0.5, small=True),
    dict(id='painting_mountain', name='山景畫', front=8, h=0.5, small=True),
    dict(id='skull', name='牛頭骨掛飾', front=15, h=0.5, small=True),
    dict(id='spice_shelf', name='瓶罐小層架', front=38, h=0.5, small=True),
    dict(id='wall_shelf', name='木小層架', front=43, h=0.5, small=True),
]

# 海濱素材包（2026-12-08）；沙發、椅子的骨架跟經典包一樣，座位數字沿用
COASTAL = [
    dict(id='sofa', name='海風沙發', front=1, back=3, side=4, h=1, seat=(16, 26, 6), side_seat=(10, 23)),
    dict(id='sofa_cushion', name='海風靠枕沙發', front=2, back=3, side=5, h=1, seat=(16, 26, 6), side_seat=(10, 23)),
    dict(id='armchair', name='海風單人沙發', front='6A', back='6B', side=7, h=1, seat=(16, 26, 6), side_seat=(9, 17)),
    dict(id='armchair_cushion', name='灰靠枕單人沙發', front='6G', back='6B', side=8, h=1, seat=(16, 26, 6), side_seat=(9, 17)),
    dict(id='chair', name='白框木椅', front=12, back=13, side=14, h=1, seat=(18, 22, 6), side_nudge=(-1, 1)),
    dict(id='chair_cushion', name='灰墊木椅', front=55, back=61, side=56, h=1, seat=(18, 22, 6), side_nudge=(-1, 1)),
    dict(id='long_table', name='白腳長几', front='11L', side=10, h=1, top=13),
    dict(id='low_table', name='白腳矮桌', front=32, side=31, h=1, top=15),
    dict(id='table', name='白腳方桌', front='11R', h=1.5, top=24),
    dict(id='dresser', name='白色抽屜櫃', front=18, side=19, back=21, h=1, open=dict(front=17, side=20), top=24),
    dict(id='wardrobe', name='白色衣櫃', front=22, side=26, back=25, h=1, open=dict(front=24, side=27), top=48),
    dict(id='wardrobe_empty', name='白色空衣櫃', front=22, side=26, back=25, h=1, open=dict(front=23, side=27), top=48),
    dict(id='shoe_rack', name='白色鞋櫃', front=33, side=28, back=34, h=1, top=32),
    dict(id='nightstand', name='白色床頭櫃', front=42, side=49, back=43, h=1, open=dict(front=48), top=15),
    dict(id='shelf', name='白框空層架', front=44, side=45, h=1, top=52),
    dict(id='shelf_full', name='白框置物架', front=46, side=47, h=1, top=52),
    dict(id='desk', name='原木書桌', front=51, back=52, side=53, right=54, h=1, top=23),
    dict(id='coat_rack', name='衣帽架', front=29, h=0.5),
    dict(id='floor_lamp', name='藍罩立燈', front=35, h=0.5),
]
COASTAL_SMALL = [
    dict(id='cushions', name='雙色抱枕', front=30, h=0.5, small=True),
    dict(id='book_open', name='打開的書', front=62, h=0.5, small=True),
    dict(id='book_stack', name='一疊書', front=63, h=0.5, small=True),
    dict(id='book', name='藍皮書', front=64, h=0.5, small=True),
    dict(id='books_flat', name='幾本書', front=65, h=0.5, small=True),
    dict(id='table_lamp', name='圓點檯燈', front=66, h=0.5, small=True),
    dict(id='clock', name='鬧鐘', front=67, h=0.5, small=True),
    dict(id='succulent', name='小多肉盆', front=68, h=0.5, small=True),
    dict(id='sprout', name='小綠盆', front=71, h=0.5, small=True),
    dict(id='teacup', name='茶杯', front=72, open=dict(front=73), h=0.5, small=True),
    dict(id='teapot', name='白茶壺', front=74, h=0.5, small=True),
    dict(id='snack_plate', name='點心盤', front=75, h=0.5, small=True),
    dict(id='painting_sea', name='海景小畫', front=77, h=0.5, small=True),
    dict(id='painting_lighthouse', name='燈塔小畫', front=78, h=0.5, small=True),
    dict(id='painting_boat', name='帆船畫', front=79, h=0.5, small=True),
    dict(id='painting_hat', name='草帽少女畫', front=80, h=0.5, small=True),
    dict(id='painting_beach', name='海灘少女畫', front=81, h=0.5, small=True),
    dict(id='flower_vase', name='白花瓶', front=84, h=0.5, small=True),
]

MIDCENTURY = [
    dict(id='lounge_green', name='綠色休閒椅', front=1, back=11, side=2, h=1, seat=(18, 26, 6), side_seat=(11, 17)),
    dict(id='lounge_brown', name='棕色休閒椅', front=3, back=12, side=4, h=1, seat=(18, 26, 6), side_seat=(11, 17)),
    dict(id='lounge_white', name='白色休閒椅', front=5, back=13, side=6, h=1, seat=(18, 26, 6), side_seat=(11, 17)),
    dict(id='sofa_grey', name='灰色拉扣沙發', front=103, back=104, side=105, h=1, seat=(16, 26, 6), side_seat=(10, 23)),
    dict(id='sofa_teal', name='藍色拉扣沙發', front=106, back=107, side=108, h=1, seat=(16, 26, 6), side_seat=(10, 23)),
    dict(id='sofa_white', name='白色拉扣沙發', front=111, back=116, side=112, h=1, seat=(16, 26, 6), side_seat=(10, 23)),
    dict(id='chair_grey', name='灰墊餐椅', front=82, back=83, side=84, h=1, seat=(18, 22, 6), side_nudge=(-1, 1)),
    dict(id='chair_green', name='綠墊餐椅', front=85, back=86, side=87, h=1, seat=(18, 22, 6), side_nudge=(-1, 1)),
    dict(id='chair_brown', name='棕墊餐椅', front=88, back=89, side=90, h=1, seat=(18, 22, 6), side_nudge=(-1, 1)),
    dict(id='wood_armchair', name='圓弧扶手椅', front=64, back=62, side=63, h=1, seat=(16, 22, 6), side_seat=(10, 15)),
    dict(id='eames', name='皮革躺椅', front=33, back=38, side=34, h=1, seat=(18, 39, 6), side_seat=(12, 19), side_nudge=(-4, 0), front_down=9),
    dict(id='eames_ottoman', name='皮革腳椅', front=40, side=39, h=1, seat=(16, 16, 5), side_seat=(12, 11), side_nudge=(-4, -1), front_down=4, back_nudge=(0, -2)),
    dict(id='stool', name='高腳圓凳', front=28, h=0.5, seat=(19, 19, 5), side_seat=(11, 14), front_down=0, side_nudge=(-1, -3), back_nudge=(0, -3)),
    dict(id='coffee_table', name='橢圓茶几', front=14, side=7, h=1, top=15),
    dict(id='side_table', name='斜腳邊桌', front=15, back=16, side=8, h=1, top=22),
    dict(id='orange_table', name='橘色方桌', front=81, h=1.5, top=24),
    dict(id='desk', name='胡桃木書桌', front=49, back=50, side=51, h=1, top=23),
    dict(id='sideboard', name='紅木餐邊櫃', front=18, back=19, side=20, h=1, top=26),
    dict(id='nightstand', name='黃色床頭櫃', front=22, back=23, side=24, h=1, open=dict(front=21, side=25), top=24),
    dict(id='dresser', name='圓角抽屜櫃', front=41, back=43, side=26, h=1, open=dict(front=42, side=27), top=28),
    dict(id='sculpture', name='抽象雕塑', front=29, h=0.5),
    dict(id='arc_lamp_orange', name='橘色弧形立燈', front=94, h=0.5),
    dict(id='arc_lamp_white', name='白色弧形立燈', front=95, h=0.5),
    dict(id='display_empty', name='木展示櫃（空）', front=109, side=101, h=1, keep_h=True, top=61),
    dict(id='display_full', name='木展示櫃（滿）', front=110, side=102, h=1, keep_h=True, top=61),
    dict(id='shelf_full', name='木置物架（滿）', front=113, side=114, h=1, top=28),
    dict(id='shelf_empty', name='木置物架（空）', front=117, side=115, h=1, top=28),
]

MIDCENTURY_SMALL = [
    dict(id='mirror', name='金框鏡', front=31, side=30, right=32, h=0.5, small=True),
    dict(id='books_tall', name='彩色書堆', front=35, h=0.5, small=True),
    dict(id='books_red', name='紅皮書', front=44, h=0.5, small=True),
    dict(id='cushion_mustard', name='芥黃靠墊', front=37, h=0.5, small=True),
    dict(id='cushion_taupe', name='灰褐靠墊', front=45, h=0.5, small=True),
    dict(id='cushion_olive', name='橄欖綠靠墊', front=46, h=0.5, small=True),
    dict(id='cushion_white', name='白色方枕', front=57, h=0.5, small=True),
    dict(id='cushion_cream', name='米白靠墊', front=58, h=0.5, small=True),
    dict(id='cushion_dots', name='綠點抱枕', front=60, h=0.5, small=True),
    dict(id='cushion_stripe', name='橘紋抱枕', front=61, h=0.5, small=True),
    dict(id='cushion_teal', name='藍綠點抱枕', front=77, h=0.5, small=True),
    dict(id='cushion_yellow', name='亮黃抱枕', front=78, h=0.5, small=True),
    dict(id='sun_clock', name='太陽掛鐘', front=47, h=0.5, small=True),
    dict(id='art_loop', name='橫幅抽象畫', front=48, h=0.5, small=True),
    dict(id='art_blocks', name='色塊抽象畫', front=55, h=0.5, small=True),
    dict(id='art_dome', name='藍丘版畫', front=68, h=0.5, small=True),
    dict(id='art_circles', name='圓點版畫', front=69, h=0.5, small=True),
    dict(id='art_drops', name='橘黃版畫', front=70, h=0.5, small=True),
    dict(id='lamp_yellow', name='黃色檯燈', front=65, h=0.5, small=True),
    dict(id='lamp_teal', name='藍綠檯燈', front=66, h=0.5, small=True),
    dict(id='lamp_white', name='白色檯燈', front=67, h=0.5, small=True),
    dict(id='desk_lamp_green', name='綠色工作燈', front=79, h=0.5, small=True),
    dict(id='desk_lamp_black', name='黑色工作燈', front=80, h=0.5, small=True),
    dict(id='candlesticks', name='黃銅燭台', front=71, h=0.5, small=True),
    dict(id='candles', name='白色蠟燭', front=72, h=0.5, small=True),
    dict(id='vase_orange', name='橘色花器', front=96, h=0.5, small=True),
    dict(id='vase_blue', name='藍色花器', front=97, h=0.5, small=True),
    dict(id='vase_pear', name='梨形花器', front=98, h=0.5, small=True),
    dict(id='vase_round', name='綠色小圓瓶', front=99, h=0.5, small=True),
    dict(id='cocktail', name='雞尾酒杯', front=92, open=dict(front=91), h=0.5, small=True),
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
    dict(id='stocking', name='紅聖誕襪', front=32, open=dict(front=28), h=0.5, small=True),
    dict(id='garland', name='松葉掛飾', front=29, frame2=34, h=0.5, small=True),
    dict(id='garland_white', name='雪白掛飾', front=58, frame2=66, h=0.5, small=True),
    dict(id='wreath_white', name='白色花圈', front=55, frame2=62, h=0.5, small=True),
    dict(id='mini_tree_white', name='迷你白聖誕樹', front=56, frame2=63, h=0.5, small=True),
    dict(id='stocking_blue', name='藍聖誕襪', front=64, open=dict(front=57), h=0.5, small=True),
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
    dict(id='bauble_garland', name='吊球松葉掛飾', front=42, frame2=54, h=0.5, small=True),
    dict(id='gift_red_gold', name='紅金禮物盒', front=47, h=0.5, small=True),
    dict(id='gift_blue_red', name='藍紅長禮盒', front=48, h=0.5, small=True),
    dict(id='gift_green', name='綠色禮物盒', front=49, h=0.5, small=True),
    dict(id='gift_red_ribbon', name='紅色金緞禮盒', front=50, h=0.5, small=True),
    dict(id='gift_dots', name='白點禮盒', front=51, h=0.5, small=True),
    dict(id='gift_green_flat', name='綠色扁禮盒', front=52, h=0.5, small=True),
    dict(id='poinsettia', name='聖誕紅盆栽', front=145, h=0.5, small=True),
    dict(id='snowman_doll', name='雪人擺飾', front=154, h=0.5, small=True),
    dict(id='gift_bag', name='紅白禮物袋', front=155, h=0.5, small=True),
    dict(id='drumstick', name='烤雞腿', front=156, h=0.5, small=True),
    dict(id='cracker', name='聖誕拉炮', front=157, h=0.5, small=True),
    dict(id='pudding', name='聖誕布丁', front=158, h=0.5, small=True),
    dict(id='letter', name='聖誕信', front=159, h=0.5, small=True),
    dict(id='cookies', name='巧克力餅乾', front=160, h=0.5, small=True),
    dict(id='gift_round', name='條紋圓禮盒', front=176, h=0.5, small=True),
    dict(id='mitten', name='紅手套', front=178, h=0.5, small=True),
    dict(id='wreath_mini', name='迷你花圈', front=179, h=0.5, small=True),
    dict(id='stocking_small', name='小聖誕襪', front=180, h=0.5, small=True),
    dict(id='card', name='聖誕卡片', front=181, h=0.5, small=True),
]


FRONT_LIFT = 4   # 正面坐姿往上（往椅背）抬幾列


# 50 年代餐廳（紅／薄荷綠／粉三色一套；整組 U 形吧台範例沒做，用直吧台自己拼）
DINER = [
    dict(id='chair_red', name='紅餐椅', front=2, back=3, side=1, h=1, seat=(18, 26, 6), side_seat=(6, 16)),
    dict(id='booth_red', name='紅卡座', front=12, back=13, side=11, h=1, seat=(16, 26, 6), side_seat=(8, 22)),
    dict(id='stool_red', name='紅吧台凳', front=14, h=0.5, seat=(20, 20, 5), side_seat=(6.5, 17), front_down=0, back_nudge=(0, -3)),
    dict(id='table_red', name='紅色餐桌', front=4, h=1, top=22),
    dict(id='long_table_red', name='紅色長餐桌', front=5, side=6, h=1, top=18),
    dict(id='counter_red', name='紅吧台', front=15, side=10, h=1, top=22),
    dict(id='chair_teal', name='薄荷綠餐椅', front=19, back=20, side=18, h=1, seat=(18, 26, 6), side_seat=(6, 16)),
    dict(id='booth_teal', name='薄荷綠卡座', front=27, back=28, side=26, h=1, seat=(16, 26, 6), side_seat=(8, 22)),
    dict(id='stool_teal', name='薄荷綠吧台凳', front=29, h=0.5, seat=(20, 20, 5), side_seat=(6.5, 17), front_down=0, back_nudge=(0, -3)),
    dict(id='table_teal', name='薄荷綠色餐桌', front=21, h=1, top=22),
    dict(id='long_table_teal', name='薄荷綠色長餐桌', front=22, side=16, h=1, top=18),
    dict(id='counter_teal', name='薄荷綠吧台', front=30, side=24, h=1, top=22),
    dict(id='chair_pink', name='粉紅餐椅', front=37, back=38, side=36, h=1, seat=(18, 26, 6), side_seat=(6, 16)),
    dict(id='booth_pink', name='粉紅卡座', front=56, back=57, side=49, h=1, seat=(16, 26, 6), side_seat=(8, 22)),
    dict(id='stool_pink', name='粉紅吧台凳', front=58, h=0.5, seat=(20, 20, 5), side_seat=(6.5, 17), front_down=0, back_nudge=(0, -3)),
    dict(id='table_pink', name='粉紅色餐桌', front=39, h=1, top=22),
    dict(id='long_table_pink', name='粉紅色長餐桌', front=40, side=41, h=1, top=18),
    dict(id='counter_pink', name='粉紅吧台', front=50, side=51, h=1, top=22),
    dict(id='stool_white', name='白色吧台凳', front=7, h=0.5, seat=(20, 20, 5), side_seat=(6.5, 17), front_down=0, back_nudge=(0, -3)),
    dict(id='back_counter', name='餐廳後櫃檯', front=17, h=1, top=22),
    dict(id='drawer_counter', name='餐廳抽屜櫃檯', front=25, h=1, top=22),
    dict(id='jukebox', name='點唱機', front=98, back=99, side=97, h=1),
]

DINER_SMALL = [
    dict(id='soda_fountain', name='汽水機', front=87, side=88, h=0.5, small=True),
    dict(id='coffee_machine', name='咖啡機', front=80, side=86, open=dict(front=79, side=85), h=0.5, small=True),
    dict(id='coffee_pot', name='咖啡壺', front=83, side=81, h=0.5, small=True),
    dict(id='coffee_pot_orange', name='低咖啡因咖啡壺', front=84, side=82, h=0.5, small=True),
    dict(id='mixer_white', name='白色奶昔機', front=75, side=76, h=0.5, small=True),
    dict(id='mixer_teal', name='薄荷綠奶昔機', front=100, side=101, h=0.5, small=True),
    dict(id='tap', name='飲料龍頭', front=77, side=78, h=0.5, small=True),
    dict(id='plate', name='白盤', front=102, h=0.5, small=True),
    dict(id='strawberry_pie', name='草莓派', front='103a', h=0.5, small=True),
    dict(id='pumpkin_pie', name='南瓜派', front='103b', h=0.5, small=True),
    dict(id='waffle', name='鬆餅', front='103c', h=0.5, small=True),
    dict(id='lime_pie', name='萊姆派', front='132a', h=0.5, small=True),
    dict(id='cherry_pie', name='櫻桃派', front='132b', h=0.5, small=True),
    dict(id='hotdog', name='熱狗堡', front=104, h=0.5, small=True),
    dict(id='burger_fries', name='漢堡薯條', front=133, h=0.5, small=True),
    dict(id='burger', name='大漢堡', front=134, h=0.5, small=True),
    dict(id='strawberry_cake', name='草莓鬆餅盤', front=140, h=0.5, small=True),
    dict(id='cola', name='可樂', front=105, h=0.5, small=True),
    dict(id='sugar', name='糖罐', front=106, h=0.5, small=True),
    dict(id='mug', name='馬克杯', front=136, open=dict(front=135), h=0.5, small=True),
    dict(id='sundae', name='聖代', front=108, h=0.5, small=True),
    dict(id='shake_strawberry', name='草莓奶昔', front=129, h=0.5, small=True),
    dict(id='shake_choco', name='巧克力奶昔', front=130, h=0.5, small=True),
    dict(id='shake_vanilla', name='香草奶昔', front=131, h=0.5, small=True),
    dict(id='napkins', name='餐巾架', front=137, h=0.5, small=True),
    dict(id='mustard', name='黃芥末', front=138, h=0.5, small=True),
    dict(id='ketchup', name='番茄醬', front=139, h=0.5, small=True),
    dict(id='order_pad', name='點菜單', front=141, h=0.5, small=True),
    dict(id='poster_shake', name='奶昔海報', front=31, h=0.5, small=True),
    dict(id='poster_cola', name='汽水海報', front=32, h=0.5, small=True),
    dict(id='poster_icecream', name='甜筒海報', front=34, h=0.5, small=True),
    dict(id='poster_sundae', name='冰淇淋海報', front=44, h=0.5, small=True),
    dict(id='poster_bottle', name='可樂瓶海報', front=47, h=0.5, small=True),
    dict(id='poster_burger', name='漢堡海報', front=48, h=0.5, small=True),
    dict(id='cola_sign', name='可樂招牌', front=46, h=0.5, small=True),
    dict(id='menu_board', name='菜單看板', front=35, h=0.5, small=True),
    dict(id='menu_blue', name='藍色菜單框', front=42, h=0.5, small=True),
    dict(id='menu_pink', name='粉色菜單框', front=43, h=0.5, small=True),
    dict(id='clock', name='粉色掛鐘', front=33, h=0.5, small=True),
    dict(id='cap_blue', name='藍瓶蓋掛飾', front=52, h=0.5, small=True),
    dict(id='cap_red', name='紅瓶蓋掛飾', front=54, h=0.5, small=True),
    dict(id='record_pink', name='粉紅黑膠', front=53, h=0.5, small=True),
    dict(id='record_teal', name='藍綠黑膠', front=55, h=0.5, small=True),
    dict(id='record_white', name='白黑膠', front=59, h=0.5, small=True),
    dict(id='guitar_teal', name='薄荷綠吉他', front=95, h=0.5, small=True),
    dict(id='guitar_red', name='紅色吉他', front=96, h=0.5, small=True),
    dict(id='neon_diner', name='DINER 霓虹燈', front='neon_diner', h=0.5, small=True),
    dict(id='neon_icecream', name='ICE CREAM 霓虹燈', front='neon_icecream', h=0.5, small=True),
    dict(id='neon_coffee', name='COFFEE 霓虹燈', front='neon_coffee', h=0.5, small=True),
    dict(id='neon_milkshakes', name='MILKSHAKES 霓虹燈', front='neon_milkshakes', h=0.5, small=True),
    dict(id='neon_pies', name='PIES 霓虹燈', front='neon_pies', h=0.5, small=True),
    dict(id='neon_fries', name='FRIES 霓虹燈', front='neon_fries', h=0.5, small=True),
    dict(id='neon_burgers', name='BURGERS 霓虹燈', front='neon_burgers', h=0.5, small=True),
]

# 豪華宅邸（2026-12-08，使用者圈選的部分）。side_flip＝素材的側面朝右，左右翻成朝左
# lounge＝沒有棉被、整個人躺上去：頭（臉心）離圖底幾列；side＝[朝左那張的第幾欄, 離圖底幾列]
MANSION = [
    dict(id='side_table', name='雕花小邊桌', front=1, h=1, top=17),
    dict(id='armchair', name='紅絨高背椅', front=2, back=3, side=4, h=1, seat=(16, 32, 6), side_seat=(10, 19)),
    dict(id='low_table', name='雕花矮桌', front=11, side=8, h=1, top=15),
    dict(id='chair', name='紅絨雕花餐椅', front=32, back=33, side=34, h=1, seat=(17, 23, 6), side_seat=(7, 16), side_nudge=(0, 1), front_down=9),
    dict(id='swivel_chair', name='木轉椅', front=36, back=41, side=39, h=1, seat=(14, 21, 6), side_seat=(8, 13), front_down=5),
    dict(id='sofa', name='紅絨長沙發', front=42, back=43, side=44, h=1, seat=(16, 28, 6), side_seat=(10, 28)),
    dict(id='bookcase', name='雕花大書櫃', front=53, back=54, side=55, h=1, top=60),
    dict(id='cabinet_bookcase', name='雕花附櫃書櫃', front=59, back=56, side=57, h=1, top=54),
    dict(id='chaise', name='紅絨貴妃椅', front=61, back=69, side=60, side_flip=True, h=3,
         lounge=dict(front=40, back=21, side=[36, 24])),
    dict(id='grandfather_clock', name='落地鐘', front=62, h=0.5),
    dict(id='globe_bar', name='地球儀酒櫃', front=70, open=dict(front=63), h=1),
    dict(id='fireplace', name='雕花壁爐', front=74, open=dict(front=75), h=1, top=36),
]

MANSION_SMALL = [
    dict(id=pid, name=name, front=n, h=0.5, small=True) for n, pid, name in (
        (16, 'painting_tower', '金框山景畫'), (17, 'painting_rose', '金框玫瑰畫'), (18, 'painting_still', '金框靜物畫'),
        (19, 'painting_castle', '金框城堡畫'), (20, 'portrait_lady', '仕女肖像畫'), (21, 'portrait_gentleman', '紳士肖像畫'))
]


# 墓園（2026-12-08，使用者圈選的部分）：天使像（點一下開合翅膀）的佔地只算底座（翅膀往兩邊伸出去）；提燈、蠟燭預設點著，點一下熄掉
GRAVEYARD = [
    dict(id='angel', name='天使像', front=50, open=dict(front=40), w=1.5, h=1),   # 平常收翅膀，點一下張開
]

GRAVEYARD_SMALL = [
    dict(id='lantern', name='墓園提燈', front=57, frame2='58a', open=dict(front=59), h=0.5, small=True),
    dict(id='candle', name='白蠟燭', front='58b', open=dict(front=66), h=0.5, small=True),
    dict(id='candle_pair', name='雙蠟燭', front=68, open=dict(front=67), h=0.5, small=True),
    dict(id='candle_stub', name='短蠟燭', front=83, open=dict(front=82), h=0.5, small=True),
    dict(id='candle_cluster', name='蠟燭叢', front='84b', open=dict(front='84a'), h=0.5, small=True),
]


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
        views = {k: crop(src_rows, rects[src[k]]) for k in ('front', 'back', 'side', 'right') if src.get(k) is not None}
        views.setdefault('back', views['front'])
        views.setdefault('side', views['front'])
        if spec.get('side_flip'):
            views['side'] = flip(views['side'])
        return views
    closed = load(spec)
    states = [('', closed)]
    if spec.get('open'):
        states.append(('_open', load({**{k: spec.get(k) for k in ('front', 'back', 'side', 'right')}, **spec['open']})))
    every = [v for _, views in states for v in views.values()]
    H = max(size(v)[1] for v in every)
    # 畫布高度全部一樣（seat 的列數才一致），寬度各朝向分開（畫的時候各自在佔格裡置中）；開／關兩張要同寬、櫃身不跳
    FW = max(size(views[k])[0] for _, views in states for k in ('front', 'back'))
    own_side = spec.get('side') is not None
    SW = max(size(views[k])[0] for _, views in states for k in ('side', 'right') if k in views)
    body = size(closed['side'])[0]
    wider = bool(spec.get('open')) and own_side and size(states[1][1]['side'])[0] >= body
    if wider:   # 打開的側面門／抽屜往左多出去：畫布加寬到「關著的櫃身」仍在正中間
        SW = 2 * size(states[1][1]['side'])[0] - body
    blink = spec.get('frame2') or (spec.get('open') or {}).get('frame2')
    fid = f'{pack}_{spec["id"]}'
    out = []
    for tag, views in states:
        if wider:
            side = pad_to(views['side'], SW, H, left=(SW + body) // 2 - size(views['side'])[0])
        elif spec.get('open') and own_side:   # 切換後反而比較窄（唱盤機蓋上蓋子）：機身靠右對齊
            side = pad_to(views['side'], SW, H, left=SW - size(views['side'])[0])
        else:
            side = pad_to(views['side'], SW if own_side else FW, H)
        # 朝向 → 圖：0 前、1 朝左（側面）、2 後、3 朝右（側面鏡像）
        order = [pad_to(views['front'], FW, H), side, pad_to(views['back'], FW, H), pad_to(views['right'], SW, H) if 'right' in views else flip(side)]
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
        if spec.get('side_seat'):   # (座位中心在側面圖第幾欄, 離圖底幾列) → 存成離圖中線的欄數
            col, row = spec['side_seat']
            off = col - size(crop(src_rows, rects[spec.get('side', spec['front'])]))[0] / 2
            it['seat']['sideSeat'] = [int(off) if off == int(off) else off, row]
        for key, out_key in (('side_nudge', 'sideNudge'), ('back_nudge', 'backNudge')):
            if key in spec:
                it['seat'][out_key] = [v * 2 for v in spec[key]]   # 格 → px
        if 'front_down' in spec:
            it['seat']['frontDown'] = spec['front_down']
    if spec.get('lounge'):
        it.update(use='sleep', lounge=spec['lounge'])
    if blink:
        it['anim'] = dict(frames=2, fps=1)   # 每秒換一張（各棵依格子錯開，見 main.js 的 cellPhase）
    it['dirs'] = files[1:]
    if own_side and it['w'] != it['h']:
        it['rotSwap'] = True   # 轉成側面時佔格的寬高互換（沒有自己側面圖的家具轉了圖也一樣，就不換）
    if len(out) > 1:
        it['open'] = out[1]   # 打開時的四個朝向（朝下／左／上／右）
    items.append(it)


BED_SIDE = os.path.join(ROOT, 'tools', 'hand', 'classic_bed_side.png')


def build_bed(pack, name, head_up, head_down, side, items, **sleep):
    """單人床：直放（dir 0／2）1.5×3 格、橫放（dir 1／3）3×1.5 格（rotSwap）。睡覺：quiltRow＝直放圖從第幾列起是被子；quiltSide＝橫放（床頭在左）圖的被子矩形；headCol＝橫放時頭頂貼在第幾欄。"""
    imgs = [head_up, side, head_down, flip(side)]
    fid = f'{pack}_bed'
    files = []
    for i, v in enumerate(imgs):
        rel = f'{pack}/{fid}{["", "_l", "_b", "_r"][i]}.png'
        si.write_png(os.path.join(OUT, rel), size(v)[0], size(v)[1], v)
        files.append(rel)
    items.append(dict(id=fid, name=name, pack=pack, w=1.5, h=3, solid=True, sprite=files[0], rotSwap=True, dirs=files[1:],
                      use='sleep', top=12, **sleep))


def widen_pillow(img):
    """鄉村、海濱床（版面相同）側面照經典床的改法（使用者定）：枕頭加寬 6 欄、棉被交界移到第 19 欄。原本第 13～21 欄（枕頭右邊線、反摺、紅邊）整段右移，空出來的補枕頭。"""
    px = lambda row, x: bytes(row[x * 4:x * 4 + 4])
    out = [bytearray(r) for r in img]
    white, line = px(img[16], 8), px(img[34], 8)
    for y in range(9, 41):
        out[y][19 * 4:28 * 4] = img[y][13 * 4:22 * 4]
        for x in range(13, 19):
            c = px(img[y], 12)
            if 12 <= y <= 35:
                c = line if x == 13 and 15 <= y <= 34 else white
            out[y][x * 4:x * 4 + 4] = c
    return out


# 地毯：(素材包, 編號, id, 中文名)。只能放在有地板的地方、不擋路、可以互相重疊（manifest 標 rug）
RUGS = [
    ('mansion', 79, 'red_rug', '紅金宮廷地毯'),
    ('xmas', 146, 'round_rug', '聖誕圓毯'),
    ('midcentury', 9, 'ring_rug_grey', '灰色同心圓毯'),
    ('midcentury', 17, 'ring_rug_orange', '橘色同心圓毯'),
    ('midcentury', 36, 'ring_rug_green', '綠色同心圓毯'),
    ('midcentury', 56, 'wave_rug', '藍灰波紋地毯'),
    ('midcentury', 76, 'dots_rug', '色塊地毯'),
    ('coastal', 38, 'white_rug', '白條紋地毯'),
    ('coastal', 50, 'blue_rug', '藍條紋地毯'),
    ('rustic', 55, 'fur_rug', '米白毛圓毯'),
    ('rustic', 57, 'tribal_rug', '民族風地毯'),
    ('rustic', 58, 'stripe_rug', '鄉村條紋地毯'),
    ('stylish', 92, 'round_rug', '白色圓毯'),
    ('stylish', 93, 'diamond_rug', '菱格地毯'),
]


def build_rug(pack, num, rid, name, src_rows, rects, items):
    img = crop(src_rows, rects[num])
    fid = f'{pack}_{rid}'
    rel = f'{pack}/{fid}.png'
    si.write_png(os.path.join(OUT, rel), size(img)[0], size(img)[1], img)
    tall = [bytearray(b''.join(bytes(img[y][x * 4:x * 4 + 4]) for y in range(len(img)))) for x in range(size(img)[0])]   # 轉置，用 half() 量高度
    items.append(dict(id=fid, name=name, pack=pack, w=half(img), h=half(tall), solid=False, rug=True, sprite=rel))


def write_floor(name, img):
    si.write_png(os.path.join(ROOT, 'client', 'assets', 'floors', name), *size(img), img)


def build_floor(src_rows, rects):
    """時尚包 90 號是「牆＋地板」範例：牆腳線下面那塊深灰地面裁一塊 16×16 當地板（地板清單在 gen_assets.py 的 FLOOR_MANIFEST）。"""
    x0, y0 = rects[90][0], rects[90][1] + 64   # 前 60 列是牆、60～63 是牆腳線
    write_floor('floor_stylish.png', crop(src_rows, (x0 + 8, y0 + 8, x0 + 23, y0 + 23)))  # crop 的右下角是含邊界的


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


def stretch(img, W=None, H=None, head=12):
    """吧台圖拉長：保留兩端（上下拉時保留上面 head 列），中間重複同一欄／列。"""
    w, h = size(img)
    if W:
        return [bytearray(r[:head * 4] + r[head * 4:head * 4 + 4] * (W - w + 1) + r[(head + 1) * 4:]) for r in img]
    return img[:head] + [bytearray(img[head]) for _ in range(H - h + 1)] + img[head + 1:]


def paste(cv, img, x, y):
    for j, row in enumerate(img):
        for i in range(len(row) // 4):
            if row[i * 4 + 3]:
                cv[y + j][(x + i) * 4:(x + i) * 4 + 4] = row[i * 4:i * 4 + 4]


def build_dining(src_rows, rects):
    """和平島餐飲區用的固定物件圖（gen_assets.py 的 PROPS_BY_TERRAIN 引用）：1.5 倍畫的圖大小＝格數×32÷1.5；地板是 2 倍的黑白格。"""
    peace = os.path.join(ROOT, 'client', 'assets', 'terrain', 'peace')
    get = lambda n: crop(src_rows, rects[n])
    blank = lambda W, H: [bytearray(W * 4) for _ in range(H)]
    save = lambda name, cv: si.write_png(os.path.join(peace, name), size(cv)[0], size(cv)[1], cv)
    base = get(15)   # 紅色直吧台 54×40，檯面在上半
    drink = blank(64, 64)   # 3×3 格
    paste(drink, stretch(base, W=64), 0, 24)
    for n, x, y in ((87, 17, 9), (105, 5, 25), (130, 50, 20)):
        paste(drink, get(n), x, y)
    save('diner_drink.png', drink)
    snack = blank(96, 64)   # 4.5×3 格
    paste(snack, stretch(base, W=96), 0, 24)
    for n, x, y in ((129, 5, 14), (134, 17, 23), ('103a', 36, 25), ('103b', 52, 25), (133, 71, 24), (139, 86, 21)):
        paste(snack, get(n), x, y)
    save('diner_snack.png', snack)
    save('diner_partition.png', stretch(get(10), H=112))   # 1×5.25 格的直吧台當隔板
    tile = get('floor_black')
    save('diner_floor.png', [bytearray(bytes(tile[y % 16]) * 9) for y in range(80)])   # 9×5 格


def main():
    items = []
    sheets = {pack: si.read_png(os.path.join(si.INC, rel))[2] for pack, (rel, _) in PACKS.items()}
    for spec in CLASSIC + CLASSIC_SMALL:
        build('classic', spec, sheets['classic'], PACKS['classic'][1], items)
    rc = PACKS['classic'][1]
    build_bed('classic', '單人床', crop(sheets['classic'], rc['71L']), crop(sheets['classic'], rc['71R']),
              si.read_png(BED_SIDE)[2],   # 使用者改過的側面（枕頭加寬、棉被交界移到第 19 欄）
              items, quiltRow=21, quiltSide=[19, 11, 38, 29], headCol=2)
    for spec in STYLISH + STYLISH_SMALL:
        build('stylish', spec, sheets['stylish'], PACKS['stylish'][1], items)
    build_floor(sheets['stylish'], PACKS['stylish'][1])
    for spec in RUSTIC + RUSTIC_SMALL:
        build('rustic', spec, sheets['rustic'], PACKS['rustic'][1], items)
    rr = PACKS['rustic'][1]
    up, down, side = (crop(sheets['rustic'], rr[n]) for n in (39, 40, 44))
    build_bed('rustic', '格紋單人床', up, down, widen_pillow(side), items, quiltRow=22, quiltSide=[19, 11, 39, 30], headCol=2)
    write_floor('floor_rustic.png', crop(sheets['rustic'], rr['floor']))
    for spec in COASTAL + COASTAL_SMALL:
        build('coastal', spec, sheets['coastal'], PACKS['coastal'][1], items)
    rb = PACKS['coastal'][1]
    up, side, down = (crop(sheets['coastal'], rb[n]) for n in (39, 40, 41))
    build_bed('coastal', '藍被單人床', up, down, widen_pillow(side), items, quiltRow=22, quiltSide=[19, 11, 39, 30], headCol=2)
    write_floor('floor_coastal.png', crop(sheets['coastal'], rb['floor']))
    write_floor('floor_midcentury.png', crop(sheets['midcentury'], PACKS['midcentury'][1]['floor']))
    for spec in MIDCENTURY + MIDCENTURY_SMALL:
        build('midcentury', spec, sheets['midcentury'], PACKS['midcentury'][1], items)
    for spec in XMAS + XMAS_SMALL:
        build('xmas', spec, sheets['xmas'], PACKS['xmas'][1], items)
    for spec in DINER + DINER_SMALL:
        build('diner', spec, sheets['diner'], PACKS['diner'][1], items)
    for color in ('black', 'teal', 'orange', 'pink'):
        write_floor(f'floor_diner_{color}.png', crop(sheets['diner'], PACKS['diner'][1][f'floor_{color}']))
    build_dining(sheets['diner'], PACKS['diner'][1])
    for spec in MANSION + MANSION_SMALL:
        build('mansion', spec, sheets['mansion'], PACKS['mansion'][1], items)
    for spec in GRAVEYARD + GRAVEYARD_SMALL:
        build('graveyard', spec, sheets['graveyard'], PACKS['graveyard'][1], items)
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
