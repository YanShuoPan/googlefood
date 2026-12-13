// 示範模式用的假資料（?demo=1）。店名都是虛構的，只用來看畫面。

const NAMES = {
  food: ["示範牛肉麵", "示範咖哩飯", "示範小籠包", "示範滷肉飯", "示範拉麵", "示範火鍋", "示範便當", "示範泰式", "示範餃子館", "示範燒臘", "示範義大利麵", "示範豆花"],
  breakfast: ["示範早餐店", "示範蛋餅", "示範燒餅油條", "示範飯糰", "示範早午餐", "示範麵包坊", "示範咖啡"],
  outing: ["示範公園", "示範兒童館", "示範水族館", "示範博物館", "示範農場", "示範遊戲場"],
};
const TYPES = { food: "餐廳", breakfast: "早餐店", outing: "景點" };

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function dist(a, b) {
  const R = 6371000, t = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * t) / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(((b.lng - a.lng) * t) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

export async function nearby({ lat, lng, mode, radius, minRating, minReviews }) {
  await new Promise((r) => setTimeout(r, 300));
  const kind = mode === "breakfast" ? "breakfast" : mode.startsWith("outing") ? "outing" : "food";
  const r = rng(Math.round(lat * 1000) + Math.round(lng * 1000) + kind.length);
  const spread = radius / 111000;
  const all = NAMES[kind].map((name, i) => {
    const p = { lat: lat + (r() - 0.5) * spread * 1.4, lng: lng + (r() - 0.5) * spread * 1.4 };
    return {
      id: `demo-${kind}-${i}`,
      name,
      lat: p.lat,
      lng: p.lng,
      type: TYPES[kind],
      address: "示範地址",
      mapsUrl: "",
      rating: Math.round((3.6 + r() * 1.3) * 10) / 10,
      reviews: Math.round(20 + r() * 1500),
      openNow: r() > 0.25,
      openTonight: r() > 0.2,
      indoor: kind === "outing" && i % 2 === 1,
      distance: dist({ lat, lng }, p),
    };
  });
  const ok = (p) => p.distance <= radius && p.rating >= minRating && p.reviews >= minReviews;
  return {
    places: all.filter(ok),
    others: all.filter((p) => !ok(p)),
    area: { city: "示範市", label: "示範市 示範里" },
    criteria: { radius, minRating, minReviews, mode },
    fetchedAt: new Date().toISOString(),
  };
}

export async function geocode(q) {
  return { lat: 25.0478, lng: 121.517, label: `${q}（示範）` };
}

export async function activities({ lat, lng }) {
  const today = new Date().toISOString().slice(0, 10);
  const titles = ["示範親子手作課", "示範兒童劇", "示範繪本共讀", "示範科學營"];
  return {
    events: titles.map((title, i) => ({
      id: `demo-ev-${i}`,
      title,
      date: today,
      time: `${10 + i}:00`,
      venue: "示範活動中心",
      address: "示範地址",
      free: i % 2 === 0,
      url: "",
      lat: lat + 0.01 * (i - 1.5),
      lng: lng + 0.008 * (i % 2 ? 1 : -1),
      distance: 800 + i * 900,
    })),
    total: 4,
    range: { from: today, to: today, kind: "weekend" },
    area: { city: "示範市", label: "示範市 示範里" },
  };
}

export async function weather() {
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.now() + i * 86400000);
    const wd = d.getDay();
    days.push({
      date: d.toISOString().slice(0, 10),
      weekday: "日一二三四五六"[wd],
      isWeekend: wd === 0 || wd === 6,
      text: i === 5 ? "雨" : "晴時多雲",
      pop: i === 5 ? 80 : 10,
      max: 22,
      min: 15,
      rainy: i === 5,
    });
  }
  return { days };
}
