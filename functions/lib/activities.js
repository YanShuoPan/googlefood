// 文化部「親子活動」開放資料（data.gov.tw 資料集 6014，每日更新，免費）。
// 有些場次沒有座標，就用場地地址轉座標（Geocoding）後再算距離。

import { distanceMeters, normalizeTw, parseLatLng } from "./geo.js";

export const SOURCE_URL =
  "https://cloud.culture.tw/frontsite/trans/SearchShowAction.do?method=doFindTypeJ&category=4";

const TTL_MS = 6 * 60 * 60 * 1000; // 開放資料一天更新一次，記憶體快取 6 小時
let cached = { at: 0, data: null };

export async function loadActivities(fetchImpl = fetch, now = Date.now()) {
  if (cached.data && now - cached.at < TTL_MS) return cached.data;
  const res = await fetchImpl(SOURCE_URL, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`文化部資料 ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("文化部資料格式不對");
  cached = { at: now, data };
  return data;
}

export function _setCache(data, at = Date.now()) {
  cached = { at, data };
}

// "2026/12/14 10:00:00" 或 "2026-12-14" → "2026-12-14"
export function toDay(s) {
  const m = String(s || "").match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (!m) return "";
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

export function toTime(s) {
  const m = String(s || "").match(/\s(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
}

function overlaps(start, end, from, to) {
  const s = start || end;
  const e = end || start;
  if (!s) return false;
  return s <= to && e >= from;
}

// 把一筆活動整理成前端要用的樣子，挑出落在日期範圍內的場次。
export function normalizeActivity(a, { from, to }) {
  const start = toDay(a.startDate);
  const end = toDay(a.endDate);
  if (!overlaps(start, end, from, to)) return null;
  const shows = Array.isArray(a.showInfo) ? a.showInfo : [];
  const inWindow = shows.filter((s) => {
    const d = toDay(s.time);
    return d ? d >= from && d <= to : false;
  });
  // 長期展覽常常只有一筆場次、日期是開幕日，這時仍然算在範圍內。
  const show = inWindow[0] || shows[0] || {};
  const coords = parseLatLng(show.latitude, show.longitude);
  return {
    id: a.UID || a.uid || `${a.title}-${start}`,
    title: String(a.title || a.titile || "").trim(),
    start,
    end,
    date: toDay(show.time) || start,
    time: toTime(show.time),
    venue: String(show.locationName || "").trim(),
    address: String(show.location || "").trim(),
    price: String(show.price || "").trim(),
    free: /免費/.test(`${show.price || ""}${a.discountInfo || ""}`) || show.onSales === "N",
    url: String(a.sourceWebPromote || a.webSales || "").trim(),
    image: String(a.imageUrl || a.imageURL || "").trim(),
    lat: coords?.lat ?? null,
    lng: coords?.lng ?? null,
    sessions: inWindow.length,
  };
}

/**
 * 找出指定日期範圍內、離 origin 在 radius 公尺內的親子活動。
 * geocodeFn(address) -> {lat,lng}|null，用來補沒有座標的場地；最多補 maxGeocode 筆。
 */
export async function findActivities({ raw, origin, radius, from, to, city, geocodeFn, maxGeocode = 40 }) {
  const list = raw.map((a) => normalizeActivity(a, { from, to })).filter((a) => a && a.title);

  const cityKey = normalizeTw(city).slice(0, 3); // 「桃園市」「新北市」「新竹縣」
  let budget = maxGeocode;
  for (const a of list) {
    if (a.lat != null || !geocodeFn || budget <= 0) continue;
    const text = normalizeTw(`${a.address}${a.venue}`);
    if (cityKey && !text.includes(cityKey)) continue; // 不同縣市的先跳過，省下轉座標的次數
    const q = a.address || a.venue;
    if (!q) continue;
    budget -= 1;
    try {
      const g = await geocodeFn(q);
      if (g) {
        a.lat = g.lat;
        a.lng = g.lng;
      }
    } catch {
      // 單筆失敗就略過
    }
  }

  return list
    .filter((a) => a.lat != null)
    .map((a) => ({ ...a, distance: distanceMeters(origin, a) }))
    .filter((a) => a.distance <= radius)
    .sort((x, y) => x.date.localeCompare(y.date) || x.distance - y.distance);
}
