import { AMO } from "../amo/amo.constants";
import { BadRequestException } from "../core/http";

export const CDEK_HANGS_TIMEZONE = "Europe/Moscow";
export const CDEK_HANGS_CRON_KEY = "cdek_hangs_cron";
export const CDEK_HANGS_LAST_RUN_KEY = "cdek_hangs_last_run";
export const CDEK_HANGS_JOB_NAME = "cdek_hangs_check";

export const DEFAULT_AMO_STATUSES: number[] = [AMO.STATUS.SENT, AMO.STATUS.RETURN];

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

export type CdekHangsCheckResult = {
  checkedAt: number;
  amoDomain: string;
  leads: CdekStuckLead[];
  skippedWithoutDate: number;
  skippedLeads: CdekSkippedLead[];
};

export type CdekHangsSettingsResponse = {
  settings: CdekHangsCronSettings;
  nextRunAt: number | null;
  lastRun: CdekHangsLastRun | null;
};

export function defaultCdekHangsSettings(defaultChatId?: string | number): CdekHangsCronSettings {
  const trimmed = defaultChatId === undefined || defaultChatId === null ? "" : String(defaultChatId).trim();
  return {
    enabled: false,
    cron: "45 9 * * *",
    thresholdDays: 3,
    amoStatuses: [...DEFAULT_AMO_STATUSES],
    cdekStatuses: [],
    chatIds: /^-?\d+$/.test(trimmed) ? [trimmed] : [],
  };
}

export function validateFiveFieldCron(expression: string): string {
  const trimmed = expression.trim();
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5) {
    throw new BadRequestException("Cron expression must have 5 fields (minute hour day month weekday)");
  }
  const normalized = parts.join(" ");
  try {
    const next = Bun.cron.parse(normalized, Date.now(), { tz: CDEK_HANGS_TIMEZONE });
    if (!next) {
      throw new BadRequestException(`Invalid cron expression: ${normalized}`);
    }
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException(`Invalid cron expression: ${error instanceof Error ? error.message : String(error)}`);
  }
  return normalized;
}

export function nextCronRunAt(expression: string, enabled: boolean): number | null {
  if (!enabled) return null;
  try {
    return Bun.cron.parse(expression, Date.now(), { tz: CDEK_HANGS_TIMEZONE })?.getTime() ?? null;
  } catch {
    return null;
  }
}

export function normalizeAmoStatuses(value: unknown, fallback: number[] = DEFAULT_AMO_STATUSES): number[] {
  if (!Array.isArray(value)) return [...fallback];
  const ids = [
    ...new Set(
      value
        .map((item) => (typeof item === "string" ? Number(item.trim()) : item))
        .filter((item): item is number => typeof item === "number" && Number.isInteger(item) && item > 0),
    ),
  ];
  return ids.length > 0 ? ids : [...fallback];
}

export function validateCdekHangsSettings(input: unknown): CdekHangsCronSettings {
  if (!input || typeof input !== "object") {
    throw new BadRequestException("Settings payload must be an object");
  }
  const body = input as Record<string, unknown>;

  if (typeof body["enabled"] !== "boolean") {
    throw new BadRequestException("enabled must be a boolean");
  }
  if (typeof body["cron"] !== "string") {
    throw new BadRequestException("cron must be a string");
  }
  const cron = validateFiveFieldCron(body["cron"]);

  const thresholdDays = body["thresholdDays"];
  if (typeof thresholdDays !== "number" || !Number.isFinite(thresholdDays) || thresholdDays < 0) {
    throw new BadRequestException("thresholdDays must be a non-negative number");
  }

  if (!Array.isArray(body["amoStatuses"]) || body["amoStatuses"].length === 0) {
    throw new BadRequestException("amoStatuses must be a non-empty array of numeric status IDs");
  }
  const amoStatuses: number[] = [];
  for (const item of body["amoStatuses"]) {
    const num = typeof item === "string" && item.trim() !== "" ? Number(item.trim()) : item;
    if (typeof num !== "number" || !Number.isInteger(num) || num <= 0) {
      throw new BadRequestException("amoStatuses must contain positive integer status IDs");
    }
    if (!amoStatuses.includes(num)) amoStatuses.push(num);
  }

  if (!Array.isArray(body["cdekStatuses"])) {
    throw new BadRequestException("cdekStatuses must be an array of status codes");
  }
  const cdekStatuses: string[] = [];
  for (const item of body["cdekStatuses"]) {
    if (typeof item !== "string") {
      throw new BadRequestException("cdekStatuses must contain string codes");
    }
    const code = item.trim();
    if (!code) continue;
    if (!/^\d+(?:\/\d+)?$/.test(code)) {
      throw new BadRequestException(`Invalid CDEK status code: ${code}`);
    }
    if (!cdekStatuses.includes(code)) cdekStatuses.push(code);
  }

  if (!Array.isArray(body["chatIds"])) {
    throw new BadRequestException("chatIds must be an array");
  }
  const chatIds: string[] = [];
  for (const item of body["chatIds"]) {
    const raw =
      typeof item === "number" && Number.isInteger(item) ? String(item) : typeof item === "string" ? item.trim() : null;
    if (raw === null) {
      throw new BadRequestException("chatIds must contain numeric Telegram chat IDs");
    }
    if (!raw) continue;
    if (!/^-?\d+$/.test(raw)) {
      throw new BadRequestException(`Invalid Telegram chat ID: ${raw}`);
    }
    if (!chatIds.includes(raw)) chatIds.push(raw);
  }

  if (body["enabled"] && chatIds.length === 0) {
    throw new BadRequestException("At least one Telegram chat ID is required when cron is enabled");
  }

  return {
    enabled: body["enabled"],
    cron,
    thresholdDays,
    amoStatuses,
    cdekStatuses,
    chatIds,
  };
}

export function normalizeStoredSettings(stored: unknown, defaultChatId?: string | number): CdekHangsCronSettings {
  const defaults = defaultCdekHangsSettings(defaultChatId);
  if (!stored || typeof stored !== "object") return defaults;
  const record = stored as Record<string, unknown>;
  try {
    return validateCdekHangsSettings({
      enabled: typeof record["enabled"] === "boolean" ? record["enabled"] : defaults.enabled,
      cron: typeof record["cron"] === "string" ? record["cron"] : defaults.cron,
      thresholdDays:
        typeof record["thresholdDays"] === "number" &&
        Number.isFinite(record["thresholdDays"]) &&
        record["thresholdDays"] >= 0
          ? record["thresholdDays"]
          : defaults.thresholdDays,
      amoStatuses: normalizeAmoStatuses(record["amoStatuses"], defaults.amoStatuses),
      cdekStatuses: Array.isArray(record["cdekStatuses"]) ? record["cdekStatuses"] : defaults.cdekStatuses,
      chatIds: Array.isArray(record["chatIds"]) ? record["chatIds"] : defaults.chatIds,
    });
  } catch {
    return defaults;
  }
}
