// Google 地圖（Maps JavaScript API）。Google 的地點資料只畫在 Google 地圖上。
// 瀏覽器金鑰從 /api/config 拿，並請在 Google Cloud 限制只能從你的網域使用。

let map = null;
let Marker = null;
let markers = [];
let meMarker = null;
let fallbackEl = null;

// 金鑰不允許這個網址時（例如 PR 預覽網址），Google 會呼叫這個函式；清單照常能用。
export function onAuthFailure(fn) {
  window.gm_authFailure = fn;
}

function loadScript(key) {
  return new Promise((resolve, reject) => {
    window.__gfMapsReady = resolve;
    const s = document.createElement("script");
    const qs = new URLSearchParams({
      key,
      v: "weekly",
      loading: "async",
      language: "zh-TW",
      region: "TW",
      callback: "__gfMapsReady",
    });
    s.src = `https://maps.googleapis.com/maps/api/js?${qs}`;
    s.async = true;
    s.onerror = () => reject(new Error("Google 地圖載入失敗"));
    document.head.appendChild(s);
  });
}

export async function initMap(el, { mapsKey, mapId }, center) {
  if (!mapsKey) {
    fallbackEl = el;
    return false;
  }
  await loadScript(mapsKey);
  const { Map } = await google.maps.importLibrary("maps");
  ({ AdvancedMarkerElement: Marker } = await google.maps.importLibrary("marker"));
  map = new Map(el, {
    center,
    zoom: 15,
    mapId: mapId || "DEMO_MAP_ID",
    colorScheme: google.maps.ColorScheme ? google.maps.ColorScheme.DARK : "DARK",
    disableDefaultUI: true,
    zoomControl: true,
    clickableIcons: false,
    gestureHandling: "greedy",
  });
  return true;
}

export function hasMap() {
  return !!map;
}

export function setMe(pos) {
  if (!map) return;
  if (!meMarker) {
    const dot = document.createElement("div");
    dot.className = "me";
    dot.title = "你";
    meMarker = new Marker({ map, position: pos, content: dot, zIndex: 999 });
  } else {
    meMarker.position = pos;
  }
}

// items: [{id, name, lat, lng}], kind: "place" | "event"
export function showMarkers(items, { kind = "place", onClick, center } = {}) {
  if (!map) return drawFallback(items, center);
  for (const m of markers) m.map = null;
  markers = [];
  const bounds = new google.maps.LatLngBounds();
  if (center) bounds.extend(center);
  for (const it of items) {
    if (it.lat == null) continue;
    const el = document.createElement("div");
    el.className = `marker${kind === "event" ? " ev" : ""}`;
    el.textContent = it.name.length > 10 ? `${it.name.slice(0, 10)}…` : it.name;
    const m = new Marker({ map, position: { lat: it.lat, lng: it.lng }, content: el, title: it.name });
    m.addListener("click", () => onClick?.(it.id));
    m.__id = it.id;
    m.__el = el;
    markers.push(m);
    bounds.extend({ lat: it.lat, lng: it.lng });
  }
  if (items.length) map.fitBounds(bounds, 40);
  else if (center) map.setCenter(center);
}

export function focus(id) {
  for (const m of markers) {
    const on = m.__id === id;
    m.__el.classList.toggle("on", on);
    m.zIndex = on ? 500 : null;
    if (on && map) map.panTo(m.position);
  }
}

// 沒有地圖金鑰（示範模式）時，用簡單的點位示意，不是真的地圖。
function drawFallback(items, center) {
  if (!fallbackEl || !center) return;
  fallbackEl.style.position = "relative";
  fallbackEl.innerHTML = "";
  const pts = items.filter((i) => i.lat != null);
  const span = Math.max(0.004, ...pts.map((p) => Math.max(Math.abs(p.lat - center.lat), Math.abs(p.lng - center.lng))));
  const put = (lat, lng, text, cls) => {
    const d = document.createElement("div");
    d.className = `demo-pin ${cls}`;
    d.textContent = text;
    d.style.left = `${50 + ((lng - center.lng) / span) * 42}%`;
    d.style.top = `${50 - ((lat - center.lat) / span) * 42}%`;
    fallbackEl.appendChild(d);
  };
  for (const p of pts) put(p.lat, p.lng, p.name.slice(0, 8), "marker");
  put(center.lat, center.lng, "", "me");
}
