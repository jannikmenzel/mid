import { useEffect, useRef } from "react";
import { dataChanged } from "@mid/ui";
import { api } from "./api";

const EVERY = 5_000;

export function useExternalChanges() {
  const seen = useRef<number | null>(null);
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const version = await api.dataVersion().catch(() => null);
      if (version === null) return;
      const changed = seen.current !== null && seen.current !== version;
      seen.current = version;
      if (changed) dataChanged();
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
  }, []);
}
