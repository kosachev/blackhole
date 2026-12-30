import { csv, dateTime } from "../kpi/kpi";

export type CdekStuckLead = {
  leadId: number;
  name: string;
  trackcode: string;
  statusId: number;
  pipelineId: number;
  cdekStatus: string;
  cdekStatusCode: string;
  statusDate: number;
};

export type CdekSkippedLead = Omit<CdekStuckLead, "statusDate">;

export type HangsWatchLead = Omit<CdekStuckLead, "statusDate"> & { statusDate: number | null };

export type CdekHangsCheckResponse = {
  checkedAt: number;
  amoDomain: string;
  leads: CdekStuckLead[];
  skippedWithoutDate: number;
  skippedLeads: CdekSkippedLead[];
};

export type CdekHangsCronSettings = {
  enabled: boolean;
  cron: string;
  thresholdDays: number;
  amoStatuses: number[];
  cdekStatuses: string[];
  chatIds: string[];
};

export type CdekHangsLastRun = {
  at: number;
  foundCount: number;
  sentCount: number;
  failedChats: string[];
  error: string | null;
};

export type CdekHangsSettingsResponse = {
  settings: CdekHangsCronSettings;
  nextRunAt: number | null;
  lastRun: CdekHangsLastRun | null;
};

export type HangsUiSettings = {
  thresholdDays: number;
  amoStatuses: number[];
  cdekStatuses: string[];
};

export const AMO_STATUS_PRESETS: readonly { id: number; label: string }[] = [
  { id: 12601911, label: "Отправлено" },
  { id: 30999157, label: "Возвраты" },
  { id: 12470895, label: "СДЭК" },
];

export const CDEK_STATUS_LABELS: Record<string, string> = {
  "1": "Создан",
  "2": "Удалён",
  "3": "Принят на склад",
  "4": "Вручен",
  "4/20": "Частичный выкуп",
  "5": "Не вручен",
  "6": "В пути",
  "7": "В пути",
  "10": "На складе получателя",
  "11": "Выдан на доставку",
  "12": "Прибыл на ПВЗ",
  "19": "В пути",
};

export const DEFAULT_HANGS_UI_SETTINGS: HangsUiSettings = {
  thresholdDays: 3,
  amoStatuses: [12601911, 30999157],
  cdekStatuses: [],
};

const DAY_MS = 86_400_000;

export function amoStatusLabel(statusId: number): string {
  const found = AMO_STATUS_PRESETS.find((item) => item.id === statusId);
  return found ? `${found.label} (${statusId})` : String(statusId);
}

export function amoStatusShortLabel(statusId: number): string {
  const found = AMO_STATUS_PRESETS.find((item) => item.id === statusId);
  return found ? found.label : String(statusId);
}

export function cdekStatusLabel(code: string): string {
  if (!code) return "—";
  const label = CDEK_STATUS_LABELS[code] ?? CDEK_STATUS_LABELS[code.split("/")[0]];
  return label ? `${code} · ${label}` : code;
}

export function parseAmoStatusIds(raw: string): number[] | null {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (tokens.length === 0) return [];
  const ids: number[] = [];
  for (const token of tokens) {
    if (!/^\d+$/.test(token)) return null;
    const num = Number(token);
    if (!Number.isInteger(num) || num <= 0) return null;
    if (!ids.includes(num)) ids.push(num);
  }
  return ids;
}

export function parseCdekCodeList(raw: string): string[] | null {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const codes: string[] = [];
  for (const token of tokens) {
    if (!/^\d+(?:\/\d+)?$/.test(token)) return null;
    if (!codes.includes(token)) codes.push(token);
  }
  return codes;
}

export function parseTelegramChatIds(raw: string): string[] | null {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const ids: string[] = [];
  for (const token of tokens) {
    if (!/^-?\d+$/.test(token)) return null;
    if (!ids.includes(token)) ids.push(token);
  }
  return ids;
}

export function filterHangsLeads(
  leads: CdekStuckLead[],
  settings: HangsUiSettings,
  nowMs: number = Date.now(),
): CdekStuckLead[] {
  const minMs = settings.thresholdDays * DAY_MS;
  const amoSet = new Set(settings.amoStatuses);
  const cdekSet = new Set(settings.cdekStatuses);
  return leads.filter((lead) => {
    if (amoSet.size > 0 && !amoSet.has(lead.statusId)) return false;
    if (nowMs - lead.statusDate < minMs) return false;
    if (cdekSet.size > 0) {
      const baseCode = lead.cdekStatusCode.split("/")[0];
      if (!cdekSet.has(lead.cdekStatusCode) && !cdekSet.has(baseCode)) return false;
    }
    return true;
  });
}

export function toWatchLead(lead: CdekStuckLead | CdekSkippedLead): HangsWatchLead {
  return { ...lead, statusDate: "statusDate" in lead ? lead.statusDate : null };
}

export function toggleHangsWatchlist(
  watchlist: readonly HangsWatchLead[],
  lead: CdekStuckLead | CdekSkippedLead,
): HangsWatchLead[] {
  if (watchlist.some((item) => item.leadId === lead.leadId)) {
    return watchlist.filter((item) => item.leadId !== lead.leadId);
  }
  return [...watchlist, toWatchLead(lead)];
}

export function validHangsWatchlist(value: unknown): value is HangsWatchLead[] {
  return Array.isArray(value) && value.every((item) => validLeadItem(item, false));
}

function validLeadItem(item: unknown, requireStatusDate: boolean): boolean {
  if (!item || typeof item !== "object") return false;
  const lead = item as Record<string, unknown>;
  const statusDateOk = requireStatusDate
    ? typeof lead["statusDate"] === "number" && Number.isFinite(lead["statusDate"])
    : lead["statusDate"] === null ||
      (typeof lead["statusDate"] === "number" && Number.isFinite(lead["statusDate"])) ||
      lead["statusDate"] === undefined;
  return (
    typeof lead["leadId"] === "number" &&
    Number.isInteger(lead["leadId"]) &&
    typeof lead["name"] === "string" &&
    typeof lead["trackcode"] === "string" &&
    typeof lead["statusId"] === "number" &&
    Number.isInteger(lead["statusId"]) &&
    typeof lead["pipelineId"] === "number" &&
    Number.isInteger(lead["pipelineId"]) &&
    typeof lead["cdekStatus"] === "string" &&
    typeof lead["cdekStatusCode"] === "string" &&
    statusDateOk
  );
}

export function validHangsUiSettings(value: unknown): value is HangsUiSettings {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (
    typeof record["thresholdDays"] !== "number" ||
    !Number.isFinite(record["thresholdDays"]) ||
    record["thresholdDays"] < 0
  ) {
    return false;
  }
  if (
    !Array.isArray(record["amoStatuses"]) ||
    record["amoStatuses"].length === 0 ||
    !record["amoStatuses"].every((v) => typeof v === "number" && Number.isInteger(v) && v > 0)
  ) {
    return false;
  }
  if (
    !Array.isArray(record["cdekStatuses"]) ||
    !record["cdekStatuses"].every((v) => typeof v === "string" && /^\d+(?:\/\d+)?$/.test(v))
  ) {
    return false;
  }
  return true;
}

export function validHangsCheckResponse(value: unknown): value is CdekHangsCheckResponse {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (
    typeof record["checkedAt"] !== "number" ||
    !Number.isFinite(record["checkedAt"]) ||
    typeof record["amoDomain"] !== "string" ||
    typeof record["skippedWithoutDate"] !== "number" ||
    !Number.isInteger(record["skippedWithoutDate"]) ||
    !Array.isArray(record["leads"]) ||
    !Array.isArray(record["skippedLeads"])
  ) {
    return false;
  }
  return (
    record["leads"].every((item) => validLeadItem(item, true)) &&
    record["skippedLeads"].every((item) => validLeadItem(item, false))
  );
}

export function validHangsSettingsResponse(value: unknown): value is CdekHangsSettingsResponse {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const settings = record["settings"] as Record<string, unknown> | null;
  if (!settings || typeof settings !== "object") return false;
  if (
    typeof settings["enabled"] !== "boolean" ||
    typeof settings["cron"] !== "string" ||
    typeof settings["thresholdDays"] !== "number" ||
    !Number.isFinite(settings["thresholdDays"]) ||
    !Array.isArray(settings["amoStatuses"]) ||
    !settings["amoStatuses"].every((v) => typeof v === "number" && Number.isInteger(v) && v > 0) ||
    !Array.isArray(settings["cdekStatuses"]) ||
    !settings["cdekStatuses"].every((v) => typeof v === "string") ||
    !Array.isArray(settings["chatIds"]) ||
    !settings["chatIds"].every((v) => typeof v === "string")
  ) {
    return false;
  }
  const nextRunAt = record["nextRunAt"];
  if (nextRunAt !== null && (typeof nextRunAt !== "number" || !Number.isFinite(nextRunAt))) {
    return false;
  }
  const lastRun = record["lastRun"] as Record<string, unknown> | null;
  if (lastRun !== null) {
    if (!lastRun || typeof lastRun !== "object") return false;
    if (
      typeof lastRun["at"] !== "number" ||
      typeof lastRun["foundCount"] !== "number" ||
      typeof lastRun["sentCount"] !== "number" ||
      !Array.isArray(lastRun["failedChats"]) ||
      (lastRun["error"] !== null && typeof lastRun["error"] !== "string")
    ) {
      return false;
    }
  }
  return true;
}

export type HangsWatchMeta = {
  checkedAt: number;
  resolved: boolean;
};

export function reconcileHangsWatchlist(
  watchlist: readonly HangsWatchLead[],
  result: CdekHangsCheckResponse,
  queriedAmoStatuses: readonly number[],
): { watchlist: HangsWatchLead[]; meta: Record<number, HangsWatchMeta> } {
  const byId = new Map<number, HangsWatchLead>();
  for (const lead of result.leads) {
    byId.set(lead.leadId, { ...lead });
  }
  for (const lead of result.skippedLeads) {
    if (!byId.has(lead.leadId)) byId.set(lead.leadId, { ...lead, statusDate: null });
  }
  const queriedSet = new Set(queriedAmoStatuses);
  const meta: Record<number, HangsWatchMeta> = {};
  const next = watchlist.map((item) => {
    const fresh = byId.get(item.leadId);
    if (fresh) {
      meta[item.leadId] = { checkedAt: result.checkedAt, resolved: false };
      return fresh;
    }
    if (queriedSet.size === 0 || queriedSet.has(item.statusId)) {
      meta[item.leadId] = { checkedAt: result.checkedAt, resolved: true };
    }
    return item;
  });
  return { watchlist: next, meta };
}

export function hangsCsv(leads: readonly HangsWatchLead[], nowMs: number): string {
  return csv([
    ["ID сделки", "Название", "Статус amoCRM", "Трек СДЭК", "Статус СДЭК", "Дата статуса (МСК)", "Дней в статусе"],
    ...leads.map((lead) => {
      const hours = lead.statusDate === null ? null : Math.max(0, Math.floor((nowMs - lead.statusDate) / 3_600_000));
      const daysText = hours === null ? "" : `${Math.floor(hours / 24)} д ${hours % 24} ч`;
      return [
        lead.leadId,
        lead.name,
        amoStatusLabel(lead.statusId),
        lead.trackcode,
        lead.cdekStatus,
        lead.statusDate === null ? "" : dateTime(Math.floor(lead.statusDate / 1000)),
        daysText,
      ];
    }),
  ]);
}

const WEEKDAY_NAMES: Record<string, string> = {
  "0": "вс",
  "1": "пн",
  "2": "вт",
  "3": "ср",
  "4": "чт",
  "5": "пт",
  "6": "сб",
  "7": "вс",
};

function formatTime(hour: string, minute: string): string {
  return `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

export function describeCronExpression(raw: string): string {
  const parts = raw.trim().split(/\s+/);
  if (parts.length !== 5) return "Ожидается 5 полей: минуты, часы, день месяца, месяц, день недели (МСК).";
  const [min, hour, dom, mon, dow] = parts;
  if (dom !== "*" || mon !== "*") {
    return `По расписанию «${parts.join(" ")}» (МСК).`;
  }
  const stepHour = hour.match(/^\*\/(\d+)$/);
  if (/^\d+$/.test(min) && stepHour && dow === "*") {
    const step = Number(stepHour[1]);
    const minNum = Number(min);
    const minPart = minNum === 0 ? "" : ` в :${min.padStart(2, "0")}`;
    return `Каждые ${step} ч.${minPart} (МСК).`;
  }
  const stepMin = min.match(/^\*\/(\d+)$/);
  if (stepMin && hour === "*" && dow === "*") {
    return `Каждые ${Number(stepMin[1])} мин. (МСК).`;
  }
  if (/^\d+$/.test(min) && /^\d+(?:,\d+)*$/.test(hour)) {
    const times = hour
      .split(",")
      .map((h) => formatTime(h, min))
      .join(" и ");
    if (dow === "*") return `Каждый день в ${times} МСК.`;
    if (dow === "1-5") return `По будням (пн–пт) в ${times} МСК.`;
    if (dow === "6,0" || dow === "0,6" || dow === "6-7") return `По выходным (сб–вс) в ${times} МСК.`;
    const rangeMatch = dow.match(/^([0-7])-([0-7])$/);
    if (rangeMatch && WEEKDAY_NAMES[rangeMatch[1]] && WEEKDAY_NAMES[rangeMatch[2]]) {
      return `С ${WEEKDAY_NAMES[rangeMatch[1]]} по ${WEEKDAY_NAMES[rangeMatch[2]]} в ${times} МСК.`;
    }
    const listDays = dow.split(",").map((d) => WEEKDAY_NAMES[d]);
    if (listDays.every(Boolean)) {
      return `По ${listDays.join(", ")} в ${times} МСК.`;
    }
  }
  return `По выражению «${parts.join(" ")}» (МСК).`;
}
