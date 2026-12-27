import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export class Config {
  constructor(private readonly values?: Record<string, unknown>) {}

  get<T = string>(key: string, defaultValue?: T): T {
    const raw = this.values ? this.values[key] : process.env[key];
    return (raw === undefined ? defaultValue : raw) as T;
  }

  getOrThrow<T = string>(key: string): T {
    const value = this.get<T | undefined>(key, undefined);
    if (value === undefined) {
      throw new TypeError(`Configuration key "${key}" does not exist`);
    }
    return value;
  }

  set(key: string, value: unknown): void {
    if (this.values) {
      if (value === undefined) {
        delete this.values[key];
      } else {
        this.values[key] = value;
      }
      return;
    }
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = String(value);
    }
  }
}

export function loadEnvFiles(files: readonly string[]): void {
  for (const file of files) {
    if (!existsSync(file)) continue;
    const parsed = parseEnv(readFileSync(file, "utf8"));
    for (const [key, value] of Object.entries(parsed)) {
      if (value === undefined || process.env[key] !== undefined) continue;
      process.env[key] = value;
    }
  }
}
