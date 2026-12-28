import { useEffect, useRef, useSyncExternalStore } from "react";
import { api, errorMessage, type SyncInfo, type SyncMode, type SyncOutcome } from "./api";
import { t } from "./i18n";
import { dataChanged, useDataChanged } from "./events";

export interface SyncStatus {
  info: SyncInfo | null;
  running: boolean;
  conflict: boolean;
  error: string | null;
}

const DONE: Partial<Record<SyncOutcome, string>> = {
  up_to_date: t("Everything is up to date"),
  uploaded: t("Changes uploaded"),
  downloaded: t("Changes downloaded"),
};

export function doneMessage(outcome: SyncOutcome): string | undefined {
  return DONE[outcome];
}

let status: SyncStatus = { info: null, running: false, conflict: false, error: null };
const listeners = new Set<() => void>();

function set(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, () => status);
}

export function setSyncInfo(info: SyncInfo) {
  set({ info, conflict: false, error: null });
}

export function syncError(): string | null {
  return status.error;
}

export async function loadSyncInfo(): Promise<SyncInfo | null> {
  try {
    const info = await api.syncSettings();
    set({ info, error: null });
    return info;
  } catch (e) {
    set({ error: errorMessage(e) });
    return null;
  }
}

let settled = Promise.resolve();
let reloading = false;

function reloadViews() {
  reloading = true;
  try {
    dataChanged();
  } finally {
    reloading = false;
  }
}

export const afterRunningSync = () => settled;

export async function syncNow(mode: SyncMode = "auto", onDownloaded?: () => void): Promise<SyncOutcome | null> {
  if (status.running) return null;
  set({ running: true, error: null });
  let settle = () => {};
  settled = new Promise((resolve) => (settle = resolve));
  try {
    const report = await api.syncNow(mode);
    set({ info: report.info, conflict: report.outcome === "conflict" });
    if (report.outcome === "downloaded") {
      reloadViews();
      onDownloaded?.();
    }
    return report.outcome;
  } catch (e) {
    set({ error: errorMessage(e) });
    reloadViews();
    return null;
  } finally {
    set({ running: false });
    settle();
  }
}

export async function savePassphrase(passphrase: string, onDownloaded?: () => void): Promise<SyncOutcome | null> {
  if (!status.info) return null;
  const { url, user } = status.info;
  setSyncInfo(await api.saveSyncSettings({ url, user, password: null, passphrase }));
  return syncNow("auto", onDownloaded);
}

let firstSync: Promise<unknown> = Promise.resolve();

export const afterFirstSync = () => firstSync;

const CHANGE_DELAY = 10_000;

export function useAutoSync(onDownloaded: () => void, changeDelay = CHANGE_DELAY) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const queued = useRef(false);
  const run = async () => {
    clearTimeout(timer.current);
    if (status.info?.configured) await syncNow("auto", onDownloaded);
  };
  const enqueue = () => {
    if (queued.current) return;
    queued.current = true;
    settled = settled.then(() => {
      queued.current = false;
      return run();
    });
  };
  useDataChanged(() => {
    if (reloading) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(enqueue, changeDelay);
  });
  useEffect(() => {
    firstSync = loadSyncInfo().then(run).catch(() => {});
    document.addEventListener("visibilitychange", enqueue);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", enqueue);
    };
  }, []);
}
