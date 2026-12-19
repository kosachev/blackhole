import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { applyMigrations } from "../../src/db/db.service";
import { KvTable } from "../../src/db/kv.table";
import migration from "../../src/db/migration.sql" with { type: "text" };

test("KvTable reads, upserts, deletes and round-trips JSON values", () => {
  const database = new Database(":memory:");
  applyMigrations(database, migration);
  const kv = new KvTable(database);

  try {
    expect(kv.get("missing")).toBeNull();
    expect(kv.getJson("missing")).toBeNull();

    kv.set("alpha", "one");
    expect(kv.get("alpha")).toBe("one");

    kv.set("alpha", "two");
    expect(kv.get("alpha")).toBe("two");

    kv.setJson("config", { enabled: true, chatIds: ["-100123", "42"] });
    expect(kv.getJson("config")).toEqual({ enabled: true, chatIds: ["-100123", "42"] });

    kv.delete("alpha");
    expect(kv.get("alpha")).toBeNull();
  } finally {
    database.close();
  }
});
