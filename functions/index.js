// 周圍美食地圖的後端：一個 HTTP 函式，透過 Firebase Hosting 的 /api/** 轉過來。
// Google 金鑰放在 Secret Manager，不會出現在網頁或 repo 裡。

import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { logger } from "firebase-functions";

import { searchNearby, MODES } from "./lib/places.js";
import { searchText, TEXT_MODES } from "./lib/textsearch.js";
import { geocode, reverseGeocode } from "./lib/geocode.js";
import { loadActivities, findActivities } from "./lib/activities.js";
import { forecast } from "./lib/weather.js";
import { clamp, parseLatLng } from "./lib/geo.js";
import { allow } from "./lib/ratelimit.js";
import { weekRange } from "./lib/dates.js";

// 伺服器用：Places API (New) + Geocoding API，限制「API」不限制網址。
const PLACES_API_KEY = defineSecret("PLACES_API_KEY");
// 瀏覽器用：只開 Maps JavaScript API，限制只能從你的網域呼叫。
const MAPS_BROWSER_KEY = defineSecret("MAPS_BROWSER_KEY");

const DEFAULTS = {
  food: { radius: 2000, minRating: 4.0, minReviews: 100 },
  breakfast: { radius: 1500, minRating: 4.0, minReviews: 50 },
  dinner: { radius: 2000, minRating: 4.0, minReviews: 100 },
  outing: { radius: 15000, minRating: 4.0, minReviews: 200 },
  outingIndoor: { radius: 15000, minRating: 4.0, minReviews: 200 },
};

function send(res, status, body) {
  res.set("Cache-Control", "no-store");
  res.status(status).json(body);
}

function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.rawBody?.toString() || "{}");
  } catch {
    return {};
  }
}

async function handleNearby(req, res) {
  const b = readBody(req);
  const origin = parseLatLng(b.lat, b.lng);
  if (!origin) return send(res, 400, { error: "缺少位置" });
  const mode = MODES[b.mode] ? b.mode : "food";
  const d = DEFAULTS[mode];
  const radius = Math.round(clamp(b.radius, 200, 50000, d.radius));
  const minRating = clamp(b.minRating, 0, 5, d.minRating);
  const minReviews = Math.round(clamp(b.minReviews, 0, 100000, d.minReviews));
  const key = PLACES_API_KEY.value();

  const [result, area] = await Promise.all([
    // 餐廳用文字搜尋（漏得少）；親子景點維持附近搜尋
    (TEXT_MODES[mode] ? searchText : searchNearby)({ ...origin, radius, mode, minRating, minReviews, apiKey: key }),
    b.withArea ? reverseGeocode(origin, key).catch(() => ({ city: "", label: "" })) : null,
  ]);
  const { googleMinRating = null, calls = 1, partial = false, ...lists } = result;
  if (partial) logger.warn("text search partial", { mode, calls });
  send(res, 200, {
    ...lists,
    area,
    partial,
    criteria: { radius, minRating, minReviews, mode, googleMinRating },
    fetchedAt: new Date().toISOString(),
  });
}

async function handleGeocode(req, res) {
  const q = String(req.query.q || "").trim().slice(0, 100);
  if (!q) return send(res, 400, { error: "請輸入地點" });
  const g = await geocode(q, PLACES_API_KEY.value());
  if (!g) return send(res, 404, { error: "找不到這個地點" });
  send(res, 200, g);
}

async function handleActivities(req, res) {
  const origin = parseLatLng(req.query.lat, req.query.lng);
  if (!origin) return send(res, 400, { error: "缺少位置" });
  const radius = Math.round(clamp(req.query.radius, 1000, 80000, 20000));
  const range = weekRange(req.query.range === "7days" ? "7days" : "weekend");
  const key = PLACES_API_KEY.value();
  const [raw, area] = await Promise.all([
    loadActivities(),
    reverseGeocode(origin, key).catch(() => ({ city: "", label: "" })),
  ]);
  const events = await findActivities({
    raw,
    origin,
    radius,
    ...range,
    city: area.city,
    geocodeFn: (q) => geocode(q, key),
  });
  send(res, 200, { events: events.slice(0, 60), total: events.length, range, area, radius });
}

async function handleWeather(req, res) {
  const origin = parseLatLng(req.query.lat, req.query.lng);
  if (!origin) return send(res, 400, { error: "缺少位置" });
  send(res, 200, { days: await forecast(origin) });
}

export const api = onRequest(
  {
    region: "asia-east1",
    secrets: [PLACES_API_KEY, MAPS_BROWSER_KEY],
    maxInstances: 2, // 被亂打時，費用上限也被限制住
    memory: "256MiB",
    timeoutSeconds: 60,
  },
  async (req, res) => {
    const path = req.path.replace(/^\/api/, "") || "/";
    const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim();
    if (path !== "/config" && !allow(ip)) {
      return send(res, 429, { error: "查詢太頻繁，請稍後再試" });
    }
    try {
      if (path === "/config" && req.method === "GET") {
        return send(res, 200, {
          mapsKey: MAPS_BROWSER_KEY.value(),
          mapId: process.env.MAPS_MAP_ID || "DEMO_MAP_ID",
        });
      }
      if (path === "/nearby" && req.method === "POST") return await handleNearby(req, res);
      if (path === "/geocode" && req.method === "GET") return await handleGeocode(req, res);
      if (path === "/activities" && req.method === "GET") return await handleActivities(req, res);
      if (path === "/weather" && req.method === "GET") return await handleWeather(req, res);
      return send(res, 404, { error: "not found" });
    } catch (err) {
      logger.error(err);
      const status = err.status === 403 ? 502 : 500;
      return send(res, status, { error: "資料來源暫時無法使用，請稍後再試" });
    }
  }
);
