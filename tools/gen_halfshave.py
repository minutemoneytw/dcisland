# -*- coding: utf-8 -*-
"""半剃頭（髮型款式 h2_halfshave）的像素資料（2026-12-05，使用者給的藍色參考圖）。原圖是 背面／向左側面／正面／向右側面 四張直排（只有頭髮、沒有皮膚），
**不縮放**、照原圖格子取（朝右那張不用，遊戲的朝右＝朝左的鏡像）。原圖裡偏灰的一大塊是「剃掉後剩一點點頭髮」的髮根，也是頭髮，要留（用髮色色階裡亮度最接近的一階，
換髮色時跟著變；沒有另外加灰色）。字母 n／d／m／l／h＝hn／hd／hm／hl／hh。
對位（使用者微調）：正面往右 1 格、側面（臉朝左）往左 1 格、背面不動；dy=-1 是所有髮型共用的基準。
"""
import gen_school


SHAVE_HAIR_FRONT = [
    '......nn....nnnnn...........',
    '.......nnnnndddllnn.........',
    '.......nndmmllddllnnnn......',
    '...nnddmmmmmmmmmdmmnnn......',
    '...nddmlhhhlmmmddmmnndnn....',
    '..nddmlhhhlhlmmmdddndmdn....',
    '..nddlhhlmmmllllmddddmmdn...',
    '..dmhlmlldmhhlmmmmmmmdmddnn.',
    'nndlmmhlddhhlddddmdmhmmmnn..',
    '..dmmlhmdmhhmdnddddmlldmnn..',
    '..ddmhlddlhldnnndnnmmhdddnn.',
    '.nddllmnnllmnnnndnndmlmdddnn',
    '.nddlmdnnmmdnn.nn..nddmnnnnn',
    '.nndmdn.nddn........ndmdn...',
    '..ndmn..ndnn.........nmmn...',
    '..nddn...nn..........nmmn...',
    '..ndn....nn..........nlmn...',
    '..nnn.................nn....',
    '...nn.................nn....',
    '....n.................nn....',
    '....n.................n.....',
]
SHAVE_HAIR_SIDE = [
    '.........n...nnnn.........',
    '.....nn...n..ndmmdn.......',
    '.....nnn..nnnndmlmdnn.....',
    '......ndddmdddddmldnn.....',
    '...nnddmmmllllmdmlmdnn....',
    '..nndlhhhlmddmmmdmmddnnn..',
    '...nnddmhhllmdddmdddddmd..',
    '...dmmmmllmmllmmmdmdmmddn.',
    '.nmmdhhhmddlhmlhddhhmmhmn.',
    'ndddlhlmddmhmdllddlhldmldn',
    'nnddlldnddllddmmnddmllddmn',
    '..ddlmnddnlmdnddnnndmmmddn',
    '..nmmdnndnmmndnnmmmdddmdnn',
    '..nddn..nnmddmmmmmmmddmdn.',
    '...ddn..nnddmmmmmmmmmmddn.',
    '...dn....nnmmmlllllmmmmnn.',
    '...nn....nnmmllllllllmmmn.',
    '....n.....n.mlllllllllmmn.',
    '..............nlllllllld..',
    '...............nllllllld..',
    '................dllllln...',
    '................nllllln...',
    '.................nnnnn....',
]
SHAVE_HAIR_BACK = [
    '.........nnnnn..........',
    '..........nddd..n.......',
    '..........ndmmdnn.......',
    '....nnnnnnndmlmnn..nn...',
    '..nndmlhhlldddmdnnnn....',
    '...nndddmlllmddmdddnnn..',
    '..ndmllmddddmmddddmlmnn.',
    '.ndlhlmmmlmmddddmmmdmmnn',
    '.nmhlmmmllmmmdddmmmddddn',
    '.dllmdmlllmlllmddllddn..',
    '.mmddlhlmmlmmlhlddhhddn.',
    'ddmdlhlmlhlmdmhhldlhdmdn',
    'nndnlmdmhhdlhdldlmdmddmn',
    '.nnnmddmlmdmlmmdmmdddnd.',
    '.nnndnndlmddmmmddmdddnn.',
    '.n.ndmddmmddmmddddnmn.n.',
    '.n.ndmddmmdddmddddmmn.n.',
    '...ndmmddddmdddmdnmmn...',
    '...nmmmmddmmmnmmmmmln...',
    '...nlllmmdmlmdmmmllln...',
    '....nlllllllllllllln....',
    '....nlllllllllllllln....',
    '.....nlllllllllllln.....',
    '.......nllllllllnn......',
    '........nnnnnnnn........',
]


def halfshave_hair_sheet(sheets):
    kw = dict(center=True, top_row=0, dy=-1, side_dx=-3)
    maps = {'down': SHAVE_HAIR_FRONT, 'up': SHAVE_HAIR_BACK, 'left': SHAVE_HAIR_SIDE}
    front = gen_school.hair_style_sheet(sheets, maps, dx=1, **kw)    # 正面往右 1 格（dx 對正面、背面都有效，所以另算一張只拿正面那一列）
    out = gen_school.hair_style_sheet(sheets, maps, dx=0, **kw)
    r0 = gen_school.WALK_ROW['down'] * gen_school.CELL
    for y in range(r0, r0 + gen_school.CELL):
        out.px[y] = front.px[y]
    return out
