import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { setSyncInfo } from "../lib/sync";
import { SyncCard } from "./SyncCard";
import { SyncPassphrase } from "./SyncPassphrase";
import { ToastProvider } from "./ui";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const old = { url: "https://example.com/dav", user: "demo", has_password: true, configured: false, has_passphrase: false, needs_passphrase: true, synced_at: "2026-11-27T18:00:00Z" };
const ready = { ...old, configured: true, has_passphrase: true, needs_passphrase: false };

const show = (info: typeof old) => {
  act(() => setSyncInfo(info));
  render(
    <ToastProvider>
      <SyncPassphrase />
    </ToastProvider>,
  );
};

beforeEach(() => vi.mocked(invoke).mockReset());

it("asks a device that already syncs for a passphrase and syncs right away", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => (command === "sync_now" ? { outcome: "uploaded", info: ready } : ready));
  show(old);
  fireEvent.change(screen.getByLabelText("Passphrase"), { target: { value: "three green pears" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("sync_now", { mode: "auto" }));
  expect(invoke).toHaveBeenCalledWith("save_sync_settings", { input: { url: old.url, user: "demo", password: null, passphrase: "three green pears" } });
  await waitFor(() => expect(screen.queryByText("Sync is now encrypted")).toBeNull());
});

it("stays quiet with a passphrase and before the first sync", () => {
  show(ready);
  expect(screen.queryByText("Sync is now encrypted")).toBeNull();
  act(() => setSyncInfo({ ...old, needs_passphrase: false }));
  expect(screen.queryByText("Sync is now encrypted")).toBeNull();
});

it("tells when the first encrypted sync fails", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "sync_now") throw "The server is not reachable";
    return ready;
  });
  show(old);
  const field = screen.getByLabelText("Passphrase");
  fireEvent.change(field, { target: { value: "three green pears" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(await screen.findByText("The server is not reachable")).toBeTruthy();
});

it("shows the passphrase on request", () => {
  show(old);
  const field = screen.getByLabelText("Passphrase");
  expect(field.getAttribute("type")).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Show passphrase" }));
  expect(field.getAttribute("type")).toBe("text");
});

it("says in the settings that a passphrase is missing", () => {
  act(() => setSyncInfo(old));
  const { unmount } = render(<SyncCard />);
  expect(screen.getByText("Sync needs a passphrase")).toBeTruthy();
  unmount();
  act(() => setSyncInfo(ready));
  render(<SyncCard />);
  expect(screen.queryByText("Sync needs a passphrase")).toBeNull();
});
