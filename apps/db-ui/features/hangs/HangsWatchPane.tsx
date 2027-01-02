import type { RefObject } from "preact";
import { useMemo, useState } from "preact/hooks";

import { DownloadIcon } from "../../../shared/components/Icons";
import { downloadCsv } from "../../../shared/lib/download";
import { mskToday } from "../../../shared/lib/format";
import { dateTime } from "../kpi/kpi";
import {
  amoStatusLabel,
  type CdekHangsCheckResponse,
  hangsCsv,
  type HangsWatchLead,
  type HangsWatchMeta,
} from "./hangs";
import { HangsLeadRow } from "./HangsLeadRow";

export type HangsWatchPaneProps = {
  active: boolean;
  watchlist: HangsWatchLead[];
  watchMeta: Record<number, HangsWatchMeta>;
  checkResult: CdekHangsCheckResponse | null;
  thresholdDays: number;
  searchInputRef: RefObject<HTMLInputElement>;
  onToggleWatchWithUndo: (lead: HangsWatchLead) => void;
};

export function HangsWatchPane({
  active,
  watchlist,
  watchMeta,
  checkResult,
  thresholdDays,
  searchInputRef,
  onToggleWatchWithUndo,
}: HangsWatchPaneProps) {
  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return watchlist;
    return watchlist.filter((lead) =>
      [lead.leadId, lead.name, lead.trackcode, lead.cdekStatus, amoStatusLabel(lead.statusId)]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [watchlist, search]);

  const note = watchlist.length
    ? search.trim()
      ? `Показано: ${filtered.length} из ${watchlist.length}`
      : `Сделок: ${watchlist.length}`
    : "";

  const domain = checkResult?.amoDomain || "gerda.amocrm.ru";
  const now = checkResult?.checkedAt ?? Date.now();

  return (
    <div class="page-body" role="tabpanel" hidden={!active}>
      <section class="section">
        <div class="section-head">
          <div>
            <h2>Сделки на контроле</h2>
            <span class="muted small">
              {checkResult
                ? `Последняя сверка с amoCRM: ${dateTime(Math.floor(checkResult.checkedAt / 1000))} МСК`
                : "Локальный список в этом браузере; обновляется при каждой проверке"}
            </span>
          </div>
          <span class="muted small mono">{note}</span>
        </div>

        <div class="table-tools">
          <input
            ref={searchInputRef}
            type="search"
            placeholder="Поиск по списку «На контроль»…"
            aria-label="Поиск по списку на контроле"
            value={search}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
          <button
            type="button"
            class="btn-sm tools-right"
            disabled={filtered.length === 0}
            onClick={() => downloadCsv(hangsCsv(filtered, now), `cdek-watchlist-${mskToday()}.csv`)}
          >
            <DownloadIcon />
            <span>Экспорт CSV</span>
          </button>
        </div>

        <div class="table-wrap">
          <table class="compact hangs-table hangs-table-simple">
            <caption class="sr-only">Сделки на контроле</caption>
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
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} class="empty">
                    {watchlist.length
                      ? "По поисковому запросу в списке «На контроль» ничего не найдено."
                      : "Список «На контроль» пуст. Отметьте сделку звёздочкой на вкладке «Проверка»."}
                  </td>
                </tr>
              ) : (
                filtered.map((lead) => (
                  <HangsLeadRow
                    key={lead.leadId}
                    lead={lead}
                    now={now}
                    domain={domain}
                    thresholdDays={thresholdDays}
                    watched
                    watchMeta={watchMeta[lead.leadId]}
                    onToggleWatch={onToggleWatchWithUndo}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
