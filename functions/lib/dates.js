// 台北時間的日期範圍。

export function taipeiToday(now = new Date()) {
  // en-CA 的格式剛好是 YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(now);
}

function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * weekend：從今天到這個星期日（今天是星期日就只有今天）。
 *          星期一到星期四，則是這週六、日。
 * 7days：今天起 7 天。
 */
export function weekRange(kind, now = new Date()) {
  const today = taipeiToday(now);
  if (kind === "7days") return { from: today, to: addDays(today, 6), kind };
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0=日
  const toSunday = (7 - dow) % 7;
  const sunday = addDays(today, toSunday);
  const from = dow >= 1 && dow <= 4 ? addDays(sunday, -1) : today;
  return { from, to: sunday, kind };
}
