import { Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DbService } from "../../db/db.service";
import { CdekDeltaService, type CdekDeltaResult } from "../../cdek/cdek-delta.service";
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
import type { KpiRow } from "../../db/kpi.table";

export type KpiReportRow = KpiRow & { latest: boolean; duplicate: boolean };

function newerKpi(row: KpiRow, other: KpiRow): boolean {
  const left = row.kpiReachedAt ?? -1;
  const right = other.kpiReachedAt ?? -1;
  return left > right || (left === right && row.id > other.id);
}

@Injectable()
export class DbUiService {
  constructor(
    private readonly db: DbService,
    @Optional() private readonly config?: ConfigService,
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

  getCdekDelta(fromDate?: string, toDate?: string): {
    storedDelta: number | null;
    calculation: CdekDeltaResult;
  } {
    const { from, to } =
      fromDate === undefined && toDate === undefined
        ? CdekDeltaService.twoClosedMonthsRange()
        : CdekDeltaService.dayRange(fromDate ?? "", toDate ?? "");
    return {
      storedDelta: getCdekDeltaFromKv(this.db.kv) ?? null,
      calculation: CdekDeltaService.calculate(
        this.db.sales.findByShippingDateRange(from, to),
        from,
        to,
      ),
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
