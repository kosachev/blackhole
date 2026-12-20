import "reflect-metadata";
import { Database } from "bun:sqlite";
import { describe, expect, mock, test } from "bun:test";

import { ConfigService } from "@nestjs/config";
import { SchedulerRegistry } from "@nestjs/schedule";

import { AMO } from "../../src/amo/amo.constants";
import type { AmoService } from "../../src/amo/amo.service";
import { CdekStuckCheckService } from "../../src/cdek/cdek-stuck-check.service";
import {
  CDEK_HANGS_CRON_KEY,
  CDEK_HANGS_JOB_NAME,
  CDEK_HANGS_LAST_RUN_KEY,
} from "../../src/cdek/cdek-stuck-check.types";
import { applyMigrations } from "../../src/db/db.service";
import type { DbService } from "../../src/db/db.service";
import { KvTable } from "../../src/db/kv.table";
import migration from "../../src/db/migration.sql" with { type: "text" };
import type { TelegramService } from "../../src/telegram/telegram.service";

function formatRuDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function makeLead(opts: {
  id: number;
  name?: string;
  statusId?: number;
  pipelineId?: number;
  track?: string | null;
  deliveryType?: string | null;
  cdekStatus?: string | null;
}) {
  const custom_fields_values = [];
  if (opts.track !== null) {
    custom_fields_values.push({
      field_id: AMO.CUSTOM_FIELD.TRACK_NUMBER,
      values: [{ value: opts.track ?? `10000${opts.id}` }],
    });
  }
  if (opts.deliveryType !== null) {
    custom_fields_values.push({
      field_id: AMO.CUSTOM_FIELD.DELIVERY_TYPE,
      values: [{ value: opts.deliveryType ?? "Экспресс по России" }],
    });
  }
  if (opts.cdekStatus !== null) {
    custom_fields_values.push({
      field_id: AMO.CUSTOM_FIELD.CDEK_STATUS,
      values: [{ value: opts.cdekStatus ?? `3, Москва, ${formatRuDate(Date.now() - 4 * 86_400_000)}` }],
    });
  }
  return {
    id: opts.id,
    name: opts.name ?? `Сделка #${opts.id}`,
    status_id: opts.statusId ?? AMO.STATUS.SENT,
    pipeline_id: opts.pipelineId ?? AMO.PIPELINE.MAIN,
    custom_fields_values,
  };
}

describe("CdekStuckCheckService", () => {
  test("parses status date and code, paginates amoCRM leads, and applies no upper day limit", async () => {
    const database = new Database(":memory:");
    applyMigrations(database, migration);
    const kv = new KvTable(database);
    const now = Date.now();

    const getLeads = mock(async (params?: { page?: number }) => {
      if ((params?.page ?? 1) === 1) {
        return {
          _links: { next: { href: "?page=2" } },
          _embedded: {
            leads: [
              makeLead({
                id: 1,
                cdekStatus: `3, Нижний Тагил, ${formatRuDate(now - 2 * 86_400_000)}`,
              }),
              makeLead({
                id: 2,
                cdekStatus: `12, Казань, ${formatRuDate(now - 10 * 86_400_000)}`,
              }),
              makeLead({
                id: 3,
                deliveryType: "Почта России",
                cdekStatus: `3, Казань, ${formatRuDate(now - 10 * 86_400_000)}`,
              }),
            ],
          },
        };
      }
      return {
        _links: {},
        _embedded: {
          leads: [
            makeLead({
              id: 4,
              statusId: AMO.STATUS.RETURN,
              pipelineId: AMO.PIPELINE.RETURN,
              cdekStatus: `4/20, Пермь, ${formatRuDate(now - 5 * 86_400_000)}`,
            }),
            makeLead({
              id: 5,
              cdekStatus: "без даты",
            }),
          ],
        },
      };
    });

    const service = new CdekStuckCheckService(
      new ConfigService({ AMO_DOMAIN: "gerda.amocrm.ru", TELEGRAM_ADMIN_ID: "999" }),
      { client: { lead: { getLeads } } } as unknown as AmoService,
      { sendHtml: mock(async () => ({})) } as unknown as TelegramService,
      { kv } as unknown as DbService,
    );

    try {
      const result = await service.checkNow();
      expect(getLeads).toHaveBeenCalledTimes(2);
      expect(result.amoDomain).toBe("gerda.amocrm.ru");
      expect(result.skippedWithoutDate).toBe(1);
      expect(result.skippedLeads).toEqual([
        {
          leadId: 5,
          name: "Сделка #5",
          trackcode: "100005",
          statusId: AMO.STATUS.SENT,
          pipelineId: AMO.PIPELINE.MAIN,
          cdekStatus: "без даты",
          cdekStatusCode: "",
        },
      ]);
      expect(result.leads.map((l) => [l.leadId, l.cdekStatusCode])).toEqual([
        [1, "3"],
        [2, "12"],
        [4, "4/20"],
      ]);

      // Threshold >= 3 days keeps 10-day lead (#2) and 5-day return lead (#4) without upper bound
      const filtered = CdekStuckCheckService.filterLeads(
        result.leads,
        { thresholdDays: 3, amoStatuses: [AMO.STATUS.SENT, AMO.STATUS.RETURN], cdekStatuses: [] },
        now,
      );
      expect(filtered.map((l) => l.leadId)).toEqual([2, 4]);

      // Filtering by base CDEK status code "4" matches "4/20"
      const filteredByCode = CdekStuckCheckService.filterLeads(
        result.leads,
        { thresholdDays: 3, amoStatuses: [AMO.STATUS.SENT, AMO.STATUS.RETURN], cdekStatuses: ["4"] },
        now,
      );
      expect(filteredByCode.map((l) => l.leadId)).toEqual([4]);
    } finally {
      database.close();
    }
  });

  test("defaults chat ID to TELEGRAM_ADMIN_ID and schedules/notifies multiple chats via cron", async () => {
    const database = new Database(":memory:");
    applyMigrations(database, migration);
    const kv = new KvTable(database);
    const scheduler = new SchedulerRegistry();
    const now = Date.now();

    const sendHtml = mock(async (chatId: string | number, _text: string) => {
      if (String(chatId) === "-100123") throw new Error("chat not found");
      return {};
    });

    const getLeads = mock(async () => ({
      _links: {},
      _embedded: {
        leads: [
          makeLead({
            id: 101,
            name: "Тест <HTML>",
            cdekStatus: `3, Тверь, ${formatRuDate(now - 7 * 86_400_000)}`,
          }),
          makeLead({
            id: 102,
            statusId: AMO.STATUS.RETURN,
            pipelineId: AMO.PIPELINE.RETURN,
            cdekStatus: `12, Самара, ${formatRuDate(now - 4 * 86_400_000)}`,
          }),
        ],
      },
    }));

    const service = new CdekStuckCheckService(
      new ConfigService({ AMO_DOMAIN: "gerda.amocrm.ru", TELEGRAM_ADMIN_ID: "777000" }),
      { client: { lead: { getLeads } } } as unknown as AmoService,
      { sendHtml } as unknown as TelegramService,
      { kv } as unknown as DbService,
      scheduler,
    );

    try {
      expect(service.getSettings()).toEqual({
        enabled: false,
        cron: "45 9 * * *",
        thresholdDays: 3,
        amoStatuses: [AMO.STATUS.SENT, AMO.STATUS.RETURN],
        cdekStatuses: [],
        chatIds: ["777000"],
      });

      service.onApplicationBootstrap();
      expect(scheduler.doesExist("cron", CDEK_HANGS_JOB_NAME)).toBe(false);

      kv.setJson(CDEK_HANGS_CRON_KEY, {
        enabled: true,
        cron: "15 10 * * *",
        thresholdDays: 3,
        amoStatuses: [AMO.STATUS.SENT, AMO.STATUS.RETURN],
        cdekStatuses: [],
        chatIds: ["777000", "-100123", "-100999"],
      });

      service.syncSchedule();
      expect(scheduler.doesExist("cron", CDEK_HANGS_JOB_NAME)).toBe(true);

      await service.runCronCheck();
      expect(sendHtml).toHaveBeenCalledTimes(3);
      const sentText = sendHtml.mock.calls[0][1] as string;
      expect(sentText).toContain("Прямые:");
      expect(sentText).toContain("Возврат:");
      expect(sentText).toContain("Тест &lt;HTML&gt;");
      expect(sentText).toContain("7д");

      const lastRun = kv.getJson<{ foundCount: number; sentCount: number; failedChats: string[] }>(
        CDEK_HANGS_LAST_RUN_KEY,
      );
      expect(lastRun).toMatchObject({
        foundCount: 2,
        sentCount: 2,
        failedChats: ["-100123"],
      });

      service.onModuleDestroy();
      expect(scheduler.doesExist("cron", CDEK_HANGS_JOB_NAME)).toBe(false);
    } finally {
      if (scheduler.doesExist("cron", CDEK_HANGS_JOB_NAME)) {
        scheduler.deleteCronJob(CDEK_HANGS_JOB_NAME);
      }
      database.close();
    }
  });

  test("splits large Telegram notifications under the 4096-character limit", () => {
    const database = new Database(":memory:");
    applyMigrations(database, migration);
    const kv = new KvTable(database);
    const now = Date.now();
    const service = new CdekStuckCheckService(
      new ConfigService({ AMO_DOMAIN: "gerda.amocrm.ru" }),
      {} as AmoService,
      {} as TelegramService,
      { kv } as unknown as DbService,
    );

    try {
      const manyLeads = Array.from({ length: 60 }, (_, idx) => ({
        leadId: 1000 + idx,
        name: `Очень длинное название сделки клиента номер ${idx + 1} для проверки разбивки`,
        trackcode: `123456789${idx}`,
        statusId: AMO.STATUS.SENT,
        pipelineId: AMO.PIPELINE.MAIN,
        cdekStatus: "3, Москва, 01.01.2026, 10:00:00",
        cdekStatusCode: "3",
        statusDate: now - 5 * 86_400_000,
      }));
      const messages = service.buildMessages(manyLeads, now);
      expect(messages.length).toBeGreaterThan(1);
      for (const msg of messages) {
        expect(msg.length).toBeLessThanOrEqual(4096);
      }
    } finally {
      database.close();
    }
  });
});
