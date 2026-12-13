# 周圍美食地圖

手機用的網頁 app，五個分頁：

| 分頁 | 做什麼 | 資料來源 |
| --- | --- | --- |
| 周圍美食 | 附近評價高的餐廳（預設 2 公里、Google 4.0★、評論 100 則以上） | Google Places API (New) |
| 早餐吃什麼 | 附近早餐店，按一下隨便選一家 | Google Places API (New) |
| 今晚吃什麼 | 附近餐廳，優先從營業中的選，避開最近抽過的 | Google Places API (New) |
| 本週活動 | 這個週末／未來 7 天附近的親子活動，可隨機推薦 | 文化部「親子活動」開放資料 |
| 親子景點 | 公園、博物館、水族館等，下雨天先推室內，可隨機推薦 | Google Places API (New) + Open-Meteo 天氣 |

上面的條件（距離、星等、評論數）點一下就會換，篩選在手機上做，不會多花查詢次數。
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
  lib/places.js     Places API (New) 附近搜尋，只取需要的欄位
  lib/geocode.js    地址↔座標
  lib/activities.js 文化部親子活動
  lib/weather.js    天氣（Open-Meteo，免金鑰）
  test/             單元測試：cd functions && npm test
```

- Google 金鑰放在 Secret Manager，由後端函式使用，不會出現在網頁或 repo 裡（這個 repo 是公開的，請不要把金鑰寫進任何檔案）。
- 依 Google 的規定：地點資料不存檔、不預先抓；只在手機上記住抽過的店的 place ID。Google 的地點只畫在 Google 地圖上，清單旁標示 Google Maps。
- 查詢只取這些欄位：名稱、座標、類別、地址、Google 地圖連結、評分、評論數、是否營業中、價位。沒有取評論內文和照片（比較貴）。

## 第一次設定（大約 15 分鐘）

### 1. 建 Firebase 專案

1. 到 [Firebase 主控台](https://console.firebase.google.com/) 新增專案（例如 `googlefood`），記下**專案 ID**。
2. 左下角升級成 **Blaze（用量計費）**，Cloud Functions 需要。
3. 到 [Google Cloud 帳單 → 預算與快訊](https://console.cloud.google.com/billing/budgets) 設預算警示，例如每月 5 美元。

### 2. 開 API

在 Google Cloud 主控台選同一個專案，到「API 和服務 → 程式庫」啟用：

- **Places API (New)**
- **Geocoding API**
- **Maps JavaScript API**

### 3. 建兩把金鑰（API 和服務 → 憑證 → 建立憑證 → API 金鑰）

| 金鑰 | API 限制 | 應用程式限制 |
| --- | --- | --- |
| 伺服器用（給 `PLACES_API_KEY`） | 只勾 Places API (New)、Geocoding API | 無（Cloud Functions 沒有固定 IP） |
| 瀏覽器用（給 `MAPS_BROWSER_KEY`） | 只勾 Maps JavaScript API | 網站：`https://專案ID.web.app/*`、`https://專案ID.firebaseapp.com/*`、`https://專案ID--*.web.app/*`（PR 預覽網址） |

### 4. 設每日上限（防止被亂打）

「API 和服務 → 已啟用的 API → Places API (New) → 配額與系統限制」，把每天的 SearchNearby 請求數調低，例如每天 200 次。Geocoding API 也可以設每天 500 次。
後端另外有每個 IP 10 分鐘 60 次的限制，函式最多 2 個實例。

### 5. 部署

```bash
npm install -g firebase-tools
firebase login
firebase use --add            # 選剛剛的專案
firebase functions:secrets:set PLACES_API_KEY     # 貼伺服器用金鑰
firebase functions:secrets:set MAPS_BROWSER_KEY   # 貼瀏覽器用金鑰
cd functions && npm ci && npm test && cd ..
firebase deploy
```

部署完打開 `https://專案ID.web.app` 就能用。定位需要 https，Firebase Hosting 本來就是。

（選用）正式地圖樣式：在 Google Cloud「Google 地圖平台 → 地圖管理」建一個 JavaScript 向量地圖的 Map ID，
在 `functions/.env` 寫 `MAPS_MAP_ID=你的MapID` 再部署函式。沒設的話用 Google 的 `DEMO_MAP_ID`，開發測試可以用。

### 6. PR 預覽網址（選用）

開 PR 時 GitHub Actions 會把網頁部署到預覽網址並留言在 PR 上（後端用的是已部署的正式函式）。要啟用：

1. Google Cloud「IAM → 服務帳戶」建一個 `github-deploy`，角色給：Firebase Hosting 管理員、Cloud Run 檢視者、Cloud Functions 檢視者、API 金鑰檢視者。
2. 在這個服務帳戶「金鑰 → 新增金鑰 → JSON」，下載。
3. GitHub repo → Settings → Secrets and variables → Actions：
   - Secrets 新增 `FIREBASE_SERVICE_ACCOUNT`，內容貼整個 JSON。
   - Variables 新增 `FIREBASE_PROJECT_ID`，值是專案 ID。

還沒設定時，預覽和部署的工作會自動跳過。設好之後，合併到 `main` 也會自動部署網頁到正式網址。
**後端函式不會自動部署**，改了 `functions/` 要自己跑 `firebase deploy --only functions`。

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

- 附近搜尋：因為有取評分、評論數、營業時間，算 Enterprise 等級，每月前 1,000 次免費，之後每 1,000 次約 35 美元。一天查 30 次以內不用錢。
- 地址轉座標：每月 10,000 次免費。親子活動沒有座標的場地會用到，每次最多 40 筆，同一個地址會記在記憶體裡不重複查。
- 地圖載入：每月 10,000 次免費。
- 文化部開放資料、Open-Meteo 天氣：免費。
