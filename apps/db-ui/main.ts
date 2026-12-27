import { type CdekDeltaResponse, defaultCdekRange, validCdekDeltaResponse } from "./features/cdek/cdek";
import { initDemoTab } from "./features/demo/demo";
import {
  AMO_STATUS_PRESETS,
  amoStatusLabel,
  type CdekHangsCheckResponse,
  type CdekHangsSettingsResponse,
  type CdekSkippedLead,
  cdekStatusLabel,
  type CdekStuckLead,
  DEFAULT_HANGS_UI_SETTINGS,
  filterHangsLeads,
  type HangsUiSettings,
  type HangsWatchLead,
  parseAmoStatusIds,
  parseCdekCodeList,
  parseTelegramChatIds,
  toggleHangsWatchlist,
  validHangsCheckResponse,
  validHangsSettingsResponse,
  validHangsUiSettings,
  validHangsWatchlist,
} from "./features/hangs/hangs";
import {
  applyDedupe,
  dateTime,
  type DedupeMode,
  dedupeMode,
  DEFAULT_SETTINGS,
  detailCsv,
  filterRows,
  formatMskDateTimeLocal,
  type KpiReportRow,
  managerId,
  managerName,
  managerStorageValue,
  normalizeLeadId,
  parseMskDateTimeLocal,
  rateKopecks,
  type Settings,
  stageName,
  summarize,
  summaryCsv,
  type SummaryRow,
  validSettings,
} from "./features/kpi/kpi";
import { createCalendarPicker } from "./lib/calendar";
import { RealtimeClient } from "./lib/realtime";

const STORAGE_KEY = "gerda.db-ui.settings.v1";
const HANGS_STORAGE_KEY = "gerda.db-ui.cdek-hangs.v1";
const HANGS_WATCH_STORAGE_KEY = "gerda.db-ui.cdek-hangs.watchlist.v1";
const TOKEN_KEY = "gerda.db-ui.token.v1";
const THEME_KEY = "gerda.db-ui.theme.v1";
const SIDEBAR_KEY = "gerda.db-ui.sidebar.v1";
const GUEST_PARAM = "g";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => el<HTMLInputElement>(id);
const sel = (id: string) => el<HTMLSelectElement>(id);
const btn = (id: string) => el<HTMLButtonElement>(id);
const money = (v: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(v);

type SortKey =
  "id" | "leadId" | "responsible" | "statusUser" | "stage" | "price" | "rate" | "leadCreatedAt" | "kpiReachedAt";
type HangsSortKey = "leadId" | "statusId" | "trackcode" | "cdekStatus" | "statusDate" | "duration";

let token = "";
let session = 0;
let guestMode = false;
let guestLabel = "";
let settings: Settings = structuredClone(DEFAULT_SETTINGS);
let rows: KpiReportRow[] = [];
let periodRows: KpiReportRow[] = [];
let counted: KpiReportRow[] = [];
let duplicates = new Set<number>();
let page = 0;
let pageSize = 50;
let loaded = false;
let cdekLoaded = false;
let cdekLoading = false;
let hangsCheckResult: CdekHangsCheckResponse | null = null;
let hangsLoading = false;
let hangsSettingsLoaded = false;
let hangsSettingsSaving = false;
let hangsUiSettings: HangsUiSettings = structuredClone(DEFAULT_HANGS_UI_SETTINGS);
let hangsWatchlist: HangsWatchLead[] = [];
let hangsSearch = "";
let hangsSortKey: HangsSortKey = "duration";
let hangsSortDir: 1 | -1 = -1;
let activeHangsTab: "check" | "watch" | "skipped" | "cron" = "check";
let activeTab: "kpi" | "cdek" | "hangs" | "demo" = "kpi";
let detailSearch = "";
let detailStage = "";
let detailManager = "";
let detailDupsOnly = false;
let sortKey: SortKey | "" = "";
let sortDir: 1 | -1 = -1;
let resetTimer: number | undefined;
let deleteConfirmBtn: HTMLButtonElement | null = null;
let deleteConfirmTimer: number | undefined;
let kpiAddSaving = false;

const realtime = new RealtimeClient({
  onAuthError: (message) => logout(message),
});

// Theme
function setTheme(theme: "dark" | "light") {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {}
}
try {
  const savedTheme = localStorage.getItem(THEME_KEY);
  if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
} catch {}
btn("theme-toggle").addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
});

function closeMobileNav() {
  el("sidebar").classList.remove("open");
  el("sidebar-backdrop").hidden = true;
}
function setSidebarCollapsed(collapsed: boolean) {
  el("workspace").classList.toggle("sidebar-collapsed", collapsed);
  btn("sidebar-toggle").title = collapsed ? "Развернуть панель" : "Свернуть панель";
  btn("sidebar-toggle").setAttribute("aria-label", btn("sidebar-toggle").title);
  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0");
  } catch {}
}
try {
  if (localStorage.getItem(SIDEBAR_KEY) === "1") setSidebarCollapsed(true);
} catch {}
btn("sidebar-toggle").addEventListener("click", () => {
  setSidebarCollapsed(!el("workspace").classList.contains("sidebar-collapsed"));
});
btn("mobile-nav-btn").addEventListener("click", () => {
  const open = el("sidebar").classList.toggle("open");
  el("sidebar-backdrop").hidden = !open;
});
el("sidebar-backdrop").addEventListener("click", closeMobileNav);

// Guest / Storage init
function decodeBase64Url(value: string): string {
  const padded = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
}
function guestPayload(value: string): { manager: string; settings: unknown } | null {
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "g1") return null;
  try {
    const parsed = JSON.parse(decodeBase64Url(parts[1])) as { m?: unknown; s?: unknown } | null;
    return parsed && typeof parsed.m === "string" && parsed.m ? { manager: parsed.m, settings: parsed.s } : null;
  } catch {
    return null;
  }
}

const guestParam = new URLSearchParams(location.search).get(GUEST_PARAM) ?? "";
const guestInfo = guestParam ? guestPayload(guestParam) : null;
if (guestInfo) {
  guestMode = true;
  token = guestParam;
  settings = validSettings(guestInfo.settings)
    ? structuredClone(guestInfo.settings)
    : structuredClone(DEFAULT_SETTINGS);
  guestLabel = managerName(guestInfo.manager, settings);
} else {
  try {
    token = localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {}
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed: unknown = JSON.parse(saved);
      if (!validSettings(parsed)) throw new Error();
      settings = parsed;
    }
  } catch {
    setSettingsStatus("Не удалось прочитать настройки браузера. Используются исходные.", "err");
  }
  try {
    const savedHangs = localStorage.getItem(HANGS_STORAGE_KEY);
    if (savedHangs) {
      const parsed: unknown = JSON.parse(savedHangs);
      if (validHangsUiSettings(parsed)) hangsUiSettings = parsed;
    }
  } catch {}
  try {
    const savedWatch = localStorage.getItem(HANGS_WATCH_STORAGE_KEY);
    if (savedWatch) {
      const parsed: unknown = JSON.parse(savedWatch);
      if (validHangsWatchlist(parsed)) {
        hangsWatchlist = parsed.map((item) => ({ ...item, statusDate: item.statusDate ?? null }));
      }
    }
  } catch {}
}

// Date helpers (MSK calendar)
const mskToday = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const shiftDay = (iso: string, d: number) => {
  const [y, m, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day + d)).toISOString().slice(0, 10);
};
const monthBound = (iso: string, offset: number, end: boolean) => {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset + (end ? 1 : 0), end ? 0 : 1)).toISOString().slice(0, 10);
};
const today = mskToday();
inp("from").value = today;
inp("to").value = today;
let filters = { from: today, to: today, manager: "" };

function splitDt(ts: number | null) {
  if (ts === null) return null;
  const parts = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ts * 1000));
  const p = (t: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === t)?.value ?? "";
  return {
    date: `${p("day")}.${p("month")}.${p("year")}`,
    time: `${p("hour")}:${p("minute")}:${p("second")}`,
  };
}

function toast(text: string, tone: "ok" | "err" = "ok") {
  const node = document.createElement("div");
  node.className = `toast toast-${tone}`;
  node.textContent = text;
  el("toast-root").append(node);
  setTimeout(() => node.remove(), 3000);
}

const kpiCalendar = createCalendarPicker({
  host: el("kpi-calendar"),
  fromInput: inp("from"),
  toInput: inp("to"),
  presets: () => {
    const cur = mskToday();
    const yest = shiftDay(cur, -1);
    return [
      { label: "Сегодня", from: cur, to: cur },
      { label: "Вчера", from: yest, to: yest },
      { label: "7 дней", from: shiftDay(cur, -6), to: cur },
      { label: "Этот месяц", from: monthBound(cur, 0, false), to: cur },
      { label: "Прошлый месяц", from: monthBound(cur, -1, false), to: monthBound(cur, -1, true) },
    ];
  },
  onChange: () => applyFilters(),
});

const cdekCalendar = createCalendarPicker({
  host: el("cdek-calendar"),
  fromInput: inp("cdek-from"),
  toInput: inp("cdek-to"),
  presets: () => {
    const cur = mskToday();
    const def = defaultCdekRange();
    return [
      { label: "2 прошлых мес.", from: def.from, to: def.to },
      { label: "Прошлый месяц", from: monthBound(cur, -1, false), to: monthBound(cur, -1, true) },
      { label: "Этот месяц", from: monthBound(cur, 0, false), to: cur },
      { label: "Этот год", from: `${cur.slice(0, 4)}-01-01`, to: cur },
    ];
  },
  onChange: () => void loadCdek(),
});

function syncKpiPresets() {
  kpiCalendar.sync();
}

function syncCdekPresets() {
  cdekCalendar.sync();
}

// Helpers
function setError(id: string, msg = "") {
  el(id).textContent = msg;
  el(id).hidden = !msg;
}
function cdekError(msg = "") {
  el("cdek-error-text").textContent = msg;
  el("cdek-error").hidden = !msg;
}
function hangsError(msg = "") {
  el("hangs-error-text").textContent = msg;
  el("hangs-error").hidden = !msg;
}
function hangsCronError(msg = "") {
  setError("hangs-cron-error", msg);
}
const area = (id: string) => el<HTMLTextAreaElement>(id);
function setSettingsStatus(msg = "", tone: "ok" | "err" | "" = "") {
  const s = el("settings-status");
  s.textContent = msg;
  s.className = `muted small ${tone === "ok" ? "status-ok" : tone === "err" ? "status-err" : ""}`;
}
function cell(row: HTMLTableRowElement, value: string | number, numeric = false, cls = "") {
  const td = row.insertCell();
  td.textContent = String(value);
  if (numeric || cls) td.className = [numeric ? "number" : "", cls].filter(Boolean).join(" ");
  return td;
}
function emptyRow(body: HTMLTableSectionElement, cols: number, text = "За выбранный период записей нет.") {
  const td = body.insertRow().insertCell();
  td.colSpan = cols;
  td.className = "empty";
  td.textContent = text;
}
function badge(text: string, cls: string) {
  const span = document.createElement("span");
  span.className = `badge ${cls}`;
  span.textContent = text;
  return span;
}
function stageBadgeClass(stage: string) {
  if (stage === "visit") return "badge-info";
  if (stage === "payment") return "badge-accent";
  if (stage === "delivery") return "badge-purple";
  return "badge-neutral";
}
function mgrShort(value: string) {
  const m = settings.managers.find((x) => x.id === value || x.alias === value);
  return m
    ? { name: m.name, id: m.id, showId: m.name !== m.id }
    : { name: value || "Не указан", id: value, showId: false };
}
function renderMgrCell(row: HTMLTableRowElement, value: string) {
  const td = row.insertCell();
  const m = mgrShort(value);
  td.append(document.createTextNode(m.name));
  if (m.showId) {
    td.title = `${m.name} (${m.id})`;
    const sub = document.createElement("span");
    sub.className = "sub mono";
    sub.textContent = m.id;
    td.append(sub);
  }
}

// Tabs & CDEK
function makeSvg(paths: string, filled = false) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", filled ? "currentColor" : "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths);
  svg.append(path);
  return svg;
}

const STAR_PATH = "M12 2.5l2.9 5.88 6.5.94-4.7 4.58 1.11 6.47L12 17.3l-5.81 3.07 1.11-6.47-4.7-4.58 6.5-.94L12 2.5Z";
const CLOSE_PATH = "M18 6L6 18M6 6l12 12";

function showHangsTab(name: "check" | "watch" | "skipped" | "cron") {
  activeHangsTab = name;
  const tabs: ("check" | "watch" | "skipped" | "cron")[] = ["check", "watch", "skipped", "cron"];
  for (const t of tabs) {
    el(`hangs-pane-${t}`).hidden = t !== name;
    const b = btn(`hangs-subtab-${t}-btn`);
    b.classList.toggle("active", t === name);
    b.setAttribute("aria-selected", String(t === name));
  }
}

const TAB_TITLES: Record<"kpi" | "cdek" | "hangs" | "demo", string> = {
  kpi: "KPI менеджеров",
  cdek: "Стоимость СДЭК",
  hangs: "Зависания СДЭК",
  demo: "WebSocket",
};

function showTab(name: "kpi" | "cdek" | "hangs" | "demo") {
  if (guestMode && name !== "kpi") return;
  activeTab = name;
  closeMobileNav();
  el("topbar-title").textContent = TAB_TITLES[name];
  el("hangs-subtabs").hidden = name !== "hangs";
  el("kpi-topbar-actions").hidden = name !== "kpi" || guestMode;
  el("tab-kpi").hidden = name !== "kpi";
  el("tab-cdek").hidden = name !== "cdek";
  el("tab-hangs").hidden = name !== "hangs";
  el("tab-demo").hidden = name !== "demo";
  btn("tab-kpi-btn").classList.toggle("active", name === "kpi");
  btn("tab-cdek-btn").classList.toggle("active", name === "cdek");
  btn("tab-hangs-btn").classList.toggle("active", name === "hangs");
  btn("tab-demo-btn").classList.toggle("active", name === "demo");
  if (name === "cdek" && !cdekLoaded && !cdekLoading) {
    const range = defaultCdekRange();
    inp("cdek-from").value = range.from;
    inp("cdek-to").value = range.to;
    syncCdekPresets();
    void loadCdek();
  }
  if (name === "hangs") {
    syncHangsControls();
    renderHangsWatchlist();
    if (!hangsSettingsLoaded) void loadHangsSettings();
  }
}

function showCdek(data: CdekDeltaResponse) {
  el("cdek-report").hidden = false;
  el("cdek-stored").textContent = data.storedDelta === null ? "Не рассчитана" : `${money(data.storedDelta)} ₽`;
  el("cdek-max").textContent = data.maxAddition === null ? "Не задан" : `${money(data.maxAddition)} ₽`;
  el("cdek-final").textContent = `${money(data.finalAddition)} ₽`;
  const { calculation } = data;
  el("cdek-total").textContent = `${money(calculation.total.averageDelta)} ₽`;
  const months = calculation.months;
  const rangeLabel =
    months.length > 1 ? `${months[0].label} — ${months[months.length - 1].label}` : (months[0]?.label ?? "Нет данных");
  el("cdek-period").textContent = `${rangeLabel} · Сделок: ${calculation.total.dealsCount}`;
  const body = el<HTMLTableSectionElement>("cdek-months-body");
  body.replaceChildren();
  if (!calculation.months.length) emptyRow(body, 8);
  const tone = (v: number) => (v > 0 ? "num-pos" : v < 0 ? "num-neg" : "");
  for (const m of calculation.months) {
    const tr = body.insertRow();
    cell(tr, m.label);
    cell(tr, m.dealsCount, true);
    cell(tr, money(m.clientDelivery), true);
    cell(tr, money(m.companyDelivery), true);
    cell(tr, money(m.companyReturn), true);
    cell(tr, money(m.companyTotal), true);
    cell(tr, money(m.delta), true, tone(m.delta));
    cell(tr, money(m.averageDelta), true, tone(m.averageDelta));
  }
  const t = calculation.total;
  const sub = body.insertRow();
  sub.className = "subtotal";
  cell(sub, "Итого");
  cell(sub, t.dealsCount, true);
  cell(sub, money(t.clientDelivery), true);
  cell(sub, money(t.companyDelivery), true);
  cell(sub, money(t.companyReturn), true);
  cell(sub, money(t.companyTotal), true);
  cell(sub, money(t.delta), true, tone(t.delta));
  cell(sub, money(t.averageDelta), true, tone(t.averageDelta));
}

async function loadCdek() {
  if (!token || cdekLoading) return;
  const currentSession = session;
  const from = inp("cdek-from").value;
  const to = inp("cdek-to").value;
  if (!from || !to) {
    cdekError("Укажите обе даты.");
    return;
  }
  if (from > to) {
    cdekError("Дата начала должна быть не позже даты окончания.");
    return;
  }
  cdekLoading = true;
  btn("cdek-submit").disabled = true;
  cdekError();
  el("cdek-status").textContent = "Расчёт дельты…";
  try {
    const res = await fetch(`/web/db_ui/cdek-delta?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    });
    if (currentSession !== session) return;
    if (res.status === 401) {
      logout("Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) throw new Error(`Не удалось загрузить данные (HTTP ${res.status}).`);
    const data: unknown = await res.json();
    if (!validCdekDeltaResponse(data)) throw new Error("Сервер вернул данные в неожиданном формате.");
    if (currentSession !== session) return;
    cdekLoaded = true;
    showCdek(data);
    el("cdek-status").textContent = `Рассчитано ${dateTime(Math.floor(Date.now() / 1000))} МСК`;
  } catch (err) {
    if (currentSession !== session) return;
    cdekError(err instanceof Error ? err.message : "Ошибка загрузки данных.");
    el("cdek-status").textContent = cdekLoaded
      ? "Не удалось обновить. Показан прошлый расчёт."
      : "Данные не загружены.";
  } finally {
    cdekLoading = false;
    btn("cdek-submit").disabled = false;
  }
}

// CDEK Hangs
function saveHangsUiSettings() {
  try {
    localStorage.setItem(HANGS_STORAGE_KEY, JSON.stringify(hangsUiSettings));
  } catch {}
}

function saveHangsWatchlist() {
  try {
    localStorage.setItem(HANGS_WATCH_STORAGE_KEY, JSON.stringify(hangsWatchlist));
  } catch {}
}

function toggleHangsWatch(lead: CdekStuckLead | CdekSkippedLead) {
  hangsWatchlist = toggleHangsWatchlist(hangsWatchlist, lead);
  saveHangsWatchlist();
  if (hangsCheckResult) renderHangsReport();
  else renderHangsWatchlist();
}

function hangsWatchButton(lead: CdekStuckLead | CdekSkippedLead) {
  const watched = hangsWatchlist.some((item) => item.leadId === lead.leadId);
  const b = document.createElement("button");
  b.type = "button";
  b.className = watched ? "watch-btn active" : "watch-btn";
  b.append(makeSvg(STAR_PATH, watched));
  b.title = watched ? "Убрать из списка «На контроль»" : "Добавить в список «На контроль»";
  b.setAttribute("aria-pressed", String(watched));
  b.setAttribute("aria-label", b.title);
  b.addEventListener("click", () => toggleHangsWatch(lead));
  return b;
}

function appendHangsLeadCells(row: HTMLTableRowElement, lead: HangsWatchLead, now: number, domain: string) {
  const watchTd = row.insertCell();
  watchTd.className = "watch-cell";
  watchTd.append(hangsWatchButton(lead));

  const leadTd = row.insertCell();
  const amoLink = document.createElement("a");
  amoLink.href = `https://${domain}/leads/detail/${lead.leadId}`;
  amoLink.target = "_blank";
  amoLink.rel = "noopener noreferrer";
  amoLink.textContent = `${lead.name || lead.leadId} ↗`;
  leadTd.append(amoLink);
  const idSub = document.createElement("span");
  idSub.className = "sub mono";
  idSub.textContent = `#${lead.leadId}`;
  leadTd.append(idSub);

  row
    .insertCell()
    .append(badge(amoStatusLabel(lead.statusId), lead.statusId === 30999157 ? "badge-warn" : "badge-neutral"));

  const trackTd = row.insertCell();
  const trackLink = document.createElement("a");
  trackLink.className = "mono";
  trackLink.href = `https://lk.cdek.ru/order-history/${encodeURIComponent(lead.trackcode)}/view`;
  trackLink.target = "_blank";
  trackLink.rel = "noopener noreferrer";
  trackLink.textContent = `${lead.trackcode} ↗`;
  trackTd.append(trackLink);

  cell(row, lead.cdekStatus || "—");

  const dtTd = row.insertCell();
  const dt = lead.statusDate === null ? null : splitDt(Math.floor(lead.statusDate / 1000));
  if (!dt) dtTd.textContent = "—";
  else {
    dtTd.append(document.createTextNode(dt.date));
    const t = document.createElement("span");
    t.className = "sub";
    t.textContent = dt.time;
    dtTd.append(t);
  }

  if (lead.statusDate === null) {
    cell(row, "—", true);
  } else {
    const totalHours = Math.max(0, Math.floor((now - lead.statusDate) / 3_600_000));
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    cell(row, `${days} д ${hours} ч`, true, days >= 6 ? "num-neg" : "");
  }
}

function renderHangsWatchlist() {
  const body = el<HTMLTableSectionElement>("hangs-watch-body");
  body.replaceChildren();
  const countTag = el("hangs-subtab-watch-count");
  countTag.textContent = String(hangsWatchlist.length);
  countTag.hidden = hangsWatchlist.length === 0;
  el("hangs-watch-note").textContent = hangsWatchlist.length ? `Сделок: ${hangsWatchlist.length}` : "";
  if (!hangsWatchlist.length) {
    emptyRow(body, 7, "Список «На контроль» пуст. Отметьте сделку звёздочкой на вкладке «Проверка».");
    return;
  }
  const domain = hangsCheckResult?.amoDomain || "gerda.amocrm.ru";
  const now = Date.now();
  for (const lead of hangsWatchlist) {
    const tr = body.insertRow();
    appendHangsLeadCells(tr, lead, now, domain);
  }
}

function renderHangsSkipped() {
  if (!hangsCheckResult) return;
  const skipped = hangsCheckResult.skippedLeads ?? [];
  btn("hangs-subtab-skipped-btn").hidden = skipped.length === 0;
  el("hangs-subtab-skipped-count").textContent = String(skipped.length);
  if (skipped.length === 0 && activeHangsTab === "skipped") showHangsTab("check");
  el("hangs-skipped-note").textContent = skipped.length ? `Пропущено: ${skipped.length}` : "";
  const body = el<HTMLTableSectionElement>("hangs-skipped-body");
  body.replaceChildren();
  if (!skipped.length) return;
  const domain = hangsCheckResult.amoDomain || "gerda.amocrm.ru";
  for (const lead of skipped) {
    const tr = body.insertRow();
    appendHangsLeadCells(tr, { ...lead, statusDate: null }, hangsCheckResult.checkedAt, domain);
  }
}

function syncHangsThresholdPresets() {
  const host = el("hangs-threshold-presets");
  host.replaceChildren();
  for (const days of [0, 1, 3, 5, 7, 14]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = hangsUiSettings.thresholdDays === days ? "preset-btn active" : "preset-btn";
    b.textContent = days === 0 ? "Все" : `${days}д`;
    b.addEventListener("click", () => {
      hangsUiSettings = { ...hangsUiSettings, thresholdDays: days };
      inp("hangs-threshold").value = String(days);
      saveHangsUiSettings();
      syncHangsThresholdPresets();
      if (hangsCheckResult) renderHangsReport();
    });
    host.append(b);
  }
}

function renderAmoChips(hostId: string, selectedIds: number[], onToggle: (id: number) => void) {
  const host = el(hostId);
  host.replaceChildren();
  const selected = new Set(selectedIds);
  for (const item of AMO_STATUS_PRESETS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = selected.has(item.id) ? "preset-btn active" : "preset-btn";
    b.textContent = item.label;
    b.title = `ID: ${item.id}`;
    b.addEventListener("click", () => onToggle(item.id));
    host.append(b);
  }
}

function syncHangsAmoChips() {
  renderAmoChips("hangs-amo-chips", hangsUiSettings.amoStatuses, (id) => {
    const next = hangsUiSettings.amoStatuses.includes(id)
      ? hangsUiSettings.amoStatuses.filter((item) => item !== id)
      : [...hangsUiSettings.amoStatuses, id];
    if (next.length === 0) {
      toast("Выберите хотя бы один статус amoCRM", "err");
      return;
    }
    hangsUiSettings = { ...hangsUiSettings, amoStatuses: next };
    inp("hangs-amo-statuses").value = next.join(", ");
    saveHangsUiSettings();
    syncHangsAmoChips();
    if (hangsCheckResult) renderHangsReport();
  });
}

function syncHangsCronPresets() {
  const host = el("hangs-cron-presets");
  const current = inp("hangs-cron-expr").value.trim();
  host.replaceChildren();
  const presets = [
    { label: "09:45 ежедневно", cron: "45 9 * * *" },
    { label: "09:45 будни", cron: "45 9 * * 1-5" },
    { label: "09:45 и 16:00", cron: "45 9,16 * * *" },
    { label: "Каждые 4 часа", cron: "0 */4 * * *" },
  ];
  for (const preset of presets) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = current === preset.cron ? "preset-btn active" : "preset-btn";
    b.textContent = preset.label;
    b.addEventListener("click", () => {
      inp("hangs-cron-expr").value = preset.cron;
      syncHangsCronPresets();
    });
    host.append(b);
  }
}

function syncHangsCronAmoChips() {
  const current = parseAmoStatusIds(inp("hangs-cron-amo").value) ?? [];
  renderAmoChips("hangs-cron-amo-chips", current, (id) => {
    const parsed = parseAmoStatusIds(inp("hangs-cron-amo").value) ?? [];
    const next = parsed.includes(id) ? parsed.filter((item) => item !== id) : [...parsed, id];
    if (next.length === 0) {
      toast("Для крона нужен хотя бы один статус amoCRM", "err");
      return;
    }
    inp("hangs-cron-amo").value = next.join(", ");
    syncHangsCronAmoChips();
  });
}

function syncHangsControls() {
  inp("hangs-threshold").value = String(hangsUiSettings.thresholdDays);
  inp("hangs-amo-statuses").value = hangsUiSettings.amoStatuses.join(", ");
  inp("hangs-cdek-statuses").value = hangsUiSettings.cdekStatuses.join(", ");
  syncHangsThresholdPresets();
  syncHangsAmoChips();
}

function readHangsUiFromInputs(): boolean {
  const threshold = Number(inp("hangs-threshold").value.trim());
  if (!Number.isFinite(threshold) || threshold < 0) {
    hangsError("Укажите корректный порог дней (0 или больше).");
    return false;
  }
  const amoStatuses = parseAmoStatusIds(inp("hangs-amo-statuses").value);
  if (!amoStatuses || amoStatuses.length === 0) {
    hangsError("Укажите хотя бы один числовой ID статуса amoCRM.");
    return false;
  }
  const cdekStatuses = parseCdekCodeList(inp("hangs-cdek-statuses").value);
  if (!cdekStatuses) {
    hangsError("Коды статусов СДЭК должны быть числами (например: 3, 4/20, 12).");
    return false;
  }
  hangsError();
  hangsUiSettings = { thresholdDays: threshold, amoStatuses, cdekStatuses };
  saveHangsUiSettings();
  syncHangsThresholdPresets();
  syncHangsAmoChips();
  return true;
}

function renderHangsCdekChips() {
  const host = el("hangs-cdek-chips");
  host.replaceChildren();
  const resetBtn = btn("hangs-cdek-reset");
  if (!hangsCheckResult) {
    resetBtn.hidden = true;
    return;
  }
  const counts = new Map<string, number>();
  for (const lead of hangsCheckResult.leads) {
    const code = lead.cdekStatusCode || "—";
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const selected = new Set(hangsUiSettings.cdekStatuses);
  resetBtn.hidden = selected.size === 0;
  if (!counts.size) return;

  for (const [code, cnt] of [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru", { numeric: true }),
  )) {
    if (code === "—") continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = selected.has(code) ? "status-tile active" : "status-tile";
    const name = document.createElement("span");
    name.className = "status-tile-name";
    name.textContent = cdekStatusLabel(code);
    const num = document.createElement("span");
    num.className = "status-tile-cnt";
    num.textContent = String(cnt);
    b.append(name, num);
    b.title = cdekStatusLabel(code);
    b.addEventListener("click", () => {
      const next = selected.has(code)
        ? hangsUiSettings.cdekStatuses.filter((item) => item !== code)
        : [...hangsUiSettings.cdekStatuses, code];
      hangsUiSettings = { ...hangsUiSettings, cdekStatuses: next };
      inp("hangs-cdek-statuses").value = next.join(", ");
      saveHangsUiSettings();
      renderHangsReport();
    });
    host.append(b);
  }
}

function renderHangsReport() {
  if (!hangsCheckResult) return;
  el("hangs-idle-hint").hidden = true;
  el("hangs-report").hidden = false;
  const now = hangsCheckResult.checkedAt;
  const matched = filterHangsLeads(hangsCheckResult.leads, hangsUiSettings, now);
  const checkCount = el("hangs-subtab-check-count");
  checkCount.textContent = String(matched.length);
  checkCount.hidden = false;
  const returned = matched.filter((lead) => lead.statusId === 30999157);
  const direct = matched.filter((lead) => lead.statusId !== 30999157);

  el("hangs-total-stuck").textContent = String(matched.length);
  el("hangs-direct-count").textContent = String(direct.length);
  el("hangs-return-count").textContent = String(returned.length);
  el("hangs-total-active").textContent = String(hangsCheckResult.leads.length);

  renderHangsCdekChips();

  const q = hangsSearch.trim().toLowerCase();
  let visible = matched.filter((lead) => {
    if (!q) return true;
    return [lead.leadId, lead.name, lead.trackcode, lead.cdekStatus, amoStatusLabel(lead.statusId)]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });

  visible = [...visible].sort((a, b) => {
    switch (hangsSortKey) {
      case "leadId":
        return (a.leadId - b.leadId) * hangsSortDir;
      case "statusId":
        return (a.statusId - b.statusId) * hangsSortDir;
      case "trackcode":
        return a.trackcode.localeCompare(b.trackcode, "ru") * hangsSortDir;
      case "cdekStatus":
        return a.cdekStatus.localeCompare(b.cdekStatus, "ru") * hangsSortDir;
      case "statusDate":
        return (a.statusDate - b.statusDate) * hangsSortDir;
      case "duration":
        return (now - a.statusDate - (now - b.statusDate)) * hangsSortDir;
    }
  });

  for (const b of el("hangs-head").querySelectorAll<HTMLButtonElement>(".sort-btn")) {
    if (b.dataset.sort === hangsSortKey) b.dataset.dir = hangsSortDir === 1 ? "asc" : "desc";
    else delete b.dataset.dir;
  }

  el("hangs-table-note").textContent = `Показано: ${visible.length} из ${matched.length}`;

  const body = el<HTMLTableSectionElement>("hangs-body");
  body.replaceChildren();
  const domain = hangsCheckResult.amoDomain || "gerda.amocrm.ru";
  if (!visible.length) {
    emptyRow(body, 7, matched.length ? "По поисковому запросу сделок не найдено." : "Зависших сделок выше порога нет.");
  } else {
    for (const lead of visible) {
      const tr = body.insertRow();
      appendHangsLeadCells(tr, lead, now, domain);
    }
  }

  renderHangsSkipped();
  renderHangsWatchlist();
}

async function runHangsCheck() {
  if (!token || hangsLoading) return;
  if (!readHangsUiFromInputs()) return;
  const currentSession = session;
  hangsLoading = true;
  btn("hangs-check-btn").disabled = true;
  hangsError();
  el("hangs-status").textContent = "Проверка сделок в amoCRM…";
  try {
    const query = encodeURIComponent(hangsUiSettings.amoStatuses.join(","));
    const res = await fetch(`/web/db_ui/cdek-hangs?amoStatuses=${query}`, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60000),
    });
    if (currentSession !== session) return;
    if (res.status === 401) {
      logout("Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as { message?: unknown } | null;
      const msg = typeof payload?.message === "string" ? payload.message : `Ошибка проверки (HTTP ${res.status}).`;
      throw new Error(msg);
    }
    const data: unknown = await res.json();
    if (!validHangsCheckResponse(data)) throw new Error("Сервер вернул данные в неожиданном формате.");
    if (currentSession !== session) return;
    hangsCheckResult = data;
    renderHangsReport();
    el("hangs-status").textContent = `Проверено ${dateTime(Math.floor(data.checkedAt / 1000))}`;
  } catch (err) {
    if (currentSession !== session) return;
    hangsError(err instanceof Error ? err.message : "Ошибка выполнения проверки.");
    el("hangs-status").textContent = hangsCheckResult ? "Ошибка обновления. Показаны прошлые данные." : "Не проверено.";
  } finally {
    hangsLoading = false;
    btn("hangs-check-btn").disabled = false;
  }
}

function showHangsSettings(data: CdekHangsSettingsResponse) {
  const { settings: s, nextRunAt, lastRun } = data;
  inp("hangs-cron-enabled").checked = s.enabled;
  inp("hangs-cron-expr").value = s.cron;
  inp("hangs-cron-threshold").value = String(s.thresholdDays);
  inp("hangs-cron-amo").value = s.amoStatuses.join(", ");
  inp("hangs-cron-cdek").value = s.cdekStatuses.join(", ");
  area("hangs-cron-chats").value = s.chatIds.join(", ");
  syncHangsCronPresets();
  syncHangsCronAmoChips();

  el("hangs-subtab-cron-dot").classList.toggle("on", s.enabled);
  el("hangs-cron-meta").textContent =
    s.enabled && nextRunAt ? `Следующий запуск: ${dateTime(Math.floor(nextRunAt / 1000))} МСК` : "Крон выключен";

  if (!lastRun) {
    el("hangs-cron-last-run").textContent = "Последний запуск: ещё не выполнялся";
  } else {
    const dt = dateTime(Math.floor(lastRun.at / 1000));
    el("hangs-cron-last-run").textContent = lastRun.error
      ? `Последний запуск (${dt} МСК): ошибка — ${lastRun.error}`
      : `Последний запуск (${dt} МСК): найдено ${lastRun.foundCount}, отправлено в ${lastRun.sentCount} чат(ов)`;
  }
}

async function loadHangsSettings() {
  if (!token) return;
  const currentSession = session;
  hangsCronError();
  try {
    const res = await fetch("/web/db_ui/cdek-hangs/settings", {
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    });
    if (currentSession !== session) return;
    if (res.status === 401) {
      logout("Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) throw new Error(`Не удалось загрузить настройки крона (HTTP ${res.status}).`);
    const data: unknown = await res.json();
    if (!validHangsSettingsResponse(data)) throw new Error("Некорректный формат настроек крона.");
    if (currentSession !== session) return;
    hangsSettingsLoaded = true;
    showHangsSettings(data);
  } catch (err) {
    if (currentSession !== session) return;
    hangsCronError(err instanceof Error ? err.message : "Ошибка загрузки настроек крона.");
  }
}

async function saveHangsCronSettings() {
  if (!token || hangsSettingsSaving) return;
  const enabled = inp("hangs-cron-enabled").checked;
  const cron = inp("hangs-cron-expr").value.trim();
  const thresholdDays = Number(inp("hangs-cron-threshold").value.trim());
  const amoStatuses = parseAmoStatusIds(inp("hangs-cron-amo").value);
  const cdekStatuses = parseCdekCodeList(inp("hangs-cron-cdek").value);
  const chatIds = parseTelegramChatIds(area("hangs-cron-chats").value);

  if (!cron) {
    hangsCronError("Укажите cron-выражение.");
    return;
  }
  if (!Number.isFinite(thresholdDays) || thresholdDays < 0) {
    hangsCronError("Порог дней для крона должен быть 0 или больше.");
    return;
  }
  if (!amoStatuses || amoStatuses.length === 0) {
    hangsCronError("Укажите хотя бы один числовой ID статуса amoCRM для крона.");
    return;
  }
  if (!cdekStatuses) {
    hangsCronError("Коды статусов СДЭК должны быть числами (например: 3, 4/20, 12).");
    return;
  }
  if (!chatIds) {
    hangsCronError("Telegram Chat ID должны быть целыми числами (допустим знак «-» для групп).");
    return;
  }
  if (enabled && chatIds.length === 0) {
    hangsCronError("При включённом кроне укажите хотя бы один Telegram Chat ID.");
    return;
  }

  const currentSession = session;
  hangsSettingsSaving = true;
  btn("hangs-cron-save").disabled = true;
  hangsCronError();
  try {
    const res = await fetch("/web/db_ui/cdek-hangs/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ enabled, cron, thresholdDays, amoStatuses, cdekStatuses, chatIds }),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (currentSession !== session) return;
    if (res.status === 401) {
      logout("Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as { message?: unknown } | null;
      const msg = typeof payload?.message === "string" ? payload.message : `Ошибка сохранения (HTTP ${res.status}).`;
      throw new Error(msg);
    }
    const data: unknown = await res.json();
    if (!validHangsSettingsResponse(data)) throw new Error("Сервер вернул некорректные настройки.");
    if (currentSession !== session) return;
    hangsSettingsLoaded = true;
    showHangsSettings(data);
    toast("Настройки крона сохранены");
  } catch (err) {
    if (currentSession !== session) return;
    hangsCronError(err instanceof Error ? err.message : "Ошибка сохранения настроек крона.");
  } finally {
    hangsSettingsSaving = false;
    btn("hangs-cron-save").disabled = false;
  }
}

// KPI Report
function showReport() {
  const raw = filterRows(rows, filters.from, filters.to, filters.manager, settings);
  const mode = dedupeMode(settings);
  const dedupe = applyDedupe(raw, mode);
  periodRows = dedupe.rows;
  counted = dedupe.counted;
  duplicates = dedupe.duplicates;

  const groups = summarize(counted, settings);
  const totalKop = groups.reduce((s, g) => s + g.amount, 0);
  const missing = groups.reduce((s, g) => s + g.unrated, 0);
  const undated = rows.filter((r) => r.kpiReachedAt === null).length;

  el("report").hidden = false;
  el("total").textContent = `${money(totalKop / 100)} ₽`;
  el("kpi-counted").textContent = String(counted.length);
  el("kpi-avg").textContent = counted.length ? `${money(totalKop / 100 / counted.length)} ₽` : "—";
  el("kpi-dups-row").hidden = !dedupe.shadowed;
  el("kpi-dups-val").textContent = String(dedupe.shadowed);
  el("kpi-unrated-row").hidden = !missing;
  el("kpi-unrated-val").textContent = String(missing);

  const warnHost = el("warnings");
  warnHost.replaceChildren();
  if (missing) {
    const box = document.createElement("div");
    box.className = "alert alert-warn row-between";
    box.append(document.createTextNode(`Без ставки: ${missing} — не включены в сумму.`));
    if (!guestMode) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn-sm";
      b.textContent = "Задать ставки";
      b.addEventListener("click", openSettings);
      box.append(b);
    }
    warnHost.append(box);
  }
  if (undated) {
    const box = document.createElement("div");
    box.className = "alert alert-info";
    box.textContent = `В базе без даты KPI: ${undated} (не входят в отчёт по периоду).`;
    warnHost.append(box);
  }
  warnHost.hidden = !warnHost.childElementCount;

  const showDupsChip = mode === "highlight" && duplicates.size > 0;
  el("detail-dups-wrap").hidden = !showDupsChip;
  if (!showDupsChip) {
    detailDupsOnly = false;
    inp("detail-dups-only").checked = false;
  } else el("detail-dups-label").textContent = `Только дубли (${duplicates.size})`;

  renderSummary(groups);
  showDetails();
}

function stageDotClass(id: string) {
  return id === "visit" || id === "payment" || id === "delivery" ? `stage-dot ${id}` : "stage-dot";
}

function renderSummary(groups: SummaryRow[]) {
  const cols = el("summary-cols");
  const head = el<HTMLTableSectionElement>("summary-head");
  const body = el<HTMLTableSectionElement>("summary-body");
  const foot = el<HTMLTableSectionElement>("summary-foot");
  cols.replaceChildren();
  head.replaceChildren();
  body.replaceChildren();
  foot.replaceChildren();

  const configured = settings.stages.map((s) => s.id);
  const extra = [...new Set(groups.map((g) => g.stage))]
    .filter((s) => !configured.includes(s))
    .sort((a, b) => a.localeCompare(b, "ru"));
  const stages = [...configured, ...extra];

  const colClasses = ["matrix-col-mgr", ...stages.map(() => ""), "matrix-col-count", "matrix-col-sum"];
  for (const cls of colClasses) {
    const col = document.createElement("col");
    if (cls) col.className = cls;
    cols.append(col);
  }

  const htr = head.insertRow();
  const mgrTh = document.createElement("th");
  mgrTh.textContent = "Менеджер";
  htr.append(mgrTh);
  for (const stage of stages) {
    const th = document.createElement("th");
    th.className = "number";
    const wrap = document.createElement("span");
    wrap.className = "matrix-stage-head";
    const dot = document.createElement("span");
    dot.className = stageDotClass(stage);
    wrap.append(dot, document.createTextNode(stageName(stage, settings)));
    th.append(wrap);
    htr.append(th);
  }
  for (const label of ["Записей", "Сумма, ₽"]) {
    const th = document.createElement("th");
    th.className = "number";
    th.textContent = label;
    htr.append(th);
  }

  if (!groups.length) {
    emptyRow(body, stages.length + 3);
    return;
  }

  const byMgr = new Map<
    string,
    { manager: string; count: number; amount: number; unrated: number; byStage: Map<string, SummaryRow> }
  >();
  for (const g of groups) {
    let entry = byMgr.get(g.manager);
    if (!entry) {
      entry = { manager: g.manager, count: 0, amount: 0, unrated: 0, byStage: new Map() };
      byMgr.set(g.manager, entry);
    }
    entry.count += g.count;
    entry.amount += g.amount;
    entry.unrated += g.unrated;
    entry.byStage.set(g.stage, g);
  }
  const managers = [...byMgr.values()].sort(
    (a, b) => b.amount - a.amount || mgrShort(a.manager).name.localeCompare(mgrShort(b.manager).name, "ru"),
  );

  for (const m of managers) {
    const tr = body.insertRow();
    tr.className = detailManager === m.manager && !detailStage ? "interactive is-selected" : "interactive";
    tr.addEventListener("click", () => {
      const same = detailManager === m.manager && !detailStage;
      detailManager = same ? "" : m.manager;
      detailStage = "";
      sel("detail-stage").value = "";
      page = 0;
      renderSummary(groups);
      showDetails();
    });
    renderMgrCell(tr, m.manager);

    for (const stage of stages) {
      const g = m.byStage.get(stage);
      const td = tr.insertCell();
      td.className = "number";
      if (!g) {
        const dash = document.createElement("span");
        dash.className = "matrix-dash";
        dash.textContent = "—";
        td.append(dash);
        continue;
      }
      td.className =
        detailManager === m.manager && detailStage === stage
          ? "number matrix-cell cell-selected"
          : "number matrix-cell";
      td.title = `${mgrShort(m.manager).name} · ${stageName(stage, settings)}`;
      const cnt = document.createElement("span");
      cnt.className = "matrix-cnt";
      cnt.textContent = String(g.count);
      td.append(cnt);
      if (g.unrated) {
        const mark = document.createElement("span");
        mark.className = "matrix-amt num-warn";
        mark.textContent = "без ставки";
        td.append(mark);
      } else {
        const amt = document.createElement("span");
        amt.className = "matrix-amt";
        amt.textContent = `${money(g.amount / 100)} ₽`;
        td.append(amt);
      }
      td.addEventListener("click", (e) => {
        e.stopPropagation();
        const same = detailManager === m.manager && detailStage === stage;
        detailManager = same ? "" : m.manager;
        detailStage = same ? "" : stage;
        sel("detail-stage").value = detailStage;
        page = 0;
        renderSummary(groups);
        showDetails();
      });
    }

    cell(tr, m.count, true);
    const sumTd = tr.insertCell();
    sumTd.className = "number matrix-sum";
    sumTd.append(
      m.unrated === m.count && m.amount === 0
        ? badge("Без ставки", "badge-warn")
        : document.createTextNode(money(m.amount / 100)),
    );
  }

  const spacer = body.insertRow();
  spacer.className = "matrix-spacer";
  spacer.setAttribute("aria-hidden", "true");
  spacer.insertCell().colSpan = stages.length + 3;

  const sub = foot.insertRow();
  sub.className = "subtotal interactive";
  sub.addEventListener("click", () => {
    if (!detailManager && !detailStage) return;
    detailManager = "";
    detailStage = "";
    sel("detail-stage").value = "";
    page = 0;
    renderSummary(groups);
    showDetails();
  });
  cell(sub, "Итого");
  for (const stage of stages) {
    const stageRows = groups.filter((g) => g.stage === stage);
    const cnt = stageRows.reduce((s, g) => s + g.count, 0);
    const amt = stageRows.reduce((s, g) => s + g.amount, 0);
    const unrated = stageRows.reduce((s, g) => s + g.unrated, 0);
    const td = sub.insertCell();
    if (!cnt) {
      td.className = "number";
      const dash = document.createElement("span");
      dash.className = "matrix-dash";
      dash.textContent = "—";
      td.append(dash);
      continue;
    }
    td.className = !detailManager && detailStage === stage ? "number matrix-cell cell-selected" : "number matrix-cell";
    const c = document.createElement("span");
    c.className = "matrix-cnt";
    c.textContent = String(cnt);
    td.append(c);
    if (!unrated) {
      const a = document.createElement("span");
      a.className = "matrix-amt";
      a.textContent = `${money(amt / 100)} ₽`;
      td.append(a);
    }
    td.addEventListener("click", (e) => {
      e.stopPropagation();
      const same = !detailManager && detailStage === stage;
      detailManager = "";
      detailStage = same ? "" : stage;
      sel("detail-stage").value = detailStage;
      page = 0;
      renderSummary(groups);
      showDetails();
    });
  }
  cell(sub, counted.length, true);
  cell(sub, money(groups.reduce((s, g) => s + g.amount, 0) / 100), true, "matrix-sum");
}

function showDetails() {
  const q = detailSearch.trim().toLowerCase();
  let list = periodRows.filter((r) => {
    if (detailManager && managerId(r.responsibleUser, settings) !== detailManager) return false;
    if (detailStage && r.kpiType !== detailStage) return false;
    if (detailDupsOnly && !duplicates.has(r.id)) return false;
    if (!q) return true;
    return [
      r.id,
      r.leadId,
      managerName(r.responsibleUser, settings),
      managerName(r.statusUser, settings),
      stageName(r.kpiType, settings),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });

  if (sortKey) {
    const key = sortKey;
    list = [...list].sort((a, b) => {
      switch (key) {
        case "id":
          return (a.id - b.id) * sortDir;
        case "leadId":
          return (
            (/^\d+$/.test(a.leadId) && /^\d+$/.test(b.leadId)
              ? Number(a.leadId) - Number(b.leadId)
              : a.leadId.localeCompare(b.leadId, "ru")) * sortDir
          );
        case "responsible":
          return mgrShort(a.responsibleUser).name.localeCompare(mgrShort(b.responsibleUser).name, "ru") * sortDir;
        case "statusUser":
          return mgrShort(a.statusUser).name.localeCompare(mgrShort(b.statusUser).name, "ru") * sortDir;
        case "stage":
          return stageName(a.kpiType, settings).localeCompare(stageName(b.kpiType, settings), "ru") * sortDir;
        case "price":
          return ((a.price ?? -1) - (b.price ?? -1)) * sortDir;
        case "rate":
          return ((rateKopecks(a.kpiType, settings) ?? -1) - (rateKopecks(b.kpiType, settings) ?? -1)) * sortDir;
        case "leadCreatedAt":
          return ((a.leadCreatedAt ?? -1) - (b.leadCreatedAt ?? -1)) * sortDir;
        case "kpiReachedAt":
          return ((a.kpiReachedAt ?? -1) - (b.kpiReachedAt ?? -1)) * sortDir;
      }
    });
  }

  for (const b of el("detail-head").querySelectorAll<HTMLButtonElement>(".sort-btn")) {
    if (b.dataset.sort === sortKey) b.dataset.dir = sortDir === 1 ? "asc" : "desc";
    else delete b.dataset.dir;
  }

  const activeHost = el("detail-active-filters");
  activeHost.replaceChildren();
  if (detailManager) {
    const tag = document.createElement("button");
    tag.type = "button";
    tag.className = "filter-tag";
    tag.textContent = `${mgrShort(detailManager).name} ×`;
    tag.title = "Снять фильтр по менеджеру";
    tag.addEventListener("click", () => {
      detailManager = "";
      page = 0;
      showReport();
    });
    activeHost.append(tag);
  }
  if (detailStage) {
    const tag = document.createElement("button");
    tag.type = "button";
    tag.className = "filter-tag";
    tag.textContent = `${stageName(detailStage, settings)} ×`;
    tag.title = "Снять фильтр по этапу";
    tag.addEventListener("click", () => {
      detailStage = "";
      sel("detail-stage").value = "";
      page = 0;
      showReport();
    });
    activeHost.append(tag);
  }
  activeHost.hidden = !activeHost.childElementCount;

  const hasSubFilter = Boolean(detailSearch || detailStage || detailManager || detailDupsOnly);
  btn("detail-reset").hidden = !hasSubFilter;
  if (hasSubFilter) btn("detail-reset").textContent = `Найдено: ${list.length} · Сбросить`;

  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  page = Math.min(Math.max(page, 0), pages - 1);
  clearDeleteConfirm();
  const body = el<HTMLTableSectionElement>("detail-body");
  body.replaceChildren();
  const detailCols = guestMode ? 9 : 10;
  if (!list.length)
    emptyRow(
      body,
      detailCols,
      periodRows.length ? "По фильтру записей не найдено." : "За выбранный период записей нет.",
    );

  const managers = guestMode ? [] : knownManagers();

  for (const r of list.slice(page * pageSize, (page + 1) * pageSize)) {
    const tr = body.insertRow();
    if (duplicates.has(r.id)) {
      tr.className = "duplicate";
      tr.title = "Дубликат сделки: в расчёте сумм не учитывается";
    }

    cell(tr, r.id, false, "mono muted");

    const leadTd = tr.insertCell();
    if (/^\d+$/.test(r.leadId)) {
      const link = document.createElement("a");
      link.className = "mono";
      link.href = `https://gerda.amocrm.ru/leads/detail/${r.leadId}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = `${r.leadId} ↗`;
      leadTd.append(link);
    } else leadTd.textContent = r.leadId || "—";

    if (guestMode) renderMgrCell(tr, r.responsibleUser);
    else renderResponsibleSelectCell(tr, r, managers);
    renderMgrCell(tr, r.statusUser);
    tr.insertCell().append(badge(stageName(r.kpiType, settings), stageBadgeClass(r.kpiType)));
    cell(tr, r.price === null ? "—" : money(r.price), true);

    const rate = rateKopecks(r.kpiType, settings);
    const rateTd = tr.insertCell();
    rateTd.className = "number";
    rateTd.append(rate === null ? badge("Без ставки", "badge-warn") : document.createTextNode(money(rate / 100)));

    for (const ts of [r.leadCreatedAt, r.kpiReachedAt]) {
      const td = tr.insertCell();
      const dt = splitDt(ts);
      if (!dt) td.textContent = "—";
      else {
        td.append(document.createTextNode(dt.date));
        const t = document.createElement("span");
        t.className = "sub";
        t.textContent = dt.time;
        td.append(t);
      }
    }

    if (!guestMode) renderDeleteCell(tr, r);
  }

  const fromIdx = list.length ? page * pageSize + 1 : 0;
  const toIdx = Math.min((page + 1) * pageSize, list.length);
  el("page").textContent =
    `${fromIdx}–${toIdx} из ${list.length} · Стр. ${page + 1}/${pages}${counted.length === periodRows.length ? "" : ` · В расчёте: ${counted.length}`}`;
  btn("previous").disabled = page === 0;
  btn("next").disabled = page + 1 >= pages;
}

function clearDeleteConfirm() {
  window.clearTimeout(deleteConfirmTimer);
  if (deleteConfirmBtn) {
    deleteConfirmBtn.classList.remove("btn-danger-confirm");
    deleteConfirmBtn.replaceChildren(makeSvg(CLOSE_PATH));
    deleteConfirmBtn.title = "Удалить запись";
    deleteConfirmBtn = null;
  }
}

function renderResponsibleSelectCell(
  tr: HTMLTableRowElement,
  row: KpiReportRow,
  managers: { id: string; alias: string; name: string }[],
) {
  const td = tr.insertCell();
  td.className = "kpi-resp-td";
  const wrap = document.createElement("div");
  wrap.className = "kpi-resp-cell";
  const select = document.createElement("select");
  select.className = "kpi-resp-select";
  const current = mgrShort(row.responsibleUser);
  select.title = current.showId ? `${current.name} (${current.id})` : current.name;
  select.setAttribute("aria-label", `Ответственный для сделки ${row.leadId || row.id}`);

  const canonical = managerId(row.responsibleUser, settings);
  let selectedValue = "";
  if (!row.responsibleUser) {
    const emptyOpt = new Option("Не указан", "");
    emptyOpt.disabled = true;
    select.append(emptyOpt);
  }
  for (const m of managers) {
    const storageVal = managerStorageValue(m.id, settings);
    select.append(new Option(m.name, storageVal));
    if (m.id === canonical) selectedValue = storageVal;
  }
  if (row.responsibleUser && !selectedValue) {
    select.append(new Option(row.responsibleUser, row.responsibleUser));
    selectedValue = row.responsibleUser;
  }
  select.value = selectedValue;

  let prevValue = select.value;
  select.addEventListener("change", () => {
    const nextValue = select.value;
    if (!nextValue || nextValue === prevValue) return;
    void updateKpiResponsible(row, nextValue, select, prevValue, (v) => {
      prevValue = v;
    });
  });
  wrap.append(select);
  if (current.showId) {
    const sub = document.createElement("span");
    sub.className = "sub mono";
    sub.textContent = current.id;
    wrap.append(sub);
  }
  td.append(wrap);
}

function renderDeleteCell(tr: HTMLTableRowElement, row: KpiReportRow) {
  const td = tr.insertCell();
  td.className = "kpi-actions-cell";
  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "kpi-del-btn";
  delBtn.append(makeSvg(CLOSE_PATH));
  delBtn.title = "Удалить запись";
  delBtn.setAttribute("aria-label", `Удалить запись ${row.id}`);
  delBtn.addEventListener("click", () => {
    if (deleteConfirmBtn !== delBtn) {
      clearDeleteConfirm();
      delBtn.classList.add("btn-danger-confirm");
      delBtn.textContent = "Удалить?";
      delBtn.title = "Нажмите ещё раз для удаления";
      deleteConfirmBtn = delBtn;
      deleteConfirmTimer = window.setTimeout(clearDeleteConfirm, 4000);
      return;
    }
    clearDeleteConfirm();
    void deleteKpiRow(row, delBtn);
  });
  td.append(delBtn);
}

async function updateKpiResponsible(
  row: KpiReportRow,
  responsibleUser: string,
  select: HTMLSelectElement,
  prevValue: string,
  onCommitted: (value: string) => void,
) {
  if (!token) return;
  const currentSession = session;
  select.disabled = true;
  try {
    const res = await fetch(`/web/db_ui/kpi/${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ responsibleUser }),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (currentSession !== session) return;
    if (res.status === 401) {
      logout("Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) throw new Error(`Не удалось изменить ответственного (HTTP ${res.status}).`);
    const data = (await res.json().catch(() => null)) as { updatedRows?: unknown } | null;
    const updatedRows = typeof data?.updatedRows === "number" ? data.updatedRows : 1;
    onCommitted(responsibleUser);
    await load(false);
    const label = row.leadId ? `Сделка #${row.leadId}` : `Запись #${row.id}`;
    const suffix = updatedRows > 1 ? ` (записей: ${updatedRows})` : "";
    toast(`${label}: ответственный → ${mgrShort(responsibleUser).name}${suffix}`);
  } catch (err) {
    if (currentSession !== session) return;
    select.value = prevValue;
    select.disabled = false;
    toast(err instanceof Error ? err.message : "Не удалось изменить ответственного.", "err");
  }
}

async function deleteKpiRow(row: KpiReportRow, button: HTMLButtonElement) {
  if (!token) return;
  const currentSession = session;
  button.disabled = true;
  try {
    const res = await fetch(`/web/db_ui/kpi/${row.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (currentSession !== session) return;
    if (res.status === 401) {
      logout("Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) throw new Error(`Не удалось удалить запись (HTTP ${res.status}).`);
    await load(false);
    toast(`Запись #${row.id} удалена`);
  } catch (err) {
    if (currentSession !== session) return;
    button.disabled = false;
    toast(err instanceof Error ? err.message : "Не удалось удалить запись.", "err");
  }
}

function addKpiDialog() {
  return el<HTMLDialogElement>("kpi-add-dialog");
}

function closeAddKpiDialog() {
  const dialog = addKpiDialog();
  if (dialog.open) dialog.close();
}

function openAddKpiDialog() {
  if (guestMode) return;
  setError("kpi-add-error");
  inp("kpi-add-lead").value = "";
  inp("kpi-add-price").value = "";
  inp("kpi-add-created").value = "";

  const managers = knownManagers();
  const respSel = sel("kpi-add-responsible");
  const statusSel = sel("kpi-add-status-user");
  respSel.replaceChildren();
  statusSel.replaceChildren(new Option("Не указан", ""));
  for (const m of managers) {
    const storageVal = managerStorageValue(m.id, settings);
    const label = m.name === m.id ? m.id : `${m.name} (${m.id})`;
    respSel.append(new Option(label, storageVal));
    statusSel.append(new Option(label, storageVal));
  }
  const preferredMgr = detailManager || filters.manager;
  if (preferredMgr) {
    respSel.value = managerStorageValue(preferredMgr, settings);
  } else {
    const firstNonAdmin = managers.find((m) => m.alias !== "Admin");
    if (firstNonAdmin) respSel.value = managerStorageValue(firstNonAdmin.id, settings);
  }

  const stages = knownStages();
  const stageSel = sel("kpi-add-stage");
  stageSel.replaceChildren();
  for (const s of stages) {
    const label = s.rate === null ? `${s.name} (без ставки)` : `${s.name} (${money(s.rate)} ₽)`;
    stageSel.append(new Option(label, s.id));
  }
  if (detailStage && stages.some((s) => s.id === detailStage)) {
    stageSel.value = detailStage;
  }

  const curDay = mskToday();
  inp("kpi-add-reached").value =
    curDay >= filters.from && curDay <= filters.to
      ? formatMskDateTimeLocal(Math.floor(Date.now() / 1000))
      : `${filters.to}T12:00`;

  addKpiDialog().showModal();
  inp("kpi-add-lead").focus();
}

async function submitAddKpi() {
  if (!token || guestMode || kpiAddSaving) return;
  const leadId = normalizeLeadId(inp("kpi-add-lead").value);
  const responsibleUser = sel("kpi-add-responsible").value.trim();
  const kpiType = sel("kpi-add-stage").value.trim();
  const kpiReachedAt = parseMskDateTimeLocal(inp("kpi-add-reached").value);
  const leadCreatedAt = parseMskDateTimeLocal(inp("kpi-add-created").value);
  const priceRaw = inp("kpi-add-price").value.trim();
  const statusUser = sel("kpi-add-status-user").value.trim();

  if (!leadId || leadId.length > 64) {
    setError("kpi-add-error", "Укажите ID сделки.");
    return;
  }
  if (!responsibleUser) {
    setError("kpi-add-error", "Выберите ответственного.");
    return;
  }
  if (!kpiType) {
    setError("kpi-add-error", "Выберите этап.");
    return;
  }
  if (kpiReachedAt === null) {
    setError("kpi-add-error", "Укажите корректное время KPI (МСК).");
    return;
  }
  if (leadCreatedAt === null) {
    setError("kpi-add-error", "Укажите корректную дату создания сделки (МСК).");
    return;
  }

  let price: number | undefined;
  if (priceRaw !== "") {
    const parsed = Number(priceRaw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError("kpi-add-error", "Сумма сделки должна быть неотрицательным числом.");
      return;
    }
    price = parsed;
  }

  const currentSession = session;
  kpiAddSaving = true;
  btn("kpi-add-submit").disabled = true;
  setError("kpi-add-error");
  try {
    const payload: Record<string, unknown> = { leadId, responsibleUser, kpiType, kpiReachedAt, leadCreatedAt };
    if (price !== undefined) payload.price = price;
    if (statusUser) payload.statusUser = statusUser;

    const res = await fetch("/web/db_ui/kpi", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (currentSession !== session) return;
    if (res.status === 401) {
      closeAddKpiDialog();
      logout("Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) throw new Error(`Не удалось добавить запись (HTTP ${res.status}).`);
    const created = (await res.json().catch(() => null)) as { id?: unknown } | null;
    const createdId = typeof created?.id === "number" ? created.id : null;
    closeAddKpiDialog();
    await load(false);
    const inView = createdId !== null && periodRows.some((r) => r.id === createdId);
    toast(inView ? "Запись KPI добавлена" : "Запись добавлена (вне текущих фильтров)");
  } catch (err) {
    if (currentSession !== session) return;
    setError("kpi-add-error", err instanceof Error ? err.message : "Не удалось добавить запись.");
  } finally {
    kpiAddSaving = false;
    btn("kpi-add-submit").disabled = false;
  }
}

// Settings & Drawer
function knownManagers() {
  const list = settings.managers.map((m) => ({ ...m }));
  for (const v of new Set(rows.flatMap((r) => [r.responsibleUser, r.statusUser]).filter(Boolean))) {
    if (!list.some((m) => m.id === v || m.alias === v)) list.push({ id: v, alias: "", name: v });
  }
  return list;
}
function knownStages() {
  const list: { id: string; name: string; rate: number | null }[] = settings.stages.map((s) => ({
    ...s,
  }));
  for (const v of new Set(rows.map((r) => r.kpiType).filter(Boolean))) {
    if (!list.some((s) => s.id === v)) list.push({ id: v, name: v, rate: null });
  }
  return list;
}

function showSettings() {
  const managersHost = el("manager-settings");
  const stagesHost = el("stage-settings");
  managersHost.replaceChildren();
  stagesHost.replaceChildren();

  const managers = knownManagers();
  for (const m of managers) {
    const card = document.createElement("div");
    card.className = "s-item";
    card.dataset.id = m.id;
    card.dataset.alias = m.alias;

    const meta = document.createElement("div");
    meta.className = "s-meta";
    const idChip = document.createElement("span");
    idChip.className = "code mono";
    idChip.textContent = `ID: ${m.id}`;
    meta.append(idChip);
    if (m.alias) {
      const alChip = document.createElement("span");
      alChip.className = "code mono";
      alChip.textContent = `База: ${m.alias}`;
      meta.append(alChip);
    }

    const nameInp = document.createElement("input");
    nameInp.type = "text";
    nameInp.required = true;
    nameInp.value = m.name;
    nameInp.setAttribute("aria-label", `Имя ${m.id}`);

    const linkBtn = document.createElement("button");
    linkBtn.type = "button";
    linkBtn.className = "btn btn-sm";
    linkBtn.textContent = "Ссылка";
    linkBtn.addEventListener("click", () => void copyGuestLink(m.id, linkBtn));

    card.append(meta, nameInp, linkBtn);
    managersHost.append(card);
  }

  const stages = knownStages();
  for (const s of stages) {
    const card = document.createElement("div");
    card.className = "s-item s-item-stage";
    card.dataset.id = s.id;

    const meta = document.createElement("div");
    meta.className = "s-meta";
    const code = document.createElement("span");
    code.className = "code mono";
    code.textContent = `Код: ${s.id}`;
    meta.append(code);

    const nameInp = document.createElement("input");
    nameInp.type = "text";
    nameInp.required = true;
    nameInp.value = s.name;
    nameInp.setAttribute("aria-label", `Этап ${s.id}`);

    const rateInp = document.createElement("input");
    rateInp.type = "number";
    rateInp.min = "0";
    rateInp.step = "0.01";
    rateInp.placeholder = "Без ставки";
    rateInp.value = s.rate === null ? "" : String(s.rate);
    rateInp.setAttribute("aria-label", `Ставка ${s.id}`);

    card.append(meta, nameInp, rateInp);
    stagesHost.append(card);
  }

  const mgrSel = sel("manager");
  const prevMgr = filters.manager || mgrSel.value;
  mgrSel.replaceChildren(new Option("Все менеджеры", ""));
  for (const m of managers) mgrSel.append(new Option(m.name === m.id ? m.id : `${m.name} (${m.id})`, m.id));
  mgrSel.value = managers.some((m) => m.id === prevMgr) ? prevMgr : "";

  const stgSel = sel("detail-stage");
  stgSel.replaceChildren(new Option("Все этапы", ""));
  for (const s of stages) stgSel.append(new Option(s.name, s.id));
  if (!stages.some((s) => s.id === detailStage)) detailStage = "";
  stgSel.value = detailStage;

  sel("dedupe").value = dedupeMode(settings);
  syncKpiPresets();
}

function clearResetConfirm() {
  window.clearTimeout(resetTimer);
  btn("reset").classList.remove("btn-danger-confirm");
  btn("reset").textContent = "Сбросить";
}
function openSettings() {
  if (guestMode) return;
  clearResetConfirm();
  showSettings();
  el("settings-backdrop").hidden = false;
  el("settings-drawer").hidden = false;
  document.body.classList.add("drawer-open");
  btn("settings-close").focus();
}
function closeSettings() {
  if (el("settings-drawer").hidden) return;
  clearResetConfirm();
  el("settings-drawer").hidden = true;
  el("settings-backdrop").hidden = true;
  document.body.classList.remove("drawer-open");
}

function saveSettings(next: Settings, toastMsg = "Настройки сохранены") {
  if (!validSettings(next)) {
    setSettingsStatus("Проверьте имена и ставки: сумма неотрицательная, до копеек.", "err");
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    setSettingsStatus("Браузер запретил сохранение настроек.", "err");
    return;
  }
  settings = next;
  setSettingsStatus("Сохранено. Отчёт пересчитан.", "ok");
  toast(toastMsg);
  showSettings();
  if (loaded) showReport();
}

async function copyGuestLink(targetId: string, button: HTMLButtonElement) {
  const manager = settings.managers.find((m) => m.id === targetId) ?? {
    id: targetId,
    alias: "",
    name: targetId,
  };
  const users = [
    ...new Set(
      [
        manager.id,
        manager.alias,
        ...rows.filter((r) => managerId(r.responsibleUser, settings) === manager.id).map((r) => r.responsibleUser),
      ].filter(Boolean),
    ),
  ];
  button.disabled = true;
  try {
    const res = await fetch("/web/db_ui/guest", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
      body: JSON.stringify({ manager: manager.id, users, settings }),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (res.status === 401) {
      closeSettings();
      logout("Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) throw new Error(`Ошибка создания ссылки (HTTP ${res.status}).`);
    const issued = ((await res.json()) as { token?: unknown } | null)?.token;
    if (typeof issued !== "string" || !issued) throw new Error("Некорректный ответ сервера.");
    const url = `${location.origin}${location.pathname}?${GUEST_PARAM}=${encodeURIComponent(issued)}`;
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
    else window.prompt("Скопируйте ссылку:", url);
    setSettingsStatus(`Ссылка для ${manager.name} скопирована.`, "ok");
    toast(`Ссылка для ${manager.name} скопирована`);
    button.textContent = "Готово ✓";
    setTimeout(() => {
      button.textContent = "Ссылка";
    }, 2000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Не удалось создать ссылку.";
    setSettingsStatus(msg, "err");
    toast(msg, "err");
  } finally {
    button.disabled = false;
  }
}

function readDedupe(): DedupeMode {
  const v = sel("dedupe").value;
  return v === "highlight" || v === "remove" ? v : "off";
}

function applyFilters() {
  if (!loaded) {
    syncKpiPresets();
    return;
  }
  const next = {
    from: inp("from").value,
    to: inp("to").value,
    manager: guestMode ? "" : sel("manager").value,
  };
  try {
    filterRows([], next.from, next.to, next.manager, settings);
    filters = next;
    page = 0;
    detailManager = "";
    setError("error");
    syncKpiPresets();
    showReport();
  } catch (err) {
    setError("error", (err as Error).message);
  }
}

function download(content: string, kind: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `kpi-${kind}-${filters.from}-${filters.to}.csv`;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Auth & Load
function applyGuestUi(on: boolean) {
  closeMobileNav();
  el("sidebar").hidden = on;
  btn("mobile-nav-btn").hidden = on;
  el("guest-brand").hidden = !on;
  el("kpi-topbar-actions").hidden = on || activeTab !== "kpi";
  btn("tab-cdek-btn").hidden = on;
  el("tab-cdek").hidden = on || activeTab !== "cdek";
  btn("tab-hangs-btn").hidden = on;
  el("tab-hangs").hidden = on || activeTab !== "hangs";
  btn("tab-demo-btn").hidden = on;
  el("tab-demo").hidden = on || activeTab !== "demo";
  btn("open-settings").hidden = on;
  btn("kpi-add-open").hidden = on;
  el("detail-actions-head").hidden = on;
  el("detail-actions-col").hidden = on;
  if (on) closeAddKpiDialog();
  el("manager-filter").hidden = on;
  el("guest-info").hidden = !on;
  el("guest-info").textContent = on ? `Гостевой доступ: ${guestLabel}` : "";
}

function logout(message = "", clearStorage = true) {
  session++;
  realtime.disconnect();
  token = "";
  if (clearStorage && !guestMode) {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {}
  }
  if (guestMode) {
    guestMode = false;
    guestLabel = "";
    applyGuestUi(false);
    if (location.search) history.replaceState(null, "", location.pathname);
  }
  rows = [];
  periodRows = [];
  counted = [];
  loaded = false;
  cdekLoaded = false;
  hangsCheckResult = null;
  hangsSettingsLoaded = false;
  clearDeleteConfirm();
  closeAddKpiDialog();
  closeSettings();
  el("summary-cols").replaceChildren();
  el("summary-head").replaceChildren();
  el("summary-body").replaceChildren();
  el("summary-foot").replaceChildren();
  el("detail-body").replaceChildren();
  el("cdek-months-body").replaceChildren();
  el("hangs-body").replaceChildren();
  el("report").hidden = true;
  el("cdek-report").hidden = true;
  el("hangs-report").hidden = true;
  el("hangs-idle-hint").hidden = false;
  el("hangs-subtab-check-count").hidden = true;
  btn("hangs-subtab-skipped-btn").hidden = true;
  el("hangs-subtab-cron-dot").classList.remove("on");
  showHangsTab("check");
  el("sync-status").textContent = "";
  el("cdek-status").textContent = "";
  el("hangs-status").textContent = "";
  cdekError();
  hangsError();
  hangsCronError();
  setError("error");
  showTab("kpi");
  el("workspace").hidden = true;
  el("login-panel").hidden = false;
  setError("login-error", message);
  inp("password").value = "";
  inp("password").type = "password";
  showSettings();
}

async function load(resetPage = true) {
  if (!token) return;
  if (realtime.status === "idle") realtime.connect(token);
  const currentSession = session;
  el("login-panel").hidden = true;
  el("workspace").hidden = false;
  const reload = btn("reload");
  reload.disabled = true;
  setError("error");
  el("sync-status").textContent = "Загрузка…";
  try {
    const res = await fetch("/web/db_ui/kpi", {
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    });
    if (currentSession !== session) return;
    if (res.status === 401) {
      logout(guestMode ? "Ссылка доступа недействительна." : "Сессия недействительна. Войдите снова.");
      return;
    }
    if (!res.ok) throw new Error(`Не удалось загрузить данные (HTTP ${res.status}).`);
    const data: unknown = await res.json();
    if (
      !Array.isArray(data) ||
      !data.every(
        (r) =>
          r &&
          Number.isInteger(r.id) &&
          [r.leadId, r.responsibleUser, r.statusUser, r.kpiType].every((v) => typeof v === "string") &&
          typeof r.latest === "boolean" &&
          typeof r.duplicate === "boolean" &&
          [r.kpiReachedAt, r.leadCreatedAt, r.price].every(
            (v) => v === null || (typeof v === "number" && Number.isFinite(v)),
          ),
      )
    ) {
      throw new Error("Сервер вернул данные в неожиданном формате.");
    }
    if (currentSession !== session) return;
    rows = data;
    loaded = true;
    if (resetPage) page = 0;
    showSettings();
    showReport();
    el("sync-status").textContent = `Записей: ${rows.length}\n${dateTime(Math.floor(Date.now() / 1000))} МСК`;
  } catch (err) {
    if (currentSession !== session) return;
    setError("error", err instanceof Error ? err.message : "Ошибка загрузки данных.");
    el("sync-status").textContent = loaded ? "Ошибка обновления" : "Не загружено";
  } finally {
    reload.disabled = false;
  }
}

// Events
btn("toggle-password").addEventListener("click", () => {
  const pwd = inp("password");
  pwd.type = pwd.type === "password" ? "text" : "password";
});
btn("open-settings").addEventListener("click", openSettings);
btn("settings-close").addEventListener("click", closeSettings);
el("settings-backdrop").addEventListener("click", closeSettings);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeSettings();
    closeMobileNav();
  }
});

sel("dedupe").addEventListener("change", () => {
  settings = { ...settings, dedupe: readDedupe() };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {}
  setSettingsStatus("Режим дедупликации применён.", "ok");
  toast("Режим дедупликации применён");
  if (loaded) showReport();
});
el("settings-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const managers = [...el("manager-settings").children].map((n) => {
    const card = n as HTMLElement;
    return {
      id: card.dataset.id ?? "",
      alias: card.dataset.alias ?? "",
      name: (card.querySelector("input") as HTMLInputElement).value.trim(),
    };
  });
  const stages = [...el("stage-settings").children].map((n) => {
    const card = n as HTMLElement;
    const inputs = card.querySelectorAll("input");
    const rate = inputs[1].value.trim();
    return {
      id: card.dataset.id ?? "",
      name: inputs[0].value.trim(),
      rate: rate === "" ? null : Number(rate),
    };
  });
  saveSettings({ managers, stages, dedupe: readDedupe() });
});
btn("reset").addEventListener("click", () => {
  const b = btn("reset");
  if (!b.classList.contains("btn-danger-confirm")) {
    b.classList.add("btn-danger-confirm");
    b.textContent = "Точно сбросить?";
    resetTimer = window.setTimeout(clearResetConfirm, 4000);
    return;
  }
  clearResetConfirm();
  saveSettings(structuredClone(DEFAULT_SETTINGS), "Настройки сброшены");
});

el("filters").addEventListener("submit", (e) => {
  e.preventDefault();
  applyFilters();
});
sel("manager").addEventListener("change", applyFilters);

inp("detail-search").addEventListener("input", () => {
  detailSearch = inp("detail-search").value;
  page = 0;
  showDetails();
});
sel("detail-stage").addEventListener("change", () => {
  detailStage = sel("detail-stage").value;
  page = 0;
  showReport();
});
inp("detail-dups-only").addEventListener("change", () => {
  detailDupsOnly = inp("detail-dups-only").checked;
  page = 0;
  showDetails();
});
btn("detail-reset").addEventListener("click", () => {
  detailSearch = "";
  detailStage = "";
  detailManager = "";
  detailDupsOnly = false;
  inp("detail-search").value = "";
  sel("detail-stage").value = "";
  inp("detail-dups-only").checked = false;
  page = 0;
  showReport();
});
el("detail-head").addEventListener("click", (e) => {
  const key = (e.target as HTMLElement).closest<HTMLButtonElement>(".sort-btn")?.dataset.sort as SortKey | undefined;
  if (!key) return;
  if (sortKey !== key) {
    sortKey = key;
    sortDir = ["responsible", "statusUser", "stage"].includes(key) ? 1 : -1;
  } else if (sortDir === -1) sortDir = 1;
  else sortKey = "";
  page = 0;
  showDetails();
});
sel("page-size").addEventListener("change", () => {
  pageSize = Number(sel("page-size").value) || 50;
  page = 0;
  showDetails();
});
btn("previous").addEventListener("click", () => {
  page--;
  showDetails();
});
btn("next").addEventListener("click", () => {
  page++;
  showDetails();
});
btn("summary-csv").addEventListener("click", () => download(summaryCsv(counted, settings), "summary"));
btn("detail-csv").addEventListener("click", () => download(detailCsv(counted, settings), "details"));
btn("kpi-add-open").addEventListener("click", openAddKpiDialog);
btn("kpi-add-close").addEventListener("click", closeAddKpiDialog);
btn("kpi-add-cancel").addEventListener("click", closeAddKpiDialog);
addKpiDialog().addEventListener("click", (e) => {
  if (e.target === addKpiDialog()) closeAddKpiDialog();
});
el("kpi-add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  void submitAddKpi();
});

btn("reload").addEventListener("click", () => {
  if (activeTab === "cdek") void loadCdek();
  else if (activeTab === "hangs") {
    if (activeHangsTab === "cron") void loadHangsSettings();
    else void runHangsCheck();
  } else void load();
});
btn("tab-kpi-btn").addEventListener("click", () => showTab("kpi"));
btn("tab-cdek-btn").addEventListener("click", () => showTab("cdek"));
btn("tab-hangs-btn").addEventListener("click", () => showTab("hangs"));
btn("tab-demo-btn").addEventListener("click", () => showTab("demo"));
btn("hangs-subtab-check-btn").addEventListener("click", () => showHangsTab("check"));
btn("hangs-subtab-watch-btn").addEventListener("click", () => showHangsTab("watch"));
btn("hangs-subtab-skipped-btn").addEventListener("click", () => showHangsTab("skipped"));
btn("hangs-subtab-cron-btn").addEventListener("click", () => showHangsTab("cron"));
el("cdek-filters").addEventListener("submit", (e) => {
  e.preventDefault();
  syncCdekPresets();
  void loadCdek();
});
btn("cdek-retry").addEventListener("click", () => void loadCdek());

btn("hangs-adv-toggle").addEventListener("click", () => {
  const box = el("hangs-adv-fields");
  box.hidden = !box.hidden;
  btn("hangs-adv-toggle").setAttribute("aria-expanded", String(!box.hidden));
});
btn("hangs-cdek-reset").addEventListener("click", () => {
  hangsUiSettings = { ...hangsUiSettings, cdekStatuses: [] };
  inp("hangs-cdek-statuses").value = "";
  saveHangsUiSettings();
  renderHangsReport();
});
el("hangs-check-form").addEventListener("submit", (e) => {
  e.preventDefault();
  void runHangsCheck();
});
btn("hangs-retry").addEventListener("click", () => void runHangsCheck());
inp("hangs-threshold").addEventListener("change", () => {
  if (readHangsUiFromInputs() && hangsCheckResult) renderHangsReport();
});
inp("hangs-amo-statuses").addEventListener("change", () => {
  if (readHangsUiFromInputs() && hangsCheckResult) renderHangsReport();
});
inp("hangs-cdek-statuses").addEventListener("change", () => {
  if (readHangsUiFromInputs() && hangsCheckResult) renderHangsReport();
});
inp("hangs-search").addEventListener("input", () => {
  hangsSearch = inp("hangs-search").value;
  if (hangsCheckResult) renderHangsReport();
});
el("hangs-head").addEventListener("click", (e) => {
  const key = (e.target as HTMLElement).closest<HTMLButtonElement>(".sort-btn")?.dataset.sort as
    HangsSortKey | undefined;
  if (!key) return;
  if (hangsSortKey !== key) {
    hangsSortKey = key;
    hangsSortDir = key === "duration" ? -1 : 1;
  } else {
    hangsSortDir = hangsSortDir === -1 ? 1 : -1;
  }
  if (hangsCheckResult) renderHangsReport();
});
el("hangs-cron-form").addEventListener("submit", (e) => {
  e.preventDefault();
  void saveHangsCronSettings();
});
inp("hangs-cron-expr").addEventListener("input", syncHangsCronPresets);
inp("hangs-cron-amo").addEventListener("input", syncHangsCronAmoChips);

btn("logout").addEventListener("click", () => {
  if (guestMode) {
    location.href = location.pathname;
    return;
  }
  logout();
});
el("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const b = btn("login-button");
  b.disabled = true;
  setError("login-error");
  try {
    const res = await fetch("/web/db_ui/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: inp("password").value }),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      throw new Error(
        res.status === 401
          ? "Неверный пароль."
          : res.status === 429
            ? "Слишком много попыток. Повторите через минуту."
            : res.status === 503
              ? "Авторизация на сервере не настроена."
              : "Не удалось войти.",
      );
    }
    const data = (await res.json()) as { token?: unknown };
    if (typeof data.token !== "string" || !data.token) throw new Error("Некорректный ответ сервера.");
    try {
      localStorage.setItem(TOKEN_KEY, data.token);
    } catch {
      throw new Error("Браузер не разрешил сохранить токен.");
    }
    token = data.token;
    session++;
    inp("password").value = "";
    await load();
  } catch (err) {
    setError("login-error", err instanceof Error ? err.message : "Ошибка входа.");
  } finally {
    b.disabled = false;
  }
});
window.addEventListener("storage", (e) => {
  if (!guestMode && (e.key === TOKEN_KEY || e.key === null)) logout("Войдите снова.", false);
});

if (guestMode) applyGuestUi(true);
showSettings();
initDemoTab(realtime, { toast });
void load();
