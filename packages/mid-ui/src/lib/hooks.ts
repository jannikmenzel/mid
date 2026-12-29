import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { errorMessage } from "./api";

export interface Query<T> {
  key: string;
  fn: () => Promise<T>;
}

const cache = new Map<string, unknown>();

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], key?: string) {
  const [data, setData] = useState<T | null>(() => (key && cache.has(key) ? (cache.get(key) as T) : null));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  const reload = useCallback(() => {
    const id = ++seq.current;
    setLoading(true);
    return fn()
      .then((d) => {
        if (key) cache.set(key, d);
        if (id === seq.current) {
          setData(d);
          setError(null);
        }
        return d;
      })
      .catch((e) => {
        if (id === seq.current) setError(errorMessage(e));
        return undefined;
      })
      .finally(() => {
        if (id === seq.current) setLoading(false);
      });
  }, deps);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, error, loading, reload, setData };
}

export function useQuery<T>(query: Query<T>) {
  return useAsync(query.fn, [query.key], query.key);
}

export function prefetch(list: Query<unknown>[]): Promise<void> {
  return Promise.all(list.map((q) => q.fn().then((data) => void cache.set(q.key, data)).catch(() => undefined))).then(() => undefined);
}

export function useRemembered<T extends string>(key: string, fallback: T, items?: readonly { value: T }[]): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      if (!items) return (stored as T | null) ?? fallback;
      return items.find((item) => item.value === stored)?.value ?? fallback;
    } catch {
      return fallback;
    }
  });
  const choose = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        return;
      }
    },
    [key],
  );
  return [value, choose];
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useRetained<T>(value: T | null): T | null {
  const last = useRef(value);
  if (value !== null) last.current = value;
  return last.current;
}

export function useTick(ms = 1000, enabled = true): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, enabled]);
  return now;
}

export function useFileDrop(onDrop: (paths: string[]) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(onDrop);
  latest.current = onDrop;
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "enter" || event.payload.type === "over") setDragging(true);
      else if (event.payload.type === "leave") setDragging(false);
      else if (event.payload.type === "drop") {
        setDragging(false);
        latest.current(event.payload.paths);
      }
    });
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, []);
  return dragging;
}
