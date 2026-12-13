import test from "node:test";
import assert from "node:assert/strict";

import { buildRequest, normalizePlace, passes, searchNearby, FIELD_MASK } from "../lib/places.js";
import { distanceMeters } from "../lib/geo.js";
import { normalizeActivity, findActivities, toDay, toTime } from "../lib/activities.js";
import { areaFromComponents } from "../lib/geocode.js";
import { toDays } from "../lib/weather.js";
import { weekRange, taipeiToday } from "../lib/dates.js";
import { allow } from "../lib/ratelimit.js";

const origin = { lat: 24.9937, lng: 121.3010 };

test("distance is roughly right", () => {
  const d = distanceMeters(origin, { lat: 25.0027, lng: 121.3010 });
  assert.ok(d > 990 && d < 1010, String(d));
});

test("buildRequest uses popularity, 20 results, circle", () => {
  const r = buildRequest({ ...origin, radius: 2000, mode: "food" });
  assert.equal(r.maxResultCount, 20);
  assert.equal(r.rankPreference, "POPULARITY");
  assert.deepEqual(r.locationRestriction.circle.center, { latitude: origin.lat, longitude: origin.lng });
  assert.deepEqual(r.includedTypes, ["restaurant"]);
  assert.throws(() => buildRequest({ ...origin, radius: 1, mode: "nope" }));
});

test("field mask avoids costly fields", () => {
  assert.ok(!FIELD_MASK.includes("reviews"));
  assert.ok(!FIELD_MASK.includes("photos"));
  assert.ok(FIELD_MASK.includes("places.rating"));
});

const raw = (over = {}) => ({
  id: "abc",
  displayName: { text: "示範小吃" },
  location: { latitude: 24.9947, longitude: 121.3010 },
  primaryType: "restaurant",
  primaryTypeDisplayName: { text: "餐廳" },
  rating: 4.5,
  userRatingCount: 320,
  currentOpeningHours: { openNow: true },
  googleMapsUri: "https://maps.google.com/?cid=1",
  ...over,
});

test("normalizePlace + passes", () => {
  const p = normalizePlace(raw(), origin);
  assert.equal(p.name, "示範小吃");
  assert.equal(p.openNow, true);
  assert.ok(p.distance > 100 && p.distance < 120);
  const c = { radius: 2000, minRating: 4, minReviews: 100 };
  assert.equal(passes(p, c), true);
  assert.equal(passes({ ...p, rating: 3.9 }, c), false);
  assert.equal(passes({ ...p, reviews: 99 }, c), false);
  assert.equal(passes({ ...p, rating: null }, c), false);
  assert.equal(passes({ ...p, distance: 2500 }, c), false);
});

test("searchNearby sends key + mask and splits results", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return { ok: true, json: async () => ({ places: [raw(), raw({ id: "x", rating: 3.2 })] }) };
  };
  const r = await searchNearby({ ...origin, radius: 2000, mode: "dinner", minRating: 4, minReviews: 100, apiKey: "K", fetchImpl });
  assert.equal(seen.init.headers["X-Goog-Api-Key"], "K");
  assert.equal(seen.init.headers["X-Goog-FieldMask"], FIELD_MASK);
  assert.equal(r.places.length, 1);
  assert.equal(r.others.length, 1);
});

test("searchNearby surfaces API errors", async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, text: async () => "denied" });
  await assert.rejects(() => searchNearby({ ...origin, radius: 1, mode: "food", minRating: 0, minReviews: 0, apiKey: "K", fetchImpl }), /403/);
});

test("date helpers", () => {
  assert.equal(toDay("2026/12/5 10:00:00"), "2026-12-05");
  assert.equal(toDay("2026-12-15"), "2026-12-15");
  assert.equal(toTime("2026/12/05 09:30:00"), "09:30");
  assert.equal(toDay(""), "");
});

const act = (over = {}) => ({
  UID: "u1",
  title: "親子手作",
  startDate: "2026/12/19",
  endDate: "2026/12/20",
  sourceWebPromote: "https://example.org/e",
  showInfo: [
    { time: "2026/12/19 10:00:00", location: "桃園市桃園區示範路1號", locationName: "示範館", latitude: "24.9990", longitude: "121.3100", price: "" },
  ],
  ...over,
});

test("normalizeActivity keeps in-range sessions", () => {
  const range = { from: "2026-12-19", to: "2026-12-20" };
  const a = normalizeActivity(act(), range);
  assert.equal(a.title, "親子手作");
  assert.equal(a.date, "2026-12-19");
  assert.equal(a.time, "10:00");
  assert.equal(a.lat, 24.999);
  assert.equal(normalizeActivity(act({ startDate: "2026/11/01", endDate: "2026/11/02" }), range), null);
  // 長期展覽：只有開幕日場次，但期間有重疊
  const long = normalizeActivity(act({ startDate: "2026/12/01", endDate: "2027/01/31", showInfo: [{ time: "2026/12/01 09:00:00", locationName: "館", latitude: "", longitude: "" }] }), range);
  assert.ok(long);
  assert.equal(long.lat, null);
});

test("findActivities geocodes same-city venues only, filters by radius", async () => {
  const calls = [];
  const geocodeFn = async (q) => { calls.push(q); return { lat: 24.995, lng: 121.302 }; };
  const raw = [
    act(),
    act({ UID: "u2", showInfo: [{ time: "2026/12/20 14:00:00", location: "臺北市中正區某路", locationName: "台北館" }] }),
    act({ UID: "u3", showInfo: [{ time: "2026/12/20 14:00:00", location: "桃園市中壢區某路", locationName: "中壢館" }] }),
    act({ UID: "u4", showInfo: [{ time: "2026/12/20 14:00:00", latitude: "22.6", longitude: "120.3", locationName: "高雄館" }] }),
  ];
  const out = await findActivities({ raw, origin, radius: 20000, from: "2026-12-19", to: "2026-12-20", city: "桃園市", geocodeFn });
  assert.deepEqual(calls, ["桃園市中壢區某路"]);
  assert.deepEqual(out.map((e) => e.id), ["u1", "u3"]);
});

test("areaFromComponents builds a short label", () => {
  const comps = [
    { long_name: "錦中里", types: ["administrative_area_level_4", "political"] },
    { long_name: "桃園區", types: ["administrative_area_level_3", "political"] },
    { long_name: "桃園市", types: ["administrative_area_level_1", "political"] },
    { long_name: "台灣", types: ["country", "political"] },
  ];
  assert.deepEqual(areaFromComponents(comps), { city: "桃園市", label: "桃園市 錦中里" });
});

test("weather toDays flags rain and weekends", () => {
  const days = toDays({
    time: ["2026-12-19", "2026-12-20", "2026-12-21"],
    weather_code: [1, 63, 3],
    precipitation_probability_max: [10, 80, 30],
    temperature_2m_max: [22.4, 19.6, 20],
    temperature_2m_min: [15, 14, 13],
  });
  assert.deepEqual(days.map((d) => d.weekday), ["六", "日", "一"]);
  assert.deepEqual(days.map((d) => d.isWeekend), [true, true, false]);
  assert.deepEqual(days.map((d) => d.rainy), [false, true, false]);
  assert.equal(days[1].text, "雨");
});

test("weekRange in Taipei time", () => {
  // 2026-12-13 是星期日（台北），UTC 16:00 已經是台北 12/14 星期一凌晨
  assert.equal(taipeiToday(new Date("2026-12-13T16:30:00Z")), "2026-12-14");
  assert.deepEqual(weekRange("weekend", new Date("2026-12-14T02:00:00Z")), { from: "2026-12-19", to: "2026-12-20", kind: "weekend" });
  assert.deepEqual(weekRange("weekend", new Date("2026-12-18T02:00:00Z")), { from: "2026-12-18", to: "2026-12-20", kind: "weekend" });
  assert.deepEqual(weekRange("weekend", new Date("2026-12-20T02:00:00Z")), { from: "2026-12-20", to: "2026-12-20", kind: "weekend" });
  assert.deepEqual(weekRange("7days", new Date("2026-12-14T02:00:00Z")), { from: "2026-12-14", to: "2026-12-20", kind: "7days" });
});

test("rate limit", () => {
  const t = 1_000_000;
  for (let i = 0; i < 60; i++) assert.equal(allow("1.2.3.4", t), true);
  assert.equal(allow("1.2.3.4", t), false);
  assert.equal(allow("1.2.3.4", t + 11 * 60 * 1000), true);
});
