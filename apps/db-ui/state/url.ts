import { validIsoDay } from "../../shared/lib/format";
import type { HangsTabName, TabName } from "../constants";

export type KpiFilters = {
  from: string;
  to: string;
  manager: string;
};

export type InitialUrlState = {
  tab: TabName;
  hangsTab: HangsTabName;
  filters: KpiFilters;
  devFromUrl: boolean;
};

export function readInitialUrlState(guestMode: boolean, today: string): InitialUrlState {
  const search = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));

  let tab: TabName = "kpi";
  const rawTab = hash.get("tab");
  if (!guestMode && (rawTab === "kpi" || rawTab === "cdek" || rawTab === "hangs" || rawTab === "demo")) {
    tab = rawTab;
  }

  let hangsTab: HangsTabName = "check";
  const rawSub = hash.get("sub");
  if (rawSub === "check" || rawSub === "watch" || rawSub === "skipped" || rawSub === "cron") {
    hangsTab = rawSub;
  }

  const filters: KpiFilters = { from: today, to: today, manager: "" };
  const f = hash.get("from");
  const to = hash.get("to");
  if (validIsoDay(f) && validIsoDay(to) && f <= to) {
    filters.from = f;
    filters.to = to;
  }
  const mgr = hash.get("mgr");
  if (!guestMode && mgr) filters.manager = mgr;

  const devFromUrl = search.get("dev") === "1" || rawTab === "demo";
  return { tab, hangsTab, filters, devFromUrl };
}

export function writeUrlHash(params: {
  guestMode: boolean;
  activeTab: TabName;
  activeHangsTab: HangsTabName;
  filters: KpiFilters;
  today: string;
}): void {
  const hp = new URLSearchParams();
  if (!params.guestMode && params.activeTab !== "kpi") hp.set("tab", params.activeTab);
  if (!params.guestMode && params.activeTab === "hangs" && params.activeHangsTab !== "check") {
    hp.set("sub", params.activeHangsTab);
  }
  if (params.filters.from !== params.today || params.filters.to !== params.today) {
    hp.set("from", params.filters.from);
    hp.set("to", params.filters.to);
  }
  if (!params.guestMode && params.filters.manager) hp.set("mgr", params.filters.manager);
  const nextHash = hp.toString() ? `#${hp.toString()}` : "";
  if (location.hash !== nextHash) {
    history.replaceState(null, "", `${location.pathname}${location.search}${nextHash}`);
  }
}
