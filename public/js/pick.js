// 篩選與「隨便選」的純邏輯，前端用，也有單元測試。

export function passes(p, { radius, minRating, minReviews }) {
  if (p.distance != null && p.distance > radius) return false;
  if (p.rating == null || p.rating < minRating) return false;
  if ((p.reviews || 0) < minReviews) return false;
  return true;
}

// 評分高、評論多、離得近的，比較容易被抽到；但每一家都有機會。
export function weight(p) {
  const r = p.rating ?? 3.8;
  const quality = Math.max(r - 3.5, 0.15) ** 2;
  const popularity = Math.log10((p.reviews || 0) + 10);
  const near = p.distance == null ? 1 : 1 / (1 + p.distance / 1000);
  return quality * popularity * near;
}

export function weightedPick(list, { exclude = [], rand = Math.random, weightFn = weight } = {}) {
  if (!list.length) return null;
  let pool = list.filter((p) => !exclude.includes(p.id));
  if (!pool.length) pool = list; // 全部都抽過了，就重新開始
  const ws = pool.map((p) => Math.max(weightFn(p), 0.0001));
  const total = ws.reduce((a, b) => a + b, 0);
  let x = rand() * total;
  for (let i = 0; i < pool.length; i++) {
    x -= ws[i];
    if (x < 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// 綜合排序：類似「貝氏平均」，避免只有 3 則評論的 5.0 排在最前面。
export function score(p) {
  const C = 4.0;
  const m = 200;
  const v = p.reviews || 0;
  const R = p.rating ?? 0;
  return (v / (v + m)) * R + (m / (v + m)) * C;
}

export const SORTS = {
  best: (a, b) => score(b) - score(a),
  rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.reviews || 0) - (a.reviews || 0),
  distance: (a, b) => (a.distance ?? 1e9) - (b.distance ?? 1e9),
  reviews: (a, b) => (b.reviews || 0) - (a.reviews || 0),
};

export function formatDistance(m) {
  if (m == null) return "";
  return m < 1000 ? `${Math.round(m / 10) * 10} 公尺` : `${(m / 1000).toFixed(1)} 公里`;
}
