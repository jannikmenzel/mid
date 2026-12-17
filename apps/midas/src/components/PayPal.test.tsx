import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type Account, type PaypalInfo } from "../lib/api";
import { PaypalCard, usePaypalAutoSync } from "./PayPal";

const mock = vi.hoisted(() => ({
  paypalInfo: vi.fn(),
  savePaypal: vi.fn(),
  deletePaypal: vi.fn(),
  paypalSync: vi.fn(),
  listAccounts: vi.fn(),
  saveAccount: vi.fn(),
}));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, ...mock } };
});

const account = (id: string, name: string, kind: Account["kind"]): Account => ({
  id,
  name,
  kind,
  institution: null,
  iban: null,
  currency: "EUR",
  opening_balance_cents: 0,
  color: "#a3842c",
  in_net_worth: true,
  archived: false,
  business: false,
  balance_cents: 0,
  transaction_count: 0,
});

const connected: PaypalInfo = {
  host: "imap.example.org",
  port: 993,
  user: "kim@example.org",
  folder: "INBOX",
  account_id: "pp",
  has_password: true,
  synced_at: null,
  error: null,
};

const synced = { account_id: "pp", imported: 3, duplicates: 0, other_currency: 0, unverified: 1, new_ids: [] };

const card = () =>
  render(
    <ToastProvider>
      <PaypalCard />
    </ToastProvider>,
  );

describe("PayPal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.listAccounts.mockResolvedValue([account("giro", "Girokonto", "checking"), account("depot", "Depot", "depot")]);
    mock.paypalSync.mockResolvedValue(synced);
  });

  it("connects a mailbox to a new PayPal account and fetches it", async () => {
    mock.paypalInfo.mockResolvedValue(null);
    mock.saveAccount.mockResolvedValue("pp");
    mock.savePaypal.mockResolvedValue(connected);
    card();
    fireEvent.change(await screen.findByPlaceholderText("imap.gmail.com"), { target: { value: "imap.example.org" } });
    fireEvent.change(screen.getByPlaceholderText("name@example.org"), { target: { value: "kim@example.org" } });
    fireEvent.change(screen.getByPlaceholderText("App password"), { target: { value: "geheim" } });
    fireEvent.click(screen.getByRole("button", { name: "PayPal account" }));
    expect(screen.queryByRole("button", { name: "Depot" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Create new account" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(mock.saveAccount).toHaveBeenCalledWith(expect.objectContaining({ name: "PayPal", kind: "checking", institution: "PayPal" })));
    await waitFor(() =>
      expect(mock.savePaypal).toHaveBeenCalledWith({ host: "imap.example.org", user: "kim@example.org", password: "geheim", folder: null, account_id: "pp" }),
    );
    await waitFor(() => expect(mock.paypalSync).toHaveBeenCalled());
    expect(await screen.findByText("PayPal: 3 new bookings")).toBeTruthy();
    expect(await screen.findByText("PayPal: 1 mail without a valid signature was skipped")).toBeTruthy();
  });

  it("shows the saved login and disconnects", async () => {
    mock.paypalInfo.mockResolvedValue({ ...connected, port: 1993, error: "Anmeldung fehlgeschlagen" });
    mock.listAccounts.mockResolvedValue([account("pp", "PayPal", "checking")]);
    card();
    expect(((await screen.findByPlaceholderText("imap.gmail.com")) as HTMLInputElement).value).toBe("imap.example.org:1993");
    expect(screen.getByText("Anmeldung fehlgeschlagen")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fetch" }));
    await waitFor(() => expect(mock.paypalSync).toHaveBeenCalledTimes(1));
    const disconnect = screen.getByText("Disconnect").closest("button")!;
    fireEvent.click(disconnect);
    fireEvent.click(disconnect);
    await waitFor(() => expect(mock.deletePaypal).toHaveBeenCalled());
  });

  it("keeps typed input when a sync reloads the same settings", async () => {
    mock.paypalInfo.mockResolvedValue(connected);
    mock.listAccounts.mockResolvedValue([account("pp", "PayPal", "checking")]);
    card();
    const host = (await screen.findByPlaceholderText("imap.gmail.com")) as HTMLInputElement;
    await act(async () => {});
    fireEvent.change(host, { target: { value: "imap.example.net" } });
    mock.paypalInfo.mockResolvedValue({ ...connected });
    await act(async () => {
      window.dispatchEvent(new Event("paypal-changed"));
    });
    await waitFor(() => expect(mock.paypalInfo).toHaveBeenCalledTimes(2));
    expect(host.value).toBe("imap.example.net");
  });

  it("creates the new account only once when connecting fails", async () => {
    mock.paypalInfo.mockResolvedValue(null);
    mock.saveAccount.mockResolvedValue("pp");
    mock.savePaypal.mockRejectedValueOnce(new Error("Anmeldung fehlgeschlagen")).mockResolvedValue(connected);
    card();
    fireEvent.change(await screen.findByPlaceholderText("imap.gmail.com"), { target: { value: " imap.example.org " } });
    fireEvent.change(screen.getByPlaceholderText("name@example.org"), { target: { value: "kim@example.org" } });
    fireEvent.change(screen.getByPlaceholderText("App password"), { target: { value: "geheim" } });
    fireEvent.click(screen.getByRole("button", { name: "PayPal account" }));
    fireEvent.click(await screen.findByRole("button", { name: "Create new account" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("Anmeldung fehlgeschlagen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(mock.savePaypal).toHaveBeenCalledTimes(2));
    expect(mock.saveAccount).toHaveBeenCalledTimes(1);
    expect(mock.savePaypal).toHaveBeenLastCalledWith(expect.objectContaining({ host: "imap.example.org", account_id: "pp" }));
  });

  it("fetches on start unless it already did today", async () => {
    const Start = () => {
      usePaypalAutoSync(true);
      return null;
    };
    const start = () =>
      render(
        <ToastProvider>
          <Start />
        </ToastProvider>,
      );
    mock.paypalInfo.mockResolvedValue({ ...connected, synced_at: new Date().toISOString() });
    start();
    await waitFor(() => expect(mock.paypalInfo).toHaveBeenCalled());
    await act(async () => {});
    expect(mock.paypalSync).not.toHaveBeenCalled();
    mock.paypalInfo.mockResolvedValue({ ...connected, synced_at: "2026-01-01T08:00:00Z" });
    start();
    await waitFor(() => expect(mock.paypalSync).toHaveBeenCalledTimes(1));
  });
});
