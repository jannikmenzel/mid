import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { setSyncInfo } from "../lib/sync";
import { SyncCard } from "./SyncCard";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const old = { url: "https://example.com/dav", user: "demo", has_password: true, configured: false, has_passphrase: false, synced_at: null };
const ready = { ...old, configured: true, has_passphrase: true };

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  act(() => setSyncInfo(old));
  render(<SyncCard />);
});

it("syncs right after a passphrase was entered", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => (command === "sync_now" ? { outcome: "uploaded", info: ready } : ready));
  const field = screen.getByLabelText("Passphrase");
  fireEvent.change(field, { target: { value: "three green pears" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("sync_now", { mode: "auto" }));
  expect(invoke).toHaveBeenCalledWith("save_sync_settings", { input: { url: old.url, user: "demo", password: null, passphrase: "three green pears" } });
});

it("shows the passphrase on request", () => {
  const field = screen.getByLabelText("Passphrase");
  expect(field.getAttribute("type")).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Show passphrase" }));
  expect(field.getAttribute("type")).toBe("text");
});

it("disconnects the sync after a question", async () => {
  const off = { ...old, url: "", user: "", has_password: false };
  vi.mocked(invoke).mockResolvedValue(off);
  expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
  act(() => setSyncInfo(ready));
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(invoke).not.toHaveBeenCalledWith("save_sync_settings", expect.anything());
  const buttons = screen.getAllByRole("button", { name: "Disconnect" });
  fireEvent.click(buttons[buttons.length - 1]);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull());
  expect(invoke).toHaveBeenCalledWith("save_sync_settings", { input: { url: "", user: "", password: null, passphrase: null } });
  expect((screen.getByLabelText("User") as HTMLInputElement).value).toBe("");
});

it("asks before an empty address disconnects the sync", () => {
  act(() => setSyncInfo(ready));
  fireEvent.change(screen.getByLabelText("Folder address"), { target: { value: " " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText("Disconnect the sync?")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("save_sync_settings", expect.anything());
});

it("does not save without an address", () => {
  act(() => setSyncInfo({ ...old, url: "", user: "", has_password: false }));
  fireEvent.change(screen.getByLabelText("User"), { target: { value: "demo" } });
  expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
});
