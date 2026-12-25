import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { Hono } from "hono";

import { setCdekDeltaToKv } from "../../src/cdek/cdek-delta.types";
import type { CdekStuckCheckService } from "../../src/cdek/cdek-stuck-check.service";
import type { AppContainer } from "../../src/container";
import { Config } from "../../src/core/config";
import { handleHttpError } from "../../src/core/http";
import { applyMigrations, type DbService } from "../../src/db/db.service";
import { KpiTable } from "../../src/db/kpi.table";
import { KvTable } from "../../src/db/kv.table";
import migration from "../../src/db/migration.sql" with { type: "text" };
import { SalesTable } from "../../src/db/sales.table";
import { DbUiAuthService } from "../../src/web/db-ui/auth/db-ui-auth.service";
import { createDbUiController } from "../../src/web/db-ui/db-ui.controller";
import { DbUiService } from "../../src/web/db-ui/db-ui.service";
import type { DeliveryPriceService } from "../../src/web/shared/delivery-price.service";

const PASSWORD = "test-only-password";
const HASH = await Bun.password.hash(PASSWORD);
const SECRET = "test-only-signing-secret-with-32-bytes";

async function setupDbUi(options: {
  db: Partial<DbService>;
  configValues?: Record<string, unknown>;
  deliveryPrice?: Partial<DeliveryPriceService>;
  cdekStuck?: Partial<CdekStuckCheckService>;
}) {
  const config = new Config({
    DB_UI_PASSWORD_HASH: HASH,
    DB_UI_TOKEN_SECRET: SECRET,
    ...options.configValues,
  });
  const auth = new DbUiAuthService(config);
  const dbUi = new DbUiService(options.db as DbService, config);
  const app = new Hono();
  app.onError(handleHttpError);
  app.route(
    "/web/db_ui",
    createDbUiController({
      dbUi,
      config,
      deliveryPrice: (options.deliveryPrice ?? { getCdekPriceAddition: () => 0 }) as DeliveryPriceService,
      dbUiAuth: auth,
      cdekStuck: (options.cdekStuck ?? {
        syncSchedule: () => {},
        checkNow: async () => ({ checkedAt: 0, amoDomain: "", leads: [], skippedWithoutDate: 0, skippedLeads: [] }),
      }) as CdekStuckCheckService,
    } as AppContainer),
  );
  const { token: adminToken } = await auth.login(PASSWORD, "test-ip");
  return { app, auth, dbUi, adminToken };
}

test("web report delegates to the table getter and works with writes prohibited", async () => {
  const database = new Database(":memory:");
  applyMigrations(database, migration);
  const kpi = new KpiTable(database);
  kpi.addKpi([{ leadId: "42", responsibleUser: "Manager-2", kpiType: "visit", price: 50000 }]);
  database.exec("PRAGMA query_only = ON");
  const { app, adminToken } = await setupDbUi({ db: { kpi } });
  try {
    const res = await app.request("/web/db_ui/kpi", { headers: { Authorization: `Bearer ${adminToken}` } });
    expect(res.status).toBe(200);
    const rows = (await res.json()) as any[];
    expect(rows).toEqual([{ ...kpi.getKpi()[0], latest: true, duplicate: false }]);
    expect(rows[0]).toMatchObject({ leadId: "42", price: 50000 });
  } finally {
    database.close();
  }
});

test("marks the latest record of every deal and keeps duplicates visible for the owner", async () => {
  const database = new Database(":memory:");
  applyMigrations(database, migration);
  const kpi = new KpiTable(database);
  kpi.addKpi([
    { leadId: "42", responsibleUser: "Manager-1", kpiType: "visit", kpiReachedAt: 100, price: 1 },
    { leadId: "42", responsibleUser: "Manager-1", kpiType: "visit", kpiReachedAt: 200, price: 1 },
    { leadId: "42", responsibleUser: "Manager-2", kpiType: "visit", kpiReachedAt: 300, price: 1 },
    { leadId: "43", responsibleUser: "Manager-1", kpiType: "visit", kpiReachedAt: 400, price: 1 },
  ]);
  const { app, auth, adminToken } = await setupDbUi({ db: { kpi } });
  try {
    const adminRes = await app.request("/web/db_ui/kpi", { headers: { Authorization: `Bearer ${adminToken}` } });
    const rows = (await adminRes.json()) as any[];
    expect(rows.map((row) => [row.id, row.latest, row.duplicate])).toEqual([
      [4, true, false],
      [3, true, true],
      [2, false, true],
      [1, false, true],
    ]);
    const guestToken = auth.issueGuest("Manager-1", ["Manager-1"], null);
    const guestRes = await app.request("/web/db_ui/kpi", { headers: { Authorization: `Bearer ${guestToken}` } });
    const guestRows = (await guestRes.json()) as any[];
    expect(guestRows.map((row) => [row.id, row.latest])).toEqual([
      [4, true],
      [2, false],
      [1, false],
    ]);
  } finally {
    database.close();
  }
});

test("cdek delta returns stored value and fresh two-month calculation", async () => {
  const database = new Database(":memory:");
  applyMigrations(database, migration);
  const kpi = new KpiTable(database);
  const sales = new SalesTable(database);
  const kv = new KvTable(database);
  sales.addLead({
    shippingDate: Date.UTC(2026, 7, 20) / 1000 - 3 * 3600,
    leadId: "1",
    deliveryType: "СДЭК до двери",
    closedByRegister: "реестр 7",
    customerDeliveryPrice: 500,
    ownerDeliveryPrice: 400,
    goods: [{ name: "Товар", price: 100 }],
  });
  setCdekDeltaToKv(kv, 12.5);
  const { app, adminToken } = await setupDbUi({
    db: { kpi, sales, kv },
    configValues: { CDEK_MAX_PRICE_ADDITION: "400" },
    deliveryPrice: { getCdekPriceAddition: () => 350 },
  });
  const headers = { Authorization: `Bearer ${adminToken}` };
  try {
    const result = (await (await app.request("/web/db_ui/cdek-delta", { headers })).json()) as any;
    expect(result.storedDelta).toBe(12.5);
    expect(result.maxAddition).toBe(400);
    expect(result.finalAddition).toBe(350);
    expect(result.calculation.months).toHaveLength(2);

    const august = (await (
      await app.request("/web/db_ui/cdek-delta?from=2026-08-01&to=2026-08-31", { headers })
    ).json()) as any;
    expect(august.storedDelta).toBe(12.5);
    expect(august.calculation.total).toMatchObject({
      dealsCount: 1,
      delta: 100,
      averageDelta: 100,
    });
    expect(august.calculation.months.map((month: any) => month.key)).toEqual(["2026-08"]);

    const september = (await (
      await app.request("/web/db_ui/cdek-delta?from=2026-09-01&to=2026-09-30", { headers })
    ).json()) as any;
    expect(september.calculation.total.dealsCount).toBe(0);

    expect((await app.request("/web/db_ui/cdek-delta?from=2026-09-30&to=2026-08-01", { headers })).status).toBe(400);
    expect((await app.request("/web/db_ui/cdek-delta?from=2026-08-01", { headers })).status).toBe(400);
  } finally {
    database.close();
  }
});

test("guest scope limits KPI rows and closes other report endpoints", async () => {
  const database = new Database(":memory:");
  applyMigrations(database, migration);
  const kpi = new KpiTable(database);
  kpi.addKpi([
    { leadId: "1", responsibleUser: "Manager-2", kpiType: "visit", price: 100 },
    { leadId: "2", responsibleUser: "1110687", kpiType: "visit", price: 200 },
    { leadId: "3", responsibleUser: "Manager-1", kpiType: "visit", price: 300 },
  ]);
  const { app, auth, adminToken } = await setupDbUi({ db: { kpi } });
  try {
    const guestToken = auth.issueGuest("1110687", ["1110687", "Manager-2"], null);
    const scope = auth.verify(`Bearer ${guestToken}`);
    expect(scope).toEqual({ admin: false, users: ["1110687", "Manager-2"] });

    const guestHeaders = { Authorization: `Bearer ${guestToken}` };
    const guestRows = (await (await app.request("/web/db_ui/kpi", { headers: guestHeaders })).json()) as any[];
    expect(guestRows.map((row) => row.leadId)).toEqual(["2", "1"]);
    expect((await app.request("/web/db_ui/cdek-delta", { headers: guestHeaders })).status).toBe(403);
    expect((await app.request("/web/db_ui/cdek-hangs", { headers: guestHeaders })).status).toBe(403);
    expect((await app.request("/web/db_ui/cdek-hangs/settings", { headers: guestHeaders })).status).toBe(403);
    expect(
      (
        await app.request("/web/db_ui/cdek-hangs/settings", {
          method: "PUT",
          headers: { ...guestHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request("/web/db_ui/guest", {
          method: "POST",
          headers: { ...guestHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ manager: "1110687", users: ["1110687"] }),
        })
      ).status,
    ).toBe(403);

    const adminHeaders = { Authorization: `Bearer ${adminToken}` };
    const adminRows = (await (await app.request("/web/db_ui/kpi", { headers: adminHeaders })).json()) as any[];
    expect(adminRows).toHaveLength(3);
    const createdGuest = (await (
      await app.request("/web/db_ui/guest", {
        method: "POST",
        headers: { ...adminHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ manager: "1110687", users: ["1110687"] }),
      })
    ).json()) as { token: string };
    expect(createdGuest.token).toStartWith("g1.");
  } finally {
    database.close();
  }
});

test("cdek hangs settings persist in kv, validate 5-field cron, and reschedule service", async () => {
  const database = new Database(":memory:");
  applyMigrations(database, migration);
  const kpi = new KpiTable(database);
  const kv = new KvTable(database);
  let synced = 0;
  let checkedStatuses: number[] = [];

  const { app, adminToken } = await setupDbUi({
    db: { kpi, kv },
    configValues: { TELEGRAM_ADMIN_ID: "555123" },
    cdekStuck: {
      syncSchedule: () => {
        synced++;
      },
      checkNow: async (statuses: number[]) => {
        checkedStatuses = statuses;
        return {
          checkedAt: 1000,
          amoDomain: "gerda.amocrm.ru",
          leads: [],
          skippedWithoutDate: 0,
          skippedLeads: [],
        };
      },
    },
  });
  const headers = { "Authorization": `Bearer ${adminToken}`, "Content-Type": "application/json" };

  try {
    const initial = (await (await app.request("/web/db_ui/cdek-hangs/settings", { headers })).json()) as any;
    expect(initial.settings).toEqual({
      enabled: false,
      cron: "45 9 * * *",
      thresholdDays: 3,
      amoStatuses: [12601911, 30999157],
      cdekStatuses: [],
      chatIds: ["555123"],
    });
    expect(initial.nextRunAt).toBeNull();

    const saveRes = await app.request("/web/db_ui/cdek-hangs/settings", {
      method: "PUT",
      headers,
      body: JSON.stringify({
        enabled: true,
        cron: "30 11 * * 1-5",
        thresholdDays: 5,
        amoStatuses: [12601911],
        cdekStatuses: ["3", "12"],
        chatIds: ["555123", "-100123456"],
      }),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as any;
    expect(synced).toBe(1);
    expect(saved.settings.enabled).toBe(true);
    expect(saved.nextRunAt).toBeNumber();
    expect(kv.getJson("cdek_hangs_cron")).toEqual(saved.settings);

    for (const invalid of [
      {
        enabled: true,
        cron: "0 45 9 * * *",
        thresholdDays: 3,
        amoStatuses: [12601911],
        cdekStatuses: [],
        chatIds: ["555123"],
      },
      { enabled: true, cron: "45 9 * * *", thresholdDays: 3, amoStatuses: [], cdekStatuses: [], chatIds: ["555123"] },
      { enabled: true, cron: "45 9 * * *", thresholdDays: 3, amoStatuses: [12601911], cdekStatuses: [], chatIds: [] },
    ]) {
      const bad = await app.request("/web/db_ui/cdek-hangs/settings", {
        method: "PUT",
        headers,
        body: JSON.stringify(invalid),
      });
      expect(bad.status).toBe(400);
    }

    await app.request("/web/db_ui/cdek-hangs?amoStatuses=12601911,%2012470895", { headers });
    expect(checkedStatuses).toEqual([12601911, 12470895]);
  } finally {
    database.close();
  }
});
