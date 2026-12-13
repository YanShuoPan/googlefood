import * as api from "./api.js";
import * as gmap from "./map.js";
import { passes, weightedPick, SORTS, formatDistance } from "./pick.js";

const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const DEFAULT_CENTER = { lat: 25.0478, lng: 121.517 }; // 台北車站，只在還沒定位時當地圖中心

const TABS = {
  food: { mode: "food", kind: "list", locate: "◎ 定位找周圍美食" },
  breakfast: { mode: "breakfast", kind: "pick", locate: "◎ 定位找附近早餐", pickLabel: "早餐就吃這家" },
  dinner: { mode: "dinner", kind: "pick", locate: "◎ 定位找今晚吃什麼", pickLabel: "今晚就吃這家" },
  events: { kind: "events", locate: "◎ 定位找附近親子活動" },
  outing: { mode: "outing", kind: "outing", locate: "◎ 定位找親子景點" },
};

// 下拉選單的選項：每個只放幾個常用值
const OPTIONS = {
  radius: {
    food: [1000, 2000, 3000, 5000],
    breakfast: [1000, 1500, 2000, 3000],
    dinner: [1000, 2000, 3000, 5000],
    outing: [10000, 15000, 25000, 40000],
    events: [10000, 20000, 40000],
  },
  minRating: [3.8, 3.9, 4.0, 4.1, 4.2],
  minReviews: [50, 100, 200, 500],
};

const DEFAULT_CRIT = {
  food: { radius: 2000, minRating: 4.0, minReviews: 100 },
  breakfast: { radius: 1500, minRating: 4.0, minReviews: 50 },
  dinner: { radius: 2000, minRating: 4.0, minReviews: 100 },
  outing: { radius: 15000, minRating: 4.0, minReviews: 200 },
  events: { radius: 20000 },
};

const optionsFor = (tab, name) => (name === "radius" ? OPTIONS.radius[tab] : OPTIONS[name]);

// 手機上記住的條件，如果不在現在的選項裡（例如舊版的 4.5★），就回到預設值
function loadCrit(saved) {
  const crit = structuredClone(DEFAULT_CRIT);
  for (const [tab, def] of Object.entries(crit)) {
    for (const name of Object.keys(def)) {
      const v = Number(saved?.[tab]?.[name]);
      if (optionsFor(tab, name).includes(v)) def[name] = v;
    }
  }
  return crit;
}

const store = {
  get(k, d) {
    try {
      return JSON.parse(localStorage.getItem(`gf.${k}`)) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`gf.${k}`, JSON.stringify(v));
    } catch {
      /* 私密瀏覽等情況忽略 */
    }
  },
};

const state = {
  tab: "food",
  origin: store.get("origin", null), // 只存在自己手機上
  area: store.get("area", ""),
  crit: loadCrit(store.get("crit", {})),
  results: {}, // tab -> { key, data, searchedRadius }
  loading: false,
  sort: "best",
  showOthers: false,
  openOnly: true,
  eventsRange: "weekend",
  weather: null, // { key, days }
  picks: {}, // tab -> place/event
  highlight: null,
  mapReady: false,
};

const originKey = () => (state.origin ? `${state.origin.lat.toFixed(4)},${state.origin.lng.toFixed(4)}` : "");

function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), ms);
}

// ---------- 篩選條件（下拉選單） ----------

function optionLabel(name, v) {
  if (name === "radius") return v >= 1000 ? `${v / 1000} 公里內` : `${v} 公尺內`;
  if (name === "minRating") return `Google ${v.toFixed(1)}★ 以上`;
  if (name === "minReviews") return `評論 ${v} 則以上`;
  return String(v);
}

const FILTER_NAMES = { radius: "距離", minRating: "Google 評分", minReviews: "評論數" };

function renderChips() {
  const tab = state.tab;
  const c = state.crit[tab];
  const names = tab === "events" ? ["radius"] : ["radius", "minRating", "minReviews"];
  $("#chips").innerHTML = names
    .map((n) => {
      const opts = optionsFor(tab, n)
        .map((v) => `<option value="${v}"${v === c[n] ? " selected" : ""}>${esc(optionLabel(n, v))}</option>`)
        .join("");
      return `<label class="chip"><span class="sr-only">${FILTER_NAMES[n]}</span><select data-filter="${n}">${opts}</select></label>`;
    })
    .join("");
}

function setFilter(name, value) {
  const tab = state.tab;
  const c = state.crit[tab];
  const v = Number(value);
  if (!optionsFor(tab, name).includes(v)) return;
  c[name] = v;
  store.set("crit", state.crit);
  const r = state.results[tab];
  // 評分、評論數、縮小距離：直接篩手上的結果。
  // 距離放大，或星等調到比 Google 端先篩掉的還低，才需要重新找。
  if (r && r.key === originKey()) {
    if (name === "radius" && v > r.searchedRadius) return search();
    const gMin = r.data?.criteria?.googleMinRating;
    if (name === "minRating" && gMin != null && v < gMin) return search();
  }
  render();
}

// ---------- 位置 ----------

function setOrigin(pos, label = "") {
  state.origin = { lat: pos.lat, lng: pos.lng };
  state.area = label;
  state.results = {};
  state.weather = null;
  state.picks = {};
  store.set("origin", state.origin);
  store.set("area", state.area);
  gmap.setMe(state.origin);
}

function locate() {
  if (!navigator.geolocation) return toast("這個瀏覽器不能定位，請輸入地點");
  const btn = $("#locateBtn");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> 定位中…`;
  navigator.geolocation.getCurrentPosition(
    (p) => {
      btn.disabled = false;
      updateLocateLabel();
      setOrigin({ lat: p.coords.latitude, lng: p.coords.longitude });
      search();
    },
    (err) => {
      btn.disabled = false;
      updateLocateLabel();
      toast(err.code === 1 ? "沒有定位權限，請在設定允許，或直接輸入地點" : "定位失敗，請輸入地點");
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
  );
}

async function searchPlace(q) {
  if (!q.trim()) return;
  try {
    const g = await api.geocode(q.trim());
    setOrigin(g, "");
    $("#placeInput").blur();
    search();
  } catch (e) {
    toast(e.message);
  }
}

// ---------- 搜尋 ----------

async function search() {
  if (!state.origin) return toast("先按定位，或輸入一個地點");
  const tab = state.tab;
  const def = TABS[tab];
  const crit = state.crit[tab];
  state.loading = true;
  render();
  try {
    if (def.kind === "events") {
      const [data, weather] = await Promise.all([
        api.activities({ ...state.origin, range: state.eventsRange, radius: crit.radius }),
        loadWeather(),
      ]);
      void weather; // 天氣已存進 state.weather
      state.results[tab] = { key: originKey(), data, searchedRadius: crit.radius, range: state.eventsRange };
      if (data.area?.label) {
        state.area = data.area.label;
        store.set("area", state.area);
      }
    } else {
      const [data] = await Promise.all([
        api.nearby({ ...state.origin, mode: def.mode, ...crit, withArea: !state.area }),
        def.kind === "outing" ? loadWeather() : null,
      ]);
      state.results[tab] = { key: originKey(), data, searchedRadius: crit.radius };
      if (data.area?.label) {
        state.area = data.area.label;
        store.set("area", state.area);
      }
    }
    state.picks[tab] = null;
  } catch (e) {
    toast(e.message || "搜尋失敗");
  } finally {
    state.loading = false;
    render();
  }
}

async function loadWeather() {
  if (state.weather?.key === originKey()) return state.weather;
  try {
    const { days } = await api.weather(state.origin);
    state.weather = { key: originKey(), days };
  } catch {
    state.weather = { key: originKey(), days: [] };
  }
  return state.weather;
}

function weekendRainy() {
  const days = state.weather?.days || [];
  const we = days.filter((d) => d.isWeekend).slice(0, 2);
  return we.length > 0 && we.some((d) => d.rainy);
}

// 依目前 chips 在前端再篩一次（不另外打 API）
function currentPlaces(tab = state.tab) {
  const r = state.results[tab];
  if (!r) return { shown: [], hidden: [] };
  const crit = state.crit[tab];
  const all = [...(r.data.places || []), ...(r.data.others || [])];
  let shown = all.filter((p) => passes(p, crit));
  const hidden = all.filter((p) => !passes(p, crit));
  shown.sort(SORTS[state.sort]);
  if (tab === "outing" && weekendRainy()) {
    shown = [...shown.filter((p) => p.indoor), ...shown.filter((p) => !p.indoor)];
  }
  return { shown, hidden: hidden.sort(SORTS.best) };
}

// ---------- 隨便選 ----------

function recentKey(tab) {
  return `recent.${tab}`;
}

function doPick() {
  const tab = state.tab;
  let pool;
  let note = "";
  if (tab === "events") {
    pool = (state.results.events?.data.events || []).map((e) => ({ ...e, name: e.title, rating: 4.3, reviews: 100 }));
  } else {
    const { shown } = currentPlaces(tab);
    pool = shown;
    if (TABS[tab].kind === "pick" && state.openOnly) {
      // 晚餐看「今晚有沒有開」（下午先抽也準）；早餐看現在有沒有開
      const open = tab === "dinner" ? shown.filter((p) => p.openTonight === true) : shown.filter((p) => p.openNow === true);
      if (open.length) pool = open;
      else note = tab === "dinner" ? "找不到確定今晚有開的店，從全部裡面選" : "現在沒有確定營業中的店，從全部裡面選";
    }
    if (tab === "outing" && weekendRainy()) {
      const indoor = shown.filter((p) => p.indoor);
      if (indoor.length) pool = indoor;
    }
  }
  if (!pool.length) return toast("沒有符合條件的，放寬條件再試試");
  const recent = store.get(recentKey(tab), []);
  const p = weightedPick(pool, { exclude: recent });
  store.set(recentKey(tab), [p.id, ...recent.filter((id) => id !== p.id)].slice(0, 5));
  state.picks[tab] = p;
  if (note) toast(note);
  render();
  gmap.focus(p.id);
  $("#pickCard")?.scrollIntoView({ behavior: "smooth", block: "center" });
}

// ---------- 畫面 ----------

function fmtTime(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtDay(day) {
  const d = new Date(`${day}T12:00:00+08:00`);
  return `${d.getMonth() + 1}/${d.getDate()}（${"日一二三四五六"[d.getDay()]}）`;
}

function placeCard(p, { hl } = {}) {
  const name = p.mapsUrl
    ? `<a href="${esc(p.mapsUrl)}" target="_blank" rel="noopener">${esc(p.name)}</a>`
    : esc(p.name);
  const open = p.openNow === true ? `<span class="open">營業中</span>` : p.openNow === false ? `<span class="closed">休息中</span>` : "";
  return `
    <article class="card${hl ? " hl" : ""}" data-id="${esc(p.id)}">
      <div class="card-top">
        <h3>${name}${p.type ? `<span class="tag">${esc(p.type)}</span>` : ""}${p.indoor ? `<span class="tag">室內</span>` : ""}</h3>
        <div class="rating">★ ${p.rating != null ? p.rating.toFixed(1) : "–"}<small>${p.reviews} 則評論</small></div>
      </div>
      <div class="sub"><span>${formatDistance(p.distance)}</span>${open}${p.address ? `<span>${esc(p.address)}</span>` : ""}</div>
    </article>`;
}

function eventCard(e, { hl } = {}) {
  const title = e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.title)}</a>` : esc(e.title);
  return `
    <article class="card${hl ? " hl" : ""}" data-id="${esc(e.id)}">
      <h3>${title}${e.free ? `<span class="tag">免費</span>` : ""}</h3>
      <div class="sub"><span>${esc(fmtDay(e.date))}${e.time ? ` ${esc(e.time)}` : ""}</span><span>${formatDistance(e.distance)}</span></div>
      <div class="sub"><span>${esc(e.venue || e.address)}</span></div>
    </article>`;
}

function weatherStrip() {
  const days = state.weather?.days || [];
  if (!days.length) return "";
  const strip = days
    .map(
      (d) => `<div class="day${d.isWeekend ? " weekend" : ""}${d.rainy ? " rainy" : ""}">
        <b>${esc(d.weekday)} ${esc(d.text)}</b>${d.min}–${d.max}°<br>降雨 ${d.pop}%</div>`
    )
    .join("");
  const banner = weekendRainy() ? `<div class="banner">週末可能下雨，先推室內的地方。</div>` : "";
  return `<div class="weather">${strip}</div>${banner}`;
}

function headBlock(r) {
  const label = state.area ? `${esc(state.area)} 周邊` : "你的周邊";
  const updated = r ? `${fmtTime(r.data.fetchedAt || new Date().toISOString())} 更新・` : "";
  const src =
    state.tab === "events"
      ? "活動資料來自文化部開放資料，點活動名稱看詳情"
      : `評分與評論數來自 <span class="attribution">Google Maps</span>，點店名可在 Google 地圖核對`;
  return `
    <div class="section-head"><h2>${label}</h2><button class="link-btn" data-act="research">重新搜尋</button></div>
    <p class="meta">${updated}${src}${api.DEMO ? "・目前是示範模式（假資料）" : ""}</p>`;
}

function render() {
  const tab = state.tab;
  const def = TABS[tab];
  $("#locateBtn").textContent = def.locate;
  document.querySelectorAll("#tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  renderChips();

  const panel = $("#panel");
  const r = state.results[tab];

  if (state.loading) {
    panel.innerHTML = `${headBlock(null)}<div class="empty"><span class="spinner"></span> 搜尋中…</div>`;
    return;
  }
  if (!state.origin) {
    panel.innerHTML = `<div class="empty">按上面的「定位」，或輸入一個地點開始。</div>`;
    gmap.showMarkers([], { center: DEFAULT_CENTER });
    return;
  }
  if (!r || r.key !== originKey()) {
    panel.innerHTML = `${headBlock(null)}<div class="empty">按「重新搜尋」找這附近的${{ food: "美食", breakfast: "早餐", dinner: "晚餐", events: "親子活動", outing: "親子景點" }[tab]}。</div>`;
    gmap.showMarkers([], { center: state.origin });
    return;
  }

  if (def.kind === "events") return renderEvents(panel, r);

  const { shown, hidden } = currentPlaces(tab);
  const pick = state.picks[tab];
  let html = headBlock(r);
  if (def.kind === "outing") html += weatherStrip();

  if (def.kind === "pick" || def.kind === "outing") {
    if (def.kind === "pick") {
      html += `<label class="toggle"><input type="checkbox" id="openOnly" ${state.openOnly ? "checked" : ""}> ${state.tab === "dinner" ? "只從今晚有開的店選" : "只從現在營業中的店選"}</label>`;
    }
    if (pick) {
      html += `
        <div class="pick" id="pickCard">
          <div class="label">${def.kind === "outing" ? "這個假日去這裡" : esc(def.pickLabel)}</div>
          <h3>${esc(pick.name)}</h3>
          <div class="sub"><span>★ ${pick.rating?.toFixed(1) ?? "–"}（${pick.reviews}）</span><span>${formatDistance(pick.distance)}</span>${tab === "dinner" && pick.openTonight === true ? `<span class="open">今晚有開</span>` : pick.openNow === true ? `<span class="open">營業中</span>` : ""}</div>
          <div class="pick-buttons">
            <button class="ghost" data-act="pick">換一家</button>
            ${pick.mapsUrl ? `<a class="go" href="${esc(pick.mapsUrl)}" target="_blank" rel="noopener">開 Google 地圖</a>` : ""}
          </div>
        </div>`;
    } else {
      html += `<button class="primary" data-act="pick">${def.kind === "outing" ? "假日去哪？隨機推薦" : "隨便選一家"}</button>`;
    }
  }

  if (def.kind === "list" || def.kind === "outing" || def.kind === "pick") {
    html += `<div class="seg" id="sortSeg">${[
      ["best", "綜合"],
      ["rating", "評分"],
      ["distance", "距離"],
      ["reviews", "評論數"],
    ]
      .map(([k, l]) => `<button data-sort="${k}" class="${state.sort === k ? "on" : ""}">${l}</button>`)
      .join("")}</div>`;
    html += shown.length
      ? shown.map((p) => placeCard(p, { hl: p.id === state.highlight || p.id === pick?.id })).join("")
      : `<div class="empty">附近沒有符合條件的。點上面的條件可以放寬。</div>`;
    if (hidden.length) {
      html += state.showOthers
        ? `<p class="meta">以下未達條件：</p>${hidden.map((p) => placeCard(p)).join("")}`
        : `<button class="ghost more" data-act="others">顯示其餘 ${hidden.length} 家（未達條件）</button>`;
    }
  }
  panel.innerHTML = html;
  gmap.showMarkers(state.showOthers ? [...shown, ...hidden] : shown, { onClick: onMarker, center: state.origin });
  if (pick) gmap.focus(pick.id);
}

function renderEvents(panel, r) {
  const events = r.data.events || [];
  const pick = state.picks.events;
  let html = headBlock(r);
  html += `<div class="seg">${[
    ["weekend", "這個週末"],
    ["7days", "未來 7 天"],
  ]
    .map(([k, l]) => `<button data-range="${k}" class="${state.eventsRange === k ? "on" : ""}">${l}</button>`)
    .join("")}</div>`;
  html += weatherStrip();
  if (pick) {
    html += `
      <div class="pick" id="pickCard">
        <div class="label">去參加這個</div>
        <h3>${esc(pick.title)}</h3>
        <div class="sub"><span>${esc(fmtDay(pick.date))} ${esc(pick.time)}</span><span>${esc(pick.venue)}</span><span>${formatDistance(pick.distance)}</span></div>
        <div class="pick-buttons">
          <button class="ghost" data-act="pick">換一個</button>
          ${pick.url ? `<a class="go" href="${esc(pick.url)}" target="_blank" rel="noopener">看活動頁</a>` : ""}
        </div>
      </div>`;
  } else if (events.length) {
    html += `<button class="primary" data-act="pick">隨機推薦一個活動</button>`;
  }
  const r0 = r.data.range;
  if (r0) html += `<p class="meta">${esc(fmtDay(r0.from))} 到 ${esc(fmtDay(r0.to))}，${(r.searchedRadius / 1000).toFixed(0)} 公里內共 ${r.data.total} 個</p>`;
  html += events.length
    ? events.map((e) => eventCard(e, { hl: e.id === state.highlight || e.id === pick?.id })).join("")
    : `<div class="empty">這段時間附近沒有找到親子活動。可以換「未來 7 天」或把範圍放大。</div>`;
  panel.innerHTML = html;
  gmap.showMarkers(
    events.map((e) => ({ id: e.id, name: e.title, lat: e.lat, lng: e.lng })),
    { kind: "event", onClick: onMarker, center: state.origin }
  );
  if (pick) gmap.focus(pick.id);
}

function onMarker(id) {
  state.highlight = id;
  render();
  gmap.focus(id);
  document.querySelector(`.card[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
}

function updateLocateLabel() {
  $("#locateBtn").textContent = TABS[state.tab].locate;
}

function switchTab(tab) {
  if (!TABS[tab] || tab === state.tab) return;
  state.tab = tab;
  state.highlight = null;
  state.showOthers = false;
  render();
  // 切到還沒搜尋過的分頁時，用同一個位置自動找一次（使用者按了才查）
  const r = state.results[tab];
  if (state.origin && (!r || r.key !== originKey())) search();
}

// ---------- 事件 ----------

function bind() {
  $("#locateBtn").addEventListener("click", locate);
  $("#searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    searchPlace($("#placeInput").value);
  });
  $("#chips").addEventListener("change", (e) => {
    const sel = e.target.closest("[data-filter]");
    if (sel) setFilter(sel.dataset.filter, sel.value);
  });
  $("#tabbar").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) switchTab(b.dataset.tab);
  });
  $("#panel").addEventListener("click", (e) => {
    const t = e.target;
    const act = t.closest("[data-act]")?.dataset.act;
    if (act === "research") return search();
    if (act === "pick") return doPick();
    if (act === "others") {
      state.showOthers = true;
      return render();
    }
    const sort = t.closest("[data-sort]")?.dataset.sort;
    if (sort) {
      state.sort = sort;
      return render();
    }
    const range = t.closest("[data-range]")?.dataset.range;
    if (range && range !== state.eventsRange) {
      state.eventsRange = range;
      return search();
    }
    const card = t.closest(".card[data-id]");
    if (card && !t.closest("a")) {
      state.highlight = card.dataset.id;
      document.querySelectorAll(".card.hl").forEach((c) => c.classList.toggle("hl", c === card));
      card.classList.add("hl");
      gmap.focus(card.dataset.id);
    }
  });
  $("#panel").addEventListener("change", (e) => {
    if (e.target.id === "openOnly") state.openOnly = e.target.checked;
  });
  $("#moreBtn").addEventListener("click", () => $("#sheet").showModal());
  $("#clearRecent").addEventListener("click", () => {
    for (const t of Object.keys(TABS)) store.set(recentKey(t), []);
    toast("已清除");
  });
}

async function start() {
  bind();
  render();
  const note = $("#mapNote");
  gmap.onAuthFailure(() => {
    note.textContent = "這個網址不能載入地圖（預覽網址不在地圖金鑰的允許清單），下面的清單照常能用";
    note.hidden = false;
  });
  try {
    const cfg = await api.getConfig();
    state.mapReady = await gmap.initMap($("#map"), cfg, state.origin || DEFAULT_CENTER);
    if (!state.mapReady) {
      note.textContent = api.DEMO ? "示範模式：這裡不是真的地圖，只是點位示意" : "還沒設定地圖金鑰";
      note.hidden = false;
    }
    if (state.origin) gmap.setMe(state.origin);
    render();
  } catch (e) {
    note.textContent = `地圖載入失敗：${e.message}`;
    note.hidden = false;
  }
}

start();
