import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { useToast } from "../../../shared/components/ToastProvider";
import { readJsonStorage, writeJsonStorage } from "../../../shared/lib/storage";
import { type ApiClient, StaleSessionError, UnauthorizedError } from "../../api";
import { HANGS_STORAGE_KEY, HANGS_WATCH_STORAGE_KEY, type HangsTabName } from "../../constants";
import { dateTime } from "../kpi/kpi";
import {
  type CdekHangsCheckResponse,
  type CdekHangsSettingsResponse,
  type CdekStuckLead,
  DEFAULT_HANGS_UI_SETTINGS,
  filterHangsLeads,
  type HangsUiSettings,
  type HangsWatchLead,
  type HangsWatchMeta,
  reconcileHangsWatchlist,
  toggleHangsWatchlist,
  validHangsCheckResponse,
  validHangsSettingsResponse,
  validHangsUiSettings,
  validHangsWatchlist,
} from "./hangs";
import { HangsCheckPane } from "./HangsCheckPane";
import { HangsCronPane } from "./HangsCronPane";
import { HangsSkippedPane } from "./HangsSkippedPane";
import { HangsWatchPane } from "./HangsWatchPane";

export type HangsSubtabMeta = {
  checkCount: number | null;
  watchCount: number;
  skippedCount: number;
  cronEnabled: boolean;
};

export type HangsTabProps = {
  active: boolean;
  activeSubtab: HangsTabName;
  api: ApiClient;
  cronDirty: boolean;
  reloadTrigger: number;
  cronReloadTrigger: number;
  checkSearchRef: RefObject<HTMLInputElement>;
  watchSearchRef: RefObject<HTMLInputElement>;
  onSelectSubtab: (sub: HangsTabName) => void;
  onCronDirtyChange: (dirty: boolean) => void;
  onMetaChange: (meta: HangsSubtabMeta) => void;
};

function loadInitialUiSettings(): HangsUiSettings {
  return readJsonStorage(HANGS_STORAGE_KEY, validHangsUiSettings) ?? structuredClone(DEFAULT_HANGS_UI_SETTINGS);
}

function loadInitialWatchlist(): HangsWatchLead[] {
  const saved = readJsonStorage(HANGS_WATCH_STORAGE_KEY, validHangsWatchlist);
  return saved ? saved.map((item) => ({ ...item, statusDate: item.statusDate ?? null })) : [];
}

export function HangsTab({
  active,
  activeSubtab,
  api,
  cronDirty,
  reloadTrigger,
  cronReloadTrigger,
  checkSearchRef,
  watchSearchRef,
  onSelectSubtab,
  onCronDirtyChange,
  onMetaChange,
}: HangsTabProps) {
  const toast = useToast();

  const [uiSettings, setUiSettings] = useState<HangsUiSettings>(loadInitialUiSettings);
  const [watchlist, setWatchlist] = useState<HangsWatchLead[]>(loadInitialWatchlist);
  const [watchMeta, setWatchMeta] = useState<Record<number, HangsWatchMeta>>({});
  const [checkResult, setCheckResult] = useState<CdekHangsCheckResponse | null>(null);
  const [lastQueriedAmoStatuses, setLastQueriedAmoStatuses] = useState<Set<number>>(() => new Set());
  const [checkLoading, setCheckLoading] = useState(false);
  const [checkError, setCheckError] = useState("");
  const [checkStatus, setCheckStatus] = useState("");

  const [cronData, setCronData] = useState<CdekHangsSettingsResponse | null>(null);
  const [cronLoading, setCronLoading] = useState(false);
  const [cronError, setCronError] = useState("");

  const checkLoadingRef = useRef(false);
  const checkResultRef = useRef(checkResult);
  checkResultRef.current = checkResult;
  const uiSettingsRef = useRef(uiSettings);
  uiSettingsRef.current = uiSettings;
  const cronLoadedRef = useRef(false);

  const updateUiSettings = useCallback((next: HangsUiSettings) => {
    setUiSettings(next);
    writeJsonStorage(HANGS_STORAGE_KEY, next);
  }, []);

  const updateWatchlist = useCallback((updater: (prev: HangsWatchLead[]) => HangsWatchLead[]) => {
    setWatchlist((prev) => {
      const next = updater(prev);
      writeJsonStorage(HANGS_WATCH_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const loadCronSettings = useCallback(async () => {
    setCronLoading(true);
    setCronError("");
    try {
      const data = await api.fetchJson<unknown>("/web/db_ui/cdek-hangs/settings", {
        httpErrorMessage: (s) => `Не удалось загрузить настройки расписания (HTTP ${s}).`,
      });
      if (!validHangsSettingsResponse(data)) {
        throw new Error("Некорректный формат настроек расписания.");
      }
      cronLoadedRef.current = true;
      setCronData(data);
    } catch (err) {
      if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return;
      setCronError(err instanceof Error ? err.message : "Ошибка загрузки настроек расписания.");
    } finally {
      setCronLoading(false);
    }
  }, [api]);

  const runCheck = useCallback(
    async (override?: HangsUiSettings) => {
      if (checkLoadingRef.current) return;
      const target = override ?? uiSettingsRef.current;
      const queriedStatuses = [...target.amoStatuses];
      checkLoadingRef.current = true;
      setCheckLoading(true);
      setCheckError("");
      setCheckStatus("Проверка сделок в amoCRM…");
      try {
        const query = encodeURIComponent(queriedStatuses.join(","));
        const data = await api.fetchJson<unknown>(`/web/db_ui/cdek-hangs?amoStatuses=${query}`, {
          timeoutMs: 60000,
          readServerMessage: true,
          httpErrorMessage: (s) => `Ошибка проверки (HTTP ${s}).`,
        });
        if (!validHangsCheckResponse(data)) {
          throw new Error("Сервер вернул данные в неожиданном формате.");
        }
        setCheckResult(data);
        setLastQueriedAmoStatuses(new Set(queriedStatuses));
        updateWatchlist((prev) => {
          const reconciled = reconcileHangsWatchlist(prev, data, queriedStatuses);
          setWatchMeta((prevMeta) => ({ ...prevMeta, ...reconciled.meta }));
          return reconciled.watchlist;
        });
        setCheckStatus(`Проверено ${dateTime(Math.floor(data.checkedAt / 1000))} МСК`);
      } catch (err) {
        if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return;
        setCheckError(err instanceof Error ? err.message : "Ошибка выполнения проверки.");
        setCheckStatus(checkResultRef.current ? "Ошибка обновления. Показаны прошлые данные." : "Не проверено.");
      } finally {
        checkLoadingRef.current = false;
        setCheckLoading(false);
      }
    },
    [api, updateWatchlist],
  );

  useEffect(() => {
    if (active && !cronLoadedRef.current) {
      void loadCronSettings();
    }
  }, [active, loadCronSettings]);

  const prevReloadRef = useRef(reloadTrigger);
  useEffect(() => {
    if (reloadTrigger !== prevReloadRef.current) {
      prevReloadRef.current = reloadTrigger;
      if (activeSubtab === "cron") void loadCronSettings();
      else void runCheck();
    }
  }, [reloadTrigger, activeSubtab, loadCronSettings, runCheck]);

  const prevCronReloadRef = useRef(cronReloadTrigger);
  useEffect(() => {
    if (cronReloadTrigger !== prevCronReloadRef.current) {
      prevCronReloadRef.current = cronReloadTrigger;
      void loadCronSettings();
    }
  }, [cronReloadTrigger, loadCronSettings]);

  const matchedCount = useMemo(() => {
    if (!checkResult) return null;
    return filterHangsLeads(checkResult.leads, uiSettings, checkResult.checkedAt).length;
  }, [checkResult, uiSettings]);

  const skippedCount = checkResult?.skippedLeads.length ?? 0;

  useEffect(() => {
    if (skippedCount === 0 && activeSubtab === "skipped") {
      onSelectSubtab("check");
    }
  }, [skippedCount, activeSubtab, onSelectSubtab]);

  useEffect(() => {
    onMetaChange({
      checkCount: matchedCount,
      watchCount: watchlist.length,
      skippedCount,
      cronEnabled: Boolean(cronData?.settings.enabled),
    });
  }, [matchedCount, watchlist.length, skippedCount, cronData?.settings.enabled, onMetaChange]);

  const handleToggleWatch = useCallback(
    (lead: HangsWatchLead, withUndo = false) => {
      const prevLead = watchlist.find((item) => item.leadId === lead.leadId);
      updateWatchlist((prev) => toggleHangsWatchlist(prev, lead));
      if (prevLead && withUndo) {
        toast(`Сделка #${lead.leadId} убрана с контроля`, "ok", {
          label: "Отменить",
          onClick: () => {
            updateWatchlist((prev) =>
              prev.some((item) => item.leadId === prevLead.leadId) ? prev : [...prev, prevLead],
            );
          },
        });
      }
    },
    [watchlist, updateWatchlist, toast],
  );

  const handleBulkWatch = useCallback(
    (leads: CdekStuckLead[]) => {
      let added = 0;
      updateWatchlist((prev) => {
        const next = [...prev];
        for (const lead of leads) {
          if (!next.some((x) => x.leadId === lead.leadId)) {
            next.push({ ...lead });
            added++;
          }
        }
        return next;
      });
      toast(added ? `Добавлено на контроль: ${added}` : "Выбранные сделки уже на контроле");
    },
    [updateWatchlist, toast],
  );

  const handleBulkUnwatch = useCallback(
    (leadIds: Set<number>) => {
      let removed = 0;
      updateWatchlist((prev) => {
        const next = prev.filter((x) => !leadIds.has(x.leadId));
        removed = prev.length - next.length;
        return next;
      });
      toast(removed ? `Убрано с контроля: ${removed}` : "Среди выбранных не было сделок на контроле");
    },
    [updateWatchlist, toast],
  );

  const handlePreviewRules = useCallback(
    (rules: HangsUiSettings) => {
      updateUiSettings(rules);
      onSelectSubtab("check");
      void runCheck(rules);
    },
    [updateUiSettings, onSelectSubtab, runCheck],
  );

  return (
    <section class="page" aria-label="Зависания СДЭК" hidden={!active}>
      <HangsCheckPane
        active={activeSubtab === "check"}
        uiSettings={uiSettings}
        checkResult={checkResult}
        lastQueriedAmoStatuses={lastQueriedAmoStatuses}
        loading={checkLoading}
        error={checkError}
        statusText={checkStatus}
        watchlist={watchlist}
        searchInputRef={checkSearchRef}
        onErrorChange={setCheckError}
        onUpdateUiSettings={updateUiSettings}
        onRunCheck={runCheck}
        onToggleWatch={(lead) => handleToggleWatch(lead, false)}
        onBulkWatch={handleBulkWatch}
        onBulkUnwatch={handleBulkUnwatch}
      />

      <HangsWatchPane
        active={activeSubtab === "watch"}
        watchlist={watchlist}
        watchMeta={watchMeta}
        checkResult={checkResult}
        thresholdDays={uiSettings.thresholdDays}
        searchInputRef={watchSearchRef}
        onToggleWatchWithUndo={(lead) => handleToggleWatch(lead, true)}
      />

      <HangsSkippedPane
        active={activeSubtab === "skipped"}
        checkResult={checkResult}
        watchlist={watchlist}
        thresholdDays={uiSettings.thresholdDays}
        onToggleWatch={(lead) => handleToggleWatch(lead, false)}
      />

      <HangsCronPane
        active={activeSubtab === "cron"}
        api={api}
        serverData={cronData}
        loading={cronLoading}
        loadError={cronError}
        dirty={cronDirty}
        onDirtyChange={onCronDirtyChange}
        onServerDataChange={setCronData}
        onReload={loadCronSettings}
        onPreviewRules={handlePreviewRules}
      />
    </section>
  );
}
