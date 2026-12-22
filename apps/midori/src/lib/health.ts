import { useEffect, useSyncExternalStore } from "react";
import { IS_ANDROID, afterFirstSync, afterRunningSync, dataChanged, errorMessage, loadSyncInfo, syncError, syncNow, t, type SyncOutcome } from "@mid/ui";
import { api, type HealthImport, type HealthStatus } from "./api";

export interface HealthState {
  status: HealthStatus | null;
  last: (Omit<HealthImport, "status"> & { at: string }) | null;
  running: boolean;
  refused: boolean;
  error: string | null;
}

const AUTO_EVERY = 60_000;

export const connected = (s: HealthStatus | null) => s?.availability === "available" && (s.steps || s.active_calories || s.exercise || s.sleep || s.weight || s.body_fat);

export const complete = (s: HealthStatus | null) => s?.availability === "available" && s.steps && s.active_calories && s.exercise && s.sleep && s.weight && s.body_fat;

let state: HealthState = { status: null, last: null, running: false, refused: false, error: null };
const listeners = new Set<() => void>();
let queue = Promise.resolve();
let pending = 0;
let readAt = -Infinity;
let syncedAt = -Infinity;
let returning = false;

function set(patch: Partial<HealthState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useHealth = () => useSyncExternalStore(subscribe, () => state);

async function run() {
  try {
    const { status, ...result } = await api.healthImport();
    const reading = connected(status);
    if (!reading) readAt = -Infinity;
    set({ status, last: reading ? { ...result, at: new Date().toISOString() } : null, error: null });
    if (result.days + result.workouts + result.sleep + result.body > 0) dataChanged();
  } catch (e) {
    set({ error: errorMessage(e) });
  } finally {
    set({ running: --pending > 0 });
  }
}

export function importHealth(): Promise<void> {
  readAt = Date.now();
  pending++;
  set({ running: true });
  queue = queue.then(run);
  return queue;
}

const due = (at: number) => Date.now() - at >= AUTO_EVERY;

function autoImport() {
  if (due(readAt)) void importHealth();
}

async function syncFirst() {
  if (!due(syncedAt)) return;
  syncedAt = Date.now();
  await afterFirstSync();
  await afterRunningSync();
  if ((await loadSyncInfo())?.configured) await syncNow("auto");
}

async function syncFolder(): Promise<SyncOutcome> {
  await afterRunningSync();
  if (!(await loadSyncInfo())?.configured) {
    const error = syncError();
    if (error) throw new Error(error);
    return "up_to_date";
  }
  syncedAt = Date.now();
  const outcome = await syncNow("auto");
  if (!outcome) throw new Error(syncError() ?? t("Sync failed"));
  return outcome;
}

export async function syncAll(): Promise<SyncOutcome> {
  await afterFirstSync();
  const outcome = await syncFolder();
  if (!connected(state.status)) return outcome;
  await importHealth();
  if (state.error) throw new Error(state.error);
  if (!state.last || state.last.days + state.last.workouts + state.last.sleep + state.last.body === 0) return outcome;
  const uploaded = await syncFolder();
  return uploaded === "up_to_date" ? outcome : uploaded;
}

async function importOnReturn() {
  if (returning || !due(readAt)) return;
  returning = true;
  try {
    await syncFirst();
    if (due(readAt)) await importHealth();
  } finally {
    returning = false;
  }
}

export async function refreshHealth() {
  try {
    const status = await api.healthStatus();
    set({ status, refused: state.refused && !complete(status) });
  } catch (e) {
    set({ error: errorMessage(e) });
  }
}

export async function connectHealth() {
  set({ error: null, refused: false });
  try {
    const status = await api.healthConnect();
    set({ status, refused: !complete(status) });
    if (connected(status)) await importHealth();
  } catch (e) {
    set({ error: errorMessage(e) });
  }
}

export async function openHealthSettings() {
  try {
    await api.healthOpenSettings();
  } catch (e) {
    set({ error: errorMessage(e) });
  }
}

export function useHealthImport() {
  useEffect(() => {
    if (!IS_ANDROID) return;
    let active = true;
    void afterFirstSync().then(() => {
      if (active) autoImport();
    });
    const onVisibility = () => {
      if (document.visibilityState === "visible") void importOnReturn();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
