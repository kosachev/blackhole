import { cdekDeltaCsv, type CdekDeltaResponse, defaultCdekRange, validCdekDeltaResponse } from "./features/cdek/cdek";
import { initDemoTab } from "./features/demo/demo";
import {
  AMO_STATUS_PRESETS,
  amoStatusLabel,
  amoStatusShortLabel,
  CDEK_STATUS_LABELS,
  type CdekHangsCheckResponse,
  type CdekHangsSettingsResponse,
  type CdekSkippedLead,
  cdekStatusLabel,
  type CdekStuckLead,
  DEFAULT_HANGS_UI_SETTINGS,
  describeCronExpression,
  filterHangsLeads,
  hangsCsv,
  type HangsUiSettings,
  type HangsWatchLead,
  type HangsWatchMeta,
  parseAmoStatusIds,
  parseCdekCodeList,
  parseTelegramChatIds,
  reconcileHangsWatchlist,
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
const DEV_KEY = "gerda.db-ui.dev.v1";
const GUEST_PARAM = "g";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => el<HTMLInputElement>(id);
const sel = (id: string) => el<HTMLSelectElement>(id);
const btn = (id: string) => el<HTMLButtonElement>(id);
const area = (id: string) => el<HTMLTextAreaElement>(id);
const money = (v: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(v);

type TabName = "kpi" | "cdek" | "hangs" | "demo";
type HangsTabName = "check" | "watch" | "skipped" | "cron";
type SortKey =
  "id" | "leadId" | "responsible" | "statusUser" | "stage" | "price" | "rate" | "leadCreatedAt" | "kpiReachedAt";
type HangsSortKey = "leadId" | "statusId" | "trackcode" | "cdekStatus" | "statusDate" | "duration";
type CdekSortKey =
  | "key"
  | "dealsCount"
  | "clientDelivery"
  | "companyDelivery"
  | "companyReturn"
  | "companyTotal"
  | "delta"
  | "averageDelta";

type ToastAction = {
  label: string;
  onClick: () => void | Promise<void>;
};

let token = "";
let session = 0;
let guestMode = false;
let guestLabel = "";
let settings: Settings = structuredClone(DEFAULT_SETTINGS);
let rows: KpiReportRow[] = [];
let periodRows: KpiReportRow[] = [];
let counted: KpiReportRow[] = [];
let lastDetailRows: KpiReportRow[] = [];
let duplicates = new Set<number>();
let selectedKpiIds = new Set<number>();
let selectedHangsIds = new Set<number>();
let page = 0;
let pageSize = 50;
let loaded = false;
let cdekLoaded = false;
let cdekLoading = false;
let lastCdekData: CdekDeltaResponse | null = null;
let cdekSortKey: CdekSortKey | "" = "";
let cdekSortDir: 1 | -1 = 1;
let hangsCheckResult: CdekHangsCheckResponse | null = null;
let lastQueriedAmoStatuses = new Set<number>();
let lastVisibleHangs: CdekStuckLead[] = [];
let hangsLoading = false;
let hangsSettingsLoaded = false;
let hangsSettingsSaving = false;
let hangsUiSettings: HangsUiSettings = structuredClone(DEFAULT_HANGS_UI_SETTINGS);
let hangsWatchlist: HangsWatchLead[] = [];
let hangsWatchMeta: Record<number, HangsWatchMeta> = {};
let hangsSearch = "";
let hangsWatchSearch = "";
let hangsSortKey: HangsSortKey = "duration";
let hangsSortDir: 1 | -1 = -1;
let activeHangsTab: HangsTabName = "check";
let activeTab: TabName = "kpi";
let detailSearch = "";
let detailStage = "";
let detailManager = "";
let detailDupsOnly = false;
let sortKey: SortKey | "" = "";
let sortDir: 1 | -1 = -1;
let resetTimer: number | undefined;
let kpiAddSaving = false;
let settingsDirty = false;
let cronDirty = false;
let addKpiDirty = false;
let lastSettingsOpener: HTMLElement | null = null;
let confirmResolver: ((ok: boolean) => void) | null = null;
let devMode = false;
let hashSyncReady = false;

const busyButtonContent = new WeakMap<HTMLButtonElement, Node[]>();

const realtime = new RealtimeClient({
  onAuthError: (message) => logout(message),
});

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

const mobileMedia = window.matchMedia("(max-width: 960px)");

function syncMobileSidebarInert() {
  const sidebar = el("sidebar");
  const isOpen = sidebar.classList.contains("open");
  const shouldInert = !guestMode && mobileMedia.matches && !isOpen;
  sidebar.inert = shouldInert;
  btn("mobile-nav-btn").setAttribute("aria-expanded", String(isOpen));
}

function closeMobileNav(restoreFocus = false) {
  const sidebar = el("sidebar");
  const wasOpen = sidebar.classList.contains("open");
  sidebar.classList.remove("open");
  el("sidebar-backdrop").hidden = true;
  syncMobileSidebarInert();
  if (wasOpen && restoreFocus && mobileMedia.matches) {
    btn("mobile-nav-btn").focus();
  }
}

function openMobileNav() {
  const sidebar = el("sidebar");
  sidebar.classList.add("open");
  el("sidebar-backdrop").hidden = false;
  syncMobileSidebarInert();
  sidebar.querySelector<HTMLButtonElement>(".side-tab:not([hidden])")?.focus();
}

function setSidebarCollapsed(collapsed: boolean) {
  el("workspace").classList.toggle("sidebar-collapsed", collapsed);
  const label = collapsed ? "Развернуть панель" : "Свернуть панель";
  btn("sidebar-toggle").title = label;
  btn("sidebar-toggle").setAttribute("aria-label", label);
  btn("sidebar-toggle").setAttribute("aria-expanded", String(!collapsed));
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
  if (el("sidebar").classList.contains("open")) closeMobileNav(true);
  else openMobileNav();
});
el("sidebar-backdrop").addEventListener("click", () => closeMobileNav(true));
mobileMedia.addEventListener("change", syncMobileSidebarInert);

function setDevMode(on: boolean) {
  devMode = on && !guestMode;
  el("nav-dev-group").hidden = !devMode;
  btn("dev-mode-toggle").setAttribute("aria-pressed", String(devMode));
  try {
    if (devMode) localStorage.setItem(DEV_KEY, "1");
    else localStorage.removeItem(DEV_KEY);
  } catch {}
}
try {
  const params = new URLSearchParams(location.search);
  const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (params.get("dev") === "1" || hashParams.get("tab") === "demo" || localStorage.getItem(DEV_KEY) === "1") {
    devMode = true;
  }
} catch {}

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
const validIsoDay = (v: string | null): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

const today = mskToday();
let filters = { from: today, to: today, manager: "" };
let initialTab: TabName = "kpi";
let initialHangsTab: HangsTabName = "check";

{
  const hp = new URLSearchParams(location.hash.replace(/^#/, ""));
  const t = hp.get("tab");
  if (!guestMode && (t === "kpi" || t === "cdek" || t === "hangs" || t === "demo")) initialTab = t;
  const sub = hp.get("sub");
  if (sub === "check" || sub === "watch" || sub === "skipped" || sub === "cron") initialHangsTab = sub;
  const f = hp.get("from");
  const to = hp.get("to");
  if (validIsoDay(f) && validIsoDay(to) && f <= to) {
    filters.from = f;
    filters.to = to;
  }
  const mgr = hp.get("mgr");
  if (!guestMode && mgr) filters.manager = mgr;
}

inp("from").value = filters.from;
inp("to").value = filters.to;

function syncUrlHash() {
  if (!hashSyncReady) return;
  const hp = new URLSearchParams();
  if (!guestMode && activeTab !== "kpi") hp.set("tab", activeTab);
  if (!guestMode && activeTab === "hangs" && activeHangsTab !== "check") hp.set("sub", activeHangsTab);
  if (filters.from !== today || filters.to !== today) {
    hp.set("from", filters.from);
    hp.set("to", filters.to);
  }
  if (!guestMode && filters.manager) hp.set("mgr", filters.manager);
  const nextHash = hp.toString() ? `#${hp.toString()}` : "";
  if (location.hash !== nextHash) {
    history.replaceState(null, "", `${location.pathname}${location.search}${nextHash}`);
  }
}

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

function makeSvg(paths: string, filled = false, size = 14) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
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
const EXT_PATH = "M7 17L17 7M9 7h8v8";
const CHECK_PATH = "M20 6L9 17l-5-5";
const SORT_IDLE_PATH = "M8 9l4-4 4 4M16 15l-4 4-4-4";
const SORT_ASC_PATH = "M8 14l4-4 4 4";
const SORT_DESC_PATH = "M8 10l4 4 4-4";

function makeExternalLink(href: string, text: string, mono = false): HTMLAnchorElement {
  const a = document.createElement("a");
  if (mono) a.className = "mono";
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  const label = document.createElement("span");
  label.textContent = text;
  const icon = makeSvg(EXT_PATH, false, 12);
  icon.classList.add("ext-icon");
  const sr = document.createElement("span");
  sr.className = "sr-only";
  sr.textContent = " (откроется в новой вкладке)";
  a.append(label, icon, sr);
  return a;
}

function syncSortIndicators(headEl: HTMLElement, activeKey: string, dir: 1 | -1) {
  for (const th of headEl.querySelectorAll<HTMLTableCellElement>("th")) {
    const b = th.querySelector<HTMLButtonElement>(".sort-btn");
    if (!b) continue;
    const isActive = Boolean(activeKey) && b.dataset.sort === activeKey;
    if (isActive) {
      b.dataset.dir = dir === 1 ? "asc" : "desc";
      th.setAttribute("aria-sort", dir === 1 ? "ascending" : "descending");
    } else {
      delete b.dataset.dir;
      th.setAttribute("aria-sort", "none");
    }
    const existing = b.querySelector(".sort-icon");
    existing?.remove();
    const icon = makeSvg(isActive ? (dir === 1 ? SORT_ASC_PATH : SORT_DESC_PATH) : SORT_IDLE_PATH, false, 13);
    icon.classList.add("sort-icon");
    b.append(icon);
  }
}

function setButtonBusy(button: HTMLButtonElement, busy: boolean, busyLabel?: string) {
  if (busy) {
    if (!busyButtonContent.has(button)) {
      busyButtonContent.set(
        button,
        [...button.childNodes].map((n) => n.cloneNode(true)),
      );
    }
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    if (busyLabel) {
      const spinner = document.createElement("span");
      spinner.className = "btn-spinner";
      spinner.setAttribute("aria-hidden", "true");
      button.replaceChildren(spinner, document.createTextNode(busyLabel));
    }
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    const saved = busyButtonContent.get(button);
    if (saved) {
      button.replaceChildren(...saved.map((n) => n.cloneNode(true)));
      busyButtonContent.delete(button);
    }
  }
}

function toast(text: string, tone: "ok" | "err" = "ok", action?: ToastAction) {
  const node = document.createElement("div");
  node.className = `toast toast-${tone}`;
  node.setAttribute("role", tone === "err" ? "alert" : "status");

  const msg = document.createElement("span");
  msg.className = "toast-msg";
  msg.textContent = text;
  node.append(msg);

  let timer: number | undefined;
  const dismiss = () => {
    window.clearTimeout(timer);
    node.remove();
  };

  if (action) {
    const actBtn = document.createElement("button");
    actBtn.type = "button";
    actBtn.className = "btn-xs";
    actBtn.textContent = action.label;
    actBtn.addEventListener("click", () => {
      dismiss();
      void action.onClick();
    });
    node.append(actBtn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "btn-ghost toast-close";
  closeBtn.setAttribute("aria-label", "Закрыть уведомление");
  closeBtn.append(makeSvg(CLOSE_PATH, false, 13));
  closeBtn.addEventListener("click", dismiss);
  node.append(closeBtn);

  const duration = action ? 10000 : tone === "err" ? 7000 : 3500;
  const startTimer = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(dismiss, duration);
  };
  node.addEventListener("mouseenter", () => window.clearTimeout(timer));
  node.addEventListener("focusin", () => window.clearTimeout(timer));
  node.addEventListener("mouseleave", startTimer);
  node.addEventListener("focusout", startTimer);

  el("toast-root").append(node);
  startTimer();
}

function confirmDialogEl() {
  return el<HTMLDialogElement>("confirm-dialog");
}

function confirmAction(opts: { title: string; body: string; okLabel: string; danger?: boolean }): Promise<boolean> {
  const dlg = confirmDialogEl();
  el("confirm-title").textContent = opts.title;
  el("confirm-body").textContent = opts.body;
  const okBtn = btn("confirm-ok");
  okBtn.textContent = opts.okLabel;
  okBtn.className = opts.danger ? "btn-danger btn-sm" : "btn-primary btn-sm";
  if (confirmResolver) {
    confirmResolver(false);
    confirmResolver = null;
  }
  return new Promise<boolean>((resolve) => {
    confirmResolver = resolve;
    if (!dlg.open) dlg.showModal();
    btn("confirm-cancel").focus();
  });
}

function finishConfirm(result: boolean) {
  const dlg = confirmDialogEl();
  const resolve = confirmResolver;
  confirmResolver = null;
  if (dlg.open) dlg.close();
  resolve?.(result);
}

btn("confirm-ok").addEventListener("click", () => finishConfirm(true));
btn("confirm-cancel").addEventListener("click", () => finishConfirm(false));
btn("confirm-close").addEventListener("click", () => finishConfirm(false));
confirmDialogEl().addEventListener("cancel", (e) => {
  e.preventDefault();
  finishConfirm(false);
});
confirmDialogEl().addEventListener("click", (e) => {
  if (e.target === confirmDialogEl()) finishConfirm(false);
});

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
  td.textContent = m.name;
  if (m.showId) td.title = `${m.name} (${m.id})`;
  return td;
}

function syncSubtabsOverflow() {
  const host = el("hangs-subtabs");
  if (host.hidden) return;
  const overflows = host.scrollWidth - host.clientWidth > 2;
  const atEnd = host.scrollLeft + host.clientWidth >= host.scrollWidth - 2;
  host.classList.toggle("has-overflow", overflows && !atEnd);
}

el("hangs-subtabs").addEventListener("scroll", syncSubtabsOverflow, { passive: true });
window.addEventListener("resize", syncSubtabsOverflow);

async function requestHangsTab(name: HangsTabName) {
  if (activeHangsTab === "cron" && name !== "cron" && cronDirty) {
    const ok = await confirmAction({
      title: "Несохранённые изменения",
      body: "В настройках автоматических уведомлений есть несохранённые правки. Перейти на другую вкладку без сохранения?",
      okLabel: "Перейти без сохранения",
      danger: true,
    });
    if (!ok) return;
    setCronDirty(false);
    void loadHangsSettings();
  }
  showHangsTab(name);
}

function showHangsTab(name: HangsTabName) {
  activeHangsTab = name;
  const tabs: HangsTabName[] = ["check", "watch", "skipped", "cron"];
  for (const t of tabs) {
    el(`hangs-pane-${t}`).hidden = t !== name;
    const b = btn(`hangs-subtab-${t}-btn`);
    b.classList.toggle("active", t === name);
    b.setAttribute("aria-selected", String(t === name));
    b.tabIndex = t === name ? 0 : -1;
  }
  syncSubtabsOverflow();
  syncUrlHash();
}

el("hangs-subtabs").addEventListener("keydown", (e) => {
  const visibleTabs = [...el("hangs-subtabs").querySelectorAll<HTMLButtonElement>(".top-subtab:not([hidden])")];
  const currentIdx = visibleTabs.indexOf(document.activeElement as HTMLButtonElement);
  if (currentIdx === -1) return;
  let nextIdx = currentIdx;
  if (e.key === "ArrowRight") nextIdx = (currentIdx + 1) % visibleTabs.length;
  else if (e.key === "ArrowLeft") nextIdx = (currentIdx - 1 + visibleTabs.length) % visibleTabs.length;
  else if (e.key === "Home") nextIdx = 0;
  else if (e.key === "End") nextIdx = visibleTabs.length - 1;
  else return;
  e.preventDefault();
  const nextBtn = visibleTabs[nextIdx];
  nextBtn.focus();
  const map: Record<string, HangsTabName> = {
    "hangs-subtab-check-btn": "check",
    "hangs-subtab-watch-btn": "watch",
    "hangs-subtab-skipped-btn": "skipped",
    "hangs-subtab-cron-btn": "cron",
  };
  const target = map[nextBtn.id];
  if (target) void requestHangsTab(target);
});

const TAB_TITLES: Record<TabName, string> = {
  kpi: "KPI менеджеров",
  cdek: "Стоимость СДЭК",
  hangs: "Зависания СДЭК",
  demo: "Диагностика WebSocket",
};

async function requestTab(name: TabName) {
  if (guestMode && name !== "kpi") return;
  if (activeTab === "hangs" && activeHangsTab === "cron" && name !== "hangs" && cronDirty) {
    const ok = await confirmAction({
      title: "Несохранённые изменения",
      body: "В настройках уведомлений Telegram есть несохранённые правки. Перейти в другой раздел без сохранения?",
      okLabel: "Перейти без сохранения",
      danger: true,
    });
    if (!ok) return;
    setCronDirty(false);
    void loadHangsSettings();
  }
  showTab(name);
}

function showTab(name: TabName) {
  if (guestMode && name !== "kpi") return;
  if (name === "demo" && !devMode) setDevMode(true);
  activeTab = name;
  closeMobileNav();
  el("topbar-title").textContent = TAB_TITLES[name];
  el("hangs-subtabs").hidden = name !== "hangs";
  const showKpiActions = name === "kpi" && !guestMode;
  el("kpi-topbar-actions").hidden = !showKpiActions;
  el("topbar-divider").hidden = !showKpiActions;

  const tabs: TabName[] = ["kpi", "cdek", "hangs", "demo"];
  for (const t of tabs) {
    el(`tab-${t}`).hidden = t !== name;
    const b = btn(`tab-${t}-btn`);
    b.classList.toggle("active", t === name);
    if (t === name) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  if (name === "cdek" && !cdekLoaded && !cdekLoading) {
    const range = defaultCdekRange();
    inp("cdek-from").value = range.from;
    inp("cdek-to").value = range.to;
    syncCdekPresets();
    void loadCdek();
  }
  if (name === "hangs") {
    syncHangsControls();
    renderHangsIdleSummary();
    renderHangsWatchlist();
    syncSubtabsOverflow();
    if (!hangsSettingsLoaded) void loadHangsSettings();
  }
  syncUrlHash();
}

function showCdek(data: CdekDeltaResponse) {
  lastCdekData = data;
  btn("cdek-csv").disabled = false;
  el("cdek-skeleton").hidden = true;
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

  const sortedMonths = cdekSortKey
    ? [...calculation.months].sort((a, b) => {
        if (cdekSortKey === "key") return a.key.localeCompare(b.key) * cdekSortDir;
        return (a[cdekSortKey] - b[cdekSortKey]) * cdekSortDir;
      })
    : calculation.months;

  syncSortIndicators(el("cdek-head"), cdekSortKey, cdekSortDir);

  const body = el<HTMLTableSectionElement>("cdek-months-body");
  body.replaceChildren();
  if (!sortedMonths.length) emptyRow(body, 8);
  const tone = (v: number) => (v > 0 ? "num-pos" : v < 0 ? "num-neg" : "");
  for (const m of sortedMonths) {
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
  setButtonBusy(btn("cdek-submit"), true, "Пересчёт…");
  if (!cdekLoaded) el("cdek-skeleton").hidden = false;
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
    el("cdek-skeleton").hidden = true;
    cdekError(err instanceof Error ? err.message : "Ошибка загрузки данных.");
    el("cdek-status").textContent = cdekLoaded
      ? "Не удалось обновить. Показан прошлый расчёт."
      : "Данные не загружены.";
  } finally {
    cdekLoading = false;
    setButtonBusy(btn("cdek-submit"), false);
  }
}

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

function toggleHangsWatch(lead: CdekStuckLead | CdekSkippedLead, withUndo = false) {
  const wasWatched = hangsWatchlist.some((item) => item.leadId === lead.leadId);
  const prevLead = wasWatched ? hangsWatchlist.find((item) => item.leadId === lead.leadId) : undefined;
  hangsWatchlist = toggleHangsWatchlist(hangsWatchlist, lead);
  saveHangsWatchlist();
  if (hangsCheckResult) renderHangsReport();
  else renderHangsWatchlist();
  if (wasWatched && withUndo && prevLead) {
    toast(`Сделка #${lead.leadId} убрана с контроля`, "ok", {
      label: "Отменить",
      onClick: () => {
        if (!hangsWatchlist.some((item) => item.leadId === prevLead.leadId)) {
          hangsWatchlist = [...hangsWatchlist, prevLead];
          saveHangsWatchlist();
          if (hangsCheckResult) renderHangsReport();
          else renderHangsWatchlist();
        }
      },
    });
  }
}

function hangsWatchButton(lead: CdekStuckLead | CdekSkippedLead, withUndo = false) {
  const watched = hangsWatchlist.some((item) => item.leadId === lead.leadId);
  const b = document.createElement("button");
  b.type = "button";
  b.className = watched ? "watch-btn active" : "watch-btn";
  b.append(makeSvg(STAR_PATH, watched));
  b.title = watched ? "Убрать из списка «На контроль»" : "Добавить в список «На контроль»";
  b.setAttribute("aria-pressed", String(watched));
  b.setAttribute("aria-label", b.title);
  b.addEventListener("click", () => toggleHangsWatch(lead, withUndo));
  return b;
}

function syncHangsBulkBar() {
  const count = selectedHangsIds.size;
  el("hangs-bulk-bar").hidden = count === 0;
  el("hangs-bulk-count").textContent = `Выбрано сделок: ${count}`;
  const selectAll = inp("hangs-select-all");
  const allVisible = lastVisibleHangs.length > 0 && lastVisibleHangs.every((l) => selectedHangsIds.has(l.leadId));
  selectAll.checked = allVisible;
  selectAll.indeterminate = !allVisible && lastVisibleHangs.some((l) => selectedHangsIds.has(l.leadId));
}

function appendHangsLeadCells(
  row: HTMLTableRowElement,
  lead: HangsWatchLead,
  now: number,
  domain: string,
  opts: { selectable?: boolean; watchMeta?: HangsWatchMeta; undoOnUnwatch?: boolean } = {},
) {
  if (opts.selectable) {
    const selTd = row.insertCell();
    selTd.className = "select-cell";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "row-check";
    cb.checked = selectedHangsIds.has(lead.leadId);
    cb.setAttribute("aria-label", `Выбрать сделку ${lead.leadId}`);
    cb.addEventListener("change", () => {
      if (cb.checked) selectedHangsIds.add(lead.leadId);
      else selectedHangsIds.delete(lead.leadId);
      syncHangsBulkBar();
    });
    selTd.append(cb);
  }

  const watchTd = row.insertCell();
  watchTd.className = "watch-cell";
  watchTd.append(hangsWatchButton(lead, Boolean(opts.undoOnUnwatch)));

  const leadTd = row.insertCell();
  const amoLink = makeExternalLink(`https://${domain}/leads/detail/${lead.leadId}`, lead.name || `#${lead.leadId}`);
  amoLink.title = `${lead.name || lead.leadId} (#${lead.leadId})`;
  leadTd.append(amoLink);
  const idSub = document.createElement("span");
  idSub.className = "sub mono";
  idSub.textContent = `#${lead.leadId}`;
  leadTd.append(idSub);

  const amoTd = row.insertCell();
  const amoBadge = badge(
    amoStatusShortLabel(lead.statusId),
    lead.statusId === 30999157 ? "badge-warn" : "badge-neutral",
  );
  amoBadge.title = amoStatusLabel(lead.statusId);
  amoTd.append(amoBadge);

  const trackTd = row.insertCell();
  trackTd.append(
    makeExternalLink(
      `https://lk.cdek.ru/order-history/${encodeURIComponent(lead.trackcode)}/view`,
      lead.trackcode,
      true,
    ),
  );

  const cdekTd = row.insertCell();
  cdekTd.textContent = lead.cdekStatus || "—";
  if (opts.watchMeta?.resolved) {
    const resBadge = badge("Вышла из зависания", "badge-accent");
    resBadge.classList.add("dup-inline");
    cdekTd.append(resBadge);
  }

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
    const critDays = Math.max(6, hangsUiSettings.thresholdDays * 2);
    const isCrit = !opts.watchMeta?.resolved && days >= critDays;
    const durTd = cell(row, `${days} д ${hours} ч`, true, isCrit ? "num-neg" : "");
    if (isCrit) {
      const critTag = badge("крит.", "badge-danger");
      critTag.classList.add("dur-crit-tag");
      durTd.append(critTag);
    }
  }
}

function renderHangsWatchlist() {
  const body = el<HTMLTableSectionElement>("hangs-watch-body");
  body.replaceChildren();
  const countTag = el("hangs-subtab-watch-count");
  countTag.textContent = String(hangsWatchlist.length);
  countTag.hidden = hangsWatchlist.length === 0;
  const q = hangsWatchSearch.trim().toLowerCase();
  const filtered = hangsWatchlist.filter((lead) => {
    if (!q) return true;
    return [lead.leadId, lead.name, lead.trackcode, lead.cdekStatus, amoStatusLabel(lead.statusId)]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  el("hangs-watch-note").textContent = hangsWatchlist.length
    ? q
      ? `Показано: ${filtered.length} из ${hangsWatchlist.length}`
      : `Сделок: ${hangsWatchlist.length}`
    : "";
  btn("hangs-watch-csv").disabled = filtered.length === 0;
  if (hangsCheckResult) {
    el("hangs-watch-sync").textContent =
      `Последняя сверка с amoCRM: ${dateTime(Math.floor(hangsCheckResult.checkedAt / 1000))} МСК`;
  }
  if (!filtered.length) {
    emptyRow(
      body,
      7,
      hangsWatchlist.length
        ? "По поисковому запросу в списке «На контроль» ничего не найдено."
        : "Список «На контроль» пуст. Отметьте сделку звёздочкой на вкладке «Проверка».",
    );
    return;
  }
  const domain = hangsCheckResult?.amoDomain || "gerda.amocrm.ru";
  const now = hangsCheckResult?.checkedAt ?? Date.now();
  for (const lead of filtered) {
    const tr = body.insertRow();
    appendHangsLeadCells(tr, lead, now, domain, {
      watchMeta: hangsWatchMeta[lead.leadId],
      undoOnUnwatch: true,
    });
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
  syncSubtabsOverflow();
}

function renderHangsIdleSummary() {
  const names = hangsUiSettings.amoStatuses.map(amoStatusShortLabel).join(", ");
  const cdekPart = hangsUiSettings.cdekStatuses.length
    ? ` · Коды СДЭК: ${hangsUiSettings.cdekStatuses.join(", ")}`
    : "";
  el("hangs-idle-summary").textContent =
    `Порог ≥ ${hangsUiSettings.thresholdDays} дн. · Статусы amoCRM: ${names}${cdekPart}`;
}

function syncHangsStaleIndicator() {
  if (!hangsCheckResult) {
    el("hangs-stale-note").hidden = true;
    return;
  }
  const hasUnqueried = hangsUiSettings.amoStatuses.some((id) => !lastQueriedAmoStatuses.has(id));
  el("hangs-stale-note").hidden = !hasUnqueried;
}

function syncHangsThresholdPresets() {
  const host = el("hangs-threshold-presets");
  host.replaceChildren();
  for (const days of [0, 3, 7, 14]) {
    const b = document.createElement("button");
    b.type = "button";
    const active = hangsUiSettings.thresholdDays === days;
    b.className = active ? "preset-btn active" : "preset-btn";
    b.setAttribute("aria-pressed", String(active));
    b.textContent = days === 0 ? "Все" : `${days}д`;
    b.addEventListener("click", () => {
      hangsUiSettings = { ...hangsUiSettings, thresholdDays: days };
      inp("hangs-threshold").value = String(days);
      saveHangsUiSettings();
      syncHangsThresholdPresets();
      renderHangsIdleSummary();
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
    const isSelected = selected.has(item.id);
    const b = document.createElement("button");
    b.type = "button";
    b.className = isSelected ? "amo-chip active" : "amo-chip";
    b.setAttribute("aria-pressed", String(isSelected));
    b.title = `${item.label} (ID: ${item.id})`;
    if (isSelected) {
      const checkWrap = document.createElement("span");
      checkWrap.className = "amo-chip-check";
      checkWrap.append(makeSvg(CHECK_PATH, false, 12));
      b.append(checkWrap);
    }
    b.append(document.createTextNode(item.label));
    b.addEventListener("click", () => onToggle(item.id));
    host.append(b);
  }
}

function syncHangsAmoChips() {
  renderAmoChips("hangs-amo-chips", hangsUiSettings.amoStatuses, (id) => {
    const removing = hangsUiSettings.amoStatuses.includes(id);
    const next = removing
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
    renderHangsIdleSummary();
    if (hangsCheckResult) {
      if (!removing && !lastQueriedAmoStatuses.has(id)) {
        void runHangsCheck();
      } else {
        syncHangsStaleIndicator();
        renderHangsReport();
      }
    }
  });
}

function setCronDirty(dirty: boolean) {
  cronDirty = dirty;
  el("hangs-cron-dirty").hidden = !dirty;
}

function updateCronHumanPreview() {
  el("hangs-cron-human").textContent = describeCronExpression(inp("hangs-cron-expr").value);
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
    const active = current === preset.cron;
    b.className = active ? "preset-btn active" : "preset-btn";
    b.setAttribute("aria-pressed", String(active));
    b.textContent = preset.label;
    b.addEventListener("click", () => {
      inp("hangs-cron-expr").value = preset.cron;
      syncHangsCronPresets();
      updateCronHumanPreview();
      setCronDirty(true);
    });
    host.append(b);
  }
  updateCronHumanPreview();
}

function syncHangsCronAmoChips() {
  const current = parseAmoStatusIds(inp("hangs-cron-amo").value) ?? [];
  renderAmoChips("hangs-cron-amo-chips", current, (id) => {
    const parsed = parseAmoStatusIds(inp("hangs-cron-amo").value) ?? [];
    const next = parsed.includes(id) ? parsed.filter((item) => item !== id) : [...parsed, id];
    if (next.length === 0) {
      toast("Для расписания нужен хотя бы один статус amoCRM", "err");
      return;
    }
    inp("hangs-cron-amo").value = next.join(", ");
    syncHangsCronAmoChips();
    setCronDirty(true);
  });
}

function syncHangsCronCdekChips() {
  const host = el("hangs-cron-cdek-chips");
  host.replaceChildren();
  const current = new Set(parseCdekCodeList(inp("hangs-cron-cdek").value) ?? []);
  const commonCodes = ["3", "6", "10", "11", "12", "5", "4/20"];
  for (const code of commonCodes) {
    const label = CDEK_STATUS_LABELS[code] ? `${code} · ${CDEK_STATUS_LABELS[code]}` : code;
    const active = current.has(code);
    const b = document.createElement("button");
    b.type = "button";
    b.className = active ? "amo-chip active" : "amo-chip";
    b.setAttribute("aria-pressed", String(active));
    if (active) {
      const checkWrap = document.createElement("span");
      checkWrap.className = "amo-chip-check";
      checkWrap.append(makeSvg(CHECK_PATH, false, 12));
      b.append(checkWrap);
    }
    b.append(document.createTextNode(label));
    b.addEventListener("click", () => {
      const parsed = parseCdekCodeList(inp("hangs-cron-cdek").value) ?? [];
      const next = parsed.includes(code) ? parsed.filter((c) => c !== code) : [...parsed, code];
      inp("hangs-cron-cdek").value = next.join(", ");
      syncHangsCronCdekChips();
      setCronDirty(true);
    });
    host.append(b);
  }
}

function syncHangsControls() {
  inp("hangs-threshold").value = String(hangsUiSettings.thresholdDays);
  inp("hangs-amo-statuses").value = hangsUiSettings.amoStatuses.join(", ");
  inp("hangs-cdek-statuses").value = hangsUiSettings.cdekStatuses.join(", ");
  syncHangsThresholdPresets();
  syncHangsAmoChips();
  syncHangsStaleIndicator();
}

function ensureHangsAdvExpanded(focusInputId: string) {
  const box = el("hangs-adv-fields");
  if (box.hidden) {
    box.hidden = false;
    btn("hangs-adv-toggle").setAttribute("aria-expanded", "true");
  }
  inp(focusInputId).focus();
}

function readHangsUiFromInputs(): boolean {
  const threshold = Number(inp("hangs-threshold").value.trim());
  if (!Number.isFinite(threshold) || threshold < 0) {
    hangsError("Укажите корректный порог дней (0 или больше).");
    inp("hangs-threshold").focus();
    return false;
  }
  const amoStatuses = parseAmoStatusIds(inp("hangs-amo-statuses").value);
  if (!amoStatuses || amoStatuses.length === 0) {
    hangsError("Укажите хотя бы один числовой ID статуса amoCRM.");
    ensureHangsAdvExpanded("hangs-amo-statuses");
    return false;
  }
  const cdekStatuses = parseCdekCodeList(inp("hangs-cdek-statuses").value);
  if (!cdekStatuses) {
    hangsError("Коды статусов СДЭК должны быть числами (например: 3, 4/20, 12).");
    ensureHangsAdvExpanded("hangs-cdek-statuses");
    return false;
  }
  hangsError();
  hangsUiSettings = { thresholdDays: threshold, amoStatuses, cdekStatuses };
  saveHangsUiSettings();
  syncHangsThresholdPresets();
  syncHangsAmoChips();
  renderHangsIdleSummary();
  syncHangsStaleIndicator();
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
  const baseMatched = filterHangsLeads(
    hangsCheckResult.leads,
    { thresholdDays: hangsUiSettings.thresholdDays, amoStatuses: hangsUiSettings.amoStatuses, cdekStatuses: [] },
    hangsCheckResult.checkedAt,
  );
  const counts = new Map<string, number>();
  for (const lead of baseMatched) {
    const code = lead.cdekStatusCode || "—";
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const selected = new Set(hangsUiSettings.cdekStatuses);
  for (const code of selected) {
    if (!counts.has(code)) counts.set(code, 0);
  }
  resetBtn.hidden = selected.size === 0;
  if (!counts.size) {
    const empty = document.createElement("span");
    empty.className = "muted small";
    empty.textContent = "Нет статусов для текущего порога.";
    host.append(empty);
    return;
  }

  for (const [code, cnt] of [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru", { numeric: true }),
  )) {
    if (code === "—") continue;
    const isActive = selected.has(code);
    const b = document.createElement("button");
    b.type = "button";
    b.className = isActive ? "status-tile active" : "status-tile";
    b.setAttribute("aria-pressed", String(isActive));
    const name = document.createElement("span");
    name.className = "status-tile-name";
    name.textContent = cdekStatusLabel(code);
    const num = document.createElement("span");
    num.className = "status-tile-cnt";
    num.textContent = String(cnt);
    b.append(name, num);
    b.title = cdekStatusLabel(code);
    b.addEventListener("click", () => {
      const next = isActive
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
  el("hangs-skeleton").hidden = true;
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

  lastVisibleHangs = visible;
  btn("hangs-csv").disabled = visible.length === 0;
  for (const id of [...selectedHangsIds]) {
    if (!visible.some((l) => l.leadId === id)) selectedHangsIds.delete(id);
  }

  syncSortIndicators(el("hangs-head"), hangsSortKey, hangsSortDir);
  el("hangs-table-note").textContent = `Показано: ${visible.length} из ${matched.length}`;

  const body = el<HTMLTableSectionElement>("hangs-body");
  body.replaceChildren();
  const domain = hangsCheckResult.amoDomain || "gerda.amocrm.ru";
  if (!visible.length) {
    emptyRow(body, 8, matched.length ? "По поисковому запросу сделок не найдено." : "Зависших сделок выше порога нет.");
  } else {
    for (const lead of visible) {
      const tr = body.insertRow();
      appendHangsLeadCells(tr, lead, now, domain, { selectable: true });
    }
  }

  syncHangsBulkBar();
  renderHangsSkipped();
  renderHangsWatchlist();
  syncSubtabsOverflow();
}

async function runHangsCheck() {
  if (!token || hangsLoading) return;
  if (!readHangsUiFromInputs()) return;
  const currentSession = session;
  const queriedStatuses = [...hangsUiSettings.amoStatuses];
  hangsLoading = true;
  setButtonBusy(btn("hangs-check-btn"), true, "Проверка…");
  if (!hangsCheckResult) {
    el("hangs-idle-hint").hidden = true;
    el("hangs-skeleton").hidden = false;
  }
  hangsError();
  el("hangs-status").textContent = "Проверка сделок в amoCRM…";
  try {
    const query = encodeURIComponent(queriedStatuses.join(","));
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
    lastQueriedAmoStatuses = new Set(queriedStatuses);
    const reconciled = reconcileHangsWatchlist(hangsWatchlist, data, queriedStatuses);
    hangsWatchlist = reconciled.watchlist;
    hangsWatchMeta = { ...hangsWatchMeta, ...reconciled.meta };
    saveHangsWatchlist();
    syncHangsStaleIndicator();
    renderHangsReport();
    el("hangs-status").textContent = `Проверено ${dateTime(Math.floor(data.checkedAt / 1000))} МСК`;
  } catch (err) {
    if (currentSession !== session) return;
    el("hangs-skeleton").hidden = true;
    if (!hangsCheckResult) el("hangs-idle-hint").hidden = false;
    hangsError(err instanceof Error ? err.message : "Ошибка выполнения проверки.");
    el("hangs-status").textContent = hangsCheckResult ? "Ошибка обновления. Показаны прошлые данные." : "Не проверено.";
  } finally {
    hangsLoading = false;
    setButtonBusy(btn("hangs-check-btn"), false);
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
  syncHangsCronCdekChips();
  setCronDirty(false);

  el("hangs-subtab-cron-dot").classList.toggle("on", s.enabled);
  el("hangs-subtab-cron-sr").textContent = s.enabled ? "Автопроверка включена" : "Автопроверка выключена";
  el("hangs-cron-meta").textContent =
    s.enabled && nextRunAt
      ? `Следующий запуск: ${dateTime(Math.floor(nextRunAt / 1000))} МСК`
      : "Автопроверка выключена";

  const failedBox = el("hangs-cron-failed-chats");
  if (lastRun && lastRun.failedChats.length > 0) {
    failedBox.textContent = `Частичный сбой доставки Telegram: не удалось отправить в чаты ${lastRun.failedChats.join(", ")}.`;
    failedBox.hidden = false;
  } else {
    failedBox.textContent = "";
    failedBox.hidden = true;
  }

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
  setButtonBusy(btn("hangs-cron-reload"), true, "Загрузка…");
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
    if (!res.ok) throw new Error(`Не удалось загрузить настройки расписания (HTTP ${res.status}).`);
    const data: unknown = await res.json();
    if (!validHangsSettingsResponse(data)) throw new Error("Некорректный формат настроек расписания.");
    if (currentSession !== session) return;
    hangsSettingsLoaded = true;
    showHangsSettings(data);
  } catch (err) {
    if (currentSession !== session) return;
    hangsCronError(err instanceof Error ? err.message : "Ошибка загрузки настроек расписания.");
  } finally {
    setButtonBusy(btn("hangs-cron-reload"), false);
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
    hangsCronError("Порог дней должен быть 0 или больше.");
    return;
  }
  if (!amoStatuses || amoStatuses.length === 0) {
    hangsCronError("Укажите хотя бы один числовой ID статуса amoCRM.");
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
    hangsCronError("При включённых уведомлениях укажите хотя бы один Telegram Chat ID.");
    return;
  }

  const currentSession = session;
  hangsSettingsSaving = true;
  setButtonBusy(btn("hangs-cron-save"), true, "Сохранение…");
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
    toast("Настройки уведомлений сохранены");
  } catch (err) {
    if (currentSession !== session) return;
    hangsCronError(err instanceof Error ? err.message : "Ошибка сохранения настроек.");
  } finally {
    hangsSettingsSaving = false;
    setButtonBusy(btn("hangs-cron-save"), false);
  }
}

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
  const ratedCount = counted.length - missing;
  const undated = rows.filter((r) => r.kpiReachedAt === null).length;

  el("kpi-skeleton").hidden = true;
  el("report").hidden = false;
  el("total").textContent = `${money(totalKop / 100)} ₽`;
  el("kpi-counted").textContent = String(counted.length);
  el("kpi-avg").textContent = ratedCount > 0 ? `${money(totalKop / 100 / ratedCount)} ₽` : "—";
  const avgNote = el("kpi-avg-note");
  if (missing > 0 && ratedCount > 0) {
    avgNote.textContent = `по ${ratedCount} из ${counted.length}`;
    avgNote.hidden = false;
  } else {
    avgNote.textContent = "";
    avgNote.hidden = true;
  }
  el("kpi-dups-row").hidden = !dedupe.shadowed;
  el("kpi-dups-val").textContent = String(dedupe.shadowed);
  el("kpi-unrated-row").hidden = !missing;
  el("kpi-unrated-val").textContent = String(missing);

  const warnHost = el("warnings");
  warnHost.replaceChildren();
  if (missing) {
    const box = document.createElement("div");
    box.className = "alert alert-warn row-between";
    box.append(document.createTextNode(`Без ставки: ${missing} — не включены в сумму и средний KPI.`));
    if (!guestMode) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn-sm";
      b.textContent = "Задать ставки";
      b.addEventListener("click", () => openSettings(b));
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

function makeMatrixStageButton(
  count: number,
  amountKop: number,
  unrated: number,
  selected: boolean,
  title: string,
  onClick: () => void,
): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "matrix-btn";
  b.setAttribute("aria-pressed", String(selected));
  b.title = title;
  const stack = document.createElement("span");
  stack.className = "matrix-cell-stack";

  const main = document.createElement("span");
  main.className = unrated ? "matrix-amt-main num-warn" : "matrix-amt-main";
  main.textContent = unrated ? "без ставки" : `${money(amountKop / 100)} ₽`;

  const sub = document.createElement("span");
  sub.className = "matrix-cnt-sub";
  sub.textContent = `${count} шт.`;

  stack.append(main, sub);
  b.append(stack);
  b.addEventListener("click", onClick);
  return b;
}

function renderSummary(groups: SummaryRow[]) {
  const head = el<HTMLTableSectionElement>("summary-head");
  const body = el<HTMLTableSectionElement>("summary-body");
  const foot = el<HTMLTableSectionElement>("summary-foot");
  head.replaceChildren();
  body.replaceChildren();
  foot.replaceChildren();

  const configured = settings.stages.map((s) => s.id);
  const extra = [...new Set(groups.map((g) => g.stage))]
    .filter((s) => !configured.includes(s))
    .sort((a, b) => a.localeCompare(b, "ru"));
  const stages = [...configured, ...extra];

  const htr = head.insertRow();
  const mgrTh = document.createElement("th");
  mgrTh.textContent = "Менеджер";
  htr.append(mgrTh);
  for (const stage of stages) {
    const th = document.createElement("th");
    th.className = "number matrix-stage-col";
    const wrap = document.createElement("span");
    wrap.className = "matrix-stage-head";
    const dot = document.createElement("span");
    dot.className = stageDotClass(stage);
    dot.setAttribute("aria-hidden", "true");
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
    const mgrSelected = detailManager === m.manager && !detailStage;
    const mgrTd = tr.insertCell();
    mgrTd.className = "matrix-cell-td";
    const mgrBtn = document.createElement("button");
    mgrBtn.type = "button";
    mgrBtn.className = "matrix-btn matrix-mgr-btn";
    mgrBtn.setAttribute("aria-pressed", String(mgrSelected));
    const info = mgrShort(m.manager);
    mgrBtn.textContent = info.name;
    mgrBtn.title = info.showId ? `${info.name} (${info.id}) — фильтровать детализацию` : "Фильтровать детализацию";
    mgrBtn.addEventListener("click", () => {
      detailManager = mgrSelected ? "" : m.manager;
      detailStage = "";
      sel("detail-stage").value = "";
      page = 0;
      renderSummary(groups);
      showDetails();
    });
    mgrTd.append(mgrBtn);

    for (const stage of stages) {
      const g = m.byStage.get(stage);
      const td = tr.insertCell();
      td.className = "number matrix-stage-col";
      if (!g) {
        const dash = document.createElement("span");
        dash.className = "matrix-dash";
        dash.textContent = "—";
        td.append(dash);
        continue;
      }
      td.className = "number matrix-stage-col matrix-cell-td";
      const cellSelected = detailManager === m.manager && detailStage === stage;
      td.append(
        makeMatrixStageButton(
          g.count,
          g.amount,
          g.unrated,
          cellSelected,
          `${info.name} · ${stageName(stage, settings)}`,
          () => {
            detailManager = cellSelected ? "" : m.manager;
            detailStage = cellSelected ? "" : stage;
            sel("detail-stage").value = detailStage;
            page = 0;
            renderSummary(groups);
            showDetails();
          },
        ),
      );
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

  if (managers.length <= 1) return;

  const sub = foot.insertRow();
  sub.className = "subtotal";
  const totTd = sub.insertCell();
  const hasMatrixFilter = Boolean(detailManager || detailStage);
  if (hasMatrixFilter) {
    totTd.className = "matrix-cell-td";
    const totBtn = document.createElement("button");
    totBtn.type = "button";
    totBtn.className = "matrix-btn matrix-mgr-btn";
    totBtn.textContent = "Итого";
    totBtn.title = "Сбросить фильтр по менеджеру и этапу";
    totBtn.addEventListener("click", () => {
      detailManager = "";
      detailStage = "";
      sel("detail-stage").value = "";
      page = 0;
      renderSummary(groups);
      showDetails();
    });
    totTd.append(totBtn);
  } else {
    totTd.textContent = "Итого";
  }

  for (const stage of stages) {
    const stageRows = groups.filter((g) => g.stage === stage);
    const cnt = stageRows.reduce((s, g) => s + g.count, 0);
    const amt = stageRows.reduce((s, g) => s + g.amount, 0);
    const unrated = stageRows.reduce((s, g) => s + g.unrated, 0);
    const td = sub.insertCell();
    if (!cnt) {
      td.className = "number matrix-stage-col";
      const dash = document.createElement("span");
      dash.className = "matrix-dash";
      dash.textContent = "—";
      td.append(dash);
      continue;
    }
    td.className = "number matrix-stage-col matrix-cell-td";
    const stageSelected = !detailManager && detailStage === stage;
    td.append(
      makeMatrixStageButton(
        cnt,
        amt,
        unrated === cnt ? unrated : 0,
        stageSelected,
        `Все менеджеры · ${stageName(stage, settings)}`,
        () => {
          detailManager = "";
          detailStage = stageSelected ? "" : stage;
          sel("detail-stage").value = detailStage;
          page = 0;
          renderSummary(groups);
          showDetails();
        },
      ),
    );
  }
  cell(sub, counted.length, true);
  cell(sub, money(groups.reduce((s, g) => s + g.amount, 0) / 100), true, "matrix-sum");
}

function syncKpiBulkBar(pageSlice: KpiReportRow[]) {
  if (guestMode) {
    el("kpi-bulk-bar").hidden = true;
    return;
  }
  const count = selectedKpiIds.size;
  el("kpi-bulk-bar").hidden = count === 0;
  el("kpi-bulk-count").textContent = `Выбрано записей: ${count}`;
  const selectAll = inp("kpi-select-all");
  const allOnPage = pageSlice.length > 0 && pageSlice.every((r) => selectedKpiIds.has(r.id));
  selectAll.checked = allOnPage;
  selectAll.indeterminate = !allOnPage && pageSlice.some((r) => selectedKpiIds.has(r.id));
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

  lastDetailRows = list;
  for (const id of [...selectedKpiIds]) {
    if (!list.some((r) => r.id === id)) selectedKpiIds.delete(id);
  }

  syncSortIndicators(el("detail-head"), sortKey, sortDir);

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
  el("detail-csv-label").textContent = hasSubFilter ? `Детализация CSV (${list.length})` : "Детализация CSV";

  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  page = Math.min(Math.max(page, 0), pages - 1);
  const body = el<HTMLTableSectionElement>("detail-body");
  body.replaceChildren();
  const detailCols = guestMode ? 9 : 11;
  const pageSlice = list.slice(page * pageSize, (page + 1) * pageSize);

  if (!list.length)
    emptyRow(
      body,
      detailCols,
      periodRows.length ? "По фильтру записей не найдено." : "За выбранный период записей нет.",
    );

  const managers = guestMode ? [] : knownManagers();

  for (const r of pageSlice) {
    const tr = body.insertRow();
    const isDup = duplicates.has(r.id);
    if (isDup) {
      tr.className = "duplicate";
      tr.title = r.latest ? "Актуальная запись сделки с дублями" : "Дубликат сделки: в расчёте сумм не учитывается";
    }

    if (!guestMode) {
      const selTd = tr.insertCell();
      selTd.className = "select-cell";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "row-check";
      cb.checked = selectedKpiIds.has(r.id);
      cb.setAttribute("aria-label", `Выбрать запись ${r.id}`);
      cb.addEventListener("change", () => {
        if (cb.checked) selectedKpiIds.add(r.id);
        else selectedKpiIds.delete(r.id);
        syncKpiBulkBar(pageSlice);
      });
      selTd.append(cb);
    }

    cell(tr, r.id, false, "mono muted");

    const leadTd = tr.insertCell();
    if (/^\d+$/.test(r.leadId)) {
      leadTd.append(makeExternalLink(`https://gerda.amocrm.ru/leads/detail/${r.leadId}`, r.leadId, true));
    } else leadTd.textContent = r.leadId || "—";

    if (guestMode) renderMgrCell(tr, r.responsibleUser);
    else renderResponsibleSelectCell(tr, r, managers);
    renderMgrCell(tr, r.statusUser);

    const stageTd = tr.insertCell();
    stageTd.append(badge(stageName(r.kpiType, settings), stageBadgeClass(r.kpiType)));
    if (isDup) {
      const dupBadge = badge(r.latest ? "Дубль" : "Не в расчёте", "badge-danger");
      dupBadge.classList.add("dup-inline");
      stageTd.append(dupBadge);
    }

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

  syncKpiBulkBar(pageSlice);
  const fromIdx = list.length ? page * pageSize + 1 : 0;
  const toIdx = Math.min((page + 1) * pageSize, list.length);
  el("page").textContent =
    `${fromIdx}–${toIdx} из ${list.length} · Стр. ${page + 1}/${pages}${counted.length === periodRows.length ? "" : ` · В расчёте: ${counted.length}`}`;
  btn("previous").disabled = page === 0;
  btn("next").disabled = page + 1 >= pages;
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
    void handleResponsibleChange(row, nextValue, select, prevValue, (v) => {
      prevValue = v;
    });
  });
  wrap.append(select);
  td.append(wrap);
}

async function handleResponsibleChange(
  row: KpiReportRow,
  responsibleUser: string,
  select: HTMLSelectElement,
  prevValue: string,
  onCommitted: (value: string) => void,
) {
  const sameLeadCount = row.leadId ? rows.filter((x) => x.leadId === row.leadId).length : 1;
  if (sameLeadCount > 1) {
    const ok = await confirmAction({
      title: `Изменить ответственного для сделки #${row.leadId}?`,
      body: `В базе найдено записей по этой сделке: ${sameLeadCount}. Переназначение на «${mgrShort(responsibleUser).name}» обновит все связанные записи этой сделки.`,
      okLabel: "Переназначить",
    });
    if (!ok) {
      select.value = prevValue;
      return;
    }
  }
  await updateKpiResponsible(row, responsibleUser, select, prevValue, onCommitted);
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
  delBtn.addEventListener("click", async () => {
    const rate = rateKopecks(row.kpiType, settings);
    const rateText = rate === null ? "без ставки" : `${money(rate / 100)} ₽`;
    const dealText = row.leadId ? `Сделка #${row.leadId}` : `Запись #${row.id}`;
    const ok = await confirmAction({
      title: `Удалить запись #${row.id}?`,
      body: `${dealText} · ${mgrShort(row.responsibleUser).name} · ${stageName(row.kpiType, settings)} (${rateText}). Запись будет удалена из базы без возможности восстановления.`,
      okLabel: "Удалить",
      danger: true,
    });
    if (!ok) return;
    void deleteKpiRow(row, delBtn);
  });
  td.append(delBtn);
}

async function patchKpiResponsible(rowId: number, responsibleUser: string): Promise<number> {
  const res = await fetch(`/web/db_ui/kpi/${rowId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
    body: JSON.stringify({ responsibleUser }),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 401) {
    logout("Сессия недействительна. Войдите снова.");
    throw new Error("401");
  }
  if (!res.ok) throw new Error(`Не удалось изменить ответственного (HTTP ${res.status}).`);
  const data = (await res.json().catch(() => null)) as { updatedRows?: unknown } | null;
  return typeof data?.updatedRows === "number" ? data.updatedRows : 1;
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
  select.classList.add("is-busy");
  try {
    const updatedRows = await patchKpiResponsible(row.id, responsibleUser);
    if (currentSession !== session) return;
    onCommitted(responsibleUser);
    await load(false);
    const label = row.leadId ? `Сделка #${row.leadId}` : `Запись #${row.id}`;
    const suffix = updatedRows > 1 ? ` (записей: ${updatedRows})` : "";
    toast(
      `${label}: ответственный → ${mgrShort(responsibleUser).name}${suffix}`,
      "ok",
      prevValue
        ? {
            label: "Отменить",
            onClick: async () => {
              try {
                await patchKpiResponsible(row.id, prevValue);
                await load(false);
                toast(`${label}: возвращён ответственный ${mgrShort(prevValue).name}`);
              } catch (err) {
                if (err instanceof Error && err.message !== "401") {
                  toast(err.message, "err");
                }
              }
            },
          }
        : undefined,
    );
  } catch (err) {
    if (currentSession !== session) return;
    if (err instanceof Error && err.message === "401") return;
    select.value = prevValue;
    select.disabled = false;
    select.classList.remove("is-busy");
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
    selectedKpiIds.delete(row.id);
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
  addKpiDirty = false;
  const dialog = addKpiDialog();
  if (dialog.open) dialog.close();
}

async function requestCloseAddKpiDialog() {
  if (addKpiDirty) {
    const ok = await confirmAction({
      title: "Закрыть без сохранения?",
      body: "Введённые данные новой записи KPI будут потеряны.",
      okLabel: "Закрыть",
      danger: true,
    });
    if (!ok) return;
  }
  closeAddKpiDialog();
}

function openAddKpiDialog() {
  if (guestMode) return;
  setError("kpi-add-error");
  addKpiDirty = false;
  inp("kpi-add-lead").value = "";
  inp("kpi-add-price").value = "";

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
  const defaultDt =
    curDay >= filters.from && curDay <= filters.to
      ? formatMskDateTimeLocal(Math.floor(Date.now() / 1000))
      : `${filters.to}T12:00`;
  inp("kpi-add-reached").value = defaultDt;
  inp("kpi-add-created").value = defaultDt;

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
    setError("kpi-add-error", "Укажите ID сделки или ссылку amoCRM.");
    inp("kpi-add-lead").focus();
    return;
  }
  if (!responsibleUser) {
    setError("kpi-add-error", "Выберите ответственного.");
    sel("kpi-add-responsible").focus();
    return;
  }
  if (!kpiType) {
    setError("kpi-add-error", "Выберите этап.");
    sel("kpi-add-stage").focus();
    return;
  }
  if (kpiReachedAt === null) {
    setError("kpi-add-error", "Укажите корректное время KPI (МСК).");
    inp("kpi-add-reached").focus();
    return;
  }
  if (leadCreatedAt === null) {
    setError("kpi-add-error", "Укажите корректную дату создания сделки (МСК).");
    inp("kpi-add-created").focus();
    return;
  }
  if (kpiReachedAt < leadCreatedAt) {
    setError("kpi-add-error", "Время KPI не может быть раньше даты создания сделки.");
    inp("kpi-add-reached").focus();
    return;
  }

  let price: number | undefined;
  if (priceRaw !== "") {
    const parsed = Number(priceRaw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError("kpi-add-error", "Сумма сделки должна быть неотрицательным числом.");
      inp("kpi-add-price").focus();
      return;
    }
    price = parsed;
  }

  const currentSession = session;
  kpiAddSaving = true;
  setButtonBusy(btn("kpi-add-submit"), true, "Добавление…");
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
    setButtonBusy(btn("kpi-add-submit"), false);
  }
}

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

function setSettingsDirty(dirty: boolean) {
  settingsDirty = dirty;
  el("settings-dirty").hidden = !dirty;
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
    nameInp.addEventListener("input", () => setSettingsDirty(true));

    const linkBtn = document.createElement("button");
    linkBtn.type = "button";
    linkBtn.className = "btn-sm";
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
    nameInp.addEventListener("input", () => setSettingsDirty(true));

    const rateInp = document.createElement("input");
    rateInp.type = "number";
    rateInp.min = "0";
    rateInp.step = "0.01";
    rateInp.placeholder = "Без ставки";
    rateInp.value = s.rate === null ? "" : String(s.rate);
    rateInp.setAttribute("aria-label", `Ставка ${s.id}`);
    rateInp.addEventListener("input", () => setSettingsDirty(true));

    card.append(meta, nameInp, rateInp);
    stagesHost.append(card);
  }

  const mgrSel = sel("manager");
  const prevMgr = filters.manager || mgrSel.value;
  mgrSel.replaceChildren(new Option("Все менеджеры", ""));
  for (const m of managers) mgrSel.append(new Option(m.name === m.id ? m.id : `${m.name} (${m.id})`, m.id));
  mgrSel.value = managers.some((m) => m.id === prevMgr) ? prevMgr : "";

  const bulkSel = sel("kpi-bulk-resp");
  bulkSel.replaceChildren();
  for (const m of managers) {
    const storageVal = managerStorageValue(m.id, settings);
    bulkSel.append(new Option(m.name, storageVal));
  }

  const stgSel = sel("detail-stage");
  stgSel.replaceChildren(new Option("Все этапы", ""));
  for (const s of stages) stgSel.append(new Option(s.name, s.id));
  if (!stages.some((s) => s.id === detailStage)) detailStage = "";
  stgSel.value = detailStage;

  sel("dedupe").value = dedupeMode(settings);
  setSettingsDirty(false);
  syncKpiPresets();
}

function settingsDialog() {
  return el<HTMLDialogElement>("settings-drawer");
}

function clearResetConfirm() {
  window.clearTimeout(resetTimer);
  btn("reset").classList.remove("btn-danger-confirm");
  btn("reset").textContent = "Сбросить";
}

function openSettings(opener?: HTMLElement) {
  if (guestMode) return;
  lastSettingsOpener = opener ?? (document.activeElement as HTMLElement | null) ?? btn("open-settings");
  clearResetConfirm();
  el("guest-link-panel").hidden = true;
  setSettingsStatus();
  showSettings();
  settingsDialog().showModal();
  btn("settings-close").focus();
}

function closeSettings() {
  const dlg = settingsDialog();
  clearResetConfirm();
  setSettingsDirty(false);
  el("guest-link-panel").hidden = true;
  if (dlg.open) dlg.close();
  lastSettingsOpener?.focus();
  lastSettingsOpener = null;
}

async function requestCloseSettings() {
  if (settingsDirty) {
    const ok = await confirmAction({
      title: "Закрыть без сохранения?",
      body: "В настройках KPI есть несохранённые изменения. Закрыть панель и отменить правки?",
      okLabel: "Закрыть без сохранения",
      danger: true,
    });
    if (!ok) return;
  }
  closeSettings();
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
  if (settingsDirty) {
    setSettingsStatus("Сначала сохраните изменения, чтобы новые ставки попали в гостевую ссылку.", "err");
    toast("Сохраните настройки перед выпуском гостевой ссылки", "err");
    return;
  }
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
  setButtonBusy(button, true, "…");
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

    el("guest-link-heading").textContent = `Гостевая ссылка: ${manager.name}`;
    inp("guest-link-url").value = url;
    el("guest-link-panel").hidden = false;

    let copied = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch {}
    }
    if (copied) {
      setSettingsStatus(`Ссылка для ${manager.name} скопирована.`, "ok");
      toast(`Ссылка для ${manager.name} скопирована`);
    } else {
      inp("guest-link-url").focus();
      inp("guest-link-url").select();
      setSettingsStatus("Буфер обмена недоступен — скопируйте ссылку из поля выше.", "ok");
      toast("Ссылка создана — скопируйте её из поля в настройках");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Не удалось создать ссылку.";
    setSettingsStatus(msg, "err");
    toast(msg, "err");
  } finally {
    setButtonBusy(button, false);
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
    selectedKpiIds.clear();
    setError("error");
    syncKpiPresets();
    syncUrlHash();
    showReport();
  } catch (err) {
    setError("error", (err as Error).message);
  }
}

function downloadCsv(content: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function applyGuestUi(on: boolean) {
  closeMobileNav();
  el("sidebar").hidden = on;
  btn("mobile-nav-btn").hidden = on;
  el("guest-brand").hidden = !on;
  el("kpi-topbar-actions").hidden = on || activeTab !== "kpi";
  el("topbar-divider").hidden = on || activeTab !== "kpi";
  btn("tab-cdek-btn").hidden = on;
  el("tab-cdek").hidden = on || activeTab !== "cdek";
  btn("tab-hangs-btn").hidden = on;
  el("tab-hangs").hidden = on || activeTab !== "hangs";
  el("nav-dev-group").hidden = on || !devMode;
  el("tab-demo").hidden = on || activeTab !== "demo";
  btn("open-settings").hidden = on;
  btn("kpi-add-open").hidden = on;
  el("detail-select-head").hidden = on;
  el("detail-select-col").hidden = on;
  el("detail-actions-head").hidden = on;
  el("detail-actions-col").hidden = on;
  el("kpi-bulk-bar").hidden = true;
  if (on) closeAddKpiDialog();
  el("manager-filter").hidden = on;
  el("guest-info").hidden = !on;
  el("guest-info").textContent = on ? `Гостевой доступ: ${guestLabel}` : "";
  el("guest-readonly-badge").hidden = !on;
  btn("logout").textContent = on ? "Закрыть ссылку" : "Выйти";
  syncMobileSidebarInert();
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
  lastDetailRows = [];
  selectedKpiIds.clear();
  selectedHangsIds.clear();
  loaded = false;
  cdekLoaded = false;
  lastCdekData = null;
  hangsCheckResult = null;
  lastQueriedAmoStatuses.clear();
  hangsSettingsLoaded = false;
  setCronDirty(false);
  closeAddKpiDialog();
  closeSettings();
  el("summary-head").replaceChildren();
  el("summary-body").replaceChildren();
  el("summary-foot").replaceChildren();
  el("detail-body").replaceChildren();
  el("cdek-months-body").replaceChildren();
  el("hangs-body").replaceChildren();
  el("report").hidden = true;
  el("cdek-report").hidden = true;
  el("hangs-report").hidden = true;
  el("kpi-skeleton").hidden = true;
  el("cdek-skeleton").hidden = true;
  el("hangs-skeleton").hidden = true;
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
  syncPasswordToggleUi();
  showSettings();
}

async function load(resetPage = true) {
  if (!token) return;
  if (realtime.status === "idle") realtime.connect(token);
  const currentSession = session;
  el("login-panel").hidden = true;
  el("workspace").hidden = false;
  syncMobileSidebarInert();
  const reloadBtn = btn("kpi-reload");
  setButtonBusy(reloadBtn, true, "Обновление…");
  if (!loaded) el("kpi-skeleton").hidden = false;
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
    el("sync-status").textContent = `Записей: ${rows.length} · ${dateTime(Math.floor(Date.now() / 1000))} МСК`;
  } catch (err) {
    if (currentSession !== session) return;
    el("kpi-skeleton").hidden = true;
    setError("error", err instanceof Error ? err.message : "Ошибка загрузки данных.");
    el("sync-status").textContent = loaded ? "Ошибка обновления" : "Не загружено";
  } finally {
    setButtonBusy(reloadBtn, false);
  }
}

function syncPasswordToggleUi() {
  const revealed = inp("password").type === "text";
  const b = btn("toggle-password");
  b.setAttribute("aria-pressed", String(revealed));
  b.setAttribute("aria-label", revealed ? "Скрыть пароль" : "Показать пароль");
  b.title = revealed ? "Скрыть пароль" : "Показать пароль";
  b.querySelector(".eye-open")?.toggleAttribute("hidden", revealed);
  b.querySelector(".eye-off")?.toggleAttribute("hidden", !revealed);
}

btn("toggle-password").addEventListener("click", () => {
  const pwd = inp("password");
  pwd.type = pwd.type === "password" ? "text" : "password";
  syncPasswordToggleUi();
});

btn("open-settings").addEventListener("click", () => openSettings(btn("open-settings")));
btn("settings-close").addEventListener("click", () => void requestCloseSettings());
settingsDialog().addEventListener("cancel", (e) => {
  e.preventDefault();
  void requestCloseSettings();
});
settingsDialog().addEventListener("click", (e) => {
  if (e.target === settingsDialog()) void requestCloseSettings();
});

btn("guest-link-close").addEventListener("click", () => {
  el("guest-link-panel").hidden = true;
});
btn("guest-link-copy").addEventListener("click", async () => {
  const url = inp("guest-link-url").value;
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    toast("Гостевая ссылка скопирована");
  } catch {
    inp("guest-link-url").focus();
    inp("guest-link-url").select();
    toast("Скопируйте выделенную ссылку вручную (Ctrl+C)", "err");
  }
});

sel("dedupe").addEventListener("change", () => {
  setSettingsDirty(true);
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

btn("reset").addEventListener("click", async () => {
  const ok = await confirmAction({
    title: "Сбросить настройки KPI?",
    body: "Имена менеджеров, ставки этапов и режим дедупликации вернутся к исходным значениям.",
    okLabel: "Сбросить",
    danger: true,
  });
  if (!ok) return;
  clearResetConfirm();
  saveSettings(structuredClone(DEFAULT_SETTINGS), "Настройки сброшены");
});

el("filters").addEventListener("submit", (e) => {
  e.preventDefault();
  applyFilters();
});
sel("manager").addEventListener("change", applyFilters);
btn("kpi-reload").addEventListener("click", () => void load());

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

inp("kpi-select-all").addEventListener("change", () => {
  const checked = inp("kpi-select-all").checked;
  const pageSlice = lastDetailRows.slice(page * pageSize, (page + 1) * pageSize);
  for (const r of pageSlice) {
    if (checked) selectedKpiIds.add(r.id);
    else selectedKpiIds.delete(r.id);
  }
  showDetails();
});
btn("kpi-bulk-clear").addEventListener("click", () => {
  selectedKpiIds.clear();
  showDetails();
});
btn("kpi-bulk-apply").addEventListener("click", async () => {
  const ids = [...selectedKpiIds];
  const responsibleUser = sel("kpi-bulk-resp").value;
  if (!ids.length || !responsibleUser) return;
  const ok = await confirmAction({
    title: `Переназначить выбранные записи (${ids.length})?`,
    body: `Ответственным будет назначен «${mgrShort(responsibleUser).name}». Связанные записи по тем же сделкам также обновятся.`,
    okLabel: "Назначить",
  });
  if (!ok) return;
  setButtonBusy(btn("kpi-bulk-apply"), true, "Обновление…");
  let succeeded = 0;
  let failed = 0;
  try {
    for (const id of ids) {
      try {
        await patchKpiResponsible(id, responsibleUser);
        succeeded++;
      } catch (err) {
        if (err instanceof Error && err.message === "401") return;
        failed++;
      }
    }
    selectedKpiIds.clear();
    await load(false);
    if (failed) toast(`Обновлено ${succeeded}, ошибок: ${failed}`, "err");
    else toast(`Назначен ответственный ${mgrShort(responsibleUser).name} (${succeeded})`);
  } finally {
    setButtonBusy(btn("kpi-bulk-apply"), false);
  }
});

btn("summary-csv").addEventListener("click", () =>
  downloadCsv(summaryCsv(counted, settings), `kpi-summary-${filters.from}-${filters.to}.csv`),
);
btn("detail-csv").addEventListener("click", () =>
  downloadCsv(detailCsv(lastDetailRows, settings), `kpi-details-${filters.from}-${filters.to}.csv`),
);

btn("kpi-add-open").addEventListener("click", openAddKpiDialog);
btn("kpi-add-close").addEventListener("click", () => void requestCloseAddKpiDialog());
btn("kpi-add-cancel").addEventListener("click", () => void requestCloseAddKpiDialog());
btn("kpi-add-copy-reached").addEventListener("click", () => {
  inp("kpi-add-created").value = inp("kpi-add-reached").value;
  addKpiDirty = true;
});
el("kpi-add-form").addEventListener("input", () => {
  addKpiDirty = true;
});
addKpiDialog().addEventListener("cancel", (e) => {
  e.preventDefault();
  void requestCloseAddKpiDialog();
});
addKpiDialog().addEventListener("click", (e) => {
  if (e.target === addKpiDialog()) void requestCloseAddKpiDialog();
});
el("kpi-add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  void submitAddKpi();
});

btn("tab-kpi-btn").addEventListener("click", () => void requestTab("kpi"));
btn("tab-cdek-btn").addEventListener("click", () => void requestTab("cdek"));
btn("tab-hangs-btn").addEventListener("click", () => void requestTab("hangs"));
btn("tab-demo-btn").addEventListener("click", () => void requestTab("demo"));
btn("dev-mode-toggle").addEventListener("click", () => {
  setDevMode(!devMode);
  if (!devMode && activeTab === "demo") showTab("kpi");
});

const shortcutsDlg = el<HTMLDialogElement>("shortcuts-dialog");
btn("shortcuts-btn").addEventListener("click", () => shortcutsDlg.showModal());
btn("shortcuts-close").addEventListener("click", () => shortcutsDlg.close());
btn("shortcuts-ok").addEventListener("click", () => shortcutsDlg.close());
shortcutsDlg.addEventListener("click", (e) => {
  if (e.target === shortcutsDlg) shortcutsDlg.close();
});

btn("hangs-subtab-check-btn").addEventListener("click", () => void requestHangsTab("check"));
btn("hangs-subtab-watch-btn").addEventListener("click", () => void requestHangsTab("watch"));
btn("hangs-subtab-skipped-btn").addEventListener("click", () => void requestHangsTab("skipped"));
btn("hangs-subtab-cron-btn").addEventListener("click", () => void requestHangsTab("cron"));

el("cdek-filters").addEventListener("submit", (e) => {
  e.preventDefault();
  syncCdekPresets();
  void loadCdek();
});
btn("cdek-retry").addEventListener("click", () => void loadCdek());
btn("cdek-csv").addEventListener("click", () => {
  if (!lastCdekData) return;
  downloadCsv(cdekDeltaCsv(lastCdekData), `cdek-delta-${inp("cdek-from").value}-${inp("cdek-to").value}.csv`);
});
el("cdek-head").addEventListener("click", (e) => {
  const key = (e.target as HTMLElement).closest<HTMLButtonElement>(".sort-btn")?.dataset.sort as
    CdekSortKey | undefined;
  if (!key || !lastCdekData) return;
  if (cdekSortKey !== key) {
    cdekSortKey = key;
    cdekSortDir = key === "key" ? 1 : -1;
  } else if (cdekSortDir === -1) cdekSortDir = 1;
  else cdekSortKey = "";
  showCdek(lastCdekData);
});
for (const tipBtn of document.querySelectorAll<HTMLButtonElement>(".help-tip")) {
  tipBtn.addEventListener("click", () => {
    const helpBox = el("cdek-metric-help");
    const wasOpen = tipBtn.getAttribute("aria-expanded") === "true";
    for (const other of document.querySelectorAll<HTMLButtonElement>(".help-tip")) {
      other.setAttribute("aria-expanded", "false");
    }
    if (wasOpen) {
      helpBox.hidden = true;
      helpBox.textContent = "";
    } else {
      tipBtn.setAttribute("aria-expanded", "true");
      helpBox.textContent = tipBtn.dataset.help ?? "";
      helpBox.hidden = false;
    }
  });
}

btn("hangs-adv-toggle").addEventListener("click", () => {
  const box = el("hangs-adv-fields");
  box.hidden = !box.hidden;
  btn("hangs-adv-toggle").setAttribute("aria-expanded", String(!box.hidden));
});
btn("hangs-cdek-reset").addEventListener("click", () => {
  hangsUiSettings = { ...hangsUiSettings, cdekStatuses: [] };
  inp("hangs-cdek-statuses").value = "";
  saveHangsUiSettings();
  renderHangsIdleSummary();
  renderHangsReport();
});
el("hangs-check-form").addEventListener("submit", (e) => {
  e.preventDefault();
  void runHangsCheck();
});
btn("hangs-idle-run").addEventListener("click", () => void runHangsCheck());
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
inp("hangs-watch-search").addEventListener("input", () => {
  hangsWatchSearch = inp("hangs-watch-search").value;
  renderHangsWatchlist();
});
btn("hangs-csv").addEventListener("click", () => {
  if (!lastVisibleHangs.length || !hangsCheckResult) return;
  downloadCsv(hangsCsv(lastVisibleHangs, hangsCheckResult.checkedAt), `cdek-hangs-${mskToday()}.csv`);
});
btn("hangs-watch-csv").addEventListener("click", () => {
  const q = hangsWatchSearch.trim().toLowerCase();
  const filtered = hangsWatchlist.filter((lead) =>
    !q
      ? true
      : [lead.leadId, lead.name, lead.trackcode, lead.cdekStatus, amoStatusLabel(lead.statusId)]
          .join(" ")
          .toLowerCase()
          .includes(q),
  );
  if (!filtered.length) return;
  downloadCsv(hangsCsv(filtered, hangsCheckResult?.checkedAt ?? Date.now()), `cdek-watchlist-${mskToday()}.csv`);
});
inp("hangs-select-all").addEventListener("change", () => {
  const checked = inp("hangs-select-all").checked;
  for (const lead of lastVisibleHangs) {
    if (checked) selectedHangsIds.add(lead.leadId);
    else selectedHangsIds.delete(lead.leadId);
  }
  renderHangsReport();
});
btn("hangs-bulk-clear").addEventListener("click", () => {
  selectedHangsIds.clear();
  renderHangsReport();
});
btn("hangs-bulk-watch").addEventListener("click", () => {
  let added = 0;
  for (const lead of lastVisibleHangs) {
    if (selectedHangsIds.has(lead.leadId) && !hangsWatchlist.some((x) => x.leadId === lead.leadId)) {
      hangsWatchlist = [...hangsWatchlist, { ...lead }];
      added++;
    }
  }
  selectedHangsIds.clear();
  saveHangsWatchlist();
  renderHangsReport();
  toast(added ? `Добавлено на контроль: ${added}` : "Выбранные сделки уже на контроле");
});
btn("hangs-bulk-unwatch").addEventListener("click", () => {
  const before = hangsWatchlist.length;
  hangsWatchlist = hangsWatchlist.filter((x) => !selectedHangsIds.has(x.leadId));
  const removed = before - hangsWatchlist.length;
  selectedHangsIds.clear();
  saveHangsWatchlist();
  renderHangsReport();
  toast(removed ? `Убрано с контроля: ${removed}` : "Среди выбранных не было сделок на контроле");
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
el("hangs-cron-form").addEventListener("input", () => setCronDirty(true));
el("hangs-cron-form").addEventListener("change", () => setCronDirty(true));
inp("hangs-cron-expr").addEventListener("input", syncHangsCronPresets);
inp("hangs-cron-amo").addEventListener("input", syncHangsCronAmoChips);
inp("hangs-cron-cdek").addEventListener("input", syncHangsCronCdekChips);
btn("hangs-cron-reload").addEventListener("click", async () => {
  if (cronDirty) {
    const ok = await confirmAction({
      title: "Перезагрузить настройки?",
      body: "Несохранённые правки в форме уведомлений Telegram будут сброшены.",
      okLabel: "Перезагрузить",
      danger: true,
    });
    if (!ok) return;
  }
  void loadHangsSettings();
});
btn("hangs-cron-preview-btn").addEventListener("click", () => {
  const threshold = Number(inp("hangs-cron-threshold").value.trim());
  const amoStatuses = parseAmoStatusIds(inp("hangs-cron-amo").value);
  const cdekStatuses = parseCdekCodeList(inp("hangs-cron-cdek").value);
  if (!Number.isFinite(threshold) || threshold < 0 || !amoStatuses || amoStatuses.length === 0 || !cdekStatuses) {
    hangsCronError("Проверьте порог, статусы amoCRM и коды СДЭК перед тестовой проверкой.");
    return;
  }
  hangsCronError();
  hangsUiSettings = { thresholdDays: threshold, amoStatuses, cdekStatuses };
  saveHangsUiSettings();
  syncHangsControls();
  renderHangsIdleSummary();
  showHangsTab("check");
  void runHangsCheck();
  toast("Запущена проверка по правилам расписания (без отправки в Telegram)");
});

btn("logout").addEventListener("click", async () => {
  if (guestMode) {
    const ok = await confirmAction({
      title: "Закрыть гостевую ссылку?",
      body: "Вы покинете просмотр отчёта. Чтобы вернуться, откройте гостевую ссылку заново.",
      okLabel: "Закрыть ссылку",
    });
    if (!ok) return;
    location.href = location.pathname;
    return;
  }
  logout();
});

el("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const b = btn("login-button");
  setButtonBusy(b, true, "Вход…");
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
    setButtonBusy(b, false);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMobileNav(true);
    return;
  }
  if (el("workspace").hidden) return;
  if (document.querySelector("dialog[open]")) return;
  const target = e.target as HTMLElement | null;
  const editing =
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable);
  if (editing) return;

  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    if (e.key === "1") {
      e.preventDefault();
      void requestTab("kpi");
    } else if (e.key === "2" && !guestMode) {
      e.preventDefault();
      void requestTab("cdek");
    } else if (e.key === "3" && !guestMode) {
      e.preventDefault();
      void requestTab("hangs");
    }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.key === "/") {
    const searchEl =
      activeTab === "kpi"
        ? inp("detail-search")
        : activeTab === "hangs" && activeHangsTab === "check"
          ? inp("hangs-search")
          : activeTab === "hangs" && activeHangsTab === "watch"
            ? inp("hangs-watch-search")
            : null;
    if (searchEl && !searchEl.closest("[hidden]")) {
      e.preventDefault();
      searchEl.focus();
      searchEl.select();
    }
  } else if (e.key === "r" || e.key === "R" || e.key === "к" || e.key === "К") {
    e.preventDefault();
    if (activeTab === "kpi") void load();
    else if (activeTab === "cdek") void loadCdek();
    else if (activeTab === "hangs") {
      if (activeHangsTab === "cron") void loadHangsSettings();
      else void runHangsCheck();
    }
  } else if (e.key === "?") {
    e.preventDefault();
    shortcutsDlg.showModal();
  }
});

window.addEventListener("storage", (e) => {
  if (guestMode) return;
  if (e.key === null || (e.key === TOKEN_KEY && !e.newValue)) {
    logout("Войдите снова.", false);
  } else if (e.key === TOKEN_KEY && e.newValue) {
    token = e.newValue;
  }
});

setDevMode(devMode);
if (guestMode) applyGuestUi(true);
showSettings();
initDemoTab(realtime, { toast });
syncSortIndicators(el("detail-head"), sortKey, sortDir);
syncSortIndicators(el("cdek-head"), cdekSortKey, cdekSortDir);
syncSortIndicators(el("hangs-head"), hangsSortKey, hangsSortDir);
hashSyncReady = true;
if (!guestMode && initialTab !== "kpi") {
  showTab(initialTab);
  if (initialTab === "hangs" && initialHangsTab !== "check") showHangsTab(initialHangsTab);
}
void load();
