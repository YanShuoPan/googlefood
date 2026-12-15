# 周圍美食地圖

手機用的網頁 app，五個分頁：

| 分頁 | 做什麼 | 資料來源 |
| --- | --- | --- |
| 周圍美食 | 附近評價高的餐廳（預設 2 公里、Google 4.0★、評論 100 則以上） | Google Places API (New) |
| 早餐吃什麼 | 附近早餐店，按一下隨便選一家 | Google Places API (New) |
| 今晚吃什麼 | 附近餐廳，優先從營業中的選，避開最近抽過的 | Google Places API (New) |
| 本週活動 | 這個週末／未來 7 天附近的親子活動，可隨機推薦 | 文化部「親子活動」開放資料 |
| 親子景點 | 公園、博物館、水族館等，下雨天先推室內，可隨機推薦 | Google Places API (New) + Open-Meteo 天氣 |

上面的條件（距離、星等、評論數）是小下拉選單，選項只有幾個，選過會記在手機上。調星等、評論數或把距離縮小，都是直接篩手上的結果，不會多花查詢次數；距離放大才會自動重新找一次。
只有按「定位」「搜尋」「重新搜尋」或第一次切到某個分頁時才會查詢。

網址加上 `?demo=1` 會用假資料跑，不需要任何金鑰，可以先看畫面。

## 架構

```
public/             網頁（純 HTML/CSS/JS，不用 build）
  js/app.js         畫面與操作
  js/map.js         Google 地圖
  js/pick.js        篩選、排序、隨便選的邏輯
  js/api.js         呼叫後端；?demo=1 改用 js/demo.js 假資料
functions/          Firebase Cloud Functions（Node 22，asia-east1）
  index.js          /api/config /api/nearby /api/geocode /api/activities /api/weather
  lib/places.js     Places API (New) 附近搜尋（親子景點用），只取需要的欄位
  lib/textsearch.js Places API (New) 文字搜尋（餐廳、早餐用），切塊＋翻頁，漏得比較少
  lib/geocode.js    地址↔座標
  lib/activities.js 文化部親子活動
  lib/weather.js    天氣（Open-Meteo，免金鑰）
  test/             單元測試：cd functions && npm test
scripts/
  create-deploy-sa.sh 建部署用的服務帳戶（在 Cloud Shell 跑一次）
  setup-keys.sh       建金鑰、存 secret（一鍵設定會呼叫）
```

- Google 金鑰放在 Secret Manager，由後端函式使用，不會出現在網頁或 repo 裡（這個 repo 是公開的，請不要把金鑰寫進任何檔案）。
- 依 Google 的規定：地點資料不存檔、不預先抓；只在手機上記住抽過的店的 place ID。Google 的地點只畫在 Google 地圖上，清單旁標示 Google Maps。
- 查詢只取這些欄位：名稱、座標、類別、地址、Google 地圖連結、評分、評論數、是否營業中、價位。沒有取評論內文和照片（比較貴）。

## 第一次設定

大部分都由 GitHub Actions 自動做。你只要做下面兩步，然後按一次「一鍵設定」。

### 你要做的 1：建 Firebase 專案（要綁卡）

1. 到 [Firebase 主控台](https://console.firebase.google.com/) 新增專案（例如 `googlefood`），記下**專案 ID**。
2. 左下角升級成 **Blaze（用量計費）**，Cloud Functions 需要。
3. 到 [Google Cloud 帳單 → 預算與快訊](https://console.cloud.google.com/billing/budgets) 設預算警示，例如每月 5 美元。

### 你要做的 2：給 GitHub 部署權限

1. 打開 [Google Cloud Shell](https://shell.cloud.google.com/)，執行：

   ```bash
   curl -fsSLO https://raw.githubusercontent.com/YanShuoPan/googlefood/main/scripts/create-deploy-sa.sh
   bash create-deploy-sa.sh 你的專案ID
   ```

   它會建一個服務帳戶 `github-deploy`，給它下面這些權限，並產生 `github-deploy-key.json`：

   | 角色 | 用途 |
   | --- | --- |
   | Firebase Hosting 管理員 `roles/firebasehosting.admin` | 部署網頁、PR 預覽網址 |
   | Cloud Functions 管理員 `roles/cloudfunctions.admin` | 部署後端函式 |
   | Cloud Run 管理員 `roles/run.admin` | 第二代函式跑在 Cloud Run，要設定公開呼叫 |
   | 服務帳戶使用者 `roles/iam.serviceAccountUser` | 讓函式用預設的執行身分 |
   | Artifact Registry 管理員 `roles/artifactregistry.admin` | 函式映像檔與自動清理設定 |
   | Secret Manager 管理員 `roles/secretmanager.admin` | 建立金鑰 secret，並讓函式讀得到 |
   | 服務使用情形管理員 `roles/serviceusage.serviceUsageAdmin` | 開啟需要的 API |
   | API 金鑰管理員 `roles/serviceusage.apiKeysAdmin` | 建立、限制 API 金鑰 |

   不想用指令的話，也可以在「IAM → 服務帳戶」手動建，給上面這些角色，再到「金鑰 → 新增金鑰 → JSON」。

2. Cloud Shell 右上角「⋮ → 下載」把 `github-deploy-key.json` 下載下來。
3. GitHub repo → Settings → Secrets and variables → Actions：
   - **Secrets** 新增 `FIREBASE_SERVICE_ACCOUNT`，內容貼整個 JSON 檔。
   - **Variables** 新增 `FIREBASE_PROJECT_ID`，值是專案 ID。
4. 把 Cloud Shell 和電腦上的 `github-deploy-key.json` 都刪掉。這個 JSON 不要傳給任何人。

### 按一次「一鍵設定」

GitHub repo → Actions → 左邊選「一鍵設定」→ Run workflow。它會：

1. 開啟 Places API (New)、Geocoding API、Maps JavaScript API，以及部署需要的 API。
2. 建兩把有限制的金鑰（已經有就只更新限制）：
   - `googlefood-server`：只能呼叫 Places API (New) 和 Geocoding API，存成 secret `PLACES_API_KEY`。
   - `googlefood-browser`：只能呼叫 Maps JavaScript API，只能從 `https://專案ID.web.app` 和 `https://專案ID.firebaseapp.com` 使用，存成 secret `MAPS_BROWSER_KEY`。
3. 部署網頁和後端，完成後在執行摘要顯示網址。

金鑰的值不會印在 log 裡。可以重複執行，不會重複建立。第一次部署新專案的函式偶爾會因為權限還沒生效而失敗，等幾分鐘再按一次就好。

### 之後

- **合併到 main**：自動部署網頁和後端。
- **開 PR**：自動部署到預覽網址並留言在 PR 上。預覽網址不在地圖金鑰的允許清單，所以預覽上地圖不會顯示，清單照常能用。後端用的是正式網址那一份。
- 要加自己的網域，可以在 repo Variables 新增 `MAPS_EXTRA_REFERRERS`（例如 `https://food.example.com/*`），再按一次「一鍵設定」。

### 選用：每日上限

「API 和服務 → 已啟用的 API → Places API (New) → 配額與系統限制」，把每天的 SearchNearby 請求數調低，例如每天 200 次，可以防止被亂打。
後端另外有每個 IP 10 分鐘 60 次的限制，函式最多 2 個實例。

### 選用：正式地圖樣式

在 Google Cloud「Google 地圖平台 → 地圖管理」建一個 JavaScript 向量地圖的 Map ID，
在 `functions/.env` 寫 `MAPS_MAP_ID=你的MapID` 再部署。沒設的話用 Google 的 `DEMO_MAP_ID`，開發測試可以用。

### 不用 GitHub 也可以手動部署

```bash
npm install -g firebase-tools
firebase login
firebase use --add
firebase functions:secrets:set PLACES_API_KEY
firebase functions:secrets:set MAPS_BROWSER_KEY
cd functions && npm ci && cd ..
firebase deploy
```

## 本機測試

```bash
cd functions && npm test                 # 單元測試
firebase emulators:start                 # 本機跑網頁＋函式，金鑰放 functions/.secret.local
```

`functions/.secret.local` 的格式（已加入 .gitignore，不會上傳）：

```
PLACES_API_KEY=...
MAPS_BROWSER_KEY=...
```

## 費用估算（自己用）

以 Google 地圖平台每月免費額度來看（價格以 Google 官方價目表為準）：

- 餐廳、早餐用文字搜尋（Text Search Enterprise）：每月前 1,000 次免費，之後每 1,000 次約 35 美元。周圍美食搜「美食」，今晚吃什麼搜「晚餐」，早餐搜「早餐、早午餐、豆漿、蛋餅」四個字再合併。為了不漏店，一次搜尋會切塊、翻頁，但每按一次最多 8 次：
  - 周圍美食、今晚吃什麼：1 公里內 1 塊 × 最多 3 頁 = 最多 3 次；1.5 公里以上 4 塊 × 最多 2 頁 = 最多 8 次
  - 早餐：4 個字 × 最多 2 頁 = 最多 8 次（不分距離）
  - 所以免費額度大約夠按 125 次（每次 8 次）到 330 次（1 公里的美食、晚餐）。調星等、評論數、縮小距離不會再查。
- 今晚吃什麼會看每家店的每週營業時間，抽的時候只從今晚 18:30 有開的店選（下午先抽也準）。營業時間跟評分是同一個計費等級，不會變貴。
- 親子景點用附近搜尋（Nearby Search Enterprise）：每按一次 1 次，另外有自己的每月 1,000 次免費。
- 地址轉座標：每月 10,000 次免費。親子活動沒有座標的場地會用到，每次最多 40 筆，同一個地址會記在記憶體裡不重複查。
- 地圖載入：每月 10,000 次免費。
- 文化部開放資料、Open-Meteo 天氣：免費。
