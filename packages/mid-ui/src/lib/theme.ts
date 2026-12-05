import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";

const KEY = "theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function read(): Theme {
  try {
    const stored = localStorage.getItem(KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

let theme = read();
let systemDark = Boolean(window.matchMedia?.(DARK_QUERY)?.matches);
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setTheme(next: Theme) {
  theme = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    return notify();
  }
  notify();
}

export function useTheme(): [Theme, (next: Theme) => void] {
  return [useSyncExternalStore(subscribe, () => theme), setTheme];
}

export function useDarkMode(): boolean {
  const [current] = useTheme();
  const system = useSyncExternalStore(subscribe, () => systemDark);
  const dark = current === "dark" || (current === "system" && system);

  useEffect(() => {
    const reread = () => {
      const next = read();
      if (next === theme) return;
      theme = next;
      notify();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) reread();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", reread);
    const mq = window.matchMedia?.(DARK_QUERY);
    const onChange = (e: MediaQueryListEvent) => {
      systemDark = e.matches;
      notify();
    };
    mq?.addEventListener?.("change", onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", reread);
      mq?.removeEventListener?.("change", onChange);
    };
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("theme-switching");
    root.classList.toggle("dark", dark);
    const id = requestAnimationFrame(() => root.classList.remove("theme-switching"));
    return () => cancelAnimationFrame(id);
  }, [dark]);

  return dark;
}
