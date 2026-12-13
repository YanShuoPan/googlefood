// 很簡單的每個 IP 限流（只在單一函式實例的記憶體裡）。
// 真正的費用保護請在 Google Cloud 設「每日配額」和「預算警示」，見 README。

const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 60;
const hits = new Map();

export function allow(ip, now = Date.now()) {
  const key = ip || "unknown";
  const h = hits.get(key);
  if (!h || now > h.reset) {
    hits.set(key, { count: 1, reset: now + WINDOW_MS });
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (now > v.reset) hits.delete(k);
    }
    return true;
  }
  h.count += 1;
  return h.count <= LIMIT;
}
