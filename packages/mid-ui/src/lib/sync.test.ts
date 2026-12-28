import { act, renderHook } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, test, vi } from "vitest";
import { dataChanged } from "./events";
import { afterRunningSync, loadSyncInfo, syncError, syncNow, useAutoSync, useSyncStatus } from "./sync";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const info = { url: "http://nas:5005/app-sync/demo", user: "sync", has_password: true, configured: true, has_passphrase: true, needs_passphrase: false, synced_at: "2026-11-27T18:00:00Z" };

beforeEach(() => vi.mocked(invoke).mockReset());

test("a download reloads the data", async () => {
  vi.mocked(invoke).mockResolvedValueOnce({ outcome: "downloaded", info });
  const changed = vi.fn();
  window.addEventListener("mid:data-changed", changed);
  const reload = vi.fn();
  expect(await syncNow("auto", reload)).toBe("downloaded");
  expect(invoke).toHaveBeenCalledWith("sync_now", { mode: "auto" });
  expect(changed).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
  window.removeEventListener("mid:data-changed", changed);
});

test("a failed sync reloads the data, a merge may have changed it", async () => {
  vi.mocked(invoke).mockRejectedValueOnce("The server answered with error 507");
  const changed = vi.fn();
  window.addEventListener("mid:data-changed", changed);
  const reload = vi.fn();
  await act(async () => expect(await syncNow("auto", reload)).toBeNull());
  expect(changed).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  expect(syncError()).toBe("The server answered with error 507");
  window.removeEventListener("mid:data-changed", changed);
});

test("a conflict stays until one side is chosen", async () => {
  const { result } = renderHook(() => useSyncStatus());
  vi.mocked(invoke).mockResolvedValueOnce({ outcome: "conflict", info });
  await act(() => syncNow());
  expect(result.current.conflict).toBe(true);
  vi.mocked(invoke).mockResolvedValueOnce({ outcome: "uploaded", info });
  await act(() => syncNow("keep_local"));
  expect(invoke).toHaveBeenLastCalledWith("sync_now", { mode: "keep_local" });
  expect(result.current.conflict).toBe(false);
});

test("an unreachable NAS shows the error instead of throwing", async () => {
  const { result } = renderHook(() => useSyncStatus());
  vi.mocked(invoke).mockRejectedValueOnce("The NAS is not reachable");
  await act(async () => expect(await syncNow()).toBeNull());
  expect(result.current.error).toBe("The NAS is not reachable");
  expect(result.current.running).toBe(false);
});

test("a failing secure storage shows up as an error", async () => {
  vi.mocked(invoke).mockRejectedValueOnce("The secure storage of the system is not available");
  expect(await loadSyncInfo()).toBeNull();
  expect(syncError()).toBe("The secure storage of the system is not available");
});

test("a running sync can be waited for", async () => {
  await afterRunningSync();
  let finish = (_: unknown) => {};
  vi.mocked(invoke).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const running = syncNow();
  const settled = vi.fn();
  const waiting = afterRunningSync().then(settled);
  await Promise.resolve();
  expect(await syncNow()).toBeNull();
  expect(settled).not.toHaveBeenCalled();
  finish({ outcome: "uploaded", info });
  await waiting;
  expect(settled).toHaveBeenCalledOnce();
  await running;
});

const syncs = () => vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "sync_now").length;

async function autoSync(sync: () => Promise<unknown> = async () => ({ outcome: "uploaded", info }), changeDelay?: number) {
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "sync_now" ? sync() : info));
  const hook = renderHook(() => useAutoSync(() => {}, changeDelay));
  await act(() => vi.advanceTimersByTimeAsync(0));
  return hook;
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

test("auto sync bundles changes and runs again when the app comes back", async () => {
  vi.useFakeTimers();
  const { unmount } = await autoSync();
  expect(syncs()).toBe(1);
  dataChanged();
  await wait(6_000);
  dataChanged();
  await wait(6_000);
  expect(syncs()).toBe(1);
  await wait(4_000);
  expect(syncs()).toBe(2);
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(0);
  expect(syncs()).toBe(3);
  dataChanged();
  unmount();
  await wait(20_000);
  expect(syncs()).toBe(3);
  vi.useRealTimers();
});

test("an app can wait longer after changes", async () => {
  vi.useFakeTimers();
  const { unmount } = await autoSync(undefined, 120_000);
  dataChanged();
  await wait(119_000);
  expect(syncs()).toBe(1);
  await wait(1_000);
  expect(syncs()).toBe(2);
  unmount();
  vi.useRealTimers();
});

test("a failed auto sync does not start itself again", async () => {
  vi.useFakeTimers();
  const { unmount } = await autoSync(async () => {
    throw "The NAS is not reachable";
  });
  await wait(60_000);
  expect(syncs()).toBe(1);
  unmount();
  vi.useRealTimers();
});

test("a sync that falls into a running one runs once afterwards", async () => {
  vi.useFakeTimers();
  let finish = () => {};
  const { unmount } = await autoSync(() => new Promise((resolve) => (finish = () => resolve({ outcome: "uploaded", info }))));
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("visibilitychange"));
  const waited = vi.fn();
  void afterRunningSync().then(waited);
  await wait(0);
  expect(syncs()).toBe(1);
  finish();
  await wait(0);
  expect(syncs()).toBe(2);
  expect(waited).not.toHaveBeenCalled();
  finish();
  await wait(0);
  expect(syncs()).toBe(2);
  expect(waited).toHaveBeenCalledOnce();
  unmount();
  vi.useRealTimers();
});
