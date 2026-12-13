// 天氣預報：Open-Meteo（免金鑰，個人非商業使用免費）。
// 只用來判斷「哪天可能下雨」，下雨就優先推室內景點。

const ENDPOINT = "https://api.open-meteo.com/v1/forecast";
const cache = new Map(); // "lat,lng" (取到小數一位) -> {at, days}
const TTL_MS = 60 * 60 * 1000;

const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];

// WMO 天氣代碼 → 簡短說明
export function describe(code) {
  if (code === 0) return "晴";
  if (code <= 2) return "晴時多雲";
  if (code === 3) return "陰";
  if (code <= 48) return "霧";
  if (code <= 57) return "毛毛雨";
  if (code <= 67) return "雨";
  if (code <= 77) return "雪";
  if (code <= 82) return "陣雨";
  return "雷雨";
}

export function toDays(daily) {
  const days = [];
  for (let i = 0; i < (daily?.time?.length || 0); i++) {
    const date = daily.time[i];
    const code = daily.weather_code?.[i] ?? 0;
    const pop = daily.precipitation_probability_max?.[i] ?? 0;
    // 取台北當天中午換成 UTC 仍是同一天，星期不會算錯
    const weekday = new Date(`${date}T12:00:00+08:00`).getUTCDay();
    days.push({
      date,
      weekday: WEEKDAY[weekday],
      isWeekend: weekday === 0 || weekday === 6,
      text: describe(code),
      pop,
      max: Math.round(daily.temperature_2m_max?.[i] ?? NaN),
      min: Math.round(daily.temperature_2m_min?.[i] ?? NaN),
      rainy: pop >= 60 || (code >= 51 && code <= 99 && pop >= 40),
    });
  }
  return days;
}

export async function forecast({ lat, lng }, fetchImpl = fetch, now = Date.now()) {
  const key = `${lat.toFixed(1)},${lng.toFixed(1)}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.days;
  const url = new URL(ENDPOINT);
  url.searchParams.set("latitude", lat.toFixed(3));
  url.searchParams.set("longitude", lng.toFixed(3));
  url.searchParams.set("daily", "weather_code,precipitation_probability_max,temperature_2m_max,temperature_2m_min");
  url.searchParams.set("timezone", "Asia/Taipei");
  url.searchParams.set("forecast_days", "7");
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`天氣 ${res.status}`);
  const days = toDays((await res.json()).daily);
  cache.set(key, { at: now, days });
  return days;
}
