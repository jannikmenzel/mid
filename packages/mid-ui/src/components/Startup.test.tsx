import { act, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isMasked, setMasked } from "../lib/privacy";
import { PIN_CHANGED } from "./LockScreen";
import { useAppLock, useAppSettings, useAppShortcuts, useRoutes } from "./Startup";

const mock = vi.hoisted(() => ({
  pin: true,
  lock: null as (() => void) | null,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (_event: string, handler: () => void) => {
    mock.lock = handler;
    return Promise.resolve(() => {
      mock.lock = null;
    });
  },
}));

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: { pinEnabled: () => Promise.resolve(mock.pin) },
}));

describe("useAppLock", () => {
  beforeEach(() => {
    mock.pin = true;
  });

  it("starts locked with a PIN and locks again on request", async () => {
    const { result } = renderHook(() => useAppLock());
    expect(result.current.locked).toBeNull();
    await waitFor(() => expect(result.current.locked).toBe(true));
    act(() => result.current.unlock());
    expect(result.current.locked).toBe(false);
    act(() => mock.lock?.());
    expect(result.current.locked).toBe(true);
  });

  it("stays open without a PIN, even when asked to lock", async () => {
    mock.pin = false;
    const { result } = renderHook(() => useAppLock());
    await waitFor(() => expect(result.current.locked).toBe(false));
    act(() => mock.lock?.());
    expect(result.current.locked).toBe(false);
    act(() => {
      window.dispatchEvent(new CustomEvent(PIN_CHANGED, { detail: true }));
    });
    act(() => mock.lock?.());
    expect(result.current.locked).toBe(true);
  });
});

describe("useAppShortcuts", () => {
  it("toggles the palette and hides amounts", () => {
    const palette = vi.fn();
    renderHook(() => useAppShortcuts(palette));
    setMasked(false);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(palette).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "H", ctrlKey: true, shiftKey: true });
    expect(isMasked()).toBe(true);
    fireEvent.keyDown(window, { key: "k" });
    expect(palette).toHaveBeenCalledTimes(1);
    setMasked(false);
  });

  it("leaves amounts alone in an app without hiding", () => {
    renderHook(() => useAppShortcuts(() => {}, { mask: false }));
    setMasked(false);
    fireEvent.keyDown(window, { key: "H", ctrlKey: true, shiftKey: true });
    expect(isMasked()).toBe(false);
  });
});

describe("useRoutes", () => {
  beforeEach(() => window.history.replaceState(null, ""));

  it("navigates and keeps one-shot params out of the history", () => {
    const { result } = renderHook(() => useRoutes<"home" | "list">("home", ["new"]));
    expect(result.current.route).toBe("home");
    act(() => result.current.go("list", { new: "1", filter: "a" }));
    expect(result.current.route).toBe("list");
    expect(result.current.params).toEqual({ new: "1", filter: "a" });
    expect(result.current.visit).toBe(1);
    expect(window.history.state).toMatchObject({ route: "list", params: { filter: "a" } });
  });
});

describe("useAppSettings", () => {
  const stored = () => ({ language: "en", check_updates: true, onboarded: false });

  it("loads the settings and reports errors", async () => {
    const load = vi.fn().mockResolvedValueOnce(stored());
    const { result } = renderHook(() => useAppSettings(load, vi.fn()));
    await waitFor(() => expect(result.current.settings?.onboarded).toBe(false));
    load.mockRejectedValueOnce(new Error("kaputt"));
    await act(() => result.current.reload());
    expect(result.current.error).toBe("kaputt");
  });

  it("saves changes one after another", async () => {
    let db = stored();
    const load = vi.fn(async () => db);
    const save = vi.fn(async (next: typeof db) => {
      db = next;
      return next;
    });
    const { result } = renderHook(() => useAppSettings(load, save));
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      const first = result.current.update({ check_updates: false });
      const second = result.current.update({ onboarded: true });
      expect(await Promise.all([first, second])).toEqual([true, true]);
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(db).toMatchObject({ check_updates: false, onboarded: true });
    expect(result.current.settings).toMatchObject({ check_updates: false, onboarded: true });
  });

  it("keeps the stored settings when saving fails", async () => {
    const load = vi.fn(async () => stored());
    const save = vi.fn().mockRejectedValue(new Error("voll"));
    const { result } = renderHook(() => useAppSettings(load, save));
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    let ok = true;
    await act(async () => {
      ok = await result.current.update({ onboarded: true });
    });
    expect(ok).toBe(false);
    expect(result.current.settings?.onboarded).toBe(false);
  });
});
