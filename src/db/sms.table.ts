import type { Database } from "bun:sqlite";

export type SmsProviderName = "gateway" | "redsms";

export type SmsEntry = {
  message_id: string;
  provider: SmsProviderName;
  phone: string;
  text: string;
  lead_id: number;
  contact_id?: number | null;
  contact_name?: string;
  status?: string;
  created_at: number;
};

export type SmsRow = {
  id: number;
  message_id: string;
  provider: SmsProviderName;
  phone: string;
  text: string;
  lead_id: number;
  contact_id: number | null;
  contact_name: string;
  status: string;
  created_at: number;
};

export class SmsTable {
  constructor(private readonly database: Database) {}

  add(entry: SmsEntry): void {
    this.database
      .query<unknown, [string, string, string, string, number, number | null, string, string, number]>(
        `INSERT OR REPLACE INTO sms
          (message_id, provider, phone, text, lead_id, contact_id, contact_name, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.message_id,
        entry.provider,
        entry.phone,
        entry.text,
        entry.lead_id,
        entry.contact_id ?? null,
        entry.contact_name ?? "",
        entry.status ?? "pending",
        entry.created_at,
      );
  }

  getByMessageId(provider: SmsProviderName, messageId: string): SmsRow | null {
    return (
      this.database
        .query<SmsRow, [string, string]>("SELECT * FROM sms WHERE provider = ? AND message_id = ?")
        .get(provider, messageId) ?? null
    );
  }

  markFinalStatus(provider: SmsProviderName, messageId: string, status: string): boolean {
    const result = this.database
      .query<unknown, [string, string, string]>(
        "UPDATE sms SET status = ? WHERE provider = ? AND message_id = ? AND status = 'pending'",
      )
      .run(status, provider, messageId);
    return result.changes > 0;
  }

  findLastByPhone(phone: string): SmsRow | null {
    return (
      this.database.query<SmsRow, [string]>("SELECT * FROM sms WHERE phone = ? ORDER BY id DESC LIMIT 1").get(phone) ??
      null
    );
  }

  prune(limit = 1000): number {
    const result = this.database
      .query<unknown, [number]>("DELETE FROM sms WHERE id NOT IN (SELECT id FROM sms ORDER BY id DESC LIMIT ?)")
      .run(limit);
    return result.changes;
  }
}
