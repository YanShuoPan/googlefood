// Google Geocoding API：地址→座標、座標→地區名稱。
// 座標結果只放在記憶體裡（Google 允許座標最多暫存 30 天），函式重啟就清掉。

const ENDPOINT = "https://maps.googleapis.com/maps/api/geocode/json";
const cache = new Map(); // address -> {lat,lng} | null
const MAX_CACHE = 2000;

async function call(params, apiKey, fetchImpl) {
  const url = new URL(ENDPOINT);
  for (const [k, v] of Object.entries({ ...params, key: apiKey, language: "zh-TW", region: "tw" })) {
    url.searchParams.set(k, v);
  }
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`Geocoding ${res.status}`);
  const data = await res.json();
  if (data.status === "ZERO_RESULTS") return [];
  if (data.status !== "OK") throw new Error(`Geocoding ${data.status}: ${data.error_message || ""}`);
  return data.results || [];
}

export async function geocode(address, apiKey, fetchImpl = fetch) {
  const key = String(address || "").trim();
  if (!key) return null;
  if (cache.has(key)) return cache.get(key);
  const results = await call({ address: key }, apiKey, fetchImpl);
  const r = results[0];
  const value = r
    ? { lat: r.geometry.location.lat, lng: r.geometry.location.lng, label: r.formatted_address }
    : null;
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
}

// 從 address_components 挑出「縣市」和「里/區」當標題，例如「桃園市 錦中里」。
export function areaFromComponents(components = []) {
  const find = (types) => components.find((c) => types.some((t) => c.types.includes(t)))?.long_name || "";
  const city = find(["administrative_area_level_1", "administrative_area_level_2"]);
  const small =
    find(["administrative_area_level_4"]) ||
    find(["administrative_area_level_3"]) ||
    find(["sublocality_level_1", "sublocality", "neighborhood"]);
  return { city, label: [city, small].filter(Boolean).join(" ") };
}

export async function reverseGeocode({ lat, lng }, apiKey, fetchImpl = fetch) {
  const results = await call({ latlng: `${lat},${lng}` }, apiKey, fetchImpl);
  if (!results.length) return { city: "", label: "" };
  return areaFromComponents(results[0].address_components);
}

export function _clearCache() {
  cache.clear();
}
