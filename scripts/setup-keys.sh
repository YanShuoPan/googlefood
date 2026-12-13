#!/usr/bin/env bash
# 建立（或更新）兩把 Google API 金鑰，並存進 Secret Manager。
# 可以重複執行：已經有的金鑰只會更新限制，值沒變就不會新增 secret 版本。
# 金鑰的值一律不印到 log。
set -euo pipefail

: "${PROJECT_ID:?需要 PROJECT_ID}"
P="$(printf '%s' "$PROJECT_ID" | tr -d '[:space:]')"
EXTRA_REFERRERS="$(printf '%s' "${EXTRA_REFERRERS:-}" | tr -d '[:space:]')"
SERVER_KEY_NAME="googlefood-server"
BROWSER_KEY_NAME="googlefood-browser"
REFERRERS="https://${P}.web.app/*,https://${P}.firebaseapp.com/*"
if [ -n "${EXTRA_REFERRERS:-}" ]; then
  REFERRERS="${REFERRERS},${EXTRA_REFERRERS}"
fi

mask() {
  # GitHub Actions：之後 log 裡出現這個值會被遮掉
  if [ -n "${GITHUB_ACTIONS:-}" ] && [ -n "$1" ]; then echo "::add-mask::$1"; fi
}

find_key() {
  gcloud services api-keys list --project "$P" \
    --filter="displayName=$1" --format="value(name)" | head -n1
}

# ensure_key 顯示名稱 [限制參數...]  → 印出金鑰的資源名稱
ensure_key() {
  local display="$1"; shift
  local name
  name="$(find_key "$display")"
  if [ -z "$name" ]; then
    echo "建立金鑰 $display" >&2
    gcloud services api-keys create --project "$P" --display-name="$display" "$@" --quiet >/dev/null
    name="$(find_key "$display")"
  else
    echo "更新金鑰限制 $display" >&2
    gcloud services api-keys update "$name" --project "$P" "$@" --quiet >/dev/null
  fi
  if [ -z "$name" ]; then echo "找不到剛建立的金鑰 $display" >&2; exit 1; fi
  echo "$name"
}

key_string() {
  gcloud services api-keys get-key-string "$1" --project "$P" --format="value(keyString)"
}

# put_secret 名稱 值：值不同才新增版本
put_secret() {
  local name="$1" value="$2" current
  if ! gcloud secrets describe "$name" --project "$P" >/dev/null 2>&1; then
    echo "建立 secret $name" >&2
    gcloud secrets create "$name" --project "$P" --replication-policy=automatic \
      --labels=firebase-managed=true --quiet >/dev/null
  fi
  current="$(gcloud secrets versions access latest --secret "$name" --project "$P" 2>/dev/null || true)"
  mask "$current"
  if [ "$current" != "$value" ]; then
    echo "更新 secret $name" >&2
    printf '%s' "$value" | gcloud secrets versions add "$name" --project "$P" --data-file=- --quiet >/dev/null
  else
    echo "secret $name 沒有變" >&2
  fi
}

# 伺服器用：只能呼叫 Places API (New) 和 Geocoding API
server="$(ensure_key "$SERVER_KEY_NAME" \
  --api-target=service=places.googleapis.com \
  --api-target=service=geocoding-backend.googleapis.com)"

# 瀏覽器用：只能呼叫 Maps JavaScript API，而且只能從你的網域
browser="$(ensure_key "$BROWSER_KEY_NAME" \
  --api-target=service=maps-backend.googleapis.com \
  --allowed-referrers="$REFERRERS")"

# 先取值、先遮罩，再存（遮罩要在主 shell 印出，不能放在 $(...) 裡）
server_value="$(key_string "$server")"
mask "$server_value"
browser_value="$(key_string "$browser")"
mask "$browser_value"
if [ -z "$server_value" ] || [ -z "$browser_value" ]; then echo "取不到金鑰的值" >&2; exit 1; fi

put_secret PLACES_API_KEY "$server_value"
put_secret MAPS_BROWSER_KEY "$browser_value"

echo "金鑰和 secret 都設好了（允許的網址：$REFERRERS）" >&2
