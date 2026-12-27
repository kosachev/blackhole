import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";

import { applyMigrations } from "../../src/db/db.service";
import migration from "../../src/db/migration.sql" with { type: "text" };
import { SmsTable } from "../../src/db/sms.table";

describe("SmsTable", () => {
  test("inserts, queries by provider+message_id, atomically marks final status, and matches last by phone", () => {
    const database = new Database(":memory:");
    applyMigrations(database, migration);
    const sms = new SmsTable(database);

    try {
      expect(sms.getByMessageId("gateway", "missing")).toBeNull();
      expect(sms.findLastByPhone("+79150000000")).toBeNull();

      sms.add({
        message_id: "id-1",
        provider: "gateway",
        phone: "+79151112233",
        text: "Первое сообщение",
        lead_id: 101,
        contact_id: 501,
        contact_name: "Иван Иванов",
        created_at: 1000,
      });

      sms.add({
        message_id: "id-1",
        provider: "redsms",
        phone: "+79151112233",
        text: "Второе сообщение",
        lead_id: 102,
        contact_id: 502,
        contact_name: "Пётр Петров",
        created_at: 2000,
      });

      const gwRow = sms.getByMessageId("gateway", "id-1");
      const redRow = sms.getByMessageId("redsms", "id-1");
      expect(gwRow).toMatchObject({
        provider: "gateway",
        lead_id: 101,
        contact_id: 501,
        contact_name: "Иван Иванов",
        text: "Первое сообщение",
        status: "pending",
      });
      expect(redRow).toMatchObject({
        provider: "redsms",
        lead_id: 102,
        contact_id: 502,
        contact_name: "Пётр Петров",
        text: "Второе сообщение",
        status: "pending",
      });

      expect(sms.markFinalStatus("gateway", "id-1", "delivered")).toBe(true);
      expect(sms.markFinalStatus("gateway", "id-1", "delivered")).toBe(false);
      expect(sms.markFinalStatus("gateway", "id-1", "failed")).toBe(false);
      expect(sms.getByMessageId("gateway", "id-1")?.status).toBe("delivered");

      const last = sms.findLastByPhone("+79151112233");
      expect(last?.lead_id).toBe(102);
      expect(last?.text).toBe("Второе сообщение");
    } finally {
      database.close();
    }
  });

  test("prune keeps only the latest N rows", () => {
    const database = new Database(":memory:");
    applyMigrations(database, migration);
    const sms = new SmsTable(database);

    try {
      for (let i = 1; i <= 15; i++) {
        sms.add({
          message_id: `msg-${i}`,
          provider: "gateway",
          phone: "+79150000001",
          text: `text ${i}`,
          lead_id: i,
          created_at: i * 1000,
        });
      }

      expect(sms.prune(10)).toBe(5);
      expect(sms.prune(10)).toBe(0);

      for (let i = 1; i <= 5; i++) {
        expect(sms.getByMessageId("gateway", `msg-${i}`)).toBeNull();
      }
      for (let i = 6; i <= 15; i++) {
        expect(sms.getByMessageId("gateway", `msg-${i}`)).not.toBeNull();
      }
    } finally {
      database.close();
    }
  });
});
