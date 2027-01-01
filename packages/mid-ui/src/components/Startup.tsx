import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, errorMessage, type CoreSettings } from "../lib/api";
import { navigateTo, startHistory, stepsBack, stepsForward, watchHistory, type RouteParams } from "../lib/history";
import { isLang, lang, setLang } from "../lib/i18n";
import { isMasked, setMasked } from "../lib/privacy";
import { dismissSplash } from "../lib/splash";
import { PIN_CHANGED } from "./LockScreen";
import { ErrorNote, useToast } from "./ui";

export function useAppSettings<S extends CoreSettings>(load: () => Promise<S>, save: (settings: S) => Promise<S>) {
  const [settings, setSettings] = useState<S | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const io = useRef({ load, save });
  io.current = { load, save };
  const latest = useRef<S | null>(null);
  const queue = useRef(Promise.resolve(true));

  const apply = useCallback((next: S) => {
    if (isLang(next.language) && next.language !== lang()) return setLang(next.language);
    latest.current = next;
    setSettings(next);
  }, []);

  const reload = useCallback(async () => {
    try {
      apply(await io.current.load());
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [apply]);

  const update = useCallback(
    (patch: Partial<S>) => {
      queue.current = queue.current.then(async () => {
        if (!latest.current) return false;
        try {
          apply(await io.current.save({ ...latest.current, ...patch }));
          return true;
        } catch (e) {
          toast.error(errorMessage(e));
          return false;
        }
      });
      return queue.current;
    },
    [apply, toast],
  );

  useEffect(() => {
    reload();
  }, [reload]);

  return { settings, error, reload, update };
}

export function useAppLock() {
  const [locked, setLocked] = useState<boolean | null>(null);
  const pinOn = useRef(false);

  useEffect(() => {
    api
      .pinEnabled()
      .then((on) => {
        pinOn.current = on === true;
        setLocked(on === true);
      })
      .catch(() => setLocked(false));
    const changed = (e: Event) => {
      pinOn.current = (e as CustomEvent<boolean>).detail;
    };
    window.addEventListener(PIN_CHANGED, changed);
    const lock = listen("app-lock", () => {
      if (pinOn.current) setLocked(true);
    });
    return () => {
      window.removeEventListener(PIN_CHANGED, changed);
      lock.then((stop) => stop());
    };
  }, []);

  const unlock = useCallback(() => setLocked(false), []);
  return { locked, unlock };
}

export function useAppShortcuts(togglePalette: () => void, { mask = true }: { mask?: boolean } = {}) {
  const toggle = useRef(togglePalette);
  toggle.current = togglePalette;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "k" && !e.shiftKey) {
        e.preventDefault();
        toggle.current();
      } else if (key === "h" && e.shiftKey && mask) {
        e.preventDefault();
        setMasked(!isMasked());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mask]);
}

export function useRoutes<R extends string>(home: R, oneShot: readonly string[] = [], deep = false) {
  const [state, setState] = useState<{ route: R; params: RouteParams; visit: number }>({ route: home, params: {}, visit: 0 });
  const once = useRef(new Set(oneShot));

  const show = useCallback((route: R, params: RouteParams) => setState((s) => ({ route, params, visit: s.visit + 1 })), []);
  const lasting = useCallback((params: RouteParams) => Object.fromEntries(Object.entries(params).filter(([k]) => !once.current.has(k))), []);

  const go = useCallback(
    (route: R, params: RouteParams = {}) => {
      navigateTo(route, lasting(params), deep);
      show(route, params);
    },
    [show, lasting, deep],
  );

  useEffect(() => startHistory(home, (route, params) => show(route as R, lasting(params))), [home, show, lasting]);

  return { ...state, go };
}

export const useHistorySteps = () => ({ back: useSyncExternalStore(watchHistory, stepsBack), forward: useSyncExternalStore(watchHistory, stepsForward) });

export function useSplash(ready: boolean): boolean {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    dismissSplash().then(() => {
      if (live) setGone(true);
    });
    return () => {
      live = false;
    };
  }, [ready]);
  return gone;
}

export function LoadError({ message }: { message: string }) {
  return (
    <div className="mx-auto max-w-md p-6 pt-14">
      <div className="fixed inset-x-0 top-0 h-12" data-tauri-drag-region />
      <ErrorNote message={message} />
    </div>
  );
}
