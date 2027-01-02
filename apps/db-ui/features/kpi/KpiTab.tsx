import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo } from "preact/hooks";

import { BusyButton } from "../../../shared/components/BusyButton";
import { CalendarRange } from "../../../shared/components/CalendarRange";
import { RefreshIcon, UserIcon } from "../../../shared/components/Icons";
import { monthBound, mskToday, shiftDay } from "../../../shared/lib/format";
import type { ApiClient } from "../../api";
import type { KpiFilters } from "../../state/url";
import type { KnownManager, KnownStage } from "./helpers";
import { applyDedupe, dedupeMode, filterRows, type KpiReportRow, type Settings, summarize } from "./kpi";
import { KpiDetailTable } from "./KpiDetailTable";
import { KpiSummaryMatrix } from "./KpiSummaryMatrix";

export type KpiTabProps = {
  active: boolean;
  rows: KpiReportRow[];
  loaded: boolean;
  loading: boolean;
  error: string;
  syncStatus: string;
  settings: Settings;
  managers: KnownManager[];
  stages: KnownStage[];
  filters: KpiFilters;
  guestMode: boolean;
  api: ApiClient;
  detailManager: string;
  detailStage: string;
  page: number;
  searchInputRef: RefObject<HTMLInputElement>;
  onFiltersChange: (next: KpiFilters) => void;
  onDetailManagerChange: (value: string) => void;
  onDetailStageChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onReload: (resetPage?: boolean) => Promise<void>;
  onOpenSettings: (opener: HTMLElement) => void;
};

export function KpiTab({
  active,
  rows,
  loaded,
  loading,
  error,
  syncStatus,
  settings,
  managers,
  stages,
  filters,
  guestMode,
  api,
  detailManager,
  detailStage,
  page,
  searchInputRef,
  onFiltersChange,
  onDetailManagerChange,
  onDetailStageChange,
  onPageChange,
  onReload,
  onOpenSettings,
}: KpiTabProps) {
  const presets = useCallback(() => {
    const cur = mskToday();
    const yest = shiftDay(cur, -1);
    return [
      { label: "Сегодня", from: cur, to: cur },
      { label: "Вчера", from: yest, to: yest },
      { label: "7 дней", from: shiftDay(cur, -6), to: cur },
      { label: "Этот месяц", from: monthBound(cur, 0, false), to: cur },
      { label: "Прошлый месяц", from: monthBound(cur, -1, false), to: monthBound(cur, -1, true) },
    ];
  }, []);

  useEffect(() => {
    if (detailStage && !stages.some((s) => s.id === detailStage)) {
      onDetailStageChange("");
    }
  }, [detailStage, stages, onDetailStageChange]);

  const computed = useMemo(() => {
    if (!loaded) return null;
    try {
      const raw = filterRows(rows, filters.from, filters.to, guestMode ? "" : filters.manager, settings);
      const dedupe = applyDedupe(raw, dedupeMode(settings));
      const groups = summarize(dedupe.counted, settings);
      const missing = groups.reduce((s, g) => s + g.unrated, 0);
      const undated = rows.filter((r) => r.kpiReachedAt === null).length;
      return { dedupe, groups, missing, undated, filterError: "" };
    } catch (err) {
      return {
        dedupe: null,
        groups: [],
        missing: 0,
        undated: 0,
        filterError: err instanceof Error ? err.message : "Укажите корректные даты.",
      };
    }
  }, [loaded, rows, filters.from, filters.to, filters.manager, guestMode, settings]);

  const combinedError = error || computed?.filterError || "";
  const activeManagerValue = managers.some((m) => m.id === filters.manager) ? filters.manager : "";

  return (
    <section class="page" aria-label="KPI менеджеров" hidden={!active}>
      <form
        class="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <div class="toolbar-main">
          <CalendarRange
            from={filters.from}
            to={filters.to}
            presets={presets}
            onChange={(from, to) => {
              onFiltersChange({ ...filters, from, to });
            }}
          />
          {!guestMode ? (
            <div class="select-wrap">
              <UserIcon className="select-prefix" />
              <select
                aria-label="Менеджер"
                value={activeManagerValue}
                onChange={(e) => {
                  onFiltersChange({ ...filters, manager: e.currentTarget.value });
                }}
              >
                <option value="">Все менеджеры</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name === m.id ? m.id : `${m.name} (${m.id})`}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
        <div class="toolbar-actions">
          <span class="muted small mono" role="status" aria-live="polite">
            {syncStatus}
          </span>
          <BusyButton
            type="button"
            class="btn-sm"
            aria-label="Обновить данные KPI"
            title="Обновить данные (R)"
            busy={loading}
            busyLabel="Обновление…"
            onClick={() => void onReload(true)}
          >
            <RefreshIcon />
            <span class="hide-sm">Обновить</span>
          </BusyButton>
        </div>
      </form>

      {combinedError ? (
        <p class="alert alert-danger" role="alert">
          {combinedError}
        </p>
      ) : null}

      {!loaded && loading ? (
        <div class="skeleton-layout" aria-hidden="true">
          <div class="kpi-overview">
            <div class="skeleton-card skel-h-tall" />
            <div class="skeleton-card skel-h-tall" />
          </div>
          <div class="skeleton-card skel-h-table" />
        </div>
      ) : null}

      {computed?.dedupe ? (
        <section class="page-body">
          <KpiSummaryMatrix
            groups={computed.groups}
            counted={computed.dedupe.counted}
            shadowed={computed.dedupe.shadowed}
            settings={settings}
            from={filters.from}
            to={filters.to}
            detailManager={detailManager}
            detailStage={detailStage}
            onSelectFilter={(mgr, stg) => {
              onDetailManagerChange(mgr);
              onDetailStageChange(stg);
              onPageChange(0);
            }}
          />

          {computed.missing > 0 || computed.undated > 0 ? (
            <div class="stack-sm">
              {computed.missing > 0 ? (
                <div class="alert alert-warn row-between">
                  {`Без ставки: ${computed.missing} — не включены в сумму и средний KPI.`}
                  {!guestMode ? (
                    <button type="button" class="btn-sm" onClick={(e) => onOpenSettings(e.currentTarget)}>
                      Задать ставки
                    </button>
                  ) : null}
                </div>
              ) : null}
              {computed.undated > 0 ? (
                <div class="alert alert-info">
                  {`В базе без даты KPI: ${computed.undated} (не входят в отчёт по периоду).`}
                </div>
              ) : null}
            </div>
          ) : null}

          <KpiDetailTable
            allRows={rows}
            periodRows={computed.dedupe.rows}
            counted={computed.dedupe.counted}
            duplicates={computed.dedupe.duplicates}
            settings={settings}
            managers={managers}
            stages={stages}
            from={filters.from}
            to={filters.to}
            guestMode={guestMode}
            api={api}
            detailManager={detailManager}
            detailStage={detailStage}
            page={page}
            searchInputRef={searchInputRef}
            onPageChange={onPageChange}
            onDetailManagerChange={onDetailManagerChange}
            onDetailStageChange={onDetailStageChange}
            onReloadSilent={() => onReload(false)}
          />
        </section>
      ) : null}
    </section>
  );
}
