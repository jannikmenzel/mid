import { useCallback, useEffect, useRef, useState } from "react";
import { dataChanged } from "@mid/ui";
import { api, type Refresh } from "./api";

const EVERY = 5_000;

export function useFolderWatch(path: string | undefined) {
  const seen = useRef<string | null>(null);
  const [missing, setMissing] = useState(0);
  const take = useCallback((found: Refresh) => {
    const changed = seen.current !== null && seen.current !== found.revision;
    seen.current = found.revision;
    setMissing(found.missing);
    if (changed) dataChanged();
  }, []);
  useEffect(() => {
    if (!path) return;
    seen.current = null;
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      await api.refreshVault().then(take, () => undefined);
      busy = false;
    };
    void check();
    const timer = setInterval(check, EVERY);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [path, take]);
  return { missing, take };
}
