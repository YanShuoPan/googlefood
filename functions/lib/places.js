// Google Places API (New) 附近搜尋。
// 只要必要欄位（field mask），金鑰只在伺服器端。
// 依 Google 條款：除了 place ID 以外，不在伺服器快取或儲存地點內容。

import { distanceMeters } from "./geo.js";

const ENDPOINT = "https://places.googleapis.com/v1/places:searchNearby";

// 只取需要的欄位。rating / userRatingCount / currentOpeningHours 屬於 Enterprise 計費等級；
// 刻意不取 reviews、photos、goodForChildren 等更貴的欄位。
export const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.location",
  "places.primaryType",
  "places.primaryTypeDisplayName",
  "places.shortFormattedAddress",
  "places.googleMapsUri",
  "places.rating",
  "places.userRatingCount",
  "places.currentOpeningHours.openNow",
  "places.priceLevel",
].join(",");

const OUTDOOR = ["park", "playground", "zoo", "botanical_garden", "farm", "tourist_attraction", "amusement_park"];
const INDOOR = ["museum", "aquarium", "amusement_center", "indoor_playground", "library"];

export const MODES = {
  food: { includedTypes: ["restaurant"] },
  breakfast: { includedTypes: ["breakfast_restaurant", "brunch_restaurant", "cafe", "bakery"] },
  dinner: { includedTypes: ["restaurant"] },
  outing: { includedTypes: [...OUTDOOR, ...INDOOR] },
  outingIndoor: { includedTypes: INDOOR },
};

export function buildRequest({ lat, lng, radius, mode }) {
  const m = MODES[mode];
  if (!m) throw new Error(`unknown mode: ${mode}`);
  return {
    includedTypes: m.includedTypes,
    maxResultCount: 20,
    rankPreference: "POPULARITY",
    languageCode: "zh-TW",
    regionCode: "TW",
    locationRestriction: {
      circle: { center: { latitude: lat, longitude: lng }, radius },
    },
  };
}

export function normalizePlace(p, origin) {
  const loc = { lat: p.location?.latitude, lng: p.location?.longitude };
  return {
    id: p.id,
    name: p.displayName?.text || "",
    lat: loc.lat,
    lng: loc.lng,
    type: p.primaryTypeDisplayName?.text || "",
    primaryType: p.primaryType || "",
    address: p.shortFormattedAddress || "",
    mapsUrl: p.googleMapsUri || "",
    rating: typeof p.rating === "number" ? p.rating : null,
    reviews: typeof p.userRatingCount === "number" ? p.userRatingCount : 0,
    openNow: typeof p.currentOpeningHours?.openNow === "boolean" ? p.currentOpeningHours.openNow : null,
    priceLevel: p.priceLevel || null,
    indoor: INDOOR.includes(p.primaryType),
    distance: Number.isFinite(loc.lat) ? distanceMeters(origin, loc) : null,
  };
}

// 篩選條件：距離、評分、評論數。前端也用同一套規則（public/js/filter.js）。
export function passes(place, { radius, minRating, minReviews }) {
  if (place.distance != null && place.distance > radius) return false;
  if (place.rating == null || place.rating < minRating) return false;
  if (place.reviews < minReviews) return false;
  return true;
}

export async function searchNearby({ lat, lng, radius, mode, minRating, minReviews, apiKey, fetchImpl = fetch }) {
  const res = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": FIELD_MASK,
    },
    body: JSON.stringify(buildRequest({ lat, lng, radius, mode })),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new Error(`Places API ${res.status}: ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const origin = { lat, lng };
  const all = (data.places || []).map((p) => normalizePlace(p, origin));
  const criteria = { radius, minRating, minReviews };
  return {
    places: all.filter((p) => passes(p, criteria)),
    others: all.filter((p) => !passes(p, criteria)),
  };
}
