import { useCallback, useEffect, useState } from "preact/hooks";

import { readStorage, writeStorage } from "../lib/storage";
import { MoonIcon, SunIcon } from "./Icons";

export type Theme = "dark" | "light";

export function useTheme(storageKey: string): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = readStorage(storageKey);
    return saved === "light" || saved === "dark" ? saved : "dark";
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writeStorage(storageKey, theme);
  }, [storageKey, theme]);

  const toggle = useCallback(() => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }, []);

  return [theme, toggle];
}

export function ThemeToggle({ onToggle }: { onToggle: () => void }) {
  return (
    <button
      type="button"
      class="btn-sm icon-only"
      aria-label="Переключить тему"
      title="Переключить тему"
      onClick={onToggle}
    >
      <SunIcon />
      <MoonIcon />
    </button>
  );
}
