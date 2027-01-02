import type { RefObject } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";

import { BusyButton } from "../../../shared/components/BusyButton";
import { useConfirm } from "../../../shared/components/ConfirmProvider";
import { ExternalLink } from "../../../shared/components/ExternalLink";
import { CloseIcon, DownloadIcon } from "../../../shared/components/Icons";
import { IndeterminateCheckbox } from "../../../shared/components/IndeterminateCheckbox";
import { SortHeader } from "../../../shared/components/SortHeader";
import { useToast } from "../../../shared/components/ToastProvider";
import { downloadCsv } from "../../../shared/lib/download";
import { money, splitDt } from "../../../shared/lib/format";
import { type ApiClient, StaleSessionError, UnauthorizedError } from "../../api";
import { type KnownManager, type KnownStage, mgrShort, stageBadgeClass } from "./helpers";
import {
  dedupeMode,
  detailCsv,
  type KpiReportRow,
  managerId,
  managerName,
  managerStorageValue,
  rateKopecks,
  type Settings,
  stageName,
} from "./kpi";

type SortKey =
  "id" | "leadId" | "responsible" | "statusUser" | "stage" | "price" | "rate" | "leadCreatedAt" | "kpiReachedAt";

export type KpiDetailTableProps = {
  allRows: KpiReportRow[];
  periodRows: KpiReportRow[];
  counted: KpiReportRow[];
  duplicates: Set<number>;
  settings: Settings;
  managers: KnownManager[];
  stages: KnownStage[];
  from: string;
  to: string;
  guestMode: boolean;
  api: ApiClient;
  detailManager: string;
  detailStage: string;
  page: number;
  searchInputRef: RefObject<HTMLInputElement>;
  onPageChange: (page: number) => void;
  onDetailManagerChange: (value: string) => void;
  onDetailStageChange: (value: string) => void;
  onReloadSilent: () => Promise<void>;
};

function DateTimeCell({ ts }: { ts: number | null }) {
  const dt = splitDt(ts);
  if (!dt) return <td>—</td>;
  return (
    <td>
      {dt.date}
      <span class="sub">{dt.time}</span>
    </td>
  );
}

function ResponsibleSelect({
  row,
  managers,
  settings,
  busy,
  onChange,
}: {
  row: KpiReportRow;
  managers: KnownManager[];
  settings: Settings;
  busy: boolean;
  onChange: (row: KpiReportRow, nextValue: string, prevValue: string) => void;
}) {
  const current = mgrShort(row.responsibleUser, settings);
  const canonical = managerId(row.responsibleUser, settings);
  const matched = managers.find((m) => m.id === canonical);
  const selectedValue = matched ? managerStorageValue(matched.id, settings) : row.responsibleUser || "";
  const hasUnknown = Boolean(row.responsibleUser && !matched);

  return (
    <td class="kpi-resp-td">
      <div class="kpi-resp-cell">
        <select
          class={busy ? "kpi-resp-select is-busy" : "kpi-resp-select"}
          disabled={busy}
          value={selectedValue}
          title={current.showId ? `${current.name} (${current.id})` : current.name}
          aria-label={`Ответственный для сделки ${row.leadId || row.id}`}
          onChange={(e) => {
            const nextValue = e.currentTarget.value;
            if (!nextValue || nextValue === selectedValue) return;
            e.currentTarget.value = selectedValue;
            onChange(row, nextValue, selectedValue);
          }}
        >
          {!row.responsibleUser ? (
            <option value="" disabled>
              Не указан
            </option>
          ) : null}
          {managers.map((m) => {
            const val = managerStorageValue(m.id, settings);
            return (
              <option key={m.id} value={val}>
                {m.name}
              </option>
            );
          })}
          {hasUnknown ? <option value={row.responsibleUser}>{row.responsibleUser}</option> : null}
        </select>
      </div>
    </td>
  );
}

export function KpiDetailTable({
  allRows,
  periodRows,
  counted,
  duplicates,
  settings,
  managers,
  stages,
  from,
  to,
  guestMode,
  api,
  detailManager,
  detailStage,
  page,
  searchInputRef,
  onPageChange,
  onDetailManagerChange,
  onDetailStageChange,
  onReloadSilent,
}: KpiDetailTableProps) {
  const confirm = useConfirm();
  const toast = useToast();

  const [search, setSearch] = useState("");
  const [dupsOnly, setDupsOnly] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey | "">("");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  const [pageSize, setPageSize] = useState(50);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [bulkResp, setBulkResp] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [busyRespIds, setBusyRespIds] = useState<Set<number>>(() => new Set());
  const [busyDelIds, setBusyDelIds] = useState<Set<number>>(() => new Set());

  const mode = dedupeMode(settings);
  const showDupsChip = mode === "highlight" && duplicates.size > 0;

  useEffect(() => {
    if (!showDupsChip && dupsOnly) setDupsOnly(false);
  }, [showDupsChip, dupsOnly]);

  useEffect(() => {
    if (managers.length === 0) {
      setBulkResp("");
      return;
    }
    const validValues = managers.map((m) => managerStorageValue(m.id, settings));
    setBulkResp((prev) => (prev && validValues.includes(prev) ? prev : validValues[0]));
  }, [managers, settings]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    let filtered = periodRows.filter((r) => {
      if (detailManager && managerId(r.responsibleUser, settings) !== detailManager) return false;
      if (detailStage && r.kpiType !== detailStage) return false;
      if (dupsOnly && !duplicates.has(r.id)) return false;
      if (!q) return true;
      return [
        r.id,
        r.leadId,
        managerName(r.responsibleUser, settings),
        managerName(r.statusUser, settings),
        stageName(r.kpiType, settings),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    if (sortKey) {
      const key = sortKey;
      filtered = [...filtered].sort((a, b) => {
        switch (key) {
          case "id":
            return (a.id - b.id) * sortDir;
          case "leadId":
            return (
              (/^\d+$/.test(a.leadId) && /^\d+$/.test(b.leadId)
                ? Number(a.leadId) - Number(b.leadId)
                : a.leadId.localeCompare(b.leadId, "ru")) * sortDir
            );
          case "responsible":
            return (
              mgrShort(a.responsibleUser, settings).name.localeCompare(
                mgrShort(b.responsibleUser, settings).name,
                "ru",
              ) * sortDir
            );
          case "statusUser":
            return (
              mgrShort(a.statusUser, settings).name.localeCompare(mgrShort(b.statusUser, settings).name, "ru") * sortDir
            );
          case "stage":
            return stageName(a.kpiType, settings).localeCompare(stageName(b.kpiType, settings), "ru") * sortDir;
          case "price":
            return ((a.price ?? -1) - (b.price ?? -1)) * sortDir;
          case "rate":
            return ((rateKopecks(a.kpiType, settings) ?? -1) - (rateKopecks(b.kpiType, settings) ?? -1)) * sortDir;
          case "leadCreatedAt":
            return ((a.leadCreatedAt ?? -1) - (b.leadCreatedAt ?? -1)) * sortDir;
          case "kpiReachedAt":
            return ((a.kpiReachedAt ?? -1) - (b.kpiReachedAt ?? -1)) * sortDir;
        }
      });
    }

    return filtered;
  }, [periodRows, detailManager, detailStage, dupsOnly, duplicates, search, settings, sortKey, sortDir]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const present = new Set(list.map((r) => r.id));
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (present.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [list]);

  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const safePage = Math.min(Math.max(page, 0), pages - 1);
  useEffect(() => {
    if (safePage !== page) onPageChange(safePage);
  }, [safePage, page, onPageChange]);

  const pageSlice = useMemo(
    () => list.slice(safePage * pageSize, (safePage + 1) * pageSize),
    [list, safePage, pageSize],
  );

  const allOnPageSelected = pageSlice.length > 0 && pageSlice.every((r) => selectedIds.has(r.id));
  const someOnPageSelected = !allOnPageSelected && pageSlice.some((r) => selectedIds.has(r.id));
  const hasSubFilter = Boolean(search || detailStage || detailManager || dupsOnly);
  const detailCols = guestMode ? 9 : 11;

  const handleSort = (key: SortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir(["responsible", "statusUser", "stage"].includes(key) ? 1 : -1);
    } else if (sortDir === -1) {
      setSortDir(1);
    } else {
      setSortKey("");
    }
    onPageChange(0);
  };

  async function patchResponsible(rowId: number, responsibleUser: string): Promise<number> {
    const data = await api.fetchJson<{ updatedRows?: unknown }>(`/web/db_ui/kpi/${rowId}`, {
      method: "PATCH",
      body: { responsibleUser },
      httpErrorMessage: (s) => `Не удалось изменить ответственного (HTTP ${s}).`,
    });
    return typeof data?.updatedRows === "number" ? data.updatedRows : 1;
  }

  async function handleResponsibleChange(row: KpiReportRow, nextValue: string, prevValue: string) {
    const sameLeadCount = row.leadId ? allRows.filter((x) => x.leadId === row.leadId).length : 1;
    if (sameLeadCount > 1) {
      const ok = await confirm({
        title: `Изменить ответственного для сделки #${row.leadId}?`,
        body: `В базе найдено записей по этой сделке: ${sameLeadCount}. Переназначение на «${mgrShort(nextValue, settings).name}» обновит все связанные записи этой сделки.`,
        okLabel: "Переназначить",
      });
      if (!ok) return;
    }

    setBusyRespIds((prev) => new Set(prev).add(row.id));
    try {
      const updatedRows = await patchResponsible(row.id, nextValue);
      await onReloadSilent();
      const label = row.leadId ? `Сделка #${row.leadId}` : `Запись #${row.id}`;
      const suffix = updatedRows > 1 ? ` (записей: ${updatedRows})` : "";
      toast(
        `${label}: ответственный → ${mgrShort(nextValue, settings).name}${suffix}`,
        "ok",
        prevValue
          ? {
              label: "Отменить",
              onClick: async () => {
                try {
                  await patchResponsible(row.id, prevValue);
                  await onReloadSilent();
                  toast(`${label}: возвращён ответственный ${mgrShort(prevValue, settings).name}`);
                } catch (err) {
                  if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return;
                  toast(err instanceof Error ? err.message : "Не удалось вернуть ответственного.", "err");
                }
              },
            }
          : undefined,
      );
    } catch (err) {
      if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return;
      toast(err instanceof Error ? err.message : "Не удалось изменить ответственного.", "err");
    } finally {
      setBusyRespIds((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
    }
  }

  async function handleDeleteRow(row: KpiReportRow) {
    const rate = rateKopecks(row.kpiType, settings);
    const rateText = rate === null ? "без ставки" : `${money(rate / 100)} ₽`;
    const dealText = row.leadId ? `Сделка #${row.leadId}` : `Запись #${row.id}`;
    const ok = await confirm({
      title: `Удалить запись #${row.id}?`,
      body: `${dealText} · ${mgrShort(row.responsibleUser, settings).name} · ${stageName(row.kpiType, settings)} (${rateText}). Запись будет удалена из базы без возможности восстановления.`,
      okLabel: "Удалить",
      danger: true,
    });
    if (!ok) return;

    setBusyDelIds((prev) => new Set(prev).add(row.id));
    try {
      await api.fetchVoid(`/web/db_ui/kpi/${row.id}`, {
        method: "DELETE",
        httpErrorMessage: (s) => `Не удалось удалить запись (HTTP ${s}).`,
      });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
      await onReloadSilent();
      toast(`Запись #${row.id} удалена`);
    } catch (err) {
      if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return;
      toast(err instanceof Error ? err.message : "Не удалось удалить запись.", "err");
    } finally {
      setBusyDelIds((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
    }
  }

  async function handleBulkApply() {
    const ids = [...selectedIds];
    if (!ids.length || !bulkResp) return;
    const ok = await confirm({
      title: `Переназначить выбранные записи (${ids.length})?`,
      body: `Ответственным будет назначен «${mgrShort(bulkResp, settings).name}». Связанные записи по тем же сделкам также обновятся.`,
      okLabel: "Назначить",
    });
    if (!ok) return;

    setBulkBusy(true);
    let succeeded = 0;
    let failed = 0;
    try {
      for (const id of ids) {
        try {
          await patchResponsible(id, bulkResp);
          succeeded++;
        } catch (err) {
          if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return;
          failed++;
        }
      }
      setSelectedIds(new Set());
      await onReloadSilent();
      if (failed) toast(`Обновлено ${succeeded}, ошибок: ${failed}`, "err");
      else toast(`Назначен ответственный ${mgrShort(bulkResp, settings).name} (${succeeded})`);
    } finally {
      setBulkBusy(false);
    }
  }

  const fromIdx = list.length ? safePage * pageSize + 1 : 0;
  const toIdx = Math.min((safePage + 1) * pageSize, list.length);

  return (
    <section class="section">
      <div class="section-head">
        <h2>Детализация начислений</h2>
      </div>

      {!guestMode && selectedIds.size > 0 ? (
        <div class="bulk-bar">
          <span class="small mono">{`Выбрано записей: ${selectedIds.size}`}</span>
          <select
            aria-label="Новый ответственный для выбранных строк"
            value={bulkResp}
            onChange={(e) => setBulkResp(e.currentTarget.value)}
          >
            {managers.map((m) => {
              const val = managerStorageValue(m.id, settings);
              return (
                <option key={m.id} value={val}>
                  {m.name}
                </option>
              );
            })}
          </select>
          <BusyButton
            type="button"
            class="btn-primary btn-sm"
            busy={bulkBusy}
            busyLabel="Обновление…"
            onClick={() => void handleBulkApply()}
          >
            Назначить
          </BusyButton>
          <button type="button" class="btn-ghost btn-sm" onClick={() => setSelectedIds(new Set())}>
            Снять выделение
          </button>
        </div>
      ) : null}

      <div class="table-tools">
        <input
          ref={searchInputRef}
          type="search"
          placeholder="Поиск по ID, сделке, менеджеру… (/)"
          aria-label="Поиск по детализации KPI"
          value={search}
          onInput={(e) => {
            setSearch(e.currentTarget.value);
            onPageChange(0);
          }}
        />
        <select
          aria-label="Фильтр по этапу"
          value={detailStage}
          onChange={(e) => {
            onDetailStageChange(e.currentTarget.value);
            onPageChange(0);
          }}
        >
          <option value="">Все этапы</option>
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {showDupsChip ? (
          <label class="chip-check">
            <input
              type="checkbox"
              checked={dupsOnly}
              onChange={(e) => {
                setDupsOnly(e.currentTarget.checked);
                onPageChange(0);
              }}
            />
            <span>{`Только дубли (${duplicates.size})`}</span>
          </label>
        ) : null}
        {detailManager || detailStage ? (
          <div class="chips">
            {detailManager ? (
              <button
                type="button"
                class="filter-tag"
                title="Снять фильтр по менеджеру"
                onClick={() => {
                  onDetailManagerChange("");
                  onPageChange(0);
                }}
              >
                {`${mgrShort(detailManager, settings).name} ×`}
              </button>
            ) : null}
            {detailStage ? (
              <button
                type="button"
                class="filter-tag"
                title="Снять фильтр по этапу"
                onClick={() => {
                  onDetailStageChange("");
                  onPageChange(0);
                }}
              >
                {`${stageName(detailStage, settings)} ×`}
              </button>
            ) : null}
          </div>
        ) : null}
        {hasSubFilter ? (
          <button
            type="button"
            class="btn-ghost btn-sm"
            onClick={() => {
              setSearch("");
              setDupsOnly(false);
              onDetailManagerChange("");
              onDetailStageChange("");
              onPageChange(0);
            }}
          >
            {`Найдено: ${list.length} · Сбросить`}
          </button>
        ) : null}
        <button
          type="button"
          class="btn-sm tools-right"
          onClick={() => downloadCsv(detailCsv(list, settings), `kpi-details-${from}-${to}.csv`)}
        >
          <DownloadIcon />
          <span>{hasSubFilter ? `Детализация CSV (${list.length})` : "Детализация CSV"}</span>
        </button>
      </div>

      <div class="table-wrap">
        <table class="compact kpi-detail-table">
          <caption class="sr-only">Детализация начислений</caption>
          <colgroup>
            {!guestMode ? <col class="kpi-col-select" /> : null}
            <col class="kpi-col-id" />
            <col class="kpi-col-lead" />
            <col class="kpi-col-resp" />
            <col class="kpi-col-status" />
            <col class="kpi-col-stage" />
            <col class="kpi-col-price" />
            <col class="kpi-col-rate" />
            <col class="kpi-col-created" />
            <col class="kpi-col-reached" />
            {!guestMode ? <col class="kpi-col-actions" /> : null}
          </colgroup>
          <thead>
            <tr>
              {!guestMode ? (
                <th class="select-head">
                  <IndeterminateCheckbox
                    checked={allOnPageSelected}
                    indeterminate={someOnPageSelected}
                    ariaLabel="Выбрать все строки на странице"
                    onChange={(checked) => {
                      setSelectedIds((prev) => {
                        const next = new Set(prev);
                        for (const r of pageSlice) {
                          if (checked) next.add(r.id);
                          else next.delete(r.id);
                        }
                        return next;
                      });
                    }}
                  />
                </th>
              ) : null}
              <SortHeader sortKey="id" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                ID
              </SortHeader>
              <SortHeader sortKey="leadId" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                Сделка
              </SortHeader>
              <SortHeader sortKey="responsible" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                Ответственный
              </SortHeader>
              <SortHeader sortKey="statusUser" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                Изменил статус
              </SortHeader>
              <SortHeader sortKey="stage" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                Этап
              </SortHeader>
              <SortHeader sortKey="price" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                Сумма, ₽
              </SortHeader>
              <SortHeader sortKey="rate" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                KPI, ₽
              </SortHeader>
              <SortHeader sortKey="leadCreatedAt" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                Создана (МСК)
              </SortHeader>
              <SortHeader sortKey="kpiReachedAt" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                Время KPI (МСК)
              </SortHeader>
              {!guestMode ? (
                <th class="kpi-actions-head">
                  <span class="sr-only">Действия</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr>
                <td colSpan={detailCols} class="empty">
                  {periodRows.length ? "По фильтру записей не найдено." : "За выбранный период записей нет."}
                </td>
              </tr>
            ) : (
              pageSlice.map((r) => {
                const isDup = duplicates.has(r.id);
                const respInfo = mgrShort(r.responsibleUser, settings);
                const statusInfo = mgrShort(r.statusUser, settings);
                const rate = rateKopecks(r.kpiType, settings);
                return (
                  <tr
                    key={r.id}
                    class={isDup ? "duplicate" : undefined}
                    title={
                      isDup
                        ? r.latest
                          ? "Актуальная запись сделки с дублями"
                          : "Дубликат сделки: в расчёте сумм не учитывается"
                        : undefined
                    }
                  >
                    {!guestMode ? (
                      <td class="select-cell">
                        <input
                          type="checkbox"
                          class="row-check"
                          checked={selectedIds.has(r.id)}
                          aria-label={`Выбрать запись ${r.id}`}
                          onChange={(e) => {
                            const checked = e.currentTarget.checked;
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (checked) next.add(r.id);
                              else next.delete(r.id);
                              return next;
                            });
                          }}
                        />
                      </td>
                    ) : null}
                    <td class="mono muted">{r.id}</td>
                    <td>
                      {/^\d+$/.test(r.leadId) ? (
                        <ExternalLink href={`https://gerda.amocrm.ru/leads/detail/${r.leadId}`} text={r.leadId} mono />
                      ) : (
                        r.leadId || "—"
                      )}
                    </td>
                    {guestMode ? (
                      <td title={respInfo.showId ? `${respInfo.name} (${respInfo.id})` : undefined}>{respInfo.name}</td>
                    ) : (
                      <ResponsibleSelect
                        row={r}
                        managers={managers}
                        settings={settings}
                        busy={busyRespIds.has(r.id)}
                        onChange={(row, nextVal, prevVal) => void handleResponsibleChange(row, nextVal, prevVal)}
                      />
                    )}
                    <td title={statusInfo.showId ? `${statusInfo.name} (${statusInfo.id})` : undefined}>
                      {statusInfo.name}
                    </td>
                    <td>
                      <span class={`badge ${stageBadgeClass(r.kpiType)}`}>{stageName(r.kpiType, settings)}</span>
                      {isDup ? (
                        <span class="badge badge-danger dup-inline">{r.latest ? "Дубль" : "Не в расчёте"}</span>
                      ) : null}
                    </td>
                    <td class="number">{r.price === null ? "—" : money(r.price)}</td>
                    <td class="number">
                      {rate === null ? <span class="badge badge-warn">Без ставки</span> : money(rate / 100)}
                    </td>
                    <DateTimeCell ts={r.leadCreatedAt} />
                    <DateTimeCell ts={r.kpiReachedAt} />
                    {!guestMode ? (
                      <td class="kpi-actions-cell">
                        <button
                          type="button"
                          class="kpi-del-btn"
                          disabled={busyDelIds.has(r.id)}
                          title="Удалить запись"
                          aria-label={`Удалить запись ${r.id}`}
                          onClick={() => void handleDeleteRow(r)}
                        >
                          <CloseIcon size={14} />
                        </button>
                      </td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div class="table-foot">
        <label class="muted small rows-select">
          Строк
          <select
            value={String(pageSize)}
            onChange={(e) => {
              setPageSize(Number(e.currentTarget.value) || 50);
              onPageChange(0);
            }}
          >
            <option value="25">25</option>
            <option value="50">50</option>
            <option value="100">100</option>
          </select>
        </label>
        <span class="muted small mono">
          {`${fromIdx}–${toIdx} из ${list.length} · Стр. ${safePage + 1}/${pages}${counted.length === periodRows.length ? "" : ` · В расчёте: ${counted.length}`}`}
        </span>
        <div class="pager">
          <button type="button" class="btn-sm" disabled={safePage === 0} onClick={() => onPageChange(safePage - 1)}>
            Назад
          </button>
          <button
            type="button"
            class="btn-sm"
            disabled={safePage + 1 >= pages}
            onClick={() => onPageChange(safePage + 1)}
          >
            Далее
          </button>
        </div>
      </div>
    </section>
  );
}
