import { useMemo } from "preact/hooks";

import type { CdekHangsCheckResponse, HangsWatchLead } from "./hangs";
import { HangsLeadRow } from "./HangsLeadRow";

export type HangsSkippedPaneProps = {
  active: boolean;
  checkResult: CdekHangsCheckResponse | null;
  watchlist: HangsWatchLead[];
  thresholdDays: number;
  onToggleWatch: (lead: HangsWatchLead) => void;
};

export function HangsSkippedPane({
  active,
  checkResult,
  watchlist,
  thresholdDays,
  onToggleWatch,
}: HangsSkippedPaneProps) {
  const skipped = checkResult?.skippedLeads ?? [];
  const watchedIds = useMemo(() => new Set(watchlist.map((w) => w.leadId)), [watchlist]);
  const domain = checkResult?.amoDomain || "gerda.amocrm.ru";
  const now = checkResult?.checkedAt ?? Date.now();

  return (
    <div class="page-body" role="tabpanel" hidden={!active}>
      <section class="section">
        <div class="section-head">
          <h2>Сделки без даты в статусе СДЭК</h2>
          <span class="muted small mono">{skipped.length ? `Пропущено: ${skipped.length}` : ""}</span>
        </div>
        <div class="table-wrap">
          <table class="compact hangs-table hangs-table-simple">
            <caption class="sr-only">Сделки без распознанной даты в статусе СДЭК</caption>
            <colgroup>
              <col class="hangs-col-watch" />
              <col class="hangs-col-lead" />
              <col class="hangs-col-amo" />
              <col class="hangs-col-track" />
              <col class="hangs-col-cdek" />
              <col class="hangs-col-date" />
              <col class="hangs-col-duration" />
            </colgroup>
            <thead>
              <tr>
                <th class="watch-head">
                  <span class="sr-only">На контроль</span>
                </th>
                <th>Сделка</th>
                <th>Статус amoCRM</th>
                <th>Трек СДЭК</th>
                <th>Статус СДЭК</th>
                <th>Дата (МСК)</th>
                <th class="number">Висит</th>
              </tr>
            </thead>
            <tbody>
              {skipped.map((lead) => (
                <HangsLeadRow
                  key={lead.leadId}
                  lead={{ ...lead, statusDate: null }}
                  now={now}
                  domain={domain}
                  thresholdDays={thresholdDays}
                  watched={watchedIds.has(lead.leadId)}
                  onToggleWatch={onToggleWatch}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
