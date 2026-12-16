import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MomentProvider, ToastProvider } from "@mid/ui";
import { api, type Settings } from "../lib/api";
import { AppContext } from "../lib/nav";
import { MidasCard, RetentionCard } from "./Settings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: {
    retentionOverview: async () => ({
      documents: [{ id: "d1", name: "Old quote", retention_until: "2021-12-31" }],
      invoices: [],
      expenses: [
        { id: "e1", name: "Paper", retention_until: "2024-12-31" },
        { id: "e2", name: "Ink", retention_until: "2024-12-31" },
      ],
      customers: [],
    }),
    midasStatus: vi.fn(async () => ({ state: "missing", imported: 0, payments: 0 })),
    syncMidas: vi.fn(async () => ({ expenses: ["Figma"], invoices: ["RE-2026-001", "RE-2026-002"] })),
  },
}));

const settings = { base_currency: "EUR", retention: { receipts_years: 8, records_years: 10, letters_years: 6 } } as unknown as Settings;

describe("retention settings", () => {
  it("shows what may be deleted and saves changed periods", async () => {
    const updateSettings = vi.fn(async () => true);
    render(
      <ToastProvider>
        <MomentProvider>
          <AppContext.Provider value={{ route: "settings", params: {}, go: () => {}, settings, reloadSettings: async () => {}, updateSettings }}>
            <RetentionCard />
          </AppContext.Provider>
        </MomentProvider>
      </ToastProvider>,
    );
    expect(await screen.findByText(/1 document, 2 expenses/)).toBeTruthy();
    const receipts = screen.getByLabelText("Invoices and receipts") as HTMLInputElement;
    expect(receipts.value).toBe("8");
    fireEvent.change(receipts, { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    expect(updateSettings.mock.calls[0]).toEqual([expect.objectContaining({ retention: { receipts_years: 9, records_years: 10, letters_years: 6 } })]);
  });
});

describe("midas settings", () => {
  const renderCard = (midas: { enabled: boolean; since: string }) => {
    const updateSettings = vi.fn(async () => true);
    render(
      <ToastProvider>
        <MomentProvider>
          <AppContext.Provider value={{ route: "settings", params: {}, go: () => {}, settings: { ...settings, midas }, reloadSettings: async () => {}, updateSettings }}>
            <MidasCard />
          </AppContext.Provider>
        </MomentProvider>
      </ToastProvider>,
    );
    return updateSettings;
  };

  it("starts with the current year when switched on", async () => {
    const updateSettings = renderCard({ enabled: false, since: "" });
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    expect(updateSettings.mock.calls[0]).toEqual([{ midas: { enabled: true, since: `${new Date().getFullYear()}-01-01` } }]);
  });

  it("says when Midas is missing", async () => {
    renderCard({ enabled: true, since: "2026-01-01" });
    expect(await screen.findByText("Midas was not found on this computer.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Take over now" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("reports what a sync took over", async () => {
    vi.mocked(api.midasStatus).mockResolvedValue({ state: "found", imported: 3, payments: 0 });
    renderCard({ enabled: true, since: "2026-01-01" });
    expect(screen.getByText("Take over business expenses and income from Midas")).toBeTruthy();
    expect(screen.queryByText(/taken over so far/)).toBeNull();
    await waitFor(() => expect((screen.getByRole("button", { name: "Take over now" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Take over now" }));
    expect(await screen.findByText("1 expense taken over")).toBeTruthy();
    expect(await screen.findByText("2 invoices marked as paid")).toBeTruthy();
  });
});
