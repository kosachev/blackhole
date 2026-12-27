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
  return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) };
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
    svg.setAttribute("stroke-width", "1.8");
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
  presetSelect.setAttribute("aria-label", "Период");

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "cal-trigger";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  const iconWrap = document.createElement("span");
  iconWrap.className = "cal-icon";
  iconWrap.append(makeIcon(CAL_ICON, 14));
  const triggerLabel = document.createElement("span");
  triggerLabel.className = "cal-label";
  trigger.append(iconWrap, triggerLabel);

  control.append(presetSelect, trigger);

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
  const monthLabel = document.createElement("span");
  monthLabel.className = "cal-month";
  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "btn-ghost icon-only cal-nav";
  nextBtn.setAttribute("aria-label", "Следующий месяц");
  nextBtn.append(makeIcon(NEXT_ICON, 15, "0 0 24 24", true));
  head.append(prevBtn, monthLabel, nextBtn);

  const weekdaysRow = document.createElement("div");
  weekdaysRow.className = "cal-weekdays";
  for (const wd of WEEKDAYS) {
    const s = document.createElement("span");
    s.textContent = wd;
    weekdaysRow.append(s);
  }

  const grid = document.createElement("div");
  grid.className = "cal-grid";

  const foot = document.createElement("div");
  foot.className = "cal-foot";
  const tzLabel = document.createElement("span");
  tzLabel.className = "muted small mono";
  tzLabel.textContent = timezone;
  const hintLabel = document.createElement("span");
  hintLabel.className = "muted small";
  foot.append(tzLabel, hintLabel);

  popover.append(head, weekdaysRow, grid, foot);
  host.replaceChildren(control, popover);

  let viewYear = new Date().getFullYear();
  let viewMonth = new Date().getMonth();
  let draftStart: string | null = null;
  let hoverIso: string | null = null;

  function activeRange(): { start: string; end: string } {
    if (draftStart) {
      const target = hoverIso ?? draftStart;
      return draftStart <= target ? { start: draftStart, end: target } : { start: target, end: draftStart };
    }
    return { start: fromInput.value, end: toInput.value };
  }

  function renderGrid() {
    monthLabel.textContent = `${MONTHS_FULL[viewMonth]} ${viewYear}`;
    hintLabel.textContent = draftStart ? "Выберите конечную дату" : formatRangeLabel(fromInput.value, toInput.value);
    grid.replaceChildren();

    const today = mskTodayIso();
    const { start, end } = activeRange();
    const first = new Date(Date.UTC(viewYear, viewMonth, 1));
    const offset = (first.getUTCDay() + 6) % 7;
    const startDate = new Date(Date.UTC(viewYear, viewMonth, 1 - offset));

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
      if (m !== viewMonth) cell.classList.add("is-out");
      if (iso === today) cell.classList.add("is-today");
      if (start && end && iso >= start && iso <= end) cell.classList.add("in-range");
      if (iso === start) cell.classList.add("is-start");
      if (iso === end) cell.classList.add("is-end");

      cell.addEventListener("mouseenter", () => {
        if (!draftStart || hoverIso === iso) return;
        hoverIso = iso;
        updateRangeClasses();
      });
      cell.addEventListener("click", () => {
        if (!draftStart) {
          draftStart = iso;
          hoverIso = iso;
          hintLabel.textContent = "Выберите конечную дату";
          updateRangeClasses();
          return;
        }
        const [f, t] = draftStart <= iso ? [draftStart, iso] : [iso, draftStart];
        fromInput.value = f;
        toInput.value = t;
        draftStart = null;
        hoverIso = null;
        close();
        sync();
        onChange();
      });
      grid.append(cell);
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
    if (!popover.hidden) renderGrid();
  }

  function open() {
    const parsed = parseIso(toInput.value || fromInput.value);
    if (parsed) {
      viewYear = parsed.y;
      viewMonth = parsed.m;
    }
    draftStart = null;
    hoverIso = null;
    popover.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    renderGrid();
  }

  function close() {
    if (popover.hidden) return;
    popover.hidden = true;
    draftStart = null;
    hoverIso = null;
    trigger.setAttribute("aria-expanded", "false");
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
    close();
    sync();
    onChange();
  });

  trigger.addEventListener("click", () => {
    if (popover.hidden) open();
    else close();
  });

  prevBtn.addEventListener("click", () => {
    viewMonth--;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear--;
    }
    renderGrid();
  });

  nextBtn.addEventListener("click", () => {
    viewMonth++;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear++;
    }
    renderGrid();
  });

  document.addEventListener("click", (e) => {
    if (!popover.hidden && !host.contains(e.target as Node)) close();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !popover.hidden) {
      close();
      trigger.focus();
    }
  });

  sync();
  return { sync };
}
