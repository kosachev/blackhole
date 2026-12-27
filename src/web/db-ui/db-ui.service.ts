import { type CdekDeltaResult, CdekDeltaService } from "../../cdek/cdek-delta.service";
import { getCdekDeltaFromKv } from "../../cdek/cdek-delta.types";
import {
  CDEK_HANGS_CRON_KEY,
  CDEK_HANGS_LAST_RUN_KEY,
  type CdekHangsLastRun,
  type CdekHangsSettingsResponse,
  nextCronRunAt,
  normalizeStoredSettings,
  validateCdekHangsSettings,
} from "../../cdek/cdek-stuck-check.types";
import type { Config } from "../../core/config";
import { BadRequestException, NotFoundException } from "../../core/http";
import { DbService } from "../../db/db.service";
import type { KpiEntry, KpiRow } from "../../db/kpi.table";

export type KpiReportRow = KpiRow & { latest: boolean; duplicate: boolean };

function newerKpi(row: KpiRow, other: KpiRow): boolean {
  const left = row.kpiReachedAt ?? -1;
  const right = other.kpiReachedAt ?? -1;
  return left > right || (left === right && row.id > other.id);
}

function parseKpiId(raw: unknown): number {
  const num = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new BadRequestException("Invalid KPI ID");
  }
  return num;
}

function parseRequiredString(value: unknown, field: string, maxLen = 64): string {
  if (typeof value !== "string") throw new BadRequestException(`Invalid ${field}`);
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > maxLen) throw new BadRequestException(`Invalid ${field}`);
  return trimmed;
}

function parseOptionalString(value: unknown, field: string, maxLen = 64): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new BadRequestException(`Invalid ${field}`);
  const trimmed = value.trim();
  if (trimmed.length > maxLen) throw new BadRequestException(`Invalid ${field}`);
  return trimmed;
}

function parseTimestamp(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new BadRequestException(`Invalid ${field}`);
  }
  return value;
}

function parseOptionalPrice(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new BadRequestException("Invalid price");
  }
  return value;
}

export class DbUiService {
  constructor(
    private readonly db: DbService,
    private readonly config?: Config,
  ) {}

  getKpi(users?: string[]): KpiReportRow[] {
    const rows = this.db.kpi.getKpi();
    const latest = new Map<string, KpiRow>();
    const groups = new Map<string, number>();
    for (const row of rows) {
      groups.set(row.leadId, (groups.get(row.leadId) ?? 0) + 1);
      const current = latest.get(row.leadId);
      if (!current || newerKpi(row, current)) latest.set(row.leadId, row);
    }
    const flagged: KpiReportRow[] = rows.map((row) => ({
      ...row,
      latest: latest.get(row.leadId) === row,
      duplicate: (groups.get(row.leadId) ?? 0) > 1,
    }));
    return users ? flagged.filter((row) => users.includes(row.responsibleUser)) : flagged;
  }

  createKpi(input: unknown): KpiRow {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new BadRequestException("Invalid KPI payload");
    }
    const body = input as Record<string, unknown>;
    const entry: KpiEntry = {
      leadId: parseRequiredString(body.leadId, "leadId"),
      responsibleUser: parseRequiredString(body.responsibleUser, "responsibleUser"),
      statusUser: parseOptionalString(body.statusUser, "statusUser"),
      kpiType: parseRequiredString(body.kpiType, "kpiType"),
      kpiReachedAt: parseTimestamp(body.kpiReachedAt, "kpiReachedAt"),
      leadCreatedAt: parseTimestamp(body.leadCreatedAt, "leadCreatedAt"),
      price: parseOptionalPrice(body.price),
    };
    return this.db.kpi.createKpi(entry);
  }

  updateKpiResponsible(id: unknown, input: unknown): { updatedRows: number } {
    const rowId = parseKpiId(id);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new BadRequestException("Invalid payload");
    }
    const responsibleUser = parseRequiredString((input as Record<string, unknown>).responsibleUser, "responsibleUser");
    const updatedRows = this.db.kpi.updateResponsibleUser(rowId, responsibleUser);
    if (updatedRows === 0) throw new NotFoundException("KPI record not found");
    return { updatedRows };
  }

  deleteKpi(id: unknown): { ok: true } {
    const rowId = parseKpiId(id);
    if (!this.db.kpi.deleteKpi(rowId)) throw new NotFoundException("KPI record not found");
    return { ok: true };
  }

  getCdekDelta(
    fromDate?: string,
    toDate?: string,
  ): {
    storedDelta: number | null;
    calculation: CdekDeltaResult;
  } {
    const { from, to } =
      fromDate === undefined && toDate === undefined
        ? CdekDeltaService.twoClosedMonthsRange()
        : CdekDeltaService.dayRange(fromDate ?? "", toDate ?? "");
    return {
      storedDelta: getCdekDeltaFromKv(this.db.kv) ?? null,
      calculation: CdekDeltaService.calculate(this.db.sales.findByShippingDateRange(from, to), from, to),
    };
  }

  getCdekHangsSettings(): CdekHangsSettingsResponse {
    const stored = this.db.kv.getJson<unknown>(CDEK_HANGS_CRON_KEY);
    const settings = normalizeStoredSettings(stored, this.config?.get<string>("TELEGRAM_ADMIN_ID"));
    const lastRun = this.db.kv.getJson<CdekHangsLastRun>(CDEK_HANGS_LAST_RUN_KEY);
    return {
      settings,
      nextRunAt: nextCronRunAt(settings.cron, settings.enabled),
      lastRun,
    };
  }

  saveCdekHangsSettings(input: unknown): CdekHangsSettingsResponse {
    const settings = validateCdekHangsSettings(input);
    this.db.kv.setJson(CDEK_HANGS_CRON_KEY, settings);
    return {
      settings,
      nextRunAt: nextCronRunAt(settings.cron, settings.enabled),
      lastRun: this.db.kv.getJson<CdekHangsLastRun>(CDEK_HANGS_LAST_RUN_KEY),
    };
  }
}
