// 餐廳用 Google Places API (New) 的文字搜尋，比附近搜尋漏得少：
// - 附近搜尋一次最多 20 家、不能翻頁，而且只限 restaurant 類別，小吃、麵店、外帶店常常不在裡面。
// - 文字搜尋可以在 Google 端先篩星等、可以翻頁（最多 60 家），也不限類別。
// 再把範圍切成幾塊分別搜，合併後用 place ID 去掉重複。
// 依 Google 條款：除了 place ID 以外，不在伺服器快取或儲存地點內容。

import { normalizePlace, passes, FIELD_MASK } from "./places.js";

const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";

// 多拿 types（用來去掉超市、便利商店）、每週營業時間（晚餐判斷今晚有沒有開）和 nextPageToken（翻頁）。
// regularOpeningHours 跟已經在用的 currentOpeningHours 同一個計費等級（Enterprise），不會變貴。
export const TEXT_FIELD_MASK = `${FIELD_MASK},places.types,places.regularOpeningHours.periods,nextPageToken`;

export const TEXT_MODES = {
  food: { queries: ["美食"] },
  dinner: { queries: ["晚餐"] },
  // 豆漿店、早午餐、蛋餅店不一定叫「早餐」，多搜幾個字再合併
  breakfast: { queries: ["早餐", "早午餐", "豆漿", "蛋餅"] },
};

// 每次按搜尋最多打 8 次 Google：
// - 一個搜尋字：小範圍 1 塊 × 3 頁，大範圍切 4 塊 × 2 頁
// - 多個搜尋字（早餐 4 個）：不切塊，每個字 2 頁
export const SMALL_RADIUS = 1200;
export const MAX_CALLS = 8;

export function plan(radius, queryCount = 1) {
  if (queryCount > 1) return { split: 1, pages: Math.max(1, Math.floor(MAX_CALLS / queryCount)) };
  return radius <= SMALL_RADIUS ? { split: 1, pages: 3 } : { split: 2, pages: 2 };
}

// 今晚 18:30 有沒有開（台北時間的今天）。沒有營業時間資料回傳 null。
const WEEK = 7 * 1440;
export function openAt(periods, day, minute) {
  if (!Array.isArray(periods) || !periods.length) return null;
  const t = day * 1440 + minute;
  for (const pr of periods) {
    if (!pr?.open) continue;
    if (!pr.close) return true; // 只有 open 沒有 close：24 小時營業
    const o = pr.open.day * 1440 + (pr.open.hour || 0) * 60 + (pr.open.minute || 0);
    let c = pr.close.day * 1440 + (pr.close.hour || 0) * 60 + (pr.close.minute || 0);
    if (c <= o) c += WEEK;
    if ((t >= o && t < c) || (t + WEEK >= o && t + WEEK < c)) return true;
  }
  return false;
}

export function taipeiWeekday(now = new Date()) {
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", weekday: "short" }).format(now);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
}

export const DINNER_MINUTE = 18 * 60 + 30;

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

export function buildTextRequest({ query, rectangle, minRating, pageToken }) {
  if (!query) throw new Error("missing query");
  const body = {
    textQuery: query,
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
async function searchCell({ query, rectangle, minRating, pages, apiKey, fetchImpl, counter }) {
  const found = [];
  let pageToken;
  for (let page = 0; page < pages; page++) {
    let data;
    try {
      counter.calls++;
      data = await callOnce({ body: buildTextRequest({ query, rectangle, minRating, pageToken }), apiKey, fetchImpl });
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

export async function searchText({ lat, lng, radius, mode, minRating, minReviews, apiKey, fetchImpl = fetch, now = new Date() }) {
  const m = TEXT_MODES[mode];
  if (!m) throw new Error(`unknown mode: ${mode}`);
  const origin = { lat, lng };
  const { split, pages } = plan(radius, m.queries.length);
  const counter = { calls: 0 };
  const jobs = [];
  for (const query of m.queries) {
    for (const rectangle of cells({ ...origin, radius }, split)) {
      jobs.push(searchCell({ query, rectangle, minRating, pages, apiKey, fetchImpl, counter }));
    }
  }
  const settled = await Promise.allSettled(jobs);
  const today = taipeiWeekday(now);
  const ok = settled.filter((s) => s.status === "fulfilled");
  if (!ok.length) throw settled[0].reason;

  const byId = new Map();
  for (const s of ok) {
    for (const raw of s.value) {
      if (!raw?.id || byId.has(raw.id) || !isFood(raw)) continue;
      const p = normalizePlace(raw, origin);
      p.openTonight = openAt(raw.regularOpeningHours?.periods, today, DINNER_MINUTE);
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
