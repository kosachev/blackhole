import type { KpiReportRow, Settings } from "./kpi";

export type KnownManager = { id: string; alias: string; name: string };
export type KnownStage = { id: string; name: string; rate: number | null };

export function mgrShort(value: string, settings: Settings): { name: string; id: string; showId: boolean } {
  const m = settings.managers.find((x) => x.id === value || x.alias === value);
  return m
    ? { name: m.name, id: m.id, showId: m.name !== m.id }
    : { name: value || "Не указан", id: value, showId: false };
}

export function knownManagers(rows: readonly KpiReportRow[], settings: Settings): KnownManager[] {
  const list = settings.managers.map((m) => ({ ...m }));
  for (const v of new Set(rows.flatMap((r) => [r.responsibleUser, r.statusUser]).filter(Boolean))) {
    if (!list.some((m) => m.id === v || m.alias === v)) {
      list.push({ id: v, alias: "", name: v });
    }
  }
  return list;
}

export function knownStages(rows: readonly KpiReportRow[], settings: Settings): KnownStage[] {
  const list: KnownStage[] = settings.stages.map((s) => ({ ...s }));
  for (const v of new Set(rows.map((r) => r.kpiType).filter(Boolean))) {
    if (!list.some((s) => s.id === v)) {
      list.push({ id: v, name: v, rate: null });
    }
  }
  return list;
}

export function stageBadgeClass(stage: string): string {
  if (stage === "visit") return "badge-info";
  if (stage === "payment") return "badge-accent";
  if (stage === "delivery") return "badge-purple";
  return "badge-neutral";
}

export function stageDotClass(id: string): string {
  return id === "visit" || id === "payment" || id === "delivery" ? `stage-dot ${id}` : "stage-dot";
}
