import test from "node:test";
import assert from "node:assert/strict";

import { buildTextRequest, cells, googleMinRating, isFood, plan, searchText, TEXT_FIELD_MASK, MAX_CALLS } from "../lib/textsearch.js";
import { distanceMeters } from "../lib/geo.js";

const origin = { lat: 24.9937, lng: 121.301 };

test("Google 端星等往下取到 0.5（Google 會無條件進位）", () => {
  assert.equal(googleMinRating(3.8), 3.5);
  assert.equal(googleMinRating(3.9), 3.5);
  assert.equal(googleMinRating(4.0), 4.0);
  assert.equal(googleMinRating(4.2), 4.0);
});

test("小範圍 1 塊 3 頁，大範圍 4 塊 2 頁，最多 8 次", () => {
  assert.deepEqual(plan(1000), { split: 1, pages: 3 });
  assert.deepEqual(plan(2000), { split: 2, pages: 2 });
  for (const r of [500, 1000, 1500, 2000, 5000]) {
    const { split, pages } = plan(r);
    assert.ok(split * split * pages <= MAX_CALLS);
  }
});

test("切塊蓋住整個圓", () => {
  const cs = cells({ ...origin, radius: 2000 }, 2);
  assert.equal(cs.length, 4);
  const south = Math.min(...cs.map((c) => c.low.latitude));
  const north = Math.max(...cs.map((c) => c.high.latitude));
  const west = Math.min(...cs.map((c) => c.low.longitude));
  const east = Math.max(...cs.map((c) => c.high.longitude));
  for (const [la, ln] of [[south, origin.lng], [north, origin.lng], [origin.lat, west], [origin.lat, east]]) {
    const d = distanceMeters(origin, { lat: la, lng: ln });
    assert.ok(d >= 1995 && d <= 2005, String(d));
  }
});

test("文字搜尋的請求內容", () => {
  const rect = cells({ ...origin, radius: 1000 }, 1)[0];
  const b = buildTextRequest({ mode: "breakfast", rectangle: rect, minRating: 3.8 });
  assert.equal(b.textQuery, "早餐");
  assert.equal(b.minRating, 3.5);
  assert.equal(b.pageSize, 20);
  assert.ok(b.locationRestriction.rectangle);
  assert.equal(b.pageToken, undefined);
  assert.equal(buildTextRequest({ mode: "food", rectangle: rect, minRating: 4, pageToken: "T" }).pageToken, "T");
  assert.throws(() => buildTextRequest({ mode: "outing", rectangle: rect, minRating: 4 }));
  assert.ok(TEXT_FIELD_MASK.includes("nextPageToken"));
  assert.ok(TEXT_FIELD_MASK.includes("places.types"));
  assert.ok(!TEXT_FIELD_MASK.includes("reviews"));
});

test("去掉明顯不是吃東西的地方", () => {
  assert.ok(isFood({ primaryType: "noodle_shop", types: ["noodle_shop", "restaurant", "food"] }));
  assert.ok(isFood({ primaryType: "taiwanese_restaurant", types: ["taiwanese_restaurant"] }));
  assert.ok(isFood({ primaryType: "meal_takeaway", types: ["meal_takeaway"] }));
  assert.ok(!isFood({ primaryType: "convenience_store", types: ["convenience_store", "food", "store"] }));
  assert.ok(!isFood({ primaryType: "supermarket", types: ["supermarket", "food"] }));
  assert.ok(!isFood({ primaryType: "park", types: ["park"] }));
});

const place = (id, dLat, over = {}) => ({
  id,
  displayName: { text: id },
  location: { latitude: origin.lat + dLat, longitude: origin.lng },
  primaryType: "restaurant",
  types: ["restaurant", "food"],
  rating: 4.3,
  userRatingCount: 300,
  ...over,
});

test("翻頁、合併、去重複、去掉超出範圍的", async () => {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    assert.match(url, /places:searchText$/);
    assert.equal(init.headers["X-Goog-FieldMask"], TEXT_FIELD_MASK);
    const b = JSON.parse(init.body);
    bodies.push(b);
    if (!b.pageToken) {
      return { ok: true, json: async () => ({ places: [place("same", 0.001), place("a" + bodies.length, 0.002)], nextPageToken: "P2" }) };
    }
    return {
      ok: true,
      json: async () => ({
        places: [
          place("far", 0.0175), // 約 1.95 公里，在 2 公里內，保留
          place("corner", 0.017, { location: { latitude: origin.lat + 0.017, longitude: origin.lng + 0.019 } }), // 角落，超出圓
          place("seven", 0.001, { primaryType: "convenience_store", types: ["convenience_store", "food"] }),
          place("few", 0.001, { userRatingCount: 20 }),
        ],
      }),
    };
  };
  const r = await searchText({ ...origin, radius: 2000, mode: "food", minRating: 4.1, minReviews: 100, apiKey: "K", fetchImpl });
  assert.equal(r.calls, 8);
  assert.equal(bodies.length, 8);
  assert.ok(bodies.every((b) => b.minRating === 4.0 && b.textQuery === "美食"));
  const rects = bodies.map((b) => b.locationRestriction.rectangle);
  assert.ok(rects.every((r) => [r.low.latitude, r.low.longitude, r.high.latitude, r.high.longitude].every(Number.isFinite)));
  assert.equal(new Set(rects.map((r) => JSON.stringify(r))).size, 4);
  const ids = [...r.places, ...r.others].map((p) => p.id);
  assert.equal(ids.filter((x) => x === "same").length, 1);
  assert.ok(ids.includes("far"));
  assert.ok(!ids.includes("corner"));
  assert.ok(!ids.includes("seven"));
  assert.ok(r.others.some((p) => p.id === "few"));
  assert.equal(r.googleMinRating, 4.0);
});

test("沒有下一頁就停；有一塊失敗還是回傳其他塊", async () => {
  let n = 0;
  const fetchImpl = async () => {
    const k = ++n;
    if (k === 1) return { ok: false, status: 500, text: async () => "boom" };
    return { ok: true, json: async () => ({ places: [place("p" + k, 0.001)] }) };
  };
  const r = await searchText({ ...origin, radius: 2000, mode: "dinner", minRating: 4, minReviews: 0, apiKey: "K", fetchImpl });
  assert.equal(r.calls, 4);
  assert.equal(r.partial, true);
  assert.equal(r.places.length, 3);
});

test("全部失敗就回報錯誤", async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, text: async () => "denied" });
  await assert.rejects(() => searchText({ ...origin, radius: 800, mode: "food", minRating: 4, minReviews: 0, apiKey: "K", fetchImpl }), /403/);
});
