import { useMemo } from "preact/hooks";

import { DownloadIcon } from "../../../shared/components/Icons";
import { downloadCsv } from "../../../shared/lib/download";
import { money } from "../../../shared/lib/format";
import { mgrShort, stageDotClass } from "./helpers";
import { type KpiReportRow, type Settings, stageName, summaryCsv, type SummaryRow } from "./kpi";

export type KpiSummaryMatrixProps = {
  groups: SummaryRow[];
  counted: KpiReportRow[];
  shadowed: number;
  settings: Settings;
  from: string;
  to: string;
  detailManager: string;
  detailStage: string;
  onSelectFilter: (manager: string, stage: string) => void;
};

function MatrixStageButton({
  count,
  amountKop,
  unrated,
  selected,
  title,
  onClick,
}: {
  count: number;
  amountKop: number;
  unrated: number;
  selected: boolean;
  title: string;
  onClick: () => void;
}) {
  return (
    <button type="button" class="matrix-btn" aria-pressed={selected} title={title} onClick={onClick}>
      <span class="matrix-cell-stack">
        <span class={unrated ? "matrix-amt-main num-warn" : "matrix-amt-main"}>
          {unrated ? "без ставки" : `${money(amountKop / 100)} ₽`}
        </span>
        <span class="matrix-cnt-sub">{`${count} шт.`}</span>
      </span>
    </button>
  );
}

export function KpiSummaryMatrix({
  groups,
  counted,
  shadowed,
  settings,
  from,
  to,
  detailManager,
  detailStage,
  onSelectFilter,
}: KpiSummaryMatrixProps) {
  const totalKop = useMemo(() => groups.reduce((s, g) => s + g.amount, 0), [groups]);
  const missing = useMemo(() => groups.reduce((s, g) => s + g.unrated, 0), [groups]);
  const ratedCount = counted.length - missing;

  const stages = useMemo(() => {
    const configured = settings.stages.map((s) => s.id);
    const extra = [...new Set(groups.map((g) => g.stage))]
      .filter((s) => !configured.includes(s))
      .sort((a, b) => a.localeCompare(b, "ru"));
    return [...configured, ...extra];
  }, [groups, settings.stages]);

  const managers = useMemo(() => {
    const byMgr = new Map<
      string,
      { manager: string; count: number; amount: number; unrated: number; byStage: Map<string, SummaryRow> }
    >();
    for (const g of groups) {
      let entry = byMgr.get(g.manager);
      if (!entry) {
        entry = { manager: g.manager, count: 0, amount: 0, unrated: 0, byStage: new Map() };
        byMgr.set(g.manager, entry);
      }
      entry.count += g.count;
      entry.amount += g.amount;
      entry.unrated += g.unrated;
      entry.byStage.set(g.stage, g);
    }
    return [...byMgr.values()].sort(
      (a, b) =>
        b.amount - a.amount ||
        mgrShort(a.manager, settings).name.localeCompare(mgrShort(b.manager, settings).name, "ru"),
    );
  }, [groups, settings]);

  const hasMatrixFilter = Boolean(detailManager || detailStage);

  return (
    <div class="kpi-overview">
      <aside class="kpi-total-card">
        <div class="kpi-total-top">
          <div class="row-between">
            <span class="metric-label">Итого начислено</span>
            <button
              type="button"
              class="btn-sm"
              title="Скачать сводку по менеджерам в CSV"
              onClick={() => downloadCsv(summaryCsv(counted, settings), `kpi-summary-${from}-${to}.csv`)}
            >
              <DownloadIcon />
              <span>Сводка CSV</span>
            </button>
          </div>
          <div class="kpi-total-val">{`${money(totalKop / 100)} ₽`}</div>
        </div>
        <dl class="kv-list">
          <div class="kv-row">
            <dt>Записей</dt>
            <dd class="mono">{counted.length}</dd>
          </div>
          <div class="kv-row">
            <dt>Средний KPI</dt>
            <dd class="kv-val-stack">
              <span class="mono">{ratedCount > 0 ? `${money(totalKop / 100 / ratedCount)} ₽` : "—"}</span>
              {missing > 0 && ratedCount > 0 ? (
                <span class="muted small">{`по ${ratedCount} из ${counted.length}`}</span>
              ) : null}
            </dd>
          </div>
          {shadowed > 0 ? (
            <div class="kv-row">
              <dt>Скрыто дублей</dt>
              <dd class="mono">{shadowed}</dd>
            </div>
          ) : null}
          {missing > 0 ? (
            <div class="kv-row">
              <dt>Без ставки</dt>
              <dd class="mono num-warn">{missing}</dd>
            </div>
          ) : null}
        </dl>
      </aside>

      <div class="matrix-card">
        <div class="matrix-head">
          <h2>Сводка по менеджерам</h2>
          <span class="muted small">Нажмите на менеджера или ячейку для фильтрации детализации</span>
        </div>
        <div class="matrix-scroll">
          <table class="compact matrix-table">
            <caption class="sr-only">Сводка KPI по менеджерам и этапам</caption>
            <thead>
              <tr>
                <th>Менеджер</th>
                {stages.map((stage) => (
                  <th key={stage} class="number matrix-stage-col">
                    <span class="matrix-stage-head">
                      <span class={stageDotClass(stage)} aria-hidden="true" />
                      {stageName(stage, settings)}
                    </span>
                  </th>
                ))}
                <th class="number">Записей</th>
                <th class="number">Сумма, ₽</th>
              </tr>
            </thead>
            <tbody>
              {groups.length === 0 ? (
                <tr>
                  <td colSpan={stages.length + 3} class="empty">
                    За выбранный период записей нет.
                  </td>
                </tr>
              ) : (
                <>
                  {managers.map((m) => {
                    const mgrSelected = detailManager === m.manager && !detailStage;
                    const info = mgrShort(m.manager, settings);
                    return (
                      <tr key={m.manager}>
                        <td class="matrix-cell-td">
                          <button
                            type="button"
                            class="matrix-btn matrix-mgr-btn"
                            aria-pressed={mgrSelected}
                            title={
                              info.showId
                                ? `${info.name} (${info.id}) — фильтровать детализацию`
                                : "Фильтровать детализацию"
                            }
                            onClick={() => onSelectFilter(mgrSelected ? "" : m.manager, "")}
                          >
                            {info.name}
                          </button>
                        </td>
                        {stages.map((stage) => {
                          const g = m.byStage.get(stage);
                          if (!g) {
                            return (
                              <td key={stage} class="number matrix-stage-col">
                                <span class="matrix-dash">—</span>
                              </td>
                            );
                          }
                          const cellSelected = detailManager === m.manager && detailStage === stage;
                          return (
                            <td key={stage} class="number matrix-stage-col matrix-cell-td">
                              <MatrixStageButton
                                count={g.count}
                                amountKop={g.amount}
                                unrated={g.unrated}
                                selected={cellSelected}
                                title={`${info.name} · ${stageName(stage, settings)}`}
                                onClick={() => onSelectFilter(cellSelected ? "" : m.manager, cellSelected ? "" : stage)}
                              />
                            </td>
                          );
                        })}
                        <td class="number">{m.count}</td>
                        <td class="number matrix-sum">
                          {m.unrated === m.count && m.amount === 0 ? (
                            <span class="badge badge-warn">Без ставки</span>
                          ) : (
                            money(m.amount / 100)
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  <tr class="matrix-spacer" aria-hidden="true">
                    <td colSpan={stages.length + 3} />
                  </tr>
                </>
              )}
            </tbody>
            {managers.length > 1 ? (
              <tfoot>
                <tr class="subtotal">
                  {hasMatrixFilter ? (
                    <td class="matrix-cell-td">
                      <button
                        type="button"
                        class="matrix-btn matrix-mgr-btn"
                        title="Сбросить фильтр по менеджеру и этапу"
                        onClick={() => onSelectFilter("", "")}
                      >
                        Итого
                      </button>
                    </td>
                  ) : (
                    <td>Итого</td>
                  )}
                  {stages.map((stage) => {
                    const stageRows = groups.filter((g) => g.stage === stage);
                    const cnt = stageRows.reduce((s, g) => s + g.count, 0);
                    const amt = stageRows.reduce((s, g) => s + g.amount, 0);
                    const unrated = stageRows.reduce((s, g) => s + g.unrated, 0);
                    if (!cnt) {
                      return (
                        <td key={stage} class="number matrix-stage-col">
                          <span class="matrix-dash">—</span>
                        </td>
                      );
                    }
                    const stageSelected = !detailManager && detailStage === stage;
                    return (
                      <td key={stage} class="number matrix-stage-col matrix-cell-td">
                        <MatrixStageButton
                          count={cnt}
                          amountKop={amt}
                          unrated={unrated === cnt ? unrated : 0}
                          selected={stageSelected}
                          title={`Все менеджеры · ${stageName(stage, settings)}`}
                          onClick={() => onSelectFilter("", stageSelected ? "" : stage)}
                        />
                      </td>
                    );
                  })}
                  <td class="number">{counted.length}</td>
                  <td class="number matrix-sum">{money(totalKop / 100)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </div>
    </div>
  );
}
