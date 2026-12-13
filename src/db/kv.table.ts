import type { Database } from "bun:sqlite";

export class KvTable {
  constructor(private readonly database: Database) {}

  get(key: string): string | null {
    const row = this.database
      .query<{ value: string }, [string]>("SELECT value FROM kv WHERE key = ?")
      .get(key);
    return row?.value ?? null;
  }

  set(key: string, value: string): void {
    this.database
      .query<unknown, [string, string]>(
        `INSERT INTO kv (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  delete(key: string): void {
    this.database.query<unknown, [string]>("DELETE FROM kv WHERE key = ?").run(key);
  }

  getJson<T>(key: string): T | null {
    const raw = this.get(key);
    if (raw === null) return null;
    return JSON.parse(raw) as T;
  }

  setJson(key: string, value: unknown): void {
    this.set(key, JSON.stringify(value));
  }
}
