import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { applyMigrations } from "../../src/db/db.service";
import { KpiTable } from "../../src/db/kpi.table";
import migration from "../../src/db/migration.sql" with { type: "text" };

describe("KpiTable", () => {
  let database: Database;
  let kpi: KpiTable;

  beforeEach(() => {
    database = new Database(":memory:");
    applyMigrations(database, migration);
    kpi = new KpiTable(database);
  });

  afterEach(() => {
    database.close();
  });

  test("adds KPI rows using named fields", async () => {
    const result = kpi.addKpi([
      {
        kpiReachedAt: 1_789_000_000,
        leadCreatedAt: 1_788_000_000,
        leadId: "100",
        responsibleUser: "Manager-1",
        statusUser: "Manager-2",
        kpiType: "payment",
        price: 2500,
      },
      { price: 0 },
    ]);

    expect(result).toEqual({ addedRows: 2 });
    expect(
      database
        .query<
          {
            kpi_reached_at: number | null;
            lead_id: string;
            responsible_user: string;
            kpi_type: string;
            price: number | null;
          },
          []
        >("SELECT kpi_reached_at, lead_id, responsible_user, kpi_type, price FROM kpi ORDER BY id")
        .all(),
    ).toEqual([
      {
        kpi_reached_at: 1_789_000_000,
        lead_id: "100",
        responsible_user: "Manager-1",
        kpi_type: "payment",
        price: 2500,
      },
      {
        kpi_reached_at: null,
        lead_id: "",
        responsible_user: "",
        kpi_type: "",
        price: 0,
      },
    ]);
  });

  test("reads report rows with stable ordering, nulls and without modifying data", () => {
    kpi.addKpi([
      { kpiReachedAt: 100, leadId: "42", responsibleUser: "Manager-2", kpiType: "visit", price: 50000 },
      { kpiReachedAt: 200, leadId: "43" },
      { kpiReachedAt: 200, leadId: "44" },
      {},
    ]);
    const before = database.query("SELECT * FROM kpi ORDER BY id").all();
    const rows = kpi.getKpi();
    expect(rows.map((row) => row.id)).toEqual([3, 2, 1, 4]);
    expect(rows[2]).toEqual({
      id: 1,
      kpiReachedAt: 100,
      leadCreatedAt: null,
      leadId: "42",
      responsibleUser: "Manager-2",
      statusUser: "",
      kpiType: "visit",
      price: 50000,
    });
    expect(rows[3].kpiReachedAt).toBeNull();
    expect(database.query("SELECT * FROM kpi ORDER BY id").all()).toEqual(before);
  });

  test("returns zero for an empty batch", async () => {
    expect(kpi.addKpi([])).toEqual({ addedRows: 0 });
  });

  test("creates a single KPI row and returns it", () => {
    const created = kpi.createKpi({
      kpiReachedAt: 1_789_000_000,
      leadCreatedAt: 1_788_000_000,
      leadId: "555",
      responsibleUser: "Manager-1",
      statusUser: "Admin",
      kpiType: "payment",
      price: 12000,
    });

    expect(created).toEqual({
      id: 1,
      kpiReachedAt: 1_789_000_000,
      leadCreatedAt: 1_788_000_000,
      leadId: "555",
      responsibleUser: "Manager-1",
      statusUser: "Admin",
      kpiType: "payment",
      price: 12000,
    });
    expect(kpi.getKpi()).toEqual([created]);
  });

  test("updates responsibleUser for all rows of the same lead and isolates empty leadId", () => {
    kpi.addKpi([
      { kpiReachedAt: 100, leadId: "42", responsibleUser: "Manager-1", kpiType: "visit" },
      { kpiReachedAt: 200, leadId: "42", responsibleUser: "Manager-1", kpiType: "payment" },
      { kpiReachedAt: 300, leadId: "43", responsibleUser: "Manager-1", kpiType: "visit" },
      { kpiReachedAt: 400, leadId: "", responsibleUser: "Manager-1", kpiType: "visit" },
      { kpiReachedAt: 500, leadId: "", responsibleUser: "Manager-1", kpiType: "visit" },
    ]);

    expect(kpi.updateResponsibleUser(1, "Manager-2")).toBe(2);
    expect(kpi.updateResponsibleUser(4, "Manager-3")).toBe(1);
    expect(kpi.updateResponsibleUser(999, "Manager-2")).toBe(0);

    const byId = new Map(kpi.getKpi().map((row) => [row.id, row.responsibleUser]));
    expect(byId.get(1)).toBe("Manager-2");
    expect(byId.get(2)).toBe("Manager-2");
    expect(byId.get(3)).toBe("Manager-1");
    expect(byId.get(4)).toBe("Manager-3");
    expect(byId.get(5)).toBe("Manager-1");
  });

  test("deletes a KPI row by id", () => {
    kpi.addKpi([
      { kpiReachedAt: 100, leadId: "42", responsibleUser: "Manager-1", kpiType: "visit" },
      { kpiReachedAt: 200, leadId: "42", responsibleUser: "Manager-1", kpiType: "payment" },
    ]);

    expect(kpi.deleteKpi(1)).toBe(true);
    expect(kpi.deleteKpi(1)).toBe(false);
    expect(kpi.getKpi().map((row) => row.id)).toEqual([2]);
  });
});
