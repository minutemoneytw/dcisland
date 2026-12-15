# AGENTS.md — DC島 協作指南（給所有 AI agent）

> 這份每次都會載入，所以刻意保持精簡。各功能的詳細說明與地雷在 **`docs/notes.md`**（見最下方索引）。
> 有衝突時以使用者當下的指示為準；發現本文件或 `docs/notes.md` 與程式不符，請更新。

## 硬性規則（每次動手前逐條對照）
1. **先 `git pull`**，看 `git log` 有沒有別人的新改動（多位維護者同時推版）。
2. **改到某功能前，先讀 `docs/notes.md` 對應段落**（索引在本檔最下方）。
3. **動到 `worker/`、`.github/`、同步協定、授權或 token 流程：先列出風險、等使用者同意再改。** 這些會直接影響正式站。
4. **只做使用者要求的範圍**（也想一下屬於哪個里程碑）。順手想到的修正或改進，列在回覆裡讓使用者決定，不要直接做。
5. **一個 commit 只做一件事。** 一次改了好幾件事，就分成好幾個 commit（必要時邊改邊提交）。只在使用者要求時 commit。
6. **沒有使用者同意不 push。** push 到 `main` 就會自動上線。
7. **改完用瀏覽器實際跑過才說「完成」**；沒驗證到的部分（例如 Worker 版、真 Discord）要明講。
8. **同步協定有兩份實作**：`worker/src/index.js`（正式）與 `tools/dev_server.py`（本機）。改訊息格式、房間行為或限制常數（`COLS/ROWS`、`MAX_*`、`D_*` 等）時，兩邊與 `client/js/net.js` 要一起改。
9. **語言**：**回答使用者一律固定用繁體中文**（進度回報、說明、提問、總結都是，不因為任何情況改成英文或簡體）；註解、commit 訊息、文件、UI 文字也都用繁體中文，風格與周邊程式一致；檔名、函式名、指令照原文。
10. **機密**：`tools/dev_config.json`（含 `client_secret`）絕不 commit；任何 secret 不貼進對話、日誌或程式。

## 專案是什麼
Discord Activity 小遊戲：2D 點陣島，**同一個語音頻道＝同一座公共島**。
正式站跑在 Cloudflare（`https://dcisland.less78518.workers.dev`）。
里程碑（詳見 `docs/spec.md`）：M0 本機 demo、M1 Discord 串接、M2 多人同步 已完成；M3（個人島/參觀/鎖島/審核 bot）、M4（公測）未開始。

## 大工程紀錄
- **新人類系列身體換成「素體」**（使用者 2026-11-23 決定，2026-11-24 完成）：對位數字與踩過的坑記在 **`docs/handoff-body-v2.md`**，動人物／髮型／服裝前先讀。參考圖在 `docs/ref/`。

## 部署
- **推到 `main` 且改到 `client/**`、`worker/**` 或 `.github/workflows/deploy.yml`，GitHub Actions 會自動部署到正式站**（只改 `docs/` 不會）。
- `DISCORD_CLIENT_SECRET` 存在 Cloudflare Worker secrets，CI 與 repo 都不應出現它。
- Portal 的根對應必須指向 `dcisland.less78518.workers.dev`（用臨時隧道測完要改回去，否則大家白屏）。

## 指令
```bash
python tools/dev_server.py            # 本機：靜態檔 + /api/token + /ws，http://localhost:8787（不需 Node）
python tools/gen_assets.py            # 重新產生 client/assets 下的 PNG（placeholder 素材）
python tools/gen_barber.py            # 重新產生バーバーカット的鯊魚圖 client/assets/barber/shark.png
python tools/kingdom_cards.py         # 重新產生列島建國牌庫 client/assets/kingdom/cards.json；tools/kingdom_sim.py 是平衡模擬器
python tools/import_external.py <zip／資料夾／sheet.png／.gif> <輸出.png>   # 外部素材（逐幀 zip／資料夾、現成 sheet 自動切格、GIF 逐幀）→ 水平 sheet，放進 client/assets/external/img2pixel/
cd worker && npx wrangler dev --port 8790   # 本機預覽 Worker 版（含 Durable Object；需 Node ≥22）
```
- 多人測試：開兩個分頁（同 `?room=` 即同島）；模擬 DC 身分：`/index.html?mock=1`
- **沒有自動化測試**，也沒有前端 build step。
- `tools/` 只用 Python 標準庫；前端不要引入 npm/打包工具（除非使用者同意）。

## 除錯與 Log 查詢
- **遊戲內管理員檢視器**：Discord User ID 列在 Cloudflare Worker 環境變數 `ADMIN_IDS` 的管理員登入後，點右上角齒輪（設定）→「**系統日誌**」（`#menuLogs`），會自動以當前 `S.session` 查詢該房間 `/api/admin/logs`（最新 200 筆結構化日誌，支援分類篩選與「複製 JSON」）。
- **API 查詢**：`GET /api/admin/logs?room=<guild:channel>&category=<cat>&limit=100`（Header 帶 `Authorization: Bearer <session>` 或 `X-Session: <session>`；正式站與 `dev_server.py` 皆採嚴格驗證，詳見 `docs/cloudflare-deploy.md`）。
- **AI agent 注意**：VM 無 Cloudflare 登入權限時無法直接 `wrangler tail`，也**絕不要求使用者貼出 `session` 或 Cloudflare token**；請使用者從遊戲內「系統日誌 → 複製 JSON」或 Cloudflare Dashboard Logs 貼回日誌內容即可。

## 架構
| 路徑 | 職責 |
|---|---|
| `client/js/main.js` | 遊戲本體：世界生成、移動/跳躍、繪圖、戰鬥、動物、裝飾、造型（裝備／外觀／換色）、職能與職業技能、UI |
| `client/js/net.js` | 多人同步客戶端（WebSocket）。介面保持穩定 |
| `client/js/discord.js` | Discord Embedded App SDK 接線（本機 / mock / 真 DC 三模式） |
| `client/js/gacha.js`／`pets.js`／`claw.js` | 和平島的扭蛋機（抽獎畫面與動畫）、跟隨寵物（串火車、增益圖示、摸寵物）、夾娃娃機（畫面與簡單物理）；各自用 `main.js` 傳進來的掛鉤（`gachaCanPull`／`gachaGrant`／`clawCanPlay`／`clawGrant`）接玩的條件與發獎，資料在 `client/assets/gacha／pets／claw/*.json` |
| `client/vendor/` | 自託管的 SDK 單檔 bundle（不依賴外部 CDN，勿手改） |
| `worker/src/index.js` | **正式環境伺服器**：`/api/token`、`/api/config`、`/api/log`、`/ws` → Durable Object `Island`（一座島一個實例）；全域 Durable Object `Registry`（跨島、跟著 Discord 帳號的玩家資料：魚類圖鑑、腳色 XP、擊倒島主紀錄、籌碼、小遊戲戰績） |
| `worker/wrangler.toml` | Worker 設定（assets 指向 `../client`、DO 綁定、`DISCORD_CLIENT_ID`） |
| `tools/dev_server.py` | 本機開發用伺服器，行為要與 Worker 版**保持一致** |
| `tools/gen_assets.py` | 素材的唯一來源 |
| `client/assets/**` | 由 manifest（各 `*.json`）驅動 |
| `docs/` | 規格、實作筆記（`notes.md`）、秘藥情報戰角色卡規格（`intel-characters.md`）、Discord 設定、Cloudflare 部署、素材授權記錄、**外觀（服裝）製作指南 `outfit-guide.md`（給 ChatGPT／新創作者看，附圖在 `docs/ref/outfit/`）** |

## 慣例
1. **加內容走 manifest，不改程式**：新動物/造型＝manifest 加條目＋圖檔（新家具改 `tools/import_furniture.py` 的家具表）。新地形＝`assets/terrain/<id>/` 資料夾＋在 `main.js` 的 `TERRAIN_IDS` 登記（見 README「內容擴充」）。
2. **素材先改 `gen_assets.py` 再重跑**，不要手改 PNG。產生器採**內容感知寫檔**：PNG（像素）與 manifest（JSON，一律 LF）一模一樣就不重寫，重跑後 `git status` 只會列出真的改到的檔案，不需要再 `git checkout` 還原不相干素材。`assets/furniture/furniture.json` 由 `tools/import_furniture.py` 產生，`gen_assets.py` 不寫它。**例外（2026-12-11 現況）**：重跑 `gen_assets.py` 會重寫 `assets/terrain/grass/tree.png`，跑完要 `git checkout` 還原。`assets/tools/tools.json`、`assets/skills/skills.json`、`assets/titles/titles.json`、`assets/jobs/jobs.json`、`assets/games/games.json` 是手寫資料，不由產生器產生。
3. **引入外部素材必須在 `docs/assets-license.md` 補記錄**；不得使用 SE/FFXIV 的素材、圖示、字體或商標（HUD 僅風格參考）。使用者自製（img2pixel）素材的導入流程：先 `python tools/import_external.py` 拼 sheet 放進 `client/assets/external/img2pixel/`，再到 `tools/gen_assets.py` 的 `EXTERNAL_BUNDLES` 登記（重跑開頭會健檢尺寸）並接好 `MOB_MANIFEST` 的 `anim`（島主再加 `OWNER_BY_TERRAIN`）；細節見該資料夾的 `README.md`。
4. **地形是「每位玩家各自在哪」**，不是房間共用狀態；廣播只給同地形的連線（細節見 `docs/notes.md`「同步協定與伺服器」）。
5. Discord 授權 scope **只有 `identify`**。多加 scope 會讓每次啟動都跳授權畫面，要加先問使用者。
6. 前端為純 ES module、單一全域狀態物件 `S`（`main.js`）；沿用現有風格，不要為小改動重構整檔。
7. `localStorage` key 前綴為 `dcisland.m0.*`，改格式時要考慮舊資料。
8. **和平島不能出現任何敵對 NPC／怪物**（島主、野生敵對怪、釣上來的怪物都不行；使用者定，詳見 `docs/notes.md`「和平島與遊戲桌」）。新增會生成敵對單位的機制時，要排除 `peace`。
9. **人物、服裝、武器：現有的是 LPC；使用者 2026-11-21 定案「之後整套換成新的自製風格」**（Q 版像素、程式畫，風格照使用者給的參考圖；分層、動作、武器、服裝都重做，換完之前 LPC 照常運作）。**現況**：身體、髮型、服裝、職業武器已換成新風格，釣竿等少數仍是 LPC。新風格的圖一律由 `tools/` 的產生器畫（不手改 PNG），分階段的做法與進度見 `docs/notes.md`「美術：多幀動畫與人物分層」最前面的「新風格人物」。**還沒換完的部分仍用 LPC，不要另外用程式畫暫代圖**；LPC 的做法與授權記錄（Universal-LPC-Spritesheet-Character-Generator）也在同一段。
10. **新增生物要先量大小**：人物畫面上約 46px 高，量素材實際內容的大小、照這個比例定 `anim.scale`（野外小動物約 20～30px；細節見 `docs/notes.md`「野外動物」的新增怪物規範）。**新怪一律給 `lv`**（血量＝2×lv、攻擊力＝1+lv÷8、經驗值＝1+lv÷4；各島等級帶每島差 10 級；主動怪不會攻擊等級比牠高的角色）。
11. **使用者做過的設計決定**（例如野外動物刻意不同步、家具開放所有人編輯）記在 `docs/notes.md`，不要自行「修正」。

## Git
- 不要 force push、不要改寫已有歷史；pull/merge 以快轉或正常 merge 為主。
- commit 訊息用繁體中文，一行摘要＋必要的條列。
- 不要把無關檔案、log、暫存輸出、本機工具狀態（如 `worker/.wrangler/`）放進 repo。`.gitignore` 已列出幾個留在磁碟但不進版控的無關檔案（`LOG_FORMAT.md` 等），不要刪也不要加回來。

## `docs/notes.md` 索引（改到這些地方前先讀對應段落）
| 要改的東西 | 讀哪一段 |
|---|---|
| `net.js`、兩份伺服器的訊息／房間／限流、可破壞物件、家具同步、裝飾草稿 | 同步協定與伺服器 |
| `/api/token`、`hello`、`SESSION_SECRET`、管理員、服裝配發、**暱稱（`nick`）** | 身分驗證與權限 |
| 島主（`OWNER_*`、`D_*`）、**四方向朝向與攻擊方向（`face`／`adir`、武器尖端判定 `inHit`）**、仇恨、玩家血量、營火、**職能與職業（`ROLES`、`jobs.json`、`JOB_SKILLS`、`JOB_ROLE`、技能列、技能特效）**、底部 HUD（技能列／血量條／經驗條，`#statBars`、`showHp`／`showXp`）、**法杖／咒杖遠距詠唱**、**武器列**、新增島主 | 島主與戰鬥 |
| `mobs.json`、動物游泳、**新增怪物規範（方向網格／調色 tint／fixed／footDy／noBounce）**、**反擊型野怪（`retaliate`）／道德性怪物**、動物重生、捕捉/牧養規劃、釣上來的敵對怪物（lurker） | 野外動物 |
| 裝飾模式、地板、看板、坐下/睡覺、家具碰撞 | 裝飾、家具、地板、看板 |
| 採集工具、釣魚與圖鑑、稱號（含擊倒島主紀錄）、NPC、操作說明、合成（2026-12-07 已刪除，段落留作重作參考） | 玩法：採集、釣魚、合成、稱號、NPC |
| **扭蛋機（`gachaCanPull`／`gachaGrant`）、跟隨寵物（`pets.js`、`state.pets`）、夾娃娃機（`claw.js`）、大螢幕影片頻道與關閉按鈕（`scr_vid`／`scr_close`／`scr_ctl`、`vidTick`）** | 和平島與遊戲桌（「扭蛋機」「夾娃娃機」「大螢幕播放影片與關閉按鈕」各一段）；同步協定那一段有新訊息的指標 |
| **地圖尺寸（`COLS`／`ROWS`）、和平島、遊戲桌（抽鬼牌／五子棋／躲彈幕／UNO／英文打字競賽／中文打字競賽／秘藥情報戰／見習驅魔師／Blokus／Blokus Trigon／俄羅斯方塊（t13，4 台機台共用一張桌）／豆豆迷宮（t14，豆豆那台是權威）／空氣曲棍球（t15／t16，桌主那台算物理、非桌主的擊球由自己那台回報）／列島建國（t17，3～4 人引擎構築，牌庫在 `kingdom/cards.json`，規格 `docs/kingdom-spec.md`）／大老二（t18，2～4 人單局）／人海衝鋒（t25，單人機台）／祖馬（t27，單人、珠串沿螺旋軌道、同彈珠台的做法、進排行榜，在中英打桌下方）／麻將（t26，1～4 人缺人補電腦、16張台麻／13張日麻照開桌算）／淨土守護戰（t21，2～4 人合作、牌庫與擴散在伺服器、5×5 污染島）／夾娃娃機（t28，單人機台，玩家算物理、快照給觀戰者與大螢幕）／バーバーカット（t32，剪繩子拿超大鯊魚，單人機台、同夾娃娃機的做法，`client/js/barber.js`）／21 點（t98）／輪盤（t96）（1～8 人賭桌、莊家＝隨機島主、沒有準備流程）／吃角子老虎機（t97，單人機台）／彈珠台（t19，單人、客戶端算物理、進排行榜）／打磚塊（t20，單人、同彈珠台的做法、東牆邊面向左的機台）／星球合成（t24，兩台機台共用一張桌〔同俄羅斯方塊的機台機制〕：單人隕石→…→黑洞、進排行榜，或邀請對戰：先合成出黑洞／對手先死就贏）；**餐飲區（`props`、吃喝的增減益 `FOOD_FX`、`#buffBar`）**；`tbl`／`table`／`tblinfo` 訊息、`TABLE_DEFS`、`games.json`）** | 和平島與遊戲桌 |
| `makeSpr`／`drawSpr`、`anim`、人物分層 sheet、`avatar.json` 的 `frames`、**裝備／外觀／換色（`dye`、`glam`、`wardrobe`）** | 美術：多幀動畫與人物分層 |
| **躲貓貓（Prop Hunt：告示牌、競技場 `ph1`～`ph3`、`ph` 訊息、`PropHunt`／`Island.ph*`、`tools/gen_ph_decor.py`）** | `docs/prophunt.md`（規則、信任範圍、驗證狀況）；`docs/notes.md`「裝飾、家具、地板、看板」的變身段與「同步協定與伺服器」有指標 |
| 天氣（色罩／粒子、`WEATHER_SLOT_MIN` 時刻槽、`weatherSlot` 接遊戲時間、之後 `spawnIf`／植物生長） | 天氣（純客戶端畫面） |
| **小地圖（`drawMinimap`、`MINI_COLORS`、畫在主畫布右上角、DOM 面板天然蓋過它）** | 小地圖 |
| 遊戲時間（`gameTime`、四季、日夜明暗、`isNight`） | 遊戲時間 |
| 本機 Python／Node 環境、Discord CSP、`dev_server.py` 的 HTTP 設定、主迴圈 `dt`／`S.t` | 環境與部署地雷 |
| 已被取代的舊做法（舊人物分層、髮型模組縮放） | 歷史紀錄（已過時） |
