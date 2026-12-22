import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { healthImport, healthStatus, healthConnect, dataChanged, afterFirstSync, afterRunningSync, loadSyncInfo, syncNow } = vi.hoisted(() => ({
  afterRunningSync: vi.fn(),
  loadSyncInfo: vi.fn(),
  syncNow: vi.fn(),
  healthImport: vi.fn(),
  healthStatus: vi.fn(),
  healthConnect: vi.fn(),
  dataChanged: vi.fn(),
  afterFirstSync: vi.fn(),
}));

vi.mock("@mid/ui", async (original) => ({ ...(await original<typeof import("@mid/ui")>()), IS_ANDROID: true, dataChanged, afterFirstSync, afterRunningSync, loadSyncInfo, syncNow }));

vi.mock("./api", async (original) => {
  const mod = await original<typeof import("./api")>();
  return { ...mod, api: { ...mod.api, healthImport, healthStatus, healthConnect } };
});

const status = { availability: "available" as const, steps: true, active_calories: true, exercise: true, sleep: true, weight: true, body_fat: true };
const none = { ...status, steps: false, active_calories: false, exercise: false, sleep: false, weight: false, body_fat: false };
const result = { status, found: true, days: 0, workouts: 0, sleep: 0, body: 0 };

let health: typeof import("./health");
let visibility = "visible";

const show = (state: string) => {
  visibility = state;
  return act(async () => void document.dispatchEvent(new Event("visibilitychange")));
};
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility as DocumentVisibilityState);
  healthImport.mockResolvedValue(result);
  healthStatus.mockResolvedValue(status);
  afterFirstSync.mockResolvedValue(undefined);
  afterRunningSync.mockResolvedValue(undefined);
  loadSyncInfo.mockResolvedValue({ configured: true });
  syncNow.mockResolvedValue("up_to_date");
  health = await import("./health");
  return () => vi.useRealTimers();
});

describe("Health Connect import", () => {
  it("reads at start after the first sync", async () => {
    let done = () => {};
    afterFirstSync.mockReturnValue(new Promise<void>((resolve) => (done = resolve)));
    const hook = renderHook(() => health.useHealthImport());
    await wait(0);
    expect(healthImport).not.toHaveBeenCalled();
    await act(async () => done());
    expect(healthImport).toHaveBeenCalledTimes(1);
    hook.unmount();
  });

  it("reads again when the app becomes visible, at most once a minute", async () => {
    const hook = renderHook(() => health.useHealthImport());
    await wait(0);
    await show("hidden");
    await show("visible");
    await wait(59_000);
    await show("visible");
    expect(healthImport).toHaveBeenCalledTimes(1);
    await wait(1_000);
    await show("hidden");
    expect(healthImport).toHaveBeenCalledTimes(1);
    await show("visible");
    expect(healthImport).toHaveBeenCalledTimes(2);
    hook.unmount();
    await wait(60_000);
    await show("visible");
    expect(healthImport).toHaveBeenCalledTimes(2);
  });

  it("does not wait a minute while nothing is connected", async () => {
    healthImport.mockResolvedValue({ ...result, status: none, found: false });
    const hook = renderHook(() => health.useHealthImport());
    await wait(0);
    await show("visible");
    expect(healthImport).toHaveBeenCalledTimes(2);
    hook.unmount();
  });

  it("syncs before reading on return, not at start", async () => {
    let done = () => {};
    syncNow.mockReturnValue(new Promise<void>((resolve) => (done = resolve)));
    const hook = renderHook(() => health.useHealthImport());
    await wait(0);
    expect(syncNow).not.toHaveBeenCalled();
    await wait(60_000);
    await show("visible");
    expect(syncNow).toHaveBeenCalledExactlyOnceWith("auto");
    expect(healthImport).toHaveBeenCalledTimes(1);
    await act(async () => done());
    expect(healthImport).toHaveBeenCalledTimes(2);
    hook.unmount();
  });

  it("waits for a sync that is still running", async () => {
    let done = () => {};
    afterRunningSync.mockReturnValue(new Promise<void>((resolve) => (done = resolve)));
    const hook = renderHook(() => health.useHealthImport());
    await wait(60_000);
    await show("visible");
    expect(syncNow).not.toHaveBeenCalled();
    expect(healthImport).toHaveBeenCalledTimes(1);
    await act(async () => done());
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(healthImport).toHaveBeenCalledTimes(2);
    hook.unmount();
  });

  it("only reads without sync set up", async () => {
    loadSyncInfo.mockResolvedValue({ configured: false });
    const hook = renderHook(() => health.useHealthImport());
    await wait(60_000);
    await show("visible");
    expect(syncNow).not.toHaveBeenCalled();
    expect(healthImport).toHaveBeenCalledTimes(2);
    hook.unmount();
  });

  it("never returns twice at the same time", async () => {
    let done = () => {};
    syncNow.mockReturnValue(new Promise<void>((resolve) => (done = resolve)));
    const hook = renderHook(() => health.useHealthImport());
    await wait(60_000);
    await show("visible");
    await wait(120_000);
    await show("visible");
    expect(syncNow).toHaveBeenCalledTimes(1);
    await act(async () => done());
    expect(healthImport).toHaveBeenCalledTimes(2);
    hook.unmount();
  });

  it("syncs at most once a minute while nothing is connected", async () => {
    healthImport.mockResolvedValue({ ...result, status: none, found: false });
    const hook = renderHook(() => health.useHealthImport());
    await wait(0);
    await show("visible");
    await show("visible");
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(healthImport).toHaveBeenCalledTimes(3);
    await wait(60_000);
    await show("visible");
    expect(syncNow).toHaveBeenCalledTimes(2);
    hook.unmount();
  });

  it("reloads the views only after a change", async () => {
    await health.importHealth();
    expect(dataChanged).not.toHaveBeenCalled();
    healthImport.mockResolvedValue({ ...result, workouts: 1 });
    await health.importHealth();
    expect(dataChanged).toHaveBeenCalledTimes(1);
  });

  it("never reads twice at the same time", async () => {
    let done: (value: typeof result) => void = () => {};
    healthImport.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    const first = health.importHealth();
    const second = health.importHealth();
    await wait(0);
    expect(healthImport).toHaveBeenCalledTimes(1);
    done(result);
    await Promise.all([first, second]);
    expect(healthImport).toHaveBeenCalledTimes(2);
  });

  it("reads right after connecting", async () => {
    healthConnect.mockResolvedValue(status);
    await health.connectHealth();
    expect(healthImport).toHaveBeenCalledTimes(1);
  });

  it("does not read after a refusal", async () => {
    healthConnect.mockResolvedValue(none);
    await health.connectHealth();
    expect(healthImport).not.toHaveBeenCalled();
  });
});

describe("Sync from the header", () => {
  it("syncs only the folder without Health Connect", async () => {
    syncNow.mockResolvedValue("downloaded");
    expect(await health.syncAll()).toBe("downloaded");
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(healthImport).not.toHaveBeenCalled();
  });

  it("uploads what Health Connect brought in", async () => {
    await health.refreshHealth();
    healthImport.mockResolvedValue({ ...result, days: 2 });
    syncNow.mockResolvedValueOnce("up_to_date").mockResolvedValueOnce("uploaded");
    expect(await health.syncAll()).toBe("uploaded");
    expect(syncNow).toHaveBeenCalledTimes(2);
  });

  it("reads Health Connect without a sync folder", async () => {
    loadSyncInfo.mockResolvedValue({ configured: false });
    await health.refreshHealth();
    expect(await health.syncAll()).toBe("up_to_date");
    expect(healthImport).toHaveBeenCalledTimes(1);
    expect(syncNow).not.toHaveBeenCalled();
  });

  it("reports a failed sync", async () => {
    syncNow.mockResolvedValue(null);
    await expect(health.syncAll()).rejects.toThrow("Sync failed");
  });
});
