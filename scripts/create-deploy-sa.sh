#!/usr/bin/env bash
# 在 Google Cloud Shell 執行一次：建立給 GitHub Actions 用的服務帳戶，給它部署需要的權限，
# 並產生 JSON 金鑰檔 github-deploy-key.json。
# 用法：bash create-deploy-sa.sh 你的專案ID
# 金鑰檔請自己下載後貼到 GitHub secret，不要傳給任何人，貼完就把檔案刪掉。
set -euo pipefail

P="${1:?用法：bash create-deploy-sa.sh 你的專案ID}"
SA_NAME="github-deploy"
SA="${SA_NAME}@${P}.iam.gserviceaccount.com"

ROLES=(
  roles/firebasehosting.admin          # 部署網頁、PR 預覽網址
  roles/cloudfunctions.admin           # 部署後端函式
  roles/run.admin                      # 第二代函式跑在 Cloud Run，要設定公開呼叫
  roles/iam.serviceAccountUser         # 讓函式用預設的執行身分
  roles/artifactregistry.admin         # 函式映像檔與自動清理設定
  roles/secretmanager.admin            # 建立金鑰 secret，並讓函式讀得到
  roles/serviceusage.serviceUsageAdmin # 開啟需要的 API
  roles/serviceusage.apiKeysAdmin      # 建立、限制 API 金鑰
)

gcloud config set project "$P" >/dev/null
gcloud services enable iam.googleapis.com cloudresourcemanager.googleapis.com serviceusage.googleapis.com

if ! gcloud iam service-accounts describe "$SA" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" --display-name="GitHub Actions deploy"
fi

for role in "${ROLES[@]}"; do
  gcloud projects add-iam-policy-binding "$P" --member="serviceAccount:${SA}" --role="$role" \
    --condition=None --quiet >/dev/null
  echo "已給 $role"
done

gcloud iam service-accounts keys create github-deploy-key.json --iam-account="$SA"
echo
echo "完成。接下來："
echo "1. 在 Cloud Shell 右上角「⋮ → 下載」，下載 github-deploy-key.json"
echo "2. 貼到 GitHub repo → Settings → Secrets and variables → Actions → Secrets → FIREBASE_SERVICE_ACCOUNT"
echo "3. 在 Cloud Shell 執行 rm github-deploy-key.json，電腦上下載的檔案也刪掉"
