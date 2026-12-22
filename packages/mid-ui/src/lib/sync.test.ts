import { act, renderHook } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, test, vi } from "vitest";
import { afterRunningSync, loadSyncInfo, syncError, syncNow, useSyncStatus } from "./sync";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const info = { url: "http://nas:5005/app-sync/demo", user: "sync", has_password: true, configured: true, synced_at: "2026-11-27T18:00:00Z" };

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
