import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SchedulerRegistry } from "@nestjs/schedule";
import type { ResponseGetLeads } from "@shevernitskiy/amo/src/api/lead/types";
import { CronJob } from "cron";

import { AMO } from "../amo/amo.constants";
import { AmoService } from "../amo/amo.service";
import { DbService } from "../db/db.service";
import { TelegramService } from "../telegram/telegram.service";
import {
  CDEK_HANGS_CRON_KEY,
  CDEK_HANGS_JOB_NAME,
  CDEK_HANGS_LAST_RUN_KEY,
  CDEK_HANGS_TIMEZONE,
  type CdekHangsCheckResult,
  type CdekHangsCronSettings,
  type CdekHangsLastRun,
  type CdekSkippedLead,
  type CdekStuckLead,
  DEFAULT_AMO_STATUSES,
  normalizeStoredSettings,
} from "./cdek-stuck-check.types";

const DAY_MS = 86_400_000;
const TELEGRAM_MAX_MESSAGE_LEN = 4000;

const KNOWN_STATUS_PIPELINES = new Map<number, number>([
  [AMO.STATUS.UNHANDLED, AMO.PIPELINE.MAIN],
  [AMO.STATUS.CLAIM, AMO.PIPELINE.MAIN],
  [AMO.STATUS.REQUISITE, AMO.PIPELINE.MAIN],
  [AMO.STATUS.PAYMENT, AMO.PIPELINE.MAIN],
  [AMO.STATUS.DELIVERY, AMO.PIPELINE.MAIN],
  [AMO.STATUS.POST, AMO.PIPELINE.MAIN],
  [AMO.STATUS.CDEK, AMO.PIPELINE.MAIN],
  [AMO.STATUS.VISIT, AMO.PIPELINE.MAIN],
  [AMO.STATUS.SENT, AMO.PIPELINE.MAIN],
  [AMO.STATUS.IN_WORK, AMO.PIPELINE.MAIN],
  [AMO.STATUS.CALLBACK, AMO.PIPELINE.MAIN],
  [AMO.STATUS.WAITING, AMO.PIPELINE.MAIN],
  [AMO.STATUS.RETURN, AMO.PIPELINE.RETURN],
]);

@Injectable()
export class CdekStuckCheckService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CdekStuckCheckService.name);
  private running = false;

  constructor(
    private readonly config: ConfigService,
    private readonly amo: AmoService,
    private readonly telegram: TelegramService,
    private readonly db: DbService,
    @Optional() private readonly scheduler?: SchedulerRegistry,
  ) {}

  onApplicationBootstrap(): void {
    this.syncSchedule();
  }

  onModuleDestroy(): void {
    this.removeJob();
  }

  getSettings(): CdekHangsCronSettings {
    const stored = this.db.kv.getJson<unknown>(CDEK_HANGS_CRON_KEY);
    return normalizeStoredSettings(stored, this.config.get<string>("TELEGRAM_ADMIN_ID"));
  }

  syncSchedule(): void {
    if (!this.scheduler) return;
    this.removeJob();
    const settings = this.getSettings();
    if (!settings.enabled) return;

    const job = CronJob.from({
      cronTime: settings.cron,
      onTick: () => {
        void this.runCronCheck();
      },
      start: true,
      timeZone: CDEK_HANGS_TIMEZONE,
    });
    this.scheduler.addCronJob(CDEK_HANGS_JOB_NAME, job);
    this.logger.log(`Scheduled ${CDEK_HANGS_JOB_NAME}: "${settings.cron}" (${CDEK_HANGS_TIMEZONE})`);
  }

  async checkNow(amoStatuses: number[] = DEFAULT_AMO_STATUSES): Promise<CdekHangsCheckResult> {
    const statuses = amoStatuses.length > 0 ? amoStatuses : DEFAULT_AMO_STATUSES;
    const { leads, skippedLeads } = await this.getLeadsInCdekDelivery(statuses);
    return {
      checkedAt: Date.now(),
      amoDomain: this.config.get<string>("AMO_DOMAIN") ?? "",
      leads,
      skippedWithoutDate: skippedLeads.length,
      skippedLeads,
    };
  }

  async runCronCheck(): Promise<void> {
    if (this.running) {
      this.logger.warn("Skipping CDEK stuck check: previous run still in progress");
      return;
    }
    this.running = true;
    const settings = this.getSettings();
    try {
      if (!settings.enabled || settings.chatIds.length === 0) return;

      const { leads } = await this.getLeadsInCdekDelivery(settings.amoStatuses);
      const now = Date.now();
      const stuckLeads = CdekStuckCheckService.filterLeads(leads, settings, now);

      if (stuckLeads.length === 0) {
        this.saveLastRun({ at: now, foundCount: 0, sentCount: 0, failedChats: [], error: null });
        this.logger.log("Result: 0 stuck leads");
        return;
      }

      const chunks = this.buildMessages(stuckLeads, now);
      const failedChats: string[] = [];
      let sentCount = 0;

      for (const chatId of settings.chatIds) {
        try {
          for (const chunk of chunks) {
            await this.telegram.sendHtml(chatId, chunk);
          }
          sentCount++;
        } catch (error) {
          failedChats.push(chatId);
          this.logger.error(
            `Failed to send CDEK stuck notification to ${chatId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      this.saveLastRun({
        at: now,
        foundCount: stuckLeads.length,
        sentCount,
        failedChats,
        error: failedChats.length > 0 ? `Failed chats: ${failedChats.join(", ")}` : null,
      });
      this.logger.log(
        `Result: ${stuckLeads.length} stuck leads, notified ${sentCount}/${settings.chatIds.length} chats`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.saveLastRun({
        at: Date.now(),
        foundCount: 0,
        sentCount: 0,
        failedChats: [],
        error: message,
      });
      this.logger.error(`CDEK stuck cron check failed: ${message}`);
    } finally {
      this.running = false;
    }
  }

  static filterLeads(
    leads: CdekStuckLead[],
    settings: Pick<CdekHangsCronSettings, "thresholdDays" | "amoStatuses" | "cdekStatuses">,
    now: number = Date.now(),
  ): CdekStuckLead[] {
    const minDurationMs = settings.thresholdDays * DAY_MS;
    const amoSet = new Set(settings.amoStatuses);
    const cdekSet = new Set(settings.cdekStatuses);

    return leads
      .filter((lead) => {
        if (!amoSet.has(lead.statusId)) return false;
        if (now - lead.statusDate < minDurationMs) return false;
        if (cdekSet.size > 0) {
          const baseCode = lead.cdekStatusCode.split("/")[0];
          if (!cdekSet.has(lead.cdekStatusCode) && !cdekSet.has(baseCode)) return false;
        }
        return true;
      })
      .sort((a, b) => a.statusDate - b.statusDate);
  }

  static parseStatusDate(status: string): number | null {
    const match = status.match(/(\d{2}\.\d{2}\.\d{4}), (\d{2}:\d{2}:\d{2})$/);
    if (!match) return null;
    const [day, month, year] = match[1].split(".").map(Number);
    const [hour, minute, second] = match[2].split(":").map(Number);
    const date = new Date(year, month - 1, day, hour, minute, second);
    return Number.isFinite(date.getTime()) ? date.getTime() : null;
  }

  static parseStatusCode(status: string): string {
    const match = status.trim().match(/^(\d+(?:\/\d+)?)/);
    return match ? match[1] : "";
  }

  static buildStatusPairs(amoStatuses: number[]): [number, number][] {
    const pairs: [number, number][] = [];
    for (const statusId of amoStatuses) {
      const knownPipeline = KNOWN_STATUS_PIPELINES.get(statusId);
      if (knownPipeline !== undefined) {
        pairs.push([knownPipeline, statusId]);
      } else {
        pairs.push([AMO.PIPELINE.MAIN, statusId], [AMO.PIPELINE.RETURN, statusId]);
      }
    }
    return pairs;
  }

  private async getLeadsInCdekDelivery(
    amoStatuses: number[],
  ): Promise<{ leads: CdekStuckLead[]; skippedLeads: CdekSkippedLead[] }> {
    const statusPairs = CdekStuckCheckService.buildStatusPairs(amoStatuses);
    const rawLeads: ResponseGetLeads["_embedded"]["leads"] = [];
    let page = 1;

    while (true) {
      const response = await this.amo.client.lead.getLeads({
        page,
        limit: 250,
        filter: (f) => f.statuses(statusPairs),
      });
      const batch = response?._embedded?.leads ?? [];
      if (batch.length === 0) break;
      rawLeads.push(...batch);
      if (!response._links?.next) break;
      page++;
    }

    const leads: CdekStuckLead[] = [];
    const skippedLeads: CdekSkippedLead[] = [];

    for (const lead of rawLeads) {
      const fields = lead.custom_fields_values ?? [];
      const trackcode = fields
        .find((item) => item.field_id === AMO.CUSTOM_FIELD.TRACK_NUMBER && item.values?.at(0)?.value)
        ?.values?.at(0)?.value;
      const deliveryType = fields
        .find((item) => item.field_id === AMO.CUSTOM_FIELD.DELIVERY_TYPE)
        ?.values?.at(0)?.value;

      if (typeof trackcode !== "string" || !trackcode || deliveryType !== "Экспресс по России") {
        continue;
      }

      const cdekStatusRaw = fields.find((item) => item.field_id === AMO.CUSTOM_FIELD.CDEK_STATUS)?.values?.at(0)?.value;
      const cdekStatus = typeof cdekStatusRaw === "string" ? cdekStatusRaw : "";
      const statusDate = cdekStatus ? CdekStuckCheckService.parseStatusDate(cdekStatus) : null;

      if (statusDate === null) {
        skippedLeads.push({
          leadId: lead.id,
          name: lead.name,
          trackcode,
          statusId: lead.status_id,
          pipelineId: lead.pipeline_id,
          cdekStatus,
          cdekStatusCode: CdekStuckCheckService.parseStatusCode(cdekStatus),
        });
        continue;
      }

      leads.push({
        leadId: lead.id,
        name: lead.name,
        trackcode,
        statusId: lead.status_id,
        pipelineId: lead.pipeline_id,
        cdekStatus,
        cdekStatusCode: CdekStuckCheckService.parseStatusCode(cdekStatus),
        statusDate,
      });
    }

    return { leads, skippedLeads };
  }

  buildMessages(leads: CdekStuckLead[], now: number = Date.now()): string[] {
    const domain = this.config.get<string>("AMO_DOMAIN") ?? "";
    const line = (lead: CdekStuckLead, index: number) => {
      const days = Math.floor((now - lead.statusDate) / DAY_MS);
      const statusPart = lead.cdekStatusCode ? `статус ${escapeHtml(lead.cdekStatusCode)}, ` : "";
      return `${index + 1}. <a href="https://${domain}/leads/detail/${lead.leadId}">${escapeHtml(lead.name)}</a> (<a href="https://lk.cdek.ru/order-history/${encodeURIComponent(lead.trackcode)}/view">${escapeHtml(lead.trackcode)}</a>, ${statusPart}${days}д)`;
    };

    const direct = leads.filter((lead) => lead.statusId !== AMO.STATUS.RETURN);
    const returned = leads.filter((lead) => lead.statusId === AMO.STATUS.RETURN);

    const lines: string[] = [];
    if (direct.length > 0) {
      lines.push("Прямые:", ...direct.map(line));
    }
    if (returned.length > 0) {
      if (lines.length > 0) lines.push("");
      lines.push("Возврат:", ...returned.map(line));
    }

    return splitTelegramLines("Зависшие сделки СДЭК", lines);
  }

  private saveLastRun(run: CdekHangsLastRun): void {
    this.db.kv.setJson(CDEK_HANGS_LAST_RUN_KEY, run);
  }

  private removeJob(): void {
    if (!this.scheduler) return;
    if (this.scheduler.doesExist("cron", CDEK_HANGS_JOB_NAME)) {
      this.scheduler.deleteCronJob(CDEK_HANGS_JOB_NAME);
    }
  }
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function splitTelegramLines(header: string, lines: string[]): string[] {
  const chunks: string[] = [];
  let current = header ? `${header}\n\n` : "";

  for (const line of lines) {
    const addition = current.endsWith("\n\n") || current === "" ? line : `\n${line}`;
    if (current.length + addition.length > TELEGRAM_MAX_MESSAGE_LEN && current.trim() !== header) {
      chunks.push(current.trimEnd());
      current = `${header} (продолжение)\n\n${line}`;
    } else {
      current += addition;
    }
  }

  if (current.trim().length > 0) {
    chunks.push(current.trimEnd());
  }

  return chunks;
}
