export const STORAGE_KEY = "gerda.db-ui.settings.v1";
export const HANGS_STORAGE_KEY = "gerda.db-ui.cdek-hangs.v1";
export const HANGS_WATCH_STORAGE_KEY = "gerda.db-ui.cdek-hangs.watchlist.v1";
export const TOKEN_KEY = "gerda.db-ui.token.v1";
export const THEME_KEY = "gerda.db-ui.theme.v1";
export const SIDEBAR_KEY = "gerda.db-ui.sidebar.v1";
export const DEV_KEY = "gerda.db-ui.dev.v1";
export const GUEST_PARAM = "g";

export type TabName = "kpi" | "cdek" | "hangs" | "demo";
export type HangsTabName = "check" | "watch" | "skipped" | "cron";

export const TAB_TITLES: Record<TabName, string> = {
  kpi: "KPI менеджеров",
  cdek: "Стоимость СДЭК",
  hangs: "Зависания СДЭК",
  demo: "Диагностика WebSocket",
};
