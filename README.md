# DC島（Discord Island）

FF14 玩家群用的 Discord Activity 小遊戲：**同一個語音頻道＝同一座公共島**，大家在 2D 點陣小島上散步、裝飾、釣魚、打島主、玩桌遊。
HUD 是 FFXIV 風格（僅風格參考，**不使用任何 SE／FFXIV 的素材、圖示、字體或商標**）。

**正式站（Cloudflare，24/7、不依賴任何人的電腦）：** `https://dcisland.less78518.workers.dev`

> 給維護者與 AI agent：協作規則看 [`AGENTS.md`](AGENTS.md)，各功能的實作細節、地雷與使用者做過的決定看 [`docs/notes.md`](docs/notes.md)。

## 目錄

- [目前有什麼](#目前有什麼)
- [里程碑](#里程碑)
- [架構](#架構)
- [本機開發](#本機開發)
- [部署（維護者流程）](#部署維護者流程)
- [操作](#操作)
- [內容擴充](#內容擴充大多不用改程式)
- [島主](#島主)
- [素材與授權](#素材與授權)
- [機密與安全](#機密與安全)
- [文件索引](#文件索引)

## 目前有什麼

- **8 座島**（頂部切換，每個人各自在哪座島，只看得到同島的人；除和平島外 7 座島形狀各不相同）：

  | 島 | 島主 | 野外動物 |
  |---|---|---|
  | 草島 | 黃金肥龍 | 波波羊、圓喙鳥、大肚蛙、咕咕雞、史萊姆、哥布林、鹿 |
  | 沙灘島 | — | 圓喙鳥、大肚蛙、跳跳兔、史萊姆、飛龍 |
  | 雪島 | — | 波波羊、圓喙鳥、跳跳兔、史萊姆、殭屍、白熊、小鬼 |
  | 夜光島 | 笨蛋蛇女 | 大肚蛙、波波羊、史萊姆、飛龍、殭屍、蝙蝠、骷髏 |
  | 森林島 | — | 波波羊、圓喙鳥、咕咕雞、史萊姆、哥布林、野豬 |
  | 熔岩島 | 蓋老師 | 大肚蛙、圓喙鳥、史萊姆、飛龍、小惡魔 |
  | 機械島 | 壓力山大 | 跳跳兔、史萊姆、殭屍、魔像、小鬼 |
  | 和平島 | — | 無（室內房間，**沒有任何敵對單位**；有遊戲桌、餐飲區與室內釣魚池） |

  不在島清單裡的另有**冒險者酒吧**（各島的門房 NPC 帶進去）與**躲貓貓競技場**（和平島的告示牌進入）。

  飛龍、哥布林、小鬼、殭屍、骷髏、野豬、白熊、小惡魔、魔像是**反擊型野怪**（被打會反擊；骷髏場上少於 10 隻會全體追殺），其餘被打只會逃。部分怪是**夜行怪**：只在遊戲時間 19:00～04:00 出現、天亮退場，而且會主動追打比自己等級低的人。新怪依等級定素質（各島等級帶每島差 10 級）。野外動物是各自畫面的模擬，刻意不同步。
- **8 個職業**：騎士／戰士（坦克）、白魔法師／賢者（補師）、忍者／龍騎士（近戰輸出）、吟遊詩人／黑魔法師（遠程輸出，黑魔法師用咒杖站定詠唱、有濺射）。每個職業有固定的裝備、唯一的職業武器、`1`／`2` 兩個職業技能與 `R` 職能技能。
- **腳色等級**：打怪、採集、釣魚、玩小遊戲得 XP；升級加血量上限、每 3 級加攻擊。登入 Discord 的人等級跟著帳號（伺服器記帳），訪客只存在這台裝置。
- **島主戰**：四隻島主各有不同攻擊樣式，由伺服器權威同步，會打死人；島主也會升級。見下方[島主](#島主)。
- **釣魚與圖鑑**：每座島 30 種魚（含和平島），有稀有度與大尺寸；罕見魚（頭上兩個驚嘆號）要控線約 2 秒、稀有魚（三個驚嘆號）要完整拉扯（按住收線、放開放線，拉太緊會斷、放太鬆會跑），常見魚照舊按一下；極低機率釣上會追殺人的「深海魚人」（和平島釣不到）。
- **冒險者酒吧**：每個語音頻道一間；接怪物討伐週委託、出籌碼發島主討伐委託（降島主等級，沒人接會由不知名的勇者代打），吧台買短暫增益的餐飲。見 [`docs/todo-bounty.md`](docs/todo-bounty.md)。
- **躲貓貓**：躲藏者變成擺設、搜尋者找出來，雙方各有一個局內技能，可觀戰。見 [`docs/prophunt.md`](docs/prophunt.md)。
- **稱號**：圖鑑收集、大尺寸、參與擊倒島主、小遊戲戰績等條件解鎖，分戰鬥／釣魚／遊戲三類，顯示在名字上方。
- **裝飾**：擺家具與小物品、鋪地毯和地板（可鋪在水上），所有人都能編輯（清空要管理員）；可坐椅子、睡床、開關櫃子。
- **和平島大螢幕**：左上角圍觀休息區的 16×9 格大螢幕，沒在玩的人走到旁邊按 `F` 選要轉播哪一桌（全島共用，手動切台 5 秒冷卻；一局結束停在結算，那桌沒人了自動換台；螢幕關閉時有人開局會自動開播；螢幕右側有關閉按鈕〔全島共用〕，點「觀看」角色會轉向螢幕。另有**播放影片的頻道**〔影片檔放進專案、大家看同一段、暫停／快轉／進度條共用〕，**目前先藏起來**，`client/assets/screen/videos.json` 的 `enabled` 改成 `true` 並放影片才會開）。
- **和平島遊戲桌與機台**：祖馬（單人、3 條命、進排行榜）、人海衝鋒（單人過關、進排行榜）、麻將（1～4 人缺人補電腦、16 張台麻／13 張日麻）、打磚塊（單人、3 條命、一關接一關、進排行榜）、泡泡射手（單人、一條命、同色三顆爆掉、進排行榜）、2048（單人、滑動合併、進排行榜）、星球合成（兩台機台：單人隕石合成到黑洞、進排行榜，或邀請對戰——先合成出黑洞或對手先死就獲勝）、彈珠台（單人、3 顆球、進排行榜）、大老二（2～4 人單局）、淨土守護戰（2～4 人合作：阻止鄰國的污染、集齊四種解藥素材後回研究院合成）、列島建國（2～4 人引擎構築：蓋建築拿折扣、招募人物、蓋奇觀，有事件牌與共同目標，約 40～60 分鐘）、抽鬼牌、五子棋（含復盤）、躲彈幕（1～8 人）、UNO（傳統／無限制兩種玩法）、英文打字競賽（1～8 人、限時 30 秒）、見習驅魔師（1～4 人合作，用滑鼠畫符號消除幽靈、打 Boss）、Blokus（2～4 人輪流放方塊、每手限時 45 秒；2 人局用 Blokus Duo 規則）、Blokus Trigon（六邊形三角格版）、中文打字競賽（同英打規則，用輸入法打繁體中文詞、台灣用語詞庫）、秘藥情報戰（3～8 人的隱藏身分諜報戰，原創規則，有限時／不限時兩種模式，行動牌含攔截、轉移、阻擋、洗白、無人倖免等；可開啟「角色卡」模式，18 個角色，技能已全數啟用，見 docs/intel-characters.md）、俄羅斯方塊（場地上方 4 台街機，單人／聯機一般／聯機對戰，有連擊）、豆豆迷宮（吃豆迷宮類，1～5 人）、空氣曲棍球（兩桌，1v1 或 2v2）。牌局由伺服器權威（豆豆迷宮、空氣曲棍球由其中一位玩家的畫面計算）；打字競賽、躲彈幕、見習驅魔師、俄羅斯方塊、豆豆迷宮有排行榜（前三名）。
- **和平島賭場**（大螢幕旁的門簾後面）：四台拉霸（吃角子老虎機、大漁滿載、戰神賽特、西遊取經）、小瑪莉、21 點、輪盤、骰寶；用遊戲內籌碼。
- **和平島扭蛋機與跟隨寵物**：走近按 `F` 抽「寵物」（1 抽／5 抽，有掉蛋與開蛋特效；固定抽寵物、不分稀有度，抽的條件還沒定）；抽到的寵物跟著你 10 分鐘、最多 5 隻（一隻接一隻、走遠才跟上，別人也看得到），左上角每隻一個圖示、右鍵取消，空手點寵物會被摸（壓一下、冒愛心）。寵物圖用 Elthen 的動物素材改色（見下方「素材與授權」）。
- **和平島夾娃娃機**：走近按 `F`，左右移動、下爪；獎品東倒西歪地疊著、爪子碰到最高的獎品才停，夾得穩不穩看對得準不準與獎品歪不歪（爪子很鬆）；獎品與玩的條件還沒定（現在是暫代小熊玩偶、不限次數）。
- **和平島餐飲區**：自助飲料機與點心吧，走近按 `F` 或點它就吃喝，隨機得到增益或減益（**遊戲內刻意不說明效果**，使用者定）。
- **其他**：營火（範圍內回血，每 3 分鐘換位置）、NPC 與嚮導、玩家列表傳送、空手出拳（純特效）、遊戲時間（現實 24 分鐘＝遊戲一天，四季與日夜明暗、時鐘）、天氣（八種，純畫面、不同步）、右上角小地圖、暱稱設定（跟著 Discord 帳號）。

## 里程碑

- ✅ **M0 本機可玩 demo**：多地形（manifest 制）、走路／跑／跳、裝飾模式、造型系統、戰鬥與動物
- ✅ **M1 Discord Activity**：真 DC 身分（名牌顯示 DC 名稱）、測試員可啟動
- ✅ **M2 多人同步**：同語音頻道＝同一座島，玩家／造型／動作／家具同步；**已部署到 Cloudflare**（Durable Object，一座島＝一個實例）
- ⬜ M3 個人島列表／參觀、鎖島、家具／造型申請審核 bot
- ⬜ M4 公測

詳細規格見 [`docs/spec.md`](docs/spec.md)。

## 架構

```
client/              純前端（ES module，無 build step），內容由 manifest（assets/**/*.json）驅動
  js/main.js         遊戲本體：世界生成、移動、繪圖、戰鬥、動物、裝飾、造型、職業與技能、UI
  js/net.js          多人同步客戶端（WebSocket）
  js/discord.js      Discord Embedded App SDK 接線（本機／mock／真 DC 三模式）
  js/gacha.js        扭蛋機的抽獎畫面與動畫（資料 assets/gacha/gacha.json；獎品目前是寵物）
  js/pets.js         跟隨寵物（串火車跟隨、增益圖示、摸寵物；資料 assets/pets/pets.json）
  js/claw.js         夾娃娃機的畫面與簡單物理（資料 assets/claw/claw.json）
  js/mahjong.js      麻將的畫面（fishslots.js／sethslots.js／journeyslots.js＝三台拉霸的畫面）
  vendor/            SDK 單檔 bundle（自託管，不依賴外部 CDN，勿手改）
  assets/            素材與 manifest（多數由 tools/gen_assets.py 產生，部分手寫，見「內容擴充」）
worker/              正式環境伺服器（Cloudflare Worker）
  src/index.js       靜態檔 + /api/token、/api/config、/api/log + /ws
                     → Durable Object Island（一座島一個實例：玩家、家具、島主、牌桌）
                     → Durable Object Registry（全站一個：跟著 Discord 帳號的圖鑑、XP、擊倒紀錄、暱稱、籌碼、小遊戲戰績）
  wrangler.toml      部署設定（[assets] 指向 ../client、DO 綁定）
tools/
  dev_server.py      本機伺服器（純 Python 標準庫，不需 Node）；行為與 Worker 版保持一致
  kingdom_cards.py   列島建國的牌庫產生器（輸出 assets/kingdom/cards.json）；kingdom_sim.py 是它的平衡模擬器
  gen_assets.py      素材的唯一來源（改素材先改這裡再重跑；內容感知寫檔，沒變的檔不會重寫）
  import_external.py 外部素材（逐幀 zip／資料夾、現成 sheet PNG、GIF）→ 拼成水平 sheet
  dev_config.example.json  本機憑證範本
docs/                規格、實作筆記、Discord 串接、Cloudflare 部署、素材授權
```

同步協定有兩份實作（`worker/src/index.js` 正式、`tools/dev_server.py` 本機），改訊息格式或限制常數時兩邊與 `client/js/net.js` 要一起改。

## 本機開發

```bash
python tools/dev_server.py       # 需要 Python 3；不用 Node。開 http://localhost:8787
```

- 多人測試：開兩個分頁，同一個 `?room=xxx` 就會看到彼此
- 模擬 DC 身分：`http://localhost:8787/index.html?mock=1`
- Windows 若 `python` 指向商店空殼，改用 `py -3`
- 預覽 Worker 版（含 Durable Object，需 Node ≥ 22）：`cd worker && npx wrangler dev --port 8790`
- 重新產生素材：`python tools/gen_assets.py`
- 沒有自動化測試，改完請實際開瀏覽器跑過

要驗證真正的 Discord 串接，把本機服務用臨時隧道對外（見 [`docs/m1-discord-setup.md`](docs/m1-discord-setup.md)）。
**測試完務必把 Portal 的根對應改回 `dcisland.less78518.workers.dev`**，否則大家會白屏。

## 部署（維護者流程）

```bash
git pull
# 改程式，一個 commit 只做一件事
git commit -m "說明改了什麼"
git push              # 推到 main → GitHub Actions 自動部署（約 1 分鐘）
```

- 只有改到 `client/**`、`worker/**` 或 `.github/workflows/deploy.yml` 才會觸發部署；只改 `docs/` 不會
- 部署結果：https://github.com/minutemoneytw/dcisland/actions
- 設定細節：[`docs/cloudflare-deploy.md`](docs/cloudflare-deploy.md)

## 操作

| 操作 | 按鍵／方式 |
|---|---|
| 移動／跳 | `WASD` 或方向鍵／`Space` |
| 跑步 | `Shift` 或右下角圓形按鍵**切換**跑步／步行 |
| 攻擊、採集、互動 | 左鍵或 `F`（長按自動連續揮擊）。點石頭／貝殼自動用鎬子、點樹木／蘑菇自動用斧頭；在 NPC、椅子／床、看板、遊戲桌、餐飲區旁按 `F` 或點它就互動 |
| 技能 | `1`／`2` 職業技能、`R` 職能技能（坦克＝挑釁、補師＝群療、近戰輸出＝破綻、遠程輸出＝降傷）；畫面底部有技能列與冷卻 |
| 換武器 | 左上角武器列：在遊戲畫面上**滾滑鼠滾輪**或直接點，在職業武器／空手／釣竿之間切換 |
| 遠距武器 | 自動瞄準滑鼠指的目標（射程 320px）。法杖、咒杖要**詠唱**（不能移動，移動或目標出射程就中斷）；賢具、豎琴弓不用詠唱，可以邊走邊射 |
| 釣魚 | 換成釣竿，在水邊按 `F` 或點水面拋竿；浮標被拉下水、頭上出現「!」後 2 秒內再按一次拉竿 |
| 坐下／睡覺 | 點椅子／沙發／床（或旁邊按 `F`）；再點一次、按 `F` 或移動就起身 |
| 裝飾模式 | `E`。「擺設」分頁左鍵放、右鍵拿、`R` 旋轉家具（指著已擺的那件就轉它，沒指著就轉下一件要放的方向；面板上選著家具時只轉要放的方向；沒選東西時左鍵可把已擺的拿起來搬）；「地板」分頁長按左鍵鋪、長按右鍵拆。按「完成」才保存、「取消變動」還原；`E`／`Esc` 離開時有未保存的變動會先問 |
| 職業技能說明 | `P` 開關：目前職業每個技能的詳細說明、職能特性，以及現在這個等級的傷害數值（`Esc` 也能關） |
| 玩家列表 | `L`（同島的人，點名字傳送過去） |
| 切換島 | 頂部 chip（倒地中、戰鬥中不能換） |
| 遊戲桌（和平島） | 走到桌邊按 `F`，或用左鍵／右鍵點桌子，選入座或觀戰；`Esc` 離開 |
| 面板 | 右上：`圖鑑`（魚類圖鑑）、`角色`（職業、裝備、外觀、換色、稱號設定）、齒輪選單（操作說明、暱稱設定、名牌等級／血量條／經驗條顯示開關）；右上角另有圓形小地圖 |

規則與數值（石化、命令、血量、技能細節等）見 [`docs/notes.md`](docs/notes.md) 與 [`docs/spec.md`](docs/spec.md) 第 9 節。遊戲內嚮導 NPC 與「操作說明」也有簡易說明（來源是 `client/assets/npcs/npcs.json` 的 `help`，操作方式改了要同步更新）。

## 內容擴充（大多不用改程式）

由產生器管理的 manifest（`mobs.json`、`floors.json`、`terrain.json`、`fish.json`、`avatar.json`）要改 `tools/gen_assets.py` 對應的表再重跑，直接改 JSON 會在下次重跑時被蓋掉。`furniture.json` 例外：由 `tools/import_furniture.py` 產生；**目前重跑 `gen_assets.py` 會把它清空，跑完要用 `git checkout -- client/assets/furniture/furniture.json` 還原**。標「手寫」的檔案則直接改。

| 想加 | 做什麼 |
|---|---|
| 地形 | `client/assets/terrain/<id>/` 加資料夾＋`terrain.json`（產生器的 `TERRAINS`），並在 `main.js` 的 `TERRAIN_IDS` 登記 |
| 家具 | `tools/import_furniture.py` 的家具表加條目後重跑（需要不進版控的 `_incoming/` 素材包）；`use: "sit"／"sleep"` 可坐／睡 |
| 地板 | `floors.json` 加條目＋16×16 無縫磚（`FLOOR_MANIFEST`）；多格地板加 `w`／`h`，邊長最多 4 |
| 動物／怪物（mobs） | 外部素材（逐幀、現成 sheet PNG 或 GIF）先用 `import_external.py` 拼成 sheet 放進 `client/assets/external/img2pixel/`，再在 `gen_assets.py` 的 `EXTERNAL_BUNDLES` 登記、`MOB_MANIFEST` 加條目、`MOBS_BY_TERRAIN` 指定島與權重。常用欄位：`anim`（含方向網格 `rows`／`rowDir`、`scale`）、`tint`（一張圖做多色系）、`fixed`（每島固定幾隻）、`swim`、`noBounce`、`retaliate`＋`ownerFrac`（反擊型，數值＝島主的 1/N）、`aggro`（主動怪的視野半徑）、`night`（夜行怪）。**新怪一律給 `lv`**（血量、攻擊力、經驗值照等級算）。**先量大小**：人物畫面上約 46px 高，野外小動物約 20～30px。完整規範見 [`docs/notes.md`](docs/notes.md)「野外動物」與 `client/assets/external/img2pixel/README.md` |
| 人物造型／服裝／武器 | 自製的「新風格」像素圖層，由 `tools/gen_*.py` 畫、`gen_assets.py` 產生 `avatar.json`（`dye` 可換色、`glam` 可當外觀、`unlock` 解鎖條件）。做法見 [`docs/outfit-guide.md`](docs/outfit-guide.md) 與 [`docs/notes.md`](docs/notes.md)「美術：多幀動畫與人物分層」 |
| 職業 | `client/assets/jobs/jobs.json`（手寫）：`role`、職業武器、`gear`、`skills`；技能效果在 `main.js` 的 `JOB_SKILLS`；**兩份伺服器的 `JOB_ROLE` 也要加**。暫時隱藏＝加 `hidden: true`＋`replaceWith`（不列在選單，舊存檔轉成那個職業） |
| NPC／嚮導／操作說明 | `client/assets/npcs/npcs.json`（手寫；`terrains.<地圖>` 各地圖的 NPC，`help` 是說明視窗） |
| 魚 | `gen_assets.py` 的 `FISH_TABLE` 加一列再重跑；稀有度權重、脫鉤率、大尺寸門檻在 `fish_manifest()`。加新島的魚要一併補該島的兩個釣魚稱號 |
| 稱號 | `client/assets/titles/titles.json`（手寫）：`id`、`name`、`desc`、`cond`（`owner`／`dex`／`big`／`titles`）；新的條件類型才要改 `main.js` 的 `titleProgress` |
| 可破壞物件／採集工具 | `client/assets/tools/tools.json`（手寫；key＝地形點綴物的圖檔名） |
| 遊戲桌 | `client/assets/games/games.json`（手寫）＋`gen_assets.py` 的 `TABLES_BY_TERRAIN` 與桌子圖＋兩份伺服器實作該遊戲的狀態機並登記 `TABLE_DEFS`。列島建國的牌庫另在 `tools/kingdom_cards.py`（改完重跑） |
| 島主招式設定 | `client/assets/skills/skills.json`（手寫；key＝攻擊樣式）：`name`、`bar`（視窗上方的倒數條）、`say`（放招前要不要講台詞，兩份伺服器也讀） |
| 島主 | 見下方「新增其他島的島主」 |
| 動畫 | 任何單張圖都能換成等寬水平 sheet：在該 manifest 條目加 `anim`（`sheet`／`frames`／`fps`／`keyBg`／`stagger`）；地形磚／點綴物寫在 `terrain.json` 的 `anims` |

## 島主

每座地形最多一隻島主（`terrain.json` 的 `owner`）。四隻都是 HP 200、會升級（等級永不重置，每級血量上限 +25），**約 8 人圍毆才打得死**（帶傷每秒回 18 HP）。被打倒 30 秒後重生；擊倒時 30 秒內打過牠的人算參與（稱號與 XP）。

- **草島＝黃金肥龍**（`atk: "dash"`）：被激怒時 **80% 台詞招式、20% 龍衝**。台詞招式依台詞關鍵字依序放招、沒有預警：月環（環形，貼身或很遠安全）、鋼鐵（周圍圓形＋擊飛）、月華衝（仇恨目標身邊大傷害）、隕石流（每人身上一圈，疊在一起會死）、離子砲（隨機一人，旁邊的人可分攤）。龍衝：瞬移到島緣鎖定攻擊者 → 讀條 2 秒（金色虛線）→ 以 560 px/s 衝過島，撞到的人直接倒地。
- **夜光島＝笨蛋蛇女**（`atk: "gaze"`）：不講台詞，原地開眼讀條 2 秒 → 發射瞬間**臉朝著她的人**（不看距離、全地圖）石化 10 秒（不能動、不能攻擊，每秒扣 1 HP）。**背對她就安全**。
- **熔岩島＝蓋老師**（`atk: "beam"`）：先照順序說一句台詞（共 18 句，照使用者提供的原文）→ 讀條 2 秒，朝攻擊者畫出跟牠一樣寬的帶狀預警 → 發射波動砲，範圍內扣 4 HP。
- **機械島＝壓力山大**（`atk: "command"`）：80% 台詞招式、20% 直接下命令。讀條 2 秒（行人號誌圖示：綠色走路小人＝**行動命令**、紅色站立小人＝**靜止命令**）→ 結束瞬間檢定：行動命令要最近 0.5 秒有移動、靜止命令要最近 0.5 秒完全沒動，**不服從直接倒地**。擊倒牠解鎖稱號《完美》。

共通機制：

- **仇恨追殺**：一被打就鎖定攻擊者，放完招接著以 180 px/s 追殺（走路逃不掉、跑步拉得開），貼身每秒爪擊扣 2；多人時每 5 秒隨機換目標；**30 秒沒人打才脫離**。
- **閒晃**：沒在戰鬥時會在島上散步（路點由伺服器挑），沒人在線時停擺。
- **打島主**：`F`／點擊優先打島主；近戰以武器尖端進牠腳下的判定圈為準（靠近時會畫出判定圈），伺服器驗證距離與冷卻。
- **玩家血量**：上限依職業（坦克 20、補師 10、輸出 8）＋(等級−1)；脫離戰鬥每秒回 1、營火範圍內另外回血；倒地 30 秒後在出生點復活。
- **伺服器權威**：島主狀態、島形、仇恨、招式時序都由伺服器決定並廣播；「自己有沒有被打到」由各客戶端判定（所以攻擊會害死同島的其他人）。島主是「野外動物不同步」原則的明確例外。數值與實作細節見 [`docs/notes.md`](docs/notes.md)「島主與戰鬥」。

### 新增其他島的島主（照範本，4 步）

1. **造型**：外部自製素材用 `python tools/import_external.py <zip／資料夾／sheet.png／.gif> <輸出.png>` 拼成 sheet 放進 `client/assets/external/img2pixel/`，在 `gen_assets.py` 的 `EXTERNAL_BUNDLES` 登記，並在 `MOB_MANIFEST` 加條目：`owner: true`、`big`、`hp`、`atk`（`dash`／`gaze`／`beam`／`command`）、`line`、`anim`（登記步驟見該資料夾的 README）
2. **指定**：`gen_assets.py` 的 `OWNER_BY_TERRAIN` 指定該地形的島主（產生 `terrain.json` 的 `owner`），並在**兩份伺服器的 `OWNER_TERRAINS`** 登記攻擊樣式
3. **台詞與招式**：`skills.json` 設定招式名稱、`bar`、`say`；台詞寫在 `MOB_MANIFEST` 該條目的 `ownerLines`（加 `ownerLinesSeq: true` 改成照順序說）
4. **重跑產生器**——說台詞、預警、攻擊、仇恨追殺、死亡重生、等級等都由共用框架處理（兩份伺服器已就緒）

## 素材與授權

- **人物、服裝、職業武器**：自製（`tools/` 的產生器畫）；釣竿等少數仍是 LPC 素材（Universal-LPC-Spritesheet-Character-Generator，CC-BY-SA 3.0／GPL 3.0／OGA-BY 3.0 等，需標示作者）
- **家具**：0-mem0ry 的免費素材包（itch.io），用 `tools/import_furniture.py` 匯入
- **島主、營火與部分怪物**：使用者自製或提供的素材（img2pixel），以及 OpenGameArt 素材（CC0／CC-BY-SA 等）
- **扭蛋寵物**：動物素材來自 **Elthen**（[Patreon](https://www.patreon.com/elthen)，Elthen's Common Sense License 1.0，我們改過顏色）；小狗來自 OpenGameArt「Dog spritesheets」，作者 **Jason of GDN**（CC0）
- **其餘**（地形、魚、UI 圖示、遊戲桌與機台）：`tools/gen_assets.py` 畫的
- 每一項的來源與授權逐條記在 [`docs/assets-license.md`](docs/assets-license.md)；**引入外部素材一定要補記錄**

## 機密與安全

- `tools/dev_config.json`（含 Discord client secret）**永不進版控**（`.gitignore` 已排除，repo 只有範本 `dev_config.example.json`）
- 雲端 secret（`DISCORD_CLIENT_SECRET`、`SESSION_SECRET`）存在 Cloudflare Worker secrets（`wrangler secret put`），前端拿不到
- 管理員（可清空家具）＝Worker 環境變數 `ADMIN_IDS`
- 只有 App 擁有者與 Discord 開發團隊成員能啟動未發布的 Activity（見 [`docs/m1-discord-setup.md`](docs/m1-discord-setup.md)）

## 文件索引

| 文件 | 內容 |
|---|---|
| [`AGENTS.md`](AGENTS.md) | 協作規則（給所有維護者與 AI agent） |
| [`docs/notes.md`](docs/notes.md) | 各功能的實作筆記、地雷、使用者做過的決定 |
| [`docs/spec.md`](docs/spec.md) | 產品規格與里程碑 |
| [`docs/dev-setup.md`](docs/dev-setup.md) | 本機開發環境 |
| [`docs/m1-discord-setup.md`](docs/m1-discord-setup.md) | Discord Application 設定與隧道測試 |
| [`docs/cloudflare-deploy.md`](docs/cloudflare-deploy.md) | Cloudflare 部署設定 |
| [`docs/assets-license.md`](docs/assets-license.md) | 素材授權記錄 |
| [`docs/outfit-guide.md`](docs/outfit-guide.md) | 外觀（服裝）製作指南 |
| [`docs/prophunt.md`](docs/prophunt.md) | 躲貓貓 |
| [`docs/todo-bounty.md`](docs/todo-bounty.md) | 冒險者酒吧與委託系統（進度與規則） |
| [`docs/kingdom-spec.md`](docs/kingdom-spec.md)／[`docs/intel-characters.md`](docs/intel-characters.md) | 列島建國規格／秘藥情報戰角色卡 |
| [`docs/plan-personal-island.md`](docs/plan-personal-island.md) | 個人島（M3）規劃，尚未動工 |
| [`docs/handoff-body-v2.md`](docs/handoff-body-v2.md) | 人物換素體的紀錄（已完成） |
