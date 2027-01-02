import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import {
  ActivityIcon,
  BoxIcon,
  BrandMarkIcon,
  ChartIcon,
  ClockIcon,
  CodeIcon,
  KeyboardIcon,
  MenuIcon,
  SidebarIcon,
} from "../../shared/components/Icons";
import { ThemeToggle } from "../../shared/components/ThemeToggle";
import { readStorage, writeStorage } from "../../shared/lib/storage";
import { SIDEBAR_KEY, TAB_TITLES, type TabName } from "../constants";

export type ShellProps = {
  activeTab: TabName;
  guestMode: boolean;
  guestLabel: string;
  devMode: boolean;
  topbarCenter?: ComponentChildren;
  topbarActions?: ComponentChildren;
  onSelectTab: (tab: TabName) => void;
  onToggleDevMode: () => void;
  onOpenShortcuts: () => void;
  onToggleTheme: () => void;
  onLogout: () => void;
  children: ComponentChildren;
};

export function Shell({
  activeTab,
  guestMode,
  guestLabel,
  devMode,
  topbarCenter,
  topbarActions,
  onSelectTab,
  onToggleDevMode,
  onOpenShortcuts,
  onToggleTheme,
  onLogout,
  children,
}: ShellProps) {
  const [collapsed, setCollapsed] = useState(() => readStorage(SIDEBAR_KEY) === "1");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia("(max-width: 960px)").matches);
  const sidebarRef = useRef<HTMLElement>(null);
  const mobileBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 960px)");
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar) return;
    sidebar.inert = !guestMode && isMobile && !mobileOpen;
  }, [guestMode, isMobile, mobileOpen]);

  const closeMobile = useCallback(
    (restoreFocus = false) => {
      setMobileOpen((wasOpen) => {
        if (wasOpen && restoreFocus && isMobile) {
          queueMicrotask(() => mobileBtnRef.current?.focus());
        }
        return false;
      });
    },
    [isMobile],
  );

  const openMobile = useCallback(() => {
    setMobileOpen(true);
    queueMicrotask(() => {
      sidebarRef.current?.querySelector<HTMLButtonElement>(".side-tab")?.focus();
    });
  }, []);

  useEffect(() => {
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && mobileOpen) {
        closeMobile(true);
      }
    };
    document.addEventListener("keydown", onKeydown);
    return () => document.removeEventListener("keydown", onKeydown);
  }, [mobileOpen, closeMobile]);

  useEffect(() => {
    if (guestMode) setMobileOpen(false);
  }, [guestMode]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      writeStorage(SIDEBAR_KEY, next ? "1" : "0");
      return next;
    });
  };

  const handleSelectTab = (tab: TabName) => {
    closeMobile(false);
    onSelectTab(tab);
  };

  const collapseLabel = collapsed ? "Развернуть панель" : "Свернуть панель";

  return (
    <div class={collapsed ? "shell sidebar-collapsed" : "shell"}>
      {mobileOpen && !guestMode ? <div class="backdrop" onClick={() => closeMobile(true)} /> : null}

      {!guestMode ? (
        <aside ref={sidebarRef} id="sidebar" class={mobileOpen ? "sidebar open" : "sidebar"} aria-label="Навигация">
          <div class="sidebar-head">
            <div class="brand">
              <BrandMarkIcon size={18} />
              <span class="brand-name">GERDA</span>
            </div>
            <button
              type="button"
              class="btn-ghost btn-sm icon-only sidebar-toggle"
              aria-label={collapseLabel}
              aria-expanded={!collapsed}
              aria-controls="sidebar"
              title={collapseLabel}
              onClick={toggleCollapsed}
            >
              <SidebarIcon />
            </button>
          </div>

          <nav class="sidebar-nav" aria-label="Разделы отчётов">
            <div class="nav-group">
              <span class="nav-label">Отчёты</span>
              <button
                type="button"
                class={activeTab === "kpi" ? "side-tab active" : "side-tab"}
                aria-current={activeTab === "kpi" ? "page" : undefined}
                title="KPI менеджеров"
                onClick={() => handleSelectTab("kpi")}
              >
                <ChartIcon />
                <span>KPI менеджеров</span>
              </button>
              <button
                type="button"
                class={activeTab === "cdek" ? "side-tab active" : "side-tab"}
                aria-current={activeTab === "cdek" ? "page" : undefined}
                title="Стоимость СДЭК"
                onClick={() => handleSelectTab("cdek")}
              >
                <BoxIcon />
                <span>Стоимость СДЭК</span>
              </button>
              <button
                type="button"
                class={activeTab === "hangs" ? "side-tab active" : "side-tab"}
                aria-current={activeTab === "hangs" ? "page" : undefined}
                title="Зависания СДЭК"
                onClick={() => handleSelectTab("hangs")}
              >
                <ClockIcon />
                <span>Зависания СДЭК</span>
              </button>
            </div>

            {devMode ? (
              <div class="nav-group">
                <span class="nav-label">Диагностика</span>
                <button
                  type="button"
                  class={activeTab === "demo" ? "side-tab active" : "side-tab"}
                  aria-current={activeTab === "demo" ? "page" : undefined}
                  title="WebSocket"
                  onClick={() => handleSelectTab("demo")}
                >
                  <ActivityIcon />
                  <span>WebSocket</span>
                </button>
              </div>
            ) : null}
          </nav>

          <div class="sidebar-foot">
            <button
              type="button"
              class="btn-ghost btn-sm side-foot-btn"
              aria-label="Горячие клавиши"
              title="Горячие клавиши (?)"
              onClick={onOpenShortcuts}
            >
              <KeyboardIcon />
              <span>Клавиши</span>
              <kbd class="kbd-hint">?</kbd>
            </button>
            <button
              type="button"
              class="btn-ghost btn-sm side-foot-btn"
              aria-pressed={devMode}
              title="Показать диагностические инструменты"
              onClick={onToggleDevMode}
            >
              <CodeIcon />
              <span>Диагностика</span>
            </button>
          </div>
        </aside>
      ) : null}

      <div class="shell-main">
        <header class="topbar">
          <div class="topbar-left">
            {!guestMode ? (
              <button
                ref={mobileBtnRef}
                type="button"
                class="btn-ghost btn-sm icon-only mobile-only"
                aria-label="Открыть меню"
                aria-expanded={mobileOpen}
                aria-controls="sidebar"
                onClick={() => (mobileOpen ? closeMobile(true) : openMobile())}
              >
                <MenuIcon />
              </button>
            ) : null}
            {guestMode ? (
              <div class="brand">
                <BrandMarkIcon size={16} />
                <span class="brand-name">GERDA</span>
                <span class="slash" aria-hidden="true">
                  /
                </span>
              </div>
            ) : null}
            <h1 class="topbar-title">{TAB_TITLES[activeTab]}</h1>
            {guestMode ? <span class="badge badge-info">{`Гостевой доступ: ${guestLabel}`}</span> : null}
          </div>

          {topbarCenter}

          <div class="topbar-right">
            {topbarActions ? (
              <>
                <div class="topbar-group">{topbarActions}</div>
                <span class="topbar-divider" aria-hidden="true" />
              </>
            ) : null}
            <div class="topbar-group">
              <ThemeToggle onToggle={onToggleTheme} />
              {guestMode ? <span class="badge badge-neutral">Только просмотр</span> : null}
              <button type="button" class="btn-ghost btn-sm" onClick={onLogout}>
                {guestMode ? "Закрыть ссылку" : "Выйти"}
              </button>
            </div>
          </div>
        </header>

        <main class="container">{children}</main>
      </div>
    </div>
  );
}
