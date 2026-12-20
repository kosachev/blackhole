import { GarbageCollector } from "./garbage-collector";

type Page = { destructor(): void };
type Pages = Record<"leads/detail" | "contacts/detail" | "leads/pipeline", (id: number) => Page>;

type Browser = {
  location: { pathname: string };
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(id: number): void;
};

export function createNavigation(browser: Browser, pages: Pages) {
  const gc = new GarbageCollector();
  let lastPath: string | undefined;
  let pending: number | undefined;

  function sync(refreshPipeline = false) {
    // Read both entity and ID from one URL snapshot. CRM state can lag behind navigation.
    const path = browser.location.pathname.replace(/\/$/, "");
    const match = /^\/(leads\/detail|contacts\/detail|leads\/pipeline)\/(\d+)$/.exec(path);
    const pipeline = match?.[1] === "leads/pipeline";
    if (path === lastPath && !(refreshPipeline && pipeline)) return;
    lastPath = path;
    if (pending !== undefined) browser.clearTimeout(pending);
    pending = undefined;
    gc.clean();

    if (!match) return;
    const id = Number(match[2]);
    if (!Number.isSafeInteger(id) || id <= 0) return;

    pending = browser.setTimeout(
      () => {
        pending = undefined;
        if (browser.location.pathname.replace(/\/$/, "") !== path) {
          sync();
          return;
        }
        gc.push(pages[match[1] as keyof Pages](id));
      },
      pipeline ? 1000 : 2000,
    );
  }

  return sync;
}
