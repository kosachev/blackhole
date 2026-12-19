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
});
