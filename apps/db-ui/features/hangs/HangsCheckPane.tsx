import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import { BusyButton } from "../../../shared/components/BusyButton";
import { CheckIcon, DownloadIcon } from "../../../shared/components/Icons";
import { IndeterminateCheckbox } from "../../../shared/components/IndeterminateCheckbox";
import { SortHeader } from "../../../shared/components/SortHeader";
import { useToast } from "../../../shared/components/ToastProvider";
import { downloadCsv } from "../../../shared/lib/download";
import { mskToday } from "../../../shared/lib/format";
import {
  AMO_STATUS_PRESETS,
  amoStatusLabel,
  amoStatusShortLabel,
  type CdekHangsCheckResponse,
  cdekStatusLabel,
  type CdekStuckLead,
  filterHangsLeads,
  hangsCsv,
  type HangsUiSettings,
  type HangsWatchLead,
  parseAmoStatusIds,
  parseCdekCodeList,
} from "./hangs";
import { HangsLeadRow } from "./HangsLeadRow";

type HangsSortKey = "leadId" | "statusId" | "trackcode" | "cdekStatus" | "statusDate" | "duration";

export type HangsCheckPaneProps = {
  active: boolean;
  uiSettings: HangsUiSettings;
  checkResult: CdekHangsCheckResponse | null;
  lastQueriedAmoStatuses: Set<number>;
  loading: boolean;
  error: string;
  statusText: string;
  watchlist: HangsWatchLead[];
  searchInputRef: RefObject<HTMLInputElement>;
  onErrorChange: (msg: string) => void;
  onUpdateUiSettings: (next: HangsUiSettings) => void;
  onRunCheck: (override?: HangsUiSettings) => Promise<void>;
  onToggleWatch: (lead: HangsWatchLead) => void;
  onBulkWatch: (leads: CdekStuckLead[]) => void;
  onBulkUnwatch: (leadIds: Set<number>) => void;
};

export function HangsCheckPane({
  active,
  uiSettings,
  checkResult,
  lastQueriedAmoStatuses,
  loading,
  error,
  statusText,
  watchlist,
  searchInputRef,
  onErrorChange,
  onUpdateUiSettings,
  onRunCheck,
  onToggleWatch,
  onBulkWatch,
  onBulkUnwatch,
}: HangsCheckPaneProps) {
  const toast = useToast();

  const [thresholdText, setThresholdText] = useState(String(uiSettings.thresholdDays));
  const [amoText, setAmoText] = useState(uiSettings.amoStatuses.join(", "));
  const [cdekText, setCdekText] = useState(uiSettings.cdekStatuses.join(", "));
  const [advOpen, setAdvOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<HangsSortKey>("duration");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const thresholdRef = useRef<HTMLInputElement>(null);
  const amoRef = useRef<HTMLInputElement>(null);
  const cdekRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setThresholdText(String(uiSettings.thresholdDays));
    setAmoText(uiSettings.amoStatuses.join(", "));
    setCdekText(uiSettings.cdekStatuses.join(", "));
  }, [uiSettings]);

  const watchedIds = useMemo(() => new Set(watchlist.map((w) => w.leadId)), [watchlist]);

  const hasStaleAmo = useMemo(() => {
    if (!checkResult) return false;
    return uiSettings.amoStatuses.some((id) => !lastQueriedAmoStatuses.has(id));
  }, [checkResult, uiSettings.amoStatuses, lastQueriedAmoStatuses]);

  const idleSummary = useMemo(() => {
    const names = uiSettings.amoStatuses.map(amoStatusShortLabel).join(", ");
    const cdekPart = uiSettings.cdekStatuses.length ? ` · Коды СДЭК: ${uiSettings.cdekStatuses.join(", ")}` : "";
    return `Порог ≥ ${uiSettings.thresholdDays} дн. · Статусы amoCRM: ${names}${cdekPart}`;
  }, [uiSettings]);

  const matched = useMemo(() => {
    if (!checkResult) return [];
    return filterHangsLeads(checkResult.leads, uiSettings, checkResult.checkedAt);
  }, [checkResult, uiSettings]);

  const cdekTiles = useMemo(() => {
    if (!checkResult) return [];
    const baseMatched = filterHangsLeads(
      checkResult.leads,
      { thresholdDays: uiSettings.thresholdDays, amoStatuses: uiSettings.amoStatuses, cdekStatuses: [] },
      checkResult.checkedAt,
    );
    const counts = new Map<string, number>();
    for (const lead of baseMatched) {
      const code = lead.cdekStatusCode || "—";
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    for (const code of uiSettings.cdekStatuses) {
      if (!counts.has(code)) counts.set(code, 0);
    }
    return [...counts.entries()]
      .filter(([code]) => code !== "—")
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru", { numeric: true }));
  }, [checkResult, uiSettings]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = matched.filter((lead) => {
      if (!q) return true;
      return [lead.leadId, lead.name, lead.trackcode, lead.cdekStatus, amoStatusLabel(lead.statusId)]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    const now = checkResult?.checkedAt ?? Date.now();
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "leadId":
          return (a.leadId - b.leadId) * sortDir;
        case "statusId":
          return (a.statusId - b.statusId) * sortDir;
        case "trackcode":
          return a.trackcode.localeCompare(b.trackcode, "ru") * sortDir;
        case "cdekStatus":
          return a.cdekStatus.localeCompare(b.cdekStatus, "ru") * sortDir;
        case "statusDate":
          return (a.statusDate - b.statusDate) * sortDir;
        case "duration":
          return (now - a.statusDate - (now - b.statusDate)) * sortDir;
      }
    });
  }, [matched, search, sortKey, sortDir, checkResult]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const present = new Set(visible.map((l) => l.leadId));
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (present.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [visible]);

  function parseInputs(): HangsUiSettings | null {
    const threshold = Number(thresholdText.trim());
    if (!Number.isFinite(threshold) || threshold < 0) {
      onErrorChange("Укажите корректный порог дней (0 или больше).");
      thresholdRef.current?.focus();
      return null;
    }
    const amoStatuses = parseAmoStatusIds(amoText);
    if (!amoStatuses || amoStatuses.length === 0) {
      onErrorChange("Укажите хотя бы один числовой ID статуса amoCRM.");
      setAdvOpen(true);
      queueMicrotask(() => amoRef.current?.focus());
      return null;
    }
    const cdekStatuses = parseCdekCodeList(cdekText);
    if (!cdekStatuses) {
      onErrorChange("Коды статусов СДЭК должны быть числами (например: 3, 4/20, 12).");
      setAdvOpen(true);
      queueMicrotask(() => cdekRef.current?.focus());
      return null;
    }
    onErrorChange("");
    const next: HangsUiSettings = { thresholdDays: threshold, amoStatuses, cdekStatuses };
    onUpdateUiSettings(next);
    return next;
  }

  function handleAmoChipToggle(id: number) {
    const removing = uiSettings.amoStatuses.includes(id);
    const nextAmo = removing ? uiSettings.amoStatuses.filter((item) => item !== id) : [...uiSettings.amoStatuses, id];
    if (nextAmo.length === 0) {
      toast("Выберите хотя бы один статус amoCRM", "err");
      return;
    }
    const nextSettings: HangsUiSettings = { ...uiSettings, amoStatuses: nextAmo };
    onUpdateUiSettings(nextSettings);
    if (checkResult && !removing && !lastQueriedAmoStatuses.has(id)) {
      void onRunCheck(nextSettings);
    }
  }

  function handleSort(key: HangsSortKey) {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir(key === "duration" ? -1 : 1);
    } else {
      setSortDir((prev) => (prev === -1 ? 1 : -1));
    }
  }

  const allVisibleSelected = visible.length > 0 && visible.every((l) => selectedIds.has(l.leadId));
  const someVisibleSelected = !allVisibleSelected && visible.some((l) => selectedIds.has(l.leadId));
  const returnedCount = matched.filter((l) => l.statusId === 30999157).length;
  const directCount = matched.length - returnedCount;
  const selectedCdekSet = useMemo(() => new Set(uiSettings.cdekStatuses), [uiSettings.cdekStatuses]);
  const domain = checkResult?.amoDomain || "gerda.amocrm.ru";

  return (
    <div class="page-body" role="tabpanel" hidden={!active}>
      <form
        class="hangs-controls"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = parseInputs();
          if (parsed) void onRunCheck(parsed);
        }}
      >
        <div class="hangs-toolbar">
          <div class="filter-group">
            <span class="filter-group-label">Запрос amoCRM</span>
            <div class="filter-group-row">
              <div class="chips" role="group" aria-label="Статусы amoCRM для запроса">
                {AMO_STATUS_PRESETS.map((item) => {
                  const isSelected = uiSettings.amoStatuses.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      class={isSelected ? "amo-chip active" : "amo-chip"}
                      aria-pressed={isSelected}
                      title={`${item.label} (ID: ${item.id})`}
                      onClick={() => handleAmoChipToggle(item.id)}
                    >
                      {isSelected ? (
                        <span class="amo-chip-check">
                          <CheckIcon />
                        </span>
                      ) : null}
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                class="btn-ghost btn-sm"
                aria-expanded={advOpen}
                onClick={() => setAdvOpen((prev) => !prev)}
              >
                Коды
              </button>
              <BusyButton type="submit" class="btn-primary btn-sm" busy={loading} busyLabel="Проверка…">
                Проверить
              </BusyButton>
            </div>
          </div>

          <span class="toolbar-divider" aria-hidden="true" />

          <div class="filter-group">
            <span class="filter-group-label">Локальный порог</span>
            <div class="filter-group-row">
              <label class="num-pill" title="Порог зависания (дней)">
                <span>&ge;</span>
                <input
                  ref={thresholdRef}
                  type="number"
                  min="0"
                  step="1"
                  aria-label="Порог дней"
                  required
                  value={thresholdText}
                  onInput={(e) => setThresholdText(e.currentTarget.value)}
                  onChange={() => {
                    parseInputs();
                  }}
                />
                <span>дн.</span>
              </label>
              <div class="seg" role="group" aria-label="Пресеты порога дней">
                {[0, 3, 7, 14].map((days) => {
                  const isActive = uiSettings.thresholdDays === days;
                  return (
                    <button
                      key={days}
                      type="button"
                      class={isActive ? "preset-btn active" : "preset-btn"}
                      aria-pressed={isActive}
                      onClick={() => onUpdateUiSettings({ ...uiSettings, thresholdDays: days })}
                    >
                      {days === 0 ? "Все" : `${days}д`}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div class="hangs-meta-bar">
          <span class="muted small mono" role="status" aria-live="polite">
            {statusText}
          </span>
          {hasStaleAmo ? <span class="badge badge-warn">Набор статусов изменён — нажмите «Проверить»</span> : null}
        </div>

        {advOpen ? (
          <div class="adv-row">
            <label class="field">
              <span>Статусы amoCRM (ID)</span>
              <input
                ref={amoRef}
                class="mono"
                type="text"
                placeholder="12601911, 30999157"
                required
                value={amoText}
                onInput={(e) => setAmoText(e.currentTarget.value)}
                onChange={() => {
                  parseInputs();
                }}
              />
            </label>
            <label class="field">
              <span>Коды СДЭК (пусто = все статусы)</span>
              <input
                ref={cdekRef}
                class="mono"
                type="text"
                placeholder="3, 10, 12"
                value={cdekText}
                onInput={(e) => setCdekText(e.currentTarget.value)}
                onChange={() => {
                  parseInputs();
                }}
              />
            </label>
          </div>
        ) : null}
      </form>

      {error ? (
        <div class="alert alert-danger row-between" role="alert">
          <span>{error}</span>
          <button
            type="button"
            class="btn-sm"
            onClick={() => {
              const parsed = parseInputs();
              if (parsed) void onRunCheck(parsed);
            }}
          >
            Повторить
          </button>
        </div>
      ) : null}

      {!checkResult && loading ? (
        <div class="skeleton-layout" aria-hidden="true">
          <div class="kpi-overview">
            <div class="skeleton-card skel-h-tall" />
            <div class="skeleton-card skel-h-tall" />
          </div>
          <div class="skeleton-card skel-h-table" />
        </div>
      ) : null}

      {!checkResult && !loading ? (
        <div class="empty-box">
          <p>{idleSummary}</p>
          <button
            type="button"
            class="btn-primary btn-sm"
            onClick={() => {
              const parsed = parseInputs();
              if (parsed) void onRunCheck(parsed);
            }}
          >
            Проверить сейчас
          </button>
        </div>
      ) : null}

      {checkResult ? (
        <div class="page-body">
          <div class="kpi-overview">
            <aside class="kpi-total-card">
              <div class="kpi-total-top">
                <span class="metric-label">Зависших сделок</span>
                <div class="kpi-total-val">{matched.length}</div>
              </div>
              <dl class="kv-list">
                <div class="kv-row">
                  <dt>Прямые</dt>
                  <dd class="mono">{directCount}</dd>
                </div>
                <div class="kv-row">
                  <dt>Возвраты</dt>
                  <dd class="mono">{returnedCount}</dd>
                </div>
                <div class="kv-row">
                  <dt>Всего в доставке</dt>
                  <dd class="mono">{checkResult.leads.length}</dd>
                </div>
              </dl>
            </aside>

            <div class="status-card">
              <div class="status-card-top">
                <h2>Статусы СДЭК</h2>
                {uiSettings.cdekStatuses.length > 0 ? (
                  <button
                    type="button"
                    class="btn-ghost btn-xs"
                    onClick={() => onUpdateUiSettings({ ...uiSettings, cdekStatuses: [] })}
                  >
                    Сбросить
                  </button>
                ) : null}
              </div>
              <div class="status-grid" role="group" aria-label="Фильтр по статусам СДЭК">
                {cdekTiles.length === 0 ? (
                  <span class="muted small">Нет статусов для текущего порога.</span>
                ) : (
                  cdekTiles.map(([code, cnt]) => {
                    const isActive = selectedCdekSet.has(code);
                    const label = cdekStatusLabel(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        class={isActive ? "status-tile active" : "status-tile"}
                        aria-pressed={isActive}
                        title={label}
                        onClick={() => {
                          const nextCodes = isActive
                            ? uiSettings.cdekStatuses.filter((item) => item !== code)
                            : [...uiSettings.cdekStatuses, code];
                          onUpdateUiSettings({ ...uiSettings, cdekStatuses: nextCodes });
                        }}
                      >
                        <span class="status-tile-name">{label}</span>
                        <span class="status-tile-cnt">{cnt}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <section class="section">
            <div class="section-head">
              <h2>Зависшие сделки</h2>
              <span class="muted small mono">{`Показано: ${visible.length} из ${matched.length}`}</span>
            </div>

            {selectedIds.size > 0 ? (
              <div class="bulk-bar">
                <span class="small mono">{`Выбрано сделок: ${selectedIds.size}`}</span>
                <button
                  type="button"
                  class="btn-primary btn-sm"
                  onClick={() => {
                    const toAdd = visible.filter((l) => selectedIds.has(l.leadId));
                    onBulkWatch(toAdd);
                    setSelectedIds(new Set());
                  }}
                >
                  На контроль
                </button>
                <button
                  type="button"
                  class="btn-sm"
                  onClick={() => {
                    onBulkUnwatch(selectedIds);
                    setSelectedIds(new Set());
                  }}
                >
                  Убрать с контроля
                </button>
                <button type="button" class="btn-ghost btn-sm" onClick={() => setSelectedIds(new Set())}>
                  Снять выделение
                </button>
              </div>
            ) : null}

            <div class="table-tools">
              <input
                ref={searchInputRef}
                type="search"
                placeholder="Поиск по ID, названию, треку, статусу… (/)"
                aria-label="Поиск по зависшим сделкам"
                value={search}
                onInput={(e) => setSearch(e.currentTarget.value)}
              />
              <button
                type="button"
                class="btn-sm tools-right"
                disabled={visible.length === 0}
                onClick={() => downloadCsv(hangsCsv(visible, checkResult.checkedAt), `cdek-hangs-${mskToday()}.csv`)}
              >
                <DownloadIcon />
                <span>Экспорт CSV</span>
              </button>
            </div>

            <div class="table-wrap">
              <table class="compact hangs-table">
                <caption class="sr-only">Зависшие сделки СДЭК</caption>
                <colgroup>
                  <col class="hangs-col-select" />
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
                    <th class="select-head">
                      <IndeterminateCheckbox
                        checked={allVisibleSelected}
                        indeterminate={someVisibleSelected}
                        ariaLabel="Выбрать все зависшие сделки"
                        onChange={(checked) => {
                          setSelectedIds(checked ? new Set(visible.map((l) => l.leadId)) : new Set());
                        }}
                      />
                    </th>
                    <th class="watch-head">
                      <span class="sr-only">На контроль</span>
                    </th>
                    <SortHeader sortKey="leadId" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                      Сделка
                    </SortHeader>
                    <SortHeader sortKey="statusId" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                      Статус amoCRM
                    </SortHeader>
                    <SortHeader sortKey="trackcode" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                      Трек СДЭК
                    </SortHeader>
                    <SortHeader sortKey="cdekStatus" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                      Статус СДЭК
                    </SortHeader>
                    <SortHeader sortKey="statusDate" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                      Дата (МСК)
                    </SortHeader>
                    <SortHeader sortKey="duration" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                      Висит
                    </SortHeader>
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr>
                      <td colSpan={8} class="empty">
                        {matched.length
                          ? "По поисковому запросу сделок не найдено."
                          : "Зависших сделок выше порога нет."}
                      </td>
                    </tr>
                  ) : (
                    visible.map((lead) => (
                      <HangsLeadRow
                        key={lead.leadId}
                        lead={lead}
                        now={checkResult.checkedAt}
                        domain={domain}
                        thresholdDays={uiSettings.thresholdDays}
                        watched={watchedIds.has(lead.leadId)}
                        selectable
                        selected={selectedIds.has(lead.leadId)}
                        onSelectChange={(leadId, checked) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (checked) next.add(leadId);
                            else next.delete(leadId);
                            return next;
                          });
                        }}
                        onToggleWatch={onToggleWatch}
                      />
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
