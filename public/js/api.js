// 呼叫後端 /api/*。網址加上 ?demo=1 會改用假資料，不需要金鑰也能看畫面。

export const DEMO = new URLSearchParams(location.search).has("demo");

async function request(path, init) {
  const res = await fetch(path, init);
  let body = {};
  try {
    body = await res.json();
  } catch {
    // 非 JSON 回應（例如函式還沒部署）
  }
  if (!res.ok) {
    const msg = body.error || (res.status === 404 ? "後端還沒部署" : `連線失敗（${res.status}）`);
    throw new Error(msg);
  }
  return body;
}

export async function getConfig() {
  if (DEMO) return { mapsKey: "", mapId: "" };
  return request("/api/config");
}

export async function nearby(params) {
  if (DEMO) return (await import("./demo.js")).nearby(params);
  return request("/api/nearby", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
}

export async function geocode(q) {
  if (DEMO) return (await import("./demo.js")).geocode(q);
  return request(`/api/geocode?q=${encodeURIComponent(q)}`);
}

export async function activities({ lat, lng, range, radius }) {
  if (DEMO) return (await import("./demo.js")).activities({ lat, lng, range, radius });
  const qs = new URLSearchParams({ lat, lng, range, radius });
  return request(`/api/activities?${qs}`);
}

export async function weather({ lat, lng }) {
  if (DEMO) return (await import("./demo.js")).weather();
  return request(`/api/weather?${new URLSearchParams({ lat, lng })}`);
}
