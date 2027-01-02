import type { ComponentChildren } from "preact";

import { SortIcon } from "./Icons";

export type SortHeaderProps<K extends string> = {
  sortKey: K;
  activeKey: K | "";
  dir: 1 | -1;
  numeric?: boolean;
  onSort: (key: K) => void;
  children: ComponentChildren;
};

export function SortHeader<K extends string>({
  sortKey,
  activeKey,
  dir,
  numeric = false,
  onSort,
  children,
}: SortHeaderProps<K>) {
  const isActive = activeKey === sortKey;
  const sortDir = isActive ? (dir === 1 ? "asc" : "desc") : null;
  return (
    <th class={numeric ? "number" : undefined} aria-sort={isActive ? (dir === 1 ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        class={numeric ? "sort-btn num" : "sort-btn"}
        data-dir={sortDir ?? undefined}
        onClick={() => onSort(sortKey)}
      >
        {children}
        <SortIcon dir={sortDir} />
      </button>
    </th>
  );
}
