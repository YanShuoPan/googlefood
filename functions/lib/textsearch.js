// 餐廳用 Google Places API (New) 的文字搜尋，比附近搜尋漏得少：
// - 附近搜尋一次最多 20 家、不能翻頁，而且只限 restaurant 類別，小吃、麵店、外帶店常常不在裡面。
// - 文字搜尋可以在 Google 端先篩星等、可以翻頁（最多 60 家），也不限類別。
// 再把範圍切成幾塊分別搜，合併後用 place ID 去掉重複。
// 依 Google 條款：除了 place ID 以外，不在伺服器快取或儲存地點內容。

import { normalizePlace, passes, FIELD_MASK } from "./places.js";

const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";

// 多拿 types（用來去掉超市、便利商店）和 nextPageToken（翻頁）。
export const TEXT_FIELD_MASK = `${FIELD_MASK},places.types,nextPageToken`;

export const TEXT_MODES = {
  food: { query: "美食" },
  dinner: { query: "美食" },
  breakfast: { query: "早餐" },
};

// 每次按搜尋最多打幾次 Google：小範圍 1 塊 × 3 頁，大範圍 4 塊 × 2 頁。
export const SMALL_RADIUS = 1200;
export const MAX_CALLS = 8;

export function plan(radius) {
  return radius <= SMALL_RADIUS ? { split: 1, pages: 3 } : { split: 2, pages: 2 };
}

// Google 的 minRating 只接受 0.5 的倍數，而且會「無條件進位」（3.8 會變成 4.0，把 3.8、3.9 的店擋掉）。
// 所以往下取到 0.5，剩下的在我們這邊再篩。
export function googleMinRating(minRating) {
  return Math.max(0, Math.floor(Number(minRating || 0) * 2) / 2);
}

const M_PER_DEG_LAT = 111320;

// 圓的外接正方形切成 split × split 塊長方形（Google 文字搜尋的 locationRestriction 只能用長方形）。
export function cells({ lat, lng, radius }, split) {
  const dLat = radius / M_PER_DEG_LAT;
  const dLng = radius / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  const south = lat - dLat;
  const west = lng - dLng;
  const stepLat = (2 * dLat) / split;
  const stepLng = (2 * dLng) / split;
  const out = [];
  for (let i = 0; i < split; i++) {
    for (let j = 0; j < split; j++) {
      out.push({
        low: { latitude: south + i * stepLat, longitude: west + j * stepLng },
        high: { latitude: south + (i + 1) * stepLat, longitude: west + (j + 1) * stepLng },
      });
    }
  }
  return out;
}

export function buildTextRequest({ mode, rectangle, minRating, pageToken }) {
  const m = TEXT_MODES[mode];
  if (!m) throw new Error(`unknown mode: ${mode}`);
  const body = {
    textQuery: m.query,
    pageSize: 20,
    languageCode: "zh-TW",
    regionCode: "TW",
    minRating: googleMinRating(minRating),
    locationRestriction: { rectangle },
  };
  if (pageToken) body.pageToken = pageToken;
  return body;
}

// 去掉明顯不是吃東西的地方。
const FOOD_TYPES = new Set([
  "food", "restaurant", "cafe", "coffee_shop", "bakery", "meal_takeaway", "meal_delivery", "food_court",
  "dessert_shop", "ice_cream_shop", "sandwich_shop", "tea_house", "juice_shop", "bagel_shop", "donut_shop",
  "confectionery", "deli", "diner", "bar", "pub", "cafeteria", "acai_shop", "snack_bar",
]);
const NOT_FOOD_PRIMARY = new Set([
  "supermarket", "grocery_store", "convenience_store", "liquor_store", "food_store", "department_store",
  "shopping_mall", "store", "hotel", "lodging", "gas_station", "wholesaler", "warehouse_store",
]);

export function isFood(p) {
  if (NOT_FOOD_PRIMARY.has(p.primaryType)) return false;
  const types = p.types || [];
  return types.some((t) => FOOD_TYPES.has(t) || t.endsWith("_restaurant"));
}

async function callOnce({ body, apiKey, fetchImpl }) {
  const res = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": TEXT_FIELD_MASK,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new Error(`Places API ${res.status}: ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// 一塊長方形：第 1 頁失敗就算失敗；後面的頁失敗就用已經拿到的。
async function searchCell({ mode, rectangle, minRating, pages, apiKey, fetchImpl, counter }) {
  const found = [];
  let pageToken;
  for (let page = 0; page < pages; page++) {
    let data;
    try {
      counter.calls++;
      data = await callOnce({ body: buildTextRequest({ mode, rectangle, minRating, pageToken }), apiKey, fetchImpl });
    } catch (e) {
      if (page === 0) throw e;
      break;
    }
    found.push(...(data.places || []));
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return found;
}

export async function searchText({ lat, lng, radius, mode, minRating, minReviews, apiKey, fetchImpl = fetch }) {
  const origin = { lat, lng };
  const { split, pages } = plan(radius);
  const counter = { calls: 0 };
  const settled = await Promise.allSettled(
    cells({ ...origin, radius }, split).map((rectangle) => searchCell({ mode, rectangle, minRating, pages, apiKey, fetchImpl, counter })),
  );
  const ok = settled.filter((s) => s.status === "fulfilled");
  if (!ok.length) throw settled[0].reason;

  const byId = new Map();
  for (const s of ok) {
    for (const raw of s.value) {
      if (!raw?.id || byId.has(raw.id) || !isFood(raw)) continue;
      const p = normalizePlace(raw, origin);
      // 長方形的四個角會超出圓，超出搜尋範圍的就不要
      if (p.distance != null && p.distance > radius) continue;
      byId.set(raw.id, p);
    }
  }
  const all = [...byId.values()];
  const criteria = { radius, minRating, minReviews };
  return {
    places: all.filter((p) => passes(p, criteria)),
    others: all.filter((p) => !passes(p, criteria)),
    googleMinRating: googleMinRating(minRating),
    calls: counter.calls,
    partial: ok.length < settled.length,
  };
}
