import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { ConfirmProvider, useConfirm } from "../shared/components/ConfirmProvider";
import { PlusIcon, SettingsIcon } from "../shared/components/Icons";
import { useTheme } from "../shared/components/ThemeToggle";
import { ToastProvider, useToast } from "../shared/components/ToastProvider";
import { mskToday } from "../shared/lib/format";
import { RealtimeClient } from "../shared/lib/realtime";
import { readStorage, removeStorage, writeJsonStorage, writeStorage } from "../shared/lib/storage";
import { type ApiClient, createApiClient, StaleSessionError, UnauthorizedError, validKpiRows } from "./api";
import { LoginScreen } from "./components/LoginScreen";
import { Shell } from "./components/Shell";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { DEV_KEY, type HangsTabName, STORAGE_KEY, type TabName, THEME_KEY, TOKEN_KEY } from "./constants";
import { CdekTab } from "./features/cdek/CdekTab";
import { DemoTab } from "./features/demo/DemoTab";
import { HangsSubtabs } from "./features/hangs/HangsSubtabs";
import { type HangsSubtabMeta, HangsTab } from "./features/hangs/HangsTab";
import { knownManagers, knownStages } from "./features/kpi/helpers";
import {
  applyDedupe,
  dateTime,
  dedupeMode,
  DEFAULT_SETTINGS,
  filterRows,
  type KpiReportRow,
  type Settings,
  validSettings,
} from "./features/kpi/kpi";
import { KpiAddDialog } from "./features/kpi/KpiAddDialog";
import { KpiSettingsDrawer } from "./features/kpi/KpiSettingsDrawer";
import { KpiTab } from "./features/kpi/KpiTab";
import { readGuestContext } from "./state/guest";
import { type KpiFilters, readInitialUrlState, writeUrlHash } from "./state/url";

type AuthState = {
  token: string;
  guestMode: boolean;
  guestLabel: string;
  settings: Settings;
  settingsInitError: string;
};

function loadInitialAuth(): AuthState {
  const guest = readGuestContext();
  if (guest) {
    return {
      token: guest.token,
      guestMode: true,
      guestLabel: guest.label,
      settings: guest.settings,
      settingsInitError: "",
    };
  }
  const token = readStorage(TOKEN_KEY) ?? "";
  let settings: Settings = structuredClone(DEFAULT_SETTINGS);
  let settingsInitError = "";
  const saved = readStorage(STORAGE_KEY);
  if (saved) {
    try {
      const parsed: unknown = JSON.parse(saved);
      if (!validSettings(parsed)) throw new Error();
      settings = parsed;
    } catch {
      settingsInitError = "Не удалось прочитать настройки браузера. Используются исходные.";
    }
  }
  return {
    token,
    guestMode: false,
    guestLabel: "",
    settings,
    settingsInitError,
  };
}

type WorkspaceProps = {
  token: string;
  guestMode: boolean;
  guestLabel: string;
  settings: Settings;
  settingsInitError: string;
  api: ApiClient;
  realtime: RealtimeClient;
  onSettingsChange: (next: Settings) => void;
  onToggleTheme: () => void;
  onLogout: (message?: string, clearStorage?: boolean) => void;
};

function Workspace({
  token,
  guestMode,
  guestLabel,
  settings,
  settingsInitError,
  api,
  realtime,
  onSettingsChange,
  onToggleTheme,
  onLogout,
}: WorkspaceProps) {
  const confirm = useConfirm();
  const toast = useToast();
  const today = useMemo(() => mskToday(), []);
  const initialUrl = useMemo(() => readInitialUrlState(guestMode, today), [guestMode, today]);

  const [activeTab, setActiveTab] = useState<TabName>(initialUrl.tab);
  const [activeHangsTab, setActiveHangsTab] = useState<HangsTabName>(initialUrl.hangsTab);
  const [filters, setFilters] = useState<KpiFilters>(initialUrl.filters);
  const [devMode, setDevMode] = useState(() => !guestMode && (initialUrl.devFromUrl || readStorage(DEV_KEY) === "1"));

  const [rows, setRows] = useState<KpiReportRow[]>([]);
  const [kpiLoaded, setKpiLoaded] = useState(false);
  const [kpiLoading, setKpiLoading] = useState(false);
  const [kpiError, setKpiError] = useState("");
  const [kpiSyncStatus, setKpiSyncStatus] = useState("");
  const [detailManager, setDetailManager] = useState("");
  const [detailStage, setDetailStage] = useState("");
  const [kpiPage, setKpiPage] = useState(0);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsOpener, setSettingsOpener] = useState<HTMLElement | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [cdekReloadTrigger, setCdekReloadTrigger] = useState(0);
  const [hangsReloadTrigger, setHangsReloadTrigger] = useState(0);
  const [hangsCronReloadTrigger, setHangsCronReloadTrigger] = useState(0);
  const [cronDirty, setCronDirty] = useState(false);
  const [hangsMeta, setHangsMeta] = useState<HangsSubtabMeta>({
    checkCount: null,
    watchCount: 0,
    skippedCount: 0,
    cronEnabled: false,
  });

  const kpiSearchRef = useRef<HTMLInputElement>(null);
  const hangsCheckSearchRef = useRef<HTMLInputElement>(null);
  const hangsWatchSearchRef = useRef<HTMLInputElement>(null);
  const kpiLoadedRef = useRef(false);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const managers = useMemo(() => knownManagers(rows, settings), [rows, settings]);
  const stages = useMemo(() => knownStages(rows, settings), [rows, settings]);

  useEffect(() => {
    realtime.connect(token);
    return () => realtime.disconnect();
  }, [realtime, token]);

  useEffect(() => {
    writeUrlHash({ guestMode, activeTab, activeHangsTab, filters, today });
  }, [guestMode, activeTab, activeHangsTab, filters, today]);

  const loadKpi = useCallback(
    async (resetPage = true): Promise<KpiReportRow[] | null> => {
      setKpiLoading(true);
      setKpiError("");
      setKpiSyncStatus("Загрузка…");
      try {
        const data = await api.fetchJson<unknown>("/web/db_ui/kpi", {
          unauthorizedMessage: guestMode ? "Ссылка доступа недействительна." : "Сессия недействительна. Войдите снова.",
        });
        if (!validKpiRows(data)) {
          throw new Error("Сервер вернул данные в неожиданном формате.");
        }
        kpiLoadedRef.current = true;
        setRows(data);
        setKpiLoaded(true);
        if (resetPage) setKpiPage(0);
        setKpiSyncStatus(`Записей: ${data.length} · ${dateTime(Math.floor(Date.now() / 1000))} МСК`);
        return data;
      } catch (err) {
        if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return null;
        setKpiError(err instanceof Error ? err.message : "Ошибка загрузки данных.");
        setKpiSyncStatus(kpiLoadedRef.current ? "Ошибка обновления" : "Не загружено");
        return null;
      } finally {
        setKpiLoading(false);
      }
    },
    [api, guestMode],
  );

  useEffect(() => {
    void loadKpi(true);
  }, [loadKpi]);

  const toggleDevMode = useCallback(() => {
    if (guestMode) return;
    setDevMode((prev) => {
      const next = !prev;
      if (next) writeStorage(DEV_KEY, "1");
      else removeStorage(DEV_KEY);
      if (!next && activeTab === "demo") setActiveTab("kpi");
      return next;
    });
  }, [guestMode, activeTab]);

  const requestTab = useCallback(
    async (name: TabName) => {
      if (guestMode && name !== "kpi") return;
      if (activeTab === "hangs" && activeHangsTab === "cron" && name !== "hangs" && cronDirty) {
        const ok = await confirm({
          title: "Несохранённые изменения",
          body: "В настройках уведомлений Telegram есть несохранённые правки. Перейти в другой раздел без сохранения?",
          okLabel: "Перейти без сохранения",
          danger: true,
        });
        if (!ok) return;
        setCronDirty(false);
        setHangsCronReloadTrigger((n) => n + 1);
      }
      if (name === "demo" && !devMode) {
        setDevMode(true);
        writeStorage(DEV_KEY, "1");
      }
      setActiveTab(name);
    },
    [guestMode, activeTab, activeHangsTab, cronDirty, confirm, devMode],
  );

  const requestHangsTab = useCallback(
    async (sub: HangsTabName) => {
      if (activeHangsTab === "cron" && sub !== "cron" && cronDirty) {
        const ok = await confirm({
          title: "Несохранённые изменения",
          body: "В настройках автоматических уведомлений есть несохранённые правки. Перейти на другую вкладку без сохранения?",
          okLabel: "Перейти без сохранения",
          danger: true,
        });
        if (!ok) return;
        setCronDirty(false);
        setHangsCronReloadTrigger((n) => n + 1);
      }
      setActiveHangsTab(sub);
    },
    [activeHangsTab, cronDirty, confirm],
  );

  const handleSaveSettings = useCallback(
    (next: Settings, toastMsg = "Настройки сохранены"): boolean => {
      if (!writeJsonStorage(STORAGE_KEY, next)) return false;
      onSettingsChange(next);
      toast(toastMsg);
      return true;
    },
    [onSettingsChange, toast],
  );

  const handleFiltersChange = useCallback((next: KpiFilters) => {
    setFilters(next);
    setDetailManager("");
    setKpiPage(0);
  }, []);

  const handleKpiCreated = useCallback(
    async (createdId: number | null) => {
      const freshRows = await loadKpi(false);
      let inView = false;
      if (freshRows && createdId !== null) {
        try {
          const curFilters = filtersRef.current;
          const curSettings = settingsRef.current;
          const raw = filterRows(
            freshRows,
            curFilters.from,
            curFilters.to,
            guestMode ? "" : curFilters.manager,
            curSettings,
          );
          const deduped = applyDedupe(raw, dedupeMode(curSettings));
          inView = deduped.rows.some((r) => r.id === createdId);
        } catch {}
      }
      toast(inView ? "Запись KPI добавлена" : "Запись добавлена (вне текущих фильтров)");
    },
    [loadKpi, guestMode, toast],
  );

  const handleLogoutClick = useCallback(async () => {
    if (guestMode) {
      const ok = await confirm({
        title: "Закрыть гостевую ссылку?",
        body: "Вы покинете просмотр отчёта. Чтобы вернуться, откройте гостевую ссылку заново.",
        okLabel: "Закрыть ссылку",
      });
      if (!ok) return;
      location.href = location.pathname;
      return;
    }
    onLogout();
  }, [guestMode, confirm, onLogout]);

  useEffect(() => {
    const onKeydown = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement | null;
      const editing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (editing) return;

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === "1") {
          e.preventDefault();
          void requestTab("kpi");
        } else if (e.key === "2" && !guestMode) {
          e.preventDefault();
          void requestTab("cdek");
        } else if (e.key === "3" && !guestMode) {
          e.preventDefault();
          void requestTab("hangs");
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "/") {
        const searchEl =
          activeTab === "kpi"
            ? kpiSearchRef.current
            : activeTab === "hangs" && activeHangsTab === "check"
              ? hangsCheckSearchRef.current
              : activeTab === "hangs" && activeHangsTab === "watch"
                ? hangsWatchSearchRef.current
                : null;
        if (searchEl && !searchEl.closest("[hidden]")) {
          e.preventDefault();
          searchEl.focus();
          searchEl.select();
        }
      } else if (e.key === "r" || e.key === "R" || e.key === "к" || e.key === "К") {
        e.preventDefault();
        if (activeTab === "kpi") void loadKpi(true);
        else if (activeTab === "cdek") setCdekReloadTrigger((n) => n + 1);
        else if (activeTab === "hangs") setHangsReloadTrigger((n) => n + 1);
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    document.addEventListener("keydown", onKeydown);
    return () => document.removeEventListener("keydown", onKeydown);
  }, [activeTab, activeHangsTab, guestMode, requestTab, loadKpi]);

  const kpiTopbarActions =
    activeTab === "kpi" && !guestMode ? (
      <>
        <button
          type="button"
          class="btn-sm settings-trigger"
          aria-label="Настройки KPI"
          title="Настройки KPI"
          aria-haspopup="dialog"
          onClick={(e) => {
            setSettingsOpener(e.currentTarget);
            setSettingsOpen(true);
          }}
        >
          <SettingsIcon />
          <span>Настройки</span>
        </button>
        <button type="button" class="btn-primary btn-sm" onClick={() => setAddOpen(true)}>
          <PlusIcon />
          <span>Запись</span>
        </button>
      </>
    ) : null;

  const hangsSubtabsSlot =
    activeTab === "hangs" && !guestMode ? (
      <HangsSubtabs
        activeSubtab={activeHangsTab}
        checkCount={hangsMeta.checkCount}
        watchCount={hangsMeta.watchCount}
        skippedCount={hangsMeta.skippedCount}
        cronEnabled={hangsMeta.cronEnabled}
        onSelect={(sub) => void requestHangsTab(sub)}
      />
    ) : null;

  return (
    <>
      <Shell
        activeTab={activeTab}
        guestMode={guestMode}
        guestLabel={guestLabel}
        devMode={devMode}
        topbarCenter={hangsSubtabsSlot}
        topbarActions={kpiTopbarActions}
        onSelectTab={(tab) => void requestTab(tab)}
        onToggleDevMode={toggleDevMode}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onToggleTheme={onToggleTheme}
        onLogout={() => void handleLogoutClick()}
      >
        <KpiTab
          active={activeTab === "kpi"}
          rows={rows}
          loaded={kpiLoaded}
          loading={kpiLoading}
          error={kpiError}
          syncStatus={kpiSyncStatus}
          settings={settings}
          managers={managers}
          stages={stages}
          filters={filters}
          guestMode={guestMode}
          api={api}
          detailManager={detailManager}
          detailStage={detailStage}
          page={kpiPage}
          searchInputRef={kpiSearchRef}
          onFiltersChange={handleFiltersChange}
          onDetailManagerChange={setDetailManager}
          onDetailStageChange={setDetailStage}
          onPageChange={setKpiPage}
          onReload={async (reset = true) => {
            await loadKpi(reset);
          }}
          onOpenSettings={(opener) => {
            setSettingsOpener(opener);
            setSettingsOpen(true);
          }}
        />

        {!guestMode ? (
          <>
            <CdekTab active={activeTab === "cdek"} api={api} reloadTrigger={cdekReloadTrigger} />
            <HangsTab
              active={activeTab === "hangs"}
              activeSubtab={activeHangsTab}
              api={api}
              cronDirty={cronDirty}
              reloadTrigger={hangsReloadTrigger}
              cronReloadTrigger={hangsCronReloadTrigger}
              checkSearchRef={hangsCheckSearchRef}
              watchSearchRef={hangsWatchSearchRef}
              onSelectSubtab={setActiveHangsTab}
              onCronDirtyChange={setCronDirty}
              onMetaChange={setHangsMeta}
            />
            <DemoTab active={activeTab === "demo"} realtime={realtime} />
          </>
        ) : null}
      </Shell>

      {!guestMode ? (
        <>
          <KpiSettingsDrawer
            open={settingsOpen}
            opener={settingsOpener}
            settings={settings}
            managers={managers}
            stages={stages}
            rows={rows}
            api={api}
            initialStatus={settingsInitError ? { msg: settingsInitError, tone: "err" } : undefined}
            onClose={() => setSettingsOpen(false)}
            onSaveSettings={handleSaveSettings}
          />
          <KpiAddDialog
            open={addOpen}
            managers={managers}
            stages={stages}
            settings={settings}
            filters={filters}
            detailManager={detailManager}
            detailStage={detailStage}
            api={api}
            onClose={() => setAddOpen(false)}
            onCreated={handleKpiCreated}
          />
        </>
      ) : null}

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </>
  );
}

function AppContent() {
  const [, toggleTheme] = useTheme(THEME_KEY);
  const initial = useMemo(loadInitialAuth, []);

  const [token, setToken] = useState(initial.token);
  const [guestMode, setGuestMode] = useState(initial.guestMode);
  const [guestLabel, setGuestLabel] = useState(initial.guestLabel);
  const [settings, setSettings] = useState<Settings>(initial.settings);
  const [loginError, setLoginError] = useState("");
  const [sessionId, setSessionId] = useState(1);

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;
  const guestModeRef = useRef(guestMode);
  guestModeRef.current = guestMode;

  const logout = useCallback((message = "", clearStorage = true) => {
    setSessionId((s) => {
      const next = s + 1;
      sessionRef.current = next;
      return next;
    });
    tokenRef.current = "";
    setToken("");
    if (clearStorage && !guestModeRef.current) {
      removeStorage(TOKEN_KEY);
    }
    if (guestModeRef.current) {
      guestModeRef.current = false;
      setGuestMode(false);
      setGuestLabel("");
      if (location.search) {
        history.replaceState(null, "", location.pathname);
      }
    }
    setLoginError(message);
  }, []);

  const logoutRef = useRef(logout);
  logoutRef.current = logout;

  const api = useMemo(
    () =>
      createApiClient({
        getToken: () => tokenRef.current,
        getSession: () => sessionRef.current,
        onUnauthorized: (msg) => logoutRef.current(msg),
      }),
    [],
  );

  const realtime = useMemo(
    () =>
      new RealtimeClient({
        path: "/web/db_ui/ws",
        onAuthError: (msg) => logoutRef.current(msg),
      }),
    [],
  );

  useEffect(() => () => realtime.destroy(), [realtime]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (guestModeRef.current) return;
      if (e.key === null || (e.key === TOKEN_KEY && !e.newValue)) {
        logoutRef.current("Войдите снова.", false);
      } else if (e.key === TOKEN_KEY && e.newValue) {
        tokenRef.current = e.newValue;
        setToken(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const handleLoginSuccess = useCallback((nextToken: string) => {
    if (!writeStorage(TOKEN_KEY, nextToken)) {
      setLoginError("Браузер не разрешил сохранить токен.");
      return;
    }
    setSessionId((s) => {
      const next = s + 1;
      sessionRef.current = next;
      return next;
    });
    tokenRef.current = nextToken;
    setLoginError("");
    setToken(nextToken);
  }, []);

  if (!token) {
    return <LoginScreen initialError={loginError} onSuccess={handleLoginSuccess} />;
  }

  return (
    <Workspace
      key={sessionId}
      token={token}
      guestMode={guestMode}
      guestLabel={guestLabel}
      settings={settings}
      settingsInitError={initial.settingsInitError}
      api={api}
      realtime={realtime}
      onSettingsChange={setSettings}
      onToggleTheme={toggleTheme}
      onLogout={logout}
    />
  );
}

export function App() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <AppContent />
      </ConfirmProvider>
    </ToastProvider>
  );
}
