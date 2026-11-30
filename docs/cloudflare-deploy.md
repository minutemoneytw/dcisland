# Cloudflare 部署（M2 正式層）

目標：島搬到雲端 **24/7**，不再依賴任何人的電腦。
一個 Worker 同時做三件事：前端靜態檔、`/api/token` 兌換、`/ws` 多人同步（Durable Object，一座島＝一個實例）。

## 你會需要的帳號

1. Cloudflare 免費帳號：https://dash.cloudflare.com/sign-up （Email + 密碼，免費，不用信用卡）
2. 免費額度對我們規模（20 人同時說話／60 人在線）非常充足

## 部署步驟

```bash
cd worker

# 1) 登入（會開瀏覽器要你授權）
npx wrangler login

# 2) 放 secret（貼 tools/dev_config.json 裡的 client_secret）
npx wrangler secret put DISCORD_CLIENT_SECRET

# 3) 身分憑證密鑰（任意一串夠長的隨機字串；沒設也能跑，但所有人都視為訪客）
#    例：node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npx wrangler secret put SESSION_SECRET

# 4)（選用）管理員：誰可以在裝飾模式「清空」擺設。逗號分隔的 Discord 使用者 ID（開發者模式 → 對自己按右鍵 → 複製使用者 ID）
#    沒設就沒有管理員。管理員要通過身分驗證，所以第 3 步的 SESSION_SECRET 也要設
npx wrangler secret put ADMIN_IDS

# 5) 部署
npx wrangler deploy
```

部署成功會印出一條網址，像：

```
https://dcisland.<你的子域>.workers.dev
```

## 部署後要改 Portal（3 處）

| 位置 | 內容 |
|---|---|
| 活動 → URL 對應 → 根對應（`/`）的**目標** | 改成 `dcisland.<你的子域>.workers.dev`（不帶 `https://`） |
| 活動 → URL 對應 → 可**刪掉** `/sdk` 那條 | SDK 已改為自家託管（`client/vendor/`），不需要外部對應 |
| OAuth2 → 重新導向 | 加上 `https://dcisland.<你的子域>.workers.dev` |

改完**儲存**，重啟 DC 客戶端，活動就會從雲端載入。

## CI/CD：推版自動部署

正式站：**https://dcisland.less78518.workers.dev**

`.github/workflows/deploy.yml` 已設定好：只要有人推版到 `main`，且改動到 `client/**`、`worker/**` 或 `.github/workflows/deploy.yml`，GitHub 就會自動部署。
三個維護者都不需要手動更新伺服器。

需要 repo 的兩把鑰匙（**只設一次**）：

1. Cloudflare → https://dash.cloudflare.com/profile/api-tokens → **Create Token** → 範本 **Edit Cloudflare Workers**
   - Account Resources：選自己的帳號
   - Zone Resources：**All zones**（沒有自己的網域，不能用 Specific zone）
   - Token expiration：No expiration
   - **Continue to summary → Create Token** → 複製（只顯示一次）
2. GitHub → https://github.com/minutemoneytw/dcisland/settings/secrets/actions → 新增兩個 Secret
   - `CLOUDFLARE_API_TOKEN` = 剛剛複製的 token
   - `CLOUDFLARE_ACCOUNT_ID` = `ed19a554b0df8ae63c70585a2bebc6f4`

設好之後，任何 `git push` 到 main 都會自動上線。也可以在 GitHub 的 **Actions** 頁按 **Run workflow** 手動觸發。

> Worker 的 `DISCORD_CLIENT_SECRET`、`SESSION_SECRET` 存在 Cloudflare 上，部署不會覆蓋它們，CI 不需要知道這些值。
> `SESSION_SECRET` 只需由有 Cloudflare 權限的維護者設定一次；換掉它會讓所有人現有的憑證失效（重新開啟活動即可）。

## 維護者日常流程

```bash
git pull                     # 先同步
# 改 client/ 或 worker/ 的程式
git add -A && git commit -m "說明改了什麼"
git push                     # → GitHub Actions 自動部署（約 1 分鐘）
```

看部署結果：https://github.com/minutemoneytw/dcisland/actions

## 開發期指令

```bash
npx wrangler dev --port 8790    # 本機預覽（含 Durable Object）
npx wrangler tail               # 看雲端即時日誌（結構化 JSON，含前端錯誤信標）
npx wrangler deploy             # 更新正式版
```

## 開發者日誌與管理員查詢 API

伺服器事件統一透過 `gameLog` 輸出單行 JSON：`{ ts, cat, ev, room, uid, name, ...事件欄位 }`（不記高頻移動／即時快照／tick 雜訊，也不記錄任何密鑰或 token）。

### 1. Cloudflare Workers Logs（歷史日誌查詢）

`worker/wrangler.toml` 已啟用 `[observability]`（`enabled = true`、`head_sampling_rate = 1`）。部署後可在 Cloudflare Dashboard 查詢歷史紀錄：

1. 進入 **Cloudflare Dashboard → Workers & Pages → `dcisland` → Observability / Logs**。
2. 直接依 JSON 欄位篩選，例如：
   - 查籌碼流動：`cat = "econ"` 且 `ev = "chips"`
   - 查吃角子老虎機與暗池觸發：`cat = "slots"`（`ev` 為 `spin`／`pool_trigger`／`pool_end`）
   - 查小瑪莉開獎與比倍：`cat = "mary"`
   - 查特定玩家或特定房間：`uid = "<Discord使用者ID>"` 或 `room = "<guild:channel>"`
   - 查錯誤與前端信標：`cat = "err"` 或 `cat = "beacon"`

### 2. 即時串流（`wrangler tail`）

```bash
cd worker
npx wrangler tail --format json
# 或搭配 jq 只看特定分類，例如只看經濟與拉霸：
npx wrangler tail --format json | jq -r '.logs[]?.message[]? | fromjson? | select(.cat == "econ" or .cat == "slots")'
```

### 3. 本機開發伺服器（`tools/dev_server.py`）

啟動 `python tools/dev_server.py` 後，所有結構化事件會以單行 JSON 直接印到 `stderr`，欄位與正式站一致：

```bash
python tools/dev_server.py 2>&1 | tee dev.log
```

### 4. 管理員專用查詢 API（`GET /api/admin/logs`）

每個房間（正式站每個 `Island` DO、本機每個 `Room`）都在記憶體保留最新 **200 筆**結構化日誌，並可同時查詢該房間的吃角子老虎機暗池狀態（`slpool`；一般玩家的 `slView` 不會露出這些欄位）。

- **端點**：`GET /api/admin/logs`
- **查詢參數**：
  - `room`（選填，預設 `local`）：房間鍵（例如 `guildId:channelId` 或本機測試用的 `local`）
  - `category`（選填，別名 `cat`）：過濾單一分類（`conn`、`econ`、`slots`、`mary`、`game`、`island`、`beacon`、`err`）
  - `limit`（選填，預設 `200`，範圍 `1`～`200`）：回傳最新幾筆
- **身分驗證（僅限管理員）**：
  - Header 帶 `Authorization: Bearer <session>` 或 `X-Session: <session>`（`<session>` 為 `/api/token` 簽發的 HMAC 憑證）。
  - 正式站驗證 `SESSION_SECRET` 與 `ADMIN_IDS`；本機驗證 `dev_config.json` 的 `session_secret`／`admin_ids`（或環境變數 `SESSION_SECRET`／`ADMIN_IDS`）。
  - **未帶憑證、憑證失效、非 `ADMIN_IDS` 成員，或未設定管理員名單時，一律回傳 `403 {"error":"forbidden"}`**。
- **呼叫範例**：

```bash
# 正式站：查指定房間最新 50 筆拉霸日誌與暗池狀態
curl -sS \
  -H "Authorization: Bearer <你的session憑證>" \
  "https://dcisland.less78518.workers.dev/api/admin/logs?room=<guild:channel>&category=slots&limit=50"

# 本機 dev_server.py：查預設房間 local 最新 20 筆
curl -sS \
  -H "X-Session: <本機session憑證>" \
  "http://localhost:8787/api/admin/logs?room=local&limit=20"
```

- **回傳格式（`200 OK`）**：

```json
{
  "room": "local",
  "total": 42,
  "count": 20,
  "limit": 20,
  "category": null,
  "slpool": { "pool": 12000, "nextTrigger": 500000, "releaseLeft": 0 },
  "logs": [
    { "ts": "2026-11-30T02:00:00.000Z", "cat": "slots", "ev": "spin", "room": "local", "uid": "123", "name": "玩家", "bet": 80, "win": 30 }
  ]
}
```

## 疑難排解

| 症狀 | 檢查 |
|---|---|
| 活動白屏 | `npx wrangler tail` 看有沒有請求進來；Portal 的根對應目標是否正確 |
| 授權失敗 / token 400 | secret 是否設好：`npx wrangler secret list`；查 `cat:"err"`、`ev:"oauth_error"` |
| 看不到其他人 | 是否都在同一語音頻道（房間鍵＝guild:channel）；查 `cat:"conn"` 連線與 `terrain` 切換日誌 |
| 前端錯誤 | 前端會把錯誤 POST 到 `/api/log`，查 `cat:"beacon"`（`ev:"client"`） |
| `/api/admin/logs` 回 403 | 確認已設定 `SESSION_SECRET` 與 `ADMIN_IDS`，且 Header 帶入有效的 `Authorization: Bearer <session>` |

## 資料

- 玩家目前在哪個地形是連線本身的屬性（不存檔），每位玩家各自切換，只有同地形的人看得到彼此
- 可破壞物件（樹/石頭/蘑菇）受損與已破壞的狀態也存在 Durable Object 儲存（每個地形一份），壞掉 60 秒後重生，該格有家具則不重生
- 家具擺設存在 Durable Object 儲存（免費層 SQLite 後端，每個地形各一份），同地形的人共用，不會因重啟而重置；個人島之後再考慮進 D1（免費層）
- 跨島的玩家資料（魚類圖鑑、腳色 XP、合成解鎖、擊倒島主紀錄、暱稱，依 Discord 帳號）存在全域 Durable Object `Registry`（全站一個實例；`wrangler.toml` 的 `REGISTRY` 綁定，migration `v2` 建立）。需要 `SESSION_SECRET` 才能辨識帳號，沒設時這些資料只存在各人瀏覽器
