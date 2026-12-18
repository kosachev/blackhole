import type { KvTable } from "../db/kv.table";

export const CDEK_DELTA_KEY = "cdek_delta_average";

export function getCdekDeltaFromKv(kv: KvTable): number | undefined {
  const raw = kv.get(CDEK_DELTA_KEY);
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

export function setCdekDeltaToKv(kv: KvTable, delta: number): void {
  kv.set(CDEK_DELTA_KEY, String(delta));
}
