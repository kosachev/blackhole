export type DatePreset = { label: string; from: string; to: string };

export type CalendarPickerOptions = {
  host: HTMLElement;
  fromInput: HTMLInputElement;
  toInput: HTMLInputElement;
  presets: () => DatePreset[];
  timezone?: string;
  onChange: () => void;
};

export type CalendarPicker = {
  sync: () => void;
  destroy: () => void;
};

const MONTHS_FULL = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];

const MONTHS_GENITIVE = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toIso(y: number, m: number, d: number): string {
  return `${y}-${pad(m + 1)}-${pad(d)}`;
}

function parseIso(iso: string): { y: number; m: number; d: number } | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m || dt.getUTCDate() !== d) return null;
  return { y, m, d };
}

function shiftIso(iso: string, days: number): string {
  const parsed = parseIso(iso);
  if (!parsed) return iso;
  const dt = new Date(Date.UTC(parsed.y, parsed.m, parsed.d + days));
  return toIso(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
}

function shiftIsoMonths(iso: string, months: number): string {
  const parsed = parseIso(iso);
  if (!parsed) return iso;
  const targetMonth = parsed.m + months;
  const probe = new Date(Date.UTC(parsed.y, targetMonth, 1));
  const y = probe.getUTCFullYear();
  const m = probe.getUTCMonth();
  const maxDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toIso(y, m, Math.min(parsed.d, maxDay));
}

function formatRangeLabel(from: string, to: string): string {
  const a = parseIso(from);
  const b = parseIso(to);
  if (!a || !b) return "Выбрать период";
  if (from === to) return `${a.d} ${MONTHS_SHORT[a.m]} ${a.y}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS_SHORT[a.m]} ${a.y}`;
  if (a.y === b.y) return `${a.d} ${MONTHS_SHORT[a.m]} – ${b.d} ${MONTHS_SHORT[b.m]} ${a.y}`;
  return `${a.d} ${MONTHS_SHORT[a.m]} ${a.y} – ${b.d} ${MONTHS_SHORT[b.m]} ${b.y}`;
}

function formatDayAccessible(y: number, m: number, d: number): string {
  return `${d} ${MONTHS_GENITIVE[m]} ${y}`;
}

function mskTodayIso(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function makeIcon(pathD: string, size = 14, viewBox = "0 0 16 16", stroke = false): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", pathD);
  if (stroke) {
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.7");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
  } else {
    path.setAttribute("fill", "currentColor");
    path.setAttribute("fill-rule", "evenodd");
    path.setAttribute("clip-rule", "evenodd");
  }
  svg.append(path);
  return svg;
}

const CAL_ICON =
  "M4 .5V2H.5v11.5A2.5 2.5 0 0 0 3 16h10a2.5 2.5 0 0 0 2.5-2.5V2H12V.5h-1.5V2h-5V.5zm9 14H3a1 1 0 0 1-1-1v-6h12v6a1 1 0 0 1-1 1M14 6H2V3.5h12z";
const PREV_ICON = "M15 18l-6-6 6-6";
const NEXT_ICON = "M9 18l6-6-6-6";

export function createCalendarPicker(options: CalendarPickerOptions): CalendarPicker {
  const { host, fromInput, toInput, presets, timezone = "МСК (UTC+3)", onChange } = options;
  host.classList.add("cal-root");

  const control = document.createElement("div");
  control.className = "cal-control";

  const presetSelect = document.createElement("select");
  presetSelect.className = "cal-preset-select";
  presetSelect.setAttribute("aria-label", "Быстрый выбор периода");

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "cal-trigger";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-label", "Открыть календарь выбора периода");
  const iconWrap = document.createElement("span");
  iconWrap.className = "cal-icon";
  iconWrap.append(makeIcon(CAL_ICON, 14));
  const triggerLabel = document.createElement("span");
  triggerLabel.className = "cal-label";
  trigger.append(iconWrap, triggerLabel);

  const calDivider = document.createElement("span");
  calDivider.className = "cal-divider";
  calDivider.setAttribute("aria-hidden", "true");

  control.append(presetSelect, calDivider, trigger);

  const popover = document.createElement("div");
  popover.className = "cal-popover";
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", "Выбор периода");
  popover.hidden = true;

  const head = document.createElement("div");
  head.className = "cal-head";
  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "btn-ghost icon-only cal-nav";
  prevBtn.setAttribute("aria-label", "Предыдущий месяц");
  prevBtn.append(makeIcon(PREV_ICON, 15, "0 0 24 24", true));

  const selectsWrap = document.createElement("div");
  selectsWrap.className = "cal-selects";

  const monthSelect = document.createElement("select");
  monthSelect.className = "cal-month-select";
  monthSelect.setAttribute("aria-label", "Месяц");
  MONTHS_FULL.forEach((name, idx) => monthSelect.append(new Option(name, String(idx))));

  const yearSelect = document.createElement("select");
  yearSelect.className = "cal-year-select";
  yearSelect.setAttribute("aria-label", "Год");

  selectsWrap.append(monthSelect, yearSelect);

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "btn-ghost icon-only cal-nav";
  nextBtn.setAttribute("aria-label", "Следующий месяц");
  nextBtn.append(makeIcon(NEXT_ICON, 15, "0 0 24 24", true));
  head.append(prevBtn, selectsWrap, nextBtn);

  const weekdaysRow = document.createElement("div");
  weekdaysRow.className = "cal-weekdays";
  weekdaysRow.setAttribute("aria-hidden", "true");
  for (const wd of WEEKDAYS) {
    const s = document.createElement("span");
    s.textContent = wd;
    weekdaysRow.append(s);
  }

  const grid = document.createElement("div");
  grid.className = "cal-grid";
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label", "Дни месяца");

  const manualRow = document.createElement("div");
  manualRow.className = "cal-manual";
  const manualFrom = document.createElement("input");
  manualFrom.type = "date";
  manualFrom.className = "cal-date-input mono";
  manualFrom.setAttribute("aria-label", "Дата начала периода");
  const manualSep = document.createElement("span");
  manualSep.className = "muted small";
  manualSep.textContent = "—";
  manualSep.setAttribute("aria-hidden", "true");
  const manualTo = document.createElement("input");
  manualTo.type = "date";
  manualTo.className = "cal-date-input mono";
  manualTo.setAttribute("aria-label", "Дата окончания периода");
  const applyManualBtn = document.createElement("button");
  applyManualBtn.type = "button";
  applyManualBtn.className = "btn-primary btn-sm cal-apply";
  applyManualBtn.textContent = "Ок";
  applyManualBtn.setAttribute("aria-label", "Применить введённый период");
  manualRow.append(manualFrom, manualSep, manualTo, applyManualBtn);

  const manualErr = document.createElement("p");
  manualErr.className = "cal-manual-err";
  manualErr.setAttribute("role", "alert");
  manualErr.hidden = true;

  const foot = document.createElement("div");
  foot.className = "cal-foot";
  const tzLabel = document.createElement("span");
  tzLabel.className = "muted small mono";
  tzLabel.textContent = timezone;
  const hintLabel = document.createElement("span");
  hintLabel.className = "muted small";
  foot.append(tzLabel, hintLabel);

  popover.append(head, weekdaysRow, grid, manualRow, manualErr, foot);
  host.replaceChildren(control, popover);

  const currentYear = new Date().getFullYear();
  let viewYear = currentYear;
  let viewMonth = new Date().getMonth();
  let draftStart: string | null = null;
  let hoverIso: string | null = null;
  let focusedIso = mskTodayIso();

  function populateYears() {
    const minY = Math.min(2020, viewYear - 2);
    const maxY = Math.max(currentYear + 2, viewYear + 2);
    yearSelect.replaceChildren();
    for (let y = maxY; y >= minY; y--) {
      yearSelect.append(new Option(String(y), String(y)));
    }
    yearSelect.value = String(viewYear);
  }

  function activeRange(): { start: string; end: string } {
    if (draftStart) {
      const target = hoverIso ?? draftStart;
      return draftStart <= target ? { start: draftStart, end: target } : { start: target, end: draftStart };
    }
    return { start: fromInput.value, end: toInput.value };
  }

  function commitRange(f: string, t: string) {
    const [start, end] = f <= t ? [f, t] : [t, f];
    fromInput.value = start;
    toInput.value = end;
    draftStart = null;
    hoverIso = null;
    close(true);
    sync();
    onChange();
  }

  function focusGridDay(iso: string) {
    const parsed = parseIso(iso);
    if (!parsed) return;
    focusedIso = iso;
    if (parsed.y !== viewYear || parsed.m !== viewMonth) {
      viewYear = parsed.y;
      viewMonth = parsed.m;
      renderGrid(true);
      return;
    }
    for (const node of grid.children) {
      const cell = node as HTMLButtonElement;
      const match = cell.dataset.iso === iso;
      cell.tabIndex = match ? 0 : -1;
      if (match) cell.focus();
    }
  }

  function renderGrid(moveFocus = false) {
    monthSelect.value = String(viewMonth);
    populateYears();
    hintLabel.textContent = draftStart ? "Выберите конечную дату" : formatRangeLabel(fromInput.value, toInput.value);
    grid.replaceChildren();

    const today = mskTodayIso();
    const { start, end } = activeRange();
    const first = new Date(Date.UTC(viewYear, viewMonth, 1));
    const offset = (first.getUTCDay() + 6) % 7;
    const startDate = new Date(Date.UTC(viewYear, viewMonth, 1 - offset));

    const cells: HTMLButtonElement[] = [];
    for (let i = 0; i < 42; i++) {
      const cur = new Date(startDate.getTime() + i * 86_400_000);
      const y = cur.getUTCFullYear();
      const m = cur.getUTCMonth();
      const d = cur.getUTCDate();
      const iso = toIso(y, m, d);

      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cal-day";
      cell.textContent = String(d);
      cell.dataset.iso = iso;
      cell.setAttribute("aria-label", formatDayAccessible(y, m, d));
      if (m !== viewMonth) cell.classList.add("is-out");
      if (iso === today) {
        cell.classList.add("is-today");
        cell.setAttribute("aria-current", "date");
      }
      if (start && end && iso >= start && iso <= end) cell.classList.add("in-range");
      if (iso === start) cell.classList.add("is-start");
      if (iso === end) cell.classList.add("is-end");
      cell.setAttribute("aria-pressed", String(iso === start || iso === end));
      cell.tabIndex = -1;

      cell.addEventListener("mouseenter", () => {
        if (!draftStart || hoverIso === iso) return;
        hoverIso = iso;
        updateRangeClasses();
      });
      cell.addEventListener("focus", () => {
        focusedIso = iso;
        if (draftStart && hoverIso !== iso) {
          hoverIso = iso;
          updateRangeClasses();
        }
      });
      cell.addEventListener("click", () => {
        if (!draftStart) {
          draftStart = iso;
          hoverIso = iso;
          manualFrom.value = iso;
          manualTo.value = iso;
          hintLabel.textContent = "Выберите конечную дату";
          updateRangeClasses();
          return;
        }
        commitRange(draftStart, iso);
      });
      cell.addEventListener("keydown", (e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          focusGridDay(shiftIso(iso, -1));
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          focusGridDay(shiftIso(iso, 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          focusGridDay(shiftIso(iso, -7));
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          focusGridDay(shiftIso(iso, 7));
        } else if (e.key === "Home") {
          e.preventDefault();
          const dayOfWeek = (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7;
          focusGridDay(shiftIso(iso, -dayOfWeek));
        } else if (e.key === "End") {
          e.preventDefault();
          const dayOfWeek = (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7;
          focusGridDay(shiftIso(iso, 6 - dayOfWeek));
        } else if (e.key === "PageUp") {
          e.preventDefault();
          focusGridDay(shiftIsoMonths(iso, e.shiftKey ? -12 : -1));
        } else if (e.key === "PageDown") {
          e.preventDefault();
          focusGridDay(shiftIsoMonths(iso, e.shiftKey ? 12 : 1));
        }
      });
      cells.push(cell);
      grid.append(cell);
    }

    const activeCell =
      cells.find((c) => c.dataset.iso === focusedIso) ??
      cells.find((c) => c.dataset.iso === end) ??
      cells.find((c) => c.dataset.iso === today) ??
      cells.find((c) => !c.classList.contains("is-out")) ??
      cells[0];
    if (activeCell) {
      activeCell.tabIndex = 0;
      focusedIso = activeCell.dataset.iso ?? focusedIso;
      if (moveFocus) activeCell.focus();
    }
  }

  function updateRangeClasses() {
    const { start, end } = activeRange();
    for (const node of grid.children) {
      const cell = node as HTMLButtonElement;
      const iso = cell.dataset.iso ?? "";
      cell.classList.toggle("in-range", Boolean(start && end && iso >= start && iso <= end));
      cell.classList.toggle("is-start", iso === start);
      cell.classList.toggle("is-end", iso === end);
      cell.setAttribute("aria-pressed", String(iso === start || iso === end));
    }
  }

  function sync() {
    const list = presets();
    const from = fromInput.value;
    const to = toInput.value;
    presetSelect.replaceChildren();
    let matched = "";
    list.forEach((p, idx) => {
      const val = String(idx);
      presetSelect.append(new Option(p.label, val));
      if (p.from === from && p.to === to) matched = val;
    });
    presetSelect.append(new Option("Свой период", "custom"));
    presetSelect.value = matched || "custom";
    triggerLabel.textContent = formatRangeLabel(from, to);
    manualFrom.value = from;
    manualTo.value = to;
    if (!popover.hidden) renderGrid(false);
  }

  function open() {
    const anchor = toInput.value || fromInput.value || mskTodayIso();
    const parsed = parseIso(anchor);
    if (parsed) {
      viewYear = parsed.y;
      viewMonth = parsed.m;
    }
    focusedIso = anchor;
    draftStart = null;
    hoverIso = null;
    manualFrom.value = fromInput.value;
    manualTo.value = toInput.value;
    manualErr.hidden = true;
    popover.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    renderGrid(true);
  }

  function close(restoreFocus = false) {
    if (popover.hidden) return;
    popover.hidden = true;
    draftStart = null;
    hoverIso = null;
    manualErr.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) trigger.focus();
  }

  function applyManualDates() {
    const f = manualFrom.value.trim();
    const t = manualTo.value.trim();
    if (!parseIso(f) || !parseIso(t)) {
      manualErr.textContent = "Укажите корректные даты начала и конца.";
      manualErr.hidden = false;
      return;
    }
    if (f > t) {
      manualErr.textContent = "Дата начала не может быть позже окончания.";
      manualErr.hidden = false;
      return;
    }
    manualErr.hidden = true;
    commitRange(f, t);
  }

  presetSelect.addEventListener("change", () => {
    const idx = Number(presetSelect.value);
    const list = presets();
    const chosen = Number.isInteger(idx) ? list[idx] : undefined;
    if (!chosen) {
      open();
      return;
    }
    fromInput.value = chosen.from;
    toInput.value = chosen.to;
    close(false);
    sync();
    onChange();
  });

  presetSelect.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && presetSelect.value === "custom") {
      e.preventDefault();
      open();
    }
  });

  trigger.addEventListener("click", () => {
    if (popover.hidden) open();
    else close(false);
  });

  prevBtn.addEventListener("click", () => {
    viewMonth--;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear--;
    }
    focusedIso = toIso(viewYear, viewMonth, 1);
    renderGrid(false);
  });

  nextBtn.addEventListener("click", () => {
    viewMonth++;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear++;
    }
    focusedIso = toIso(viewYear, viewMonth, 1);
    renderGrid(false);
  });

  monthSelect.addEventListener("change", () => {
    viewMonth = Number(monthSelect.value);
    focusedIso = toIso(viewYear, viewMonth, 1);
    renderGrid(false);
  });

  yearSelect.addEventListener("change", () => {
    viewYear = Number(yearSelect.value);
    focusedIso = toIso(viewYear, viewMonth, 1);
    renderGrid(false);
  });

  applyManualBtn.addEventListener("click", applyManualDates);
  manualFrom.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applyManualDates();
    }
  });
  manualTo.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applyManualDates();
    }
  });

  const handleDocClick = (e: MouseEvent) => {
    if (!popover.hidden && !host.contains(e.target as Node)) close(false);
  };

  const handleDocKeydown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !popover.hidden) {
      e.stopPropagation();
      close(true);
    }
  };

  document.addEventListener("click", handleDocClick);
  document.addEventListener("keydown", handleDocKeydown);

  sync();
  return {
    sync,
    destroy: () => {
      document.removeEventListener("click", handleDocClick);
      document.removeEventListener("keydown", handleDocKeydown);
      host.replaceChildren();
    },
  };
}
