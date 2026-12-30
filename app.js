"use strict";
/* 搾乳記録 PWA — records live only in this device's localStorage.
   Structure is extensible: each record has a `type` ("pumping" for now),
   so feeding / diaper records can be added later without migrating data. */

const STORAGE_KEY = "sakunyu.records.v1";
const $ = (id) => document.getElementById(id);

/* ---------- storage ---------- */
function loadRecords() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}
function saveRecords() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}
let records = loadRecords();

/* ---------- record transfer (import/export via personal link) ----------
   Data stays in the URL fragment / clipboard, never sent to a server.
   Needed because iOS home-screen apps and browsers keep separate storage. */
function importRecords(incoming) {
  if (!Array.isArray(incoming)) return 0;
  const key = (r) => `${new Date(r.datetime).toISOString()}|${r.left}|${r.right}`;
  const existing = new Set(records.map(key));
  let added = 0;
  for (const r of incoming) {
    if (!r || !r.datetime || isNaN(new Date(r.datetime))) continue;
    const rec = {
      id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
      type: "pumping",
      datetime: new Date(r.datetime).toISOString(),
      left: Number(r.left) || 0,
      right: Number(r.right) || 0,
      durationMin: Number(r.durationMin) || null,
      inInventory: r.inInventory !== false,
      refrigerated: r.refrigerated === true,
      notes: typeof r.notes === "string" ? r.notes : "",
      used: r.used === true,
      usedAt: null,
      createdAt: new Date().toISOString(),
    };
    if (rec.left + rec.right <= 0 || existing.has(key(rec))) continue;
    records.push(rec);
    existing.add(key(rec));
    added++;
  }
  if (added) saveRecords();
  return added;
}
function decodeImport(text) {
  const m = String(text).match(/#import=([A-Za-z0-9_-]+)/) || String(text).trim().match(/^([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(decodeURIComponent(escape(atob(b64))));
}
(function importFromHash() {
  if (!location.hash.startsWith("#import=")) return;
  try { importRecords(decodeImport(location.hash)); } catch (e) { /* ignore */ }
  history.replaceState(null, "", location.pathname + location.search);
})();

let currentFilter = "all";
let editingId = null;

/* ---------- date helpers ---------- */
const pad = (n) => String(n).padStart(2, "0");
function toLocalInputValue(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function dayKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
function fmtDate(d) { return `${d.getMonth() + 1}月${d.getDate()}日（${WEEKDAYS[d.getDay()]}）`; }
function fmtTime(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fmtShort(d) { return `${d.getMonth() + 1}/${d.getDate()}`; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function addMonths(d, n) { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; }
function elapsedText(from, now) {
  const mins = Math.max(0, Math.floor((now - from) / 60000));
  if (mins < 1) return "たった今";
  if (mins < 60) return `${mins}分前`;
  const h = Math.floor(mins / 60), m = mins % 60;
  if (h < 24) return m ? `${h}時間${m}分前` : `${h}時間前`;
  const days = Math.floor(h / 24);
  return `${days}日前`;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ---------- derived data ---------- */
const total = (r) => (Number(r.left) || 0) + (Number(r.right) || 0);
const sorted = () => [...records].sort((a, b) => new Date(b.datetime) - new Date(a.datetime));
const inStock = (r) => r.inInventory && !r.used;
function expiryOf(r) {
  const d = new Date(r.datetime);
  return r.refrigerated
    ? { label: "冷蔵", until: addDays(d, 4) }
    : { label: "冷凍", until: addMonths(d, 6) };
}

/* ---------- rendering ---------- */
function recordHtml(r, { showUseButton }) {
  const d = new Date(r.datetime);
  const exp = r.inInventory ? expiryOf(r) : null;
  const over = exp && !r.used && exp.until < new Date();
  const badges = [];
  if (r.inInventory && !r.used) badges.push('<span class="badge stock">在庫中</span>');
  if (r.used) badges.push('<span class="badge used">使用済み</span>');
  if (!r.inInventory) badges.push('<span class="badge">在庫なし</span>');
  if (exp && !r.used) badges.push(`<span class="badge expiry${over ? " over" : ""}">${exp.label}・${fmtShort(exp.until)}まで目安</span>`);
  const detail = [`左 ${r.left || 0}ml`, `右 ${r.right || 0}ml`];
  if (r.durationMin) detail.push(`${r.durationMin}分`);
  return `<article class="record" data-id="${r.id}">
    <div class="record-top">
      <span class="record-time">${fmtTime(d)}</span>
      <span class="record-total">${total(r)}<span class="unit"> ml</span></span>
    </div>
    <p class="record-detail">${detail.join(" ・ ")}</p>
    ${r.notes ? `<p class="record-notes">${escapeHtml(r.notes)}</p>` : ""}
    <div class="badges">${badges.join("")}</div>
    <div class="record-actions">
      ${showUseButton && inStock(r) ? `<button class="btn btn-use" data-action="use" type="button">使った</button>` : ""}
      <button class="btn btn-edit" data-action="edit" type="button">編集</button>
    </div>
  </article>`;
}
function groupedHtml(list, opts) {
  if (!list.length) return "";
  const groups = new Map();
  for (const r of list) {
    const k = dayKey(new Date(r.datetime));
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const todayK = dayKey(new Date());
  const yestK = dayKey(addDays(new Date(), -1));
  return [...groups.entries()].map(([k, items]) => {
    const d = new Date(items[0].datetime);
    const label = k === todayK ? `今日・${fmtDate(d)}` : k === yestK ? `昨日・${fmtDate(d)}` : fmtDate(d);
    const dayTotal = items.reduce((s, r) => s + total(r), 0);
    return `<section class="date-group">
      <h3 class="date-title">${label}　${dayTotal}ml</h3>
      ${items.map((r) => recordHtml(r, opts)).join("")}
    </section>`;
  }).join("");
}

function render() {
  const now = new Date();
  const all = sorted();
  const today = all.filter((r) => dayKey(new Date(r.datetime)) === dayKey(now));
  const stock = all.filter(inStock);

  $("home-date").textContent = `今日 ・ ${fmtDate(now)}`;
  const last = all[0];
  $("home-sub").textContent = today.length
    ? `今日${today.length}回 ・ 前回 ${fmtTime(new Date(last.datetime))}（${elapsedText(new Date(last.datetime), now)}）`
    : "今日はまだ記録がありません";
  $("today-total").textContent = today.reduce((s, r) => s + total(r), 0);
  ($("today-sides") || {}).innerHTML = today.length
    ? `<span class="legend-dot legend-left"></span>左 ${today.reduce((s, r) => s + (Number(r.left) || 0), 0)}ml　<span class="legend-dot legend-right"></span>右 ${today.reduce((s, r) => s + (Number(r.right) || 0), 0)}ml`
    : "";
  $("stock-total").textContent = stock.reduce((s, r) => s + total(r), 0);
  $("stock-count").textContent = stock.length ? `在庫中 ${stock.length}件` : "";
  $("last-session").textContent = last
    ? `前回は ${fmtTime(new Date(last.datetime))}（${elapsedText(new Date(last.datetime), now)}）・ ${total(last)}ml`
    : "＋記録ボタンから最初の記録をどうぞ";

  $("home-inventory").innerHTML = stock.length
    ? groupedHtml(stock, { showUseButton: true })
    : '<div class="empty">在庫はまだありません。<br>搾乳したら記録してみましょう。</div>';

  /* graph: last 7 days */
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(now, -i);
    const dayRecs = all.filter((r) => dayKey(new Date(r.datetime)) === dayKey(d));
    const left = dayRecs.reduce((s, r) => s + (Number(r.left) || 0), 0);
    const right = dayRecs.reduce((s, r) => s + (Number(r.right) || 0), 0);
    days.push({ d, left, right, sum: left + right, count: dayRecs.length, isToday: i === 0 });
  }
  const max = Math.max(...days.map((x) => x.sum), 1);
  $("graph").innerHTML = days.map(({ d, left, right, sum, count, isToday }) => {
    const h = Math.max(3, Math.round(sum / max * 78));
    const lh = sum ? Math.round(h * left / sum) : 0;
    const rh = sum ? h - lh : 0;
    return `
    <div class="bar-col" title="${count}回・左 ${left}ml・右 ${right}ml">
      <span class="bar-val">${sum || ""}</span>
      <span class="bar-sides">${sum ? `左${left}<br>右${right}<br>${count}回` : ""}</span>
      <div class="bar${isToday ? " today" : ""}" style="height:${h}px">
        ${rh ? `<div class="bar-seg bar-right" style="height:${rh}px"></div>` : ""}
        ${lh ? `<div class="bar-seg bar-left" style="height:${lh}px"></div>` : ""}
      </div>
      <span class="bar-day${isToday ? " today" : ""}">${isToday ? "今日" : WEEKDAYS[d.getDay()]}</span>
    </div>`;
  }).join("");

  /* graph: last 30 days */
  const mdays = [];
  for (let i = 29; i >= 0; i--) {
    const d = addDays(now, -i);
    const dayRecs = all.filter((r) => dayKey(new Date(r.datetime)) === dayKey(d));
    const left = dayRecs.reduce((s, r) => s + (Number(r.left) || 0), 0);
    const right = dayRecs.reduce((s, r) => s + (Number(r.right) || 0), 0);
    mdays.push({ d, left, right, sum: left + right, count: dayRecs.length, isToday: i === 0, showLabel: i % 7 === 0 || i === 29 });
  }
  const mmax = Math.max(...mdays.map((x) => x.sum), 1);
  const mtotal = mdays.reduce((s, x) => s + x.sum, 0);
  const mdaysWith = mdays.filter((x) => x.sum > 0).length;
  if ($("month-summary")) $("month-summary").textContent = mtotal
    ? `合計 ${mtotal}ml・平均 ${Math.round(mtotal / Math.max(mdaysWith, 1))}ml/日` : "";
  if ($("month-graph")) {
    const W = 320, H = 118, PL = 30, PR = 8, PT = 12, PB = 20;
    const iw = W - PL - PR, ih = H - PT - PB;
    const X = (i) => PL + iw * i / (mdays.length - 1);
    const Y = (v) => PT + ih - ih * v / mmax;
    const pts = (key) => mdays.map((x, i) => `${X(i).toFixed(1)},${Y(x[key]).toFixed(1)}`).join(" ");
    const cmax = Math.max(...mdays.map((x) => x.count), 1);
    const cpts = mdays.map((x, i) => `${X(i).toFixed(1)},${(PT + ih - ih * x.count / cmax).toFixed(1)}`).join(" ");
    const area = `${PL},${PT + ih} ` + pts("sum") + ` ${PL + iw},${PT + ih}`;
    const labels = mdays.map((x, i) => x.showLabel || x.isToday
      ? `<text x="${X(i)}" y="${H - 4}" class="line-label" text-anchor="${i === 0 ? "start" : x.isToday ? "end" : "middle"}">${x.isToday ? "今日" : `${x.d.getMonth() + 1}/${x.d.getDate()}`}</text>` : "").join("");
    const dots = mdays.map((x, i) => x.sum
      ? `<circle cx="${X(i)}" cy="${Y(x.sum)}" r="${x.isToday ? 3.5 : 2}" class="line-dot"><title>${x.d.getMonth() + 1}/${x.d.getDate()} ${x.count}回・合計${x.sum}ml（左${x.left}・右${x.right}）</title></circle>` : "").join("");
    $("month-graph").innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="line-chart" role="img" aria-label="直近1ヶ月の搾乳量の推移">
      <line x1="${PL}" y1="${PT}" x2="${PL + iw}" y2="${PT}" class="line-grid"/>
      <line x1="${PL}" y1="${PT + ih / 2}" x2="${PL + iw}" y2="${PT + ih / 2}" class="line-grid"/>
      <line x1="${PL}" y1="${PT + ih}" x2="${PL + iw}" y2="${PT + ih}" class="line-axis"/>
      <text x="${PL - 4}" y="${PT + 3}" class="line-label" text-anchor="end">${mmax}</text>
      <text x="${PL - 4}" y="${PT + ih / 2 + 3}" class="line-label" text-anchor="end">${Math.round(mmax / 2)}</text>
      <text x="${PL - 4}" y="${PT + ih + 3}" class="line-label" text-anchor="end">0</text>
      <text x="${PL + iw}" y="${PT - 3}" class="line-label line-count-label" text-anchor="end">回数 最大${cmax}回</text>
      <polygon points="${area}" class="line-area"/>
      <polyline points="${pts("left")}" class="line-left"/>
      <polyline points="${pts("right")}" class="line-right"/>
      <polyline points="${cpts}" class="line-count"/>
      <polyline points="${pts("sum")}" class="line-total"/>
      ${dots}${labels}
    </svg>`;
  }

  const filtered = all.filter((r) =>
    currentFilter === "all" ? true :
    currentFilter === "stock" ? inStock(r) : r.used);
  const emptyMsg = currentFilter === "used"
    ? "使用済みの記録はまだありません。"
    : currentFilter === "stock"
      ? "在庫中の記録はまだありません。"
      : "記録はまだありません。<br>＋記録ボタンから追加できます。";
  $("records-list").innerHTML = filtered.length
    ? groupedHtml(filtered, { showUseButton: true })
    : `<div class="empty">${emptyMsg}</div>`;
}

/* ---------- views / tabs ---------- */
function showView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  document.querySelectorAll(".tab[data-view]").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  window.scrollTo({ top: 0 });
}
document.querySelectorAll(".tab[data-view]").forEach((t) =>
  t.addEventListener("click", () => showView(t.dataset.view)));
$("goto-records").addEventListener("click", () => showView("records"));
document.querySelectorAll(".filter").forEach((f) => f.addEventListener("click", () => {
  currentFilter = f.dataset.filter;
  document.querySelectorAll(".filter").forEach((x) => x.classList.toggle("active", x === f));
  render();
}));

/* ---------- record actions (use / edit) ---------- */
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const id = btn.closest(".record").dataset.id;
  const r = records.find((x) => x.id === id);
  if (!r) return;
  if (btn.dataset.action === "use") {
    r.used = true;
    r.usedAt = new Date().toISOString();
    saveRecords(); render();
  } else if (btn.dataset.action === "edit") {
    openForm(r);
  }
});

/* ---------- form ---------- */
function updateFormTotal() {
  $("f-total").textContent = (Number($("f-left").value) || 0) + (Number($("f-right").value) || 0);
}
["f-left", "f-right"].forEach((id) => $(id).addEventListener("input", updateFormTotal));

function openForm(record, preset) {
  editingId = record ? record.id : null;
  $("form-title").textContent = record ? "記録を編集" : "搾乳を記録";
  $("form-delete").hidden = !record;
  $("form-error").hidden = true;
  const src = record || preset || {};
  $("f-datetime").value = toLocalInputValue(src.datetime ? new Date(src.datetime) : new Date());
  $("f-left").value = src.left ?? "";
  $("f-right").value = src.right ?? "";
  $("f-duration").value = src.durationMin ?? "";
  $("f-inventory").checked = src.inInventory !== false;
  $("f-refrigerated").checked = src.refrigerated === true; /* default OFF: frozen */
  $("f-notes").value = src.notes || "";
  updateFormTotal();
  $("form-overlay").hidden = false;
  document.body.style.overflow = "hidden";
}
function closeForm() {
  $("form-overlay").hidden = true;
  document.body.style.overflow = "";
}
$("add-btn").addEventListener("click", () => openForm(null));
$("form-close").addEventListener("click", closeForm);
$("form-overlay").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeForm(); });

$("record-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const left = Number($("f-left").value) || 0;
  const right = Number($("f-right").value) || 0;
  if (left + right <= 0) { $("form-error").hidden = false; return; }
  const data = {
    type: "pumping",
    datetime: new Date($("f-datetime").value).toISOString(),
    left, right,
    durationMin: Number($("f-duration").value) || null,
    inInventory: $("f-inventory").checked,
    refrigerated: $("f-refrigerated").checked,
    notes: $("f-notes").value.trim(),
  };
  if (editingId) {
    const r = records.find((x) => x.id === editingId);
    Object.assign(r, data);
    if (!r.inInventory) { r.used = false; r.usedAt = null; }
  } else {
    records.push({
      id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
      ...data, used: false, usedAt: null, createdAt: new Date().toISOString(),
    });
  }
  saveRecords(); closeForm(); render();
});
$("form-delete").addEventListener("click", () => {
  if (!editingId) return;
  if (!confirm("この記録を削除しますか？")) return;
  records = records.filter((r) => r.id !== editingId);
  saveRecords(); closeForm(); render();
});

/* ---------- timer ---------- */
let timer = null; /* {startedAt, accumulatedMs, runningSince, interval} */
function timerElapsedMs() {
  if (!timer) return 0;
  return timer.accumulatedMs + (timer.runningSince ? Date.now() - timer.runningSince : 0);
}
function drawTimer() {
  const s = Math.floor(timerElapsedMs() / 1000);
  $("timer-time").textContent = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}
$("start-btn").addEventListener("click", () => {
  timer = { startedAt: new Date(), accumulatedMs: 0, runningSince: Date.now(), interval: null };
  $("timer-start").textContent = `${fmtTime(timer.startedAt)} から`;
  $("timer-pause").textContent = "一時停止";
  drawTimer();
  timer.interval = setInterval(drawTimer, 500);
  $("timer-overlay").hidden = false;
  document.body.style.overflow = "hidden";
});
function endTimer() {
  if (timer) clearInterval(timer.interval);
  $("timer-overlay").hidden = true;
  document.body.style.overflow = "";
}
$("timer-pause").addEventListener("click", () => {
  if (!timer) return;
  if (timer.runningSince) {
    timer.accumulatedMs += Date.now() - timer.runningSince;
    timer.runningSince = null;
    $("timer-pause").textContent = "再開する";
  } else {
    timer.runningSince = Date.now();
    $("timer-pause").textContent = "一時停止";
  }
  drawTimer();
});
$("timer-cancel").addEventListener("click", () => { endTimer(); timer = null; });
$("timer-finish").addEventListener("click", () => {
  const minutes = Math.max(1, Math.round(timerElapsedMs() / 60000));
  const startedAt = timer.startedAt;
  endTimer(); timer = null;
  openForm(null, { datetime: startedAt.toISOString(), durationMin: minutes });
});

/* ---------- seasonal background ---------- */
if (new Date().getMonth() === 11) document.body.classList.add("xmas");

/* ---------- install prompt ---------- */
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  $("install-wrap").hidden = false;
});
$("install-btn").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $("install-wrap").hidden = true;
});

/* ---------- service worker ---------- */
if ("serviceWorker" in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js")
      .then((reg) => reg.update())
      .catch(() => {});
  });
}

render();
setInterval(render, 60000); /* keep "○分前" fresh */

/* ---------- transfer UI ---------- */
$("import-btn").addEventListener("click", () => {
  const msg = $("transfer-msg");
  msg.hidden = false;
  try {
    const added = importRecords(decodeImport($("import-text").value));
    msg.textContent = added ? `${added}件の記録を取り込みました。` : "取り込める新しい記録がありませんでした（すでに取り込み済みかもしれません）。";
    if (added) { $("import-text").value = ""; render(); }
  } catch (e) {
    msg.textContent = "リンクを読み取れませんでした。引き継ぎリンクをそのまま貼ってください。";
  }
});
$("export-btn").addEventListener("click", async () => {
  const msg = $("transfer-msg");
  msg.hidden = false;
  const data = records.map((r) => ({
    datetime: r.datetime, left: r.left, right: r.right,
    durationMin: r.durationMin, inInventory: r.inInventory,
    refrigerated: r.refrigerated, notes: r.notes, used: r.used,
  }));
  const code = btoa(unescape(encodeURIComponent(JSON.stringify(data))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const link = `${location.origin}${location.pathname}#import=${code}`;
  try {
    await navigator.clipboard.writeText(link);
    msg.textContent = "引き継ぎリンクをコピーしました。移したい先で開くか、貼って取り込んでください。";
  } catch (e) {
    $("import-text").value = link;
    msg.textContent = "上の欄に引き継ぎリンクを出しました。長押しでコピーしてください。";
  }
});
