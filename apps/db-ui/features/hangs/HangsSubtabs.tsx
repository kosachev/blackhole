import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type { HangsTabName } from "../../constants";

export type HangsSubtabsProps = {
  activeSubtab: HangsTabName;
  checkCount: number | null;
  watchCount: number;
  skippedCount: number;
  cronEnabled: boolean;
  onSelect: (sub: HangsTabName) => void;
};

export function HangsSubtabs({
  activeSubtab,
  checkCount,
  watchCount,
  skippedCount,
  cronEnabled,
  onSelect,
}: HangsSubtabsProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(false);

  const syncOverflow = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const overflows = host.scrollWidth - host.clientWidth > 2;
    const atEnd = host.scrollLeft + host.clientWidth >= host.scrollWidth - 2;
    setHasOverflow(overflows && !atEnd);
  }, []);

  useEffect(() => {
    syncOverflow();
    window.addEventListener("resize", syncOverflow);
    return () => window.removeEventListener("resize", syncOverflow);
  }, [syncOverflow, checkCount, watchCount, skippedCount, activeSubtab]);

  function handleKeyDown(e: KeyboardEvent) {
    const host = hostRef.current;
    if (!host) return;
    const visibleTabs = [...host.querySelectorAll<HTMLButtonElement>(".top-subtab")];
    const currentIdx = visibleTabs.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIdx === -1) return;
    let nextIdx: number;
    if (e.key === "ArrowRight") nextIdx = (currentIdx + 1) % visibleTabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (currentIdx - 1 + visibleTabs.length) % visibleTabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = visibleTabs.length - 1;
    else return;
    e.preventDefault();
    const nextBtn = visibleTabs[nextIdx];
    nextBtn.focus();
    const target = nextBtn.dataset.subtab as HangsTabName | undefined;
    if (target) onSelect(target);
  }

  return (
    <div
      ref={hostRef}
      class={hasOverflow ? "top-subtabs has-overflow" : "top-subtabs"}
      role="tablist"
      aria-label="Подразделы зависаний СДЭК"
      onScroll={syncOverflow}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        data-subtab="check"
        class={activeSubtab === "check" ? "top-subtab active" : "top-subtab"}
        role="tab"
        aria-selected={activeSubtab === "check"}
        tabIndex={activeSubtab === "check" ? 0 : -1}
        onClick={() => onSelect("check")}
      >
        <span>Проверка</span>
        {checkCount !== null ? <span class="count-tag">{checkCount}</span> : null}
      </button>

      <button
        type="button"
        data-subtab="watch"
        class={activeSubtab === "watch" ? "top-subtab active" : "top-subtab"}
        role="tab"
        aria-selected={activeSubtab === "watch"}
        tabIndex={activeSubtab === "watch" ? 0 : -1}
        onClick={() => onSelect("watch")}
      >
        <span>На контроль</span>
        {watchCount > 0 ? <span class="count-tag">{watchCount}</span> : null}
      </button>

      {skippedCount > 0 ? (
        <button
          type="button"
          data-subtab="skipped"
          class={activeSubtab === "skipped" ? "top-subtab active" : "top-subtab"}
          role="tab"
          aria-selected={activeSubtab === "skipped"}
          tabIndex={activeSubtab === "skipped" ? 0 : -1}
          onClick={() => onSelect("skipped")}
        >
          <span>Без даты</span>
          <span class="count-tag">{skippedCount}</span>
        </button>
      ) : null}

      <button
        type="button"
        data-subtab="cron"
        class={activeSubtab === "cron" ? "top-subtab active" : "top-subtab"}
        role="tab"
        aria-selected={activeSubtab === "cron"}
        tabIndex={activeSubtab === "cron" ? 0 : -1}
        onClick={() => onSelect("cron")}
      >
        <span class={cronEnabled ? "status-dot on" : "status-dot"} aria-hidden="true" />
        <span class="sr-only">{cronEnabled ? "Автопроверка включена" : "Автопроверка выключена"}</span>
        <span>Расписание</span>
      </button>
    </div>
  );
}
