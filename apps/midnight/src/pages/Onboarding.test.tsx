import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type Settings } from "../lib/api";
import { AppContext } from "../lib/nav";
import Onboarding from "./Onboarding";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

const settings = {
  language: "en",
  check_updates: true,
  onboarded: false,
  company_owner: "",
  company_name: "",
  company_address_line1: "",
  company_zip: "",
  company_city: "",
  company_country: "DE",
  company_email: "",
  base_currency: "EUR",
  small_business: false,
  invoice_note: "Thank you for your business.",
} as unknown as Settings;

const updateSettings = vi.fn(async (_patch: Partial<Settings>) => true);

const renderOnboarding = () =>
  render(
    <ToastProvider>
      <AppContext.Provider value={{ route: "overview", params: {}, go: () => {}, settings, reloadSettings: async () => {}, updateSettings }}>
        <Onboarding />
      </AppContext.Provider>
    </ToastProvider>,
  );

beforeEach(() => {
  updateSettings.mockClear();
  updateSettings.mockImplementation(async () => true);
});

test("walks through the company, tax and personal steps", async () => {
  renderOnboarding();
  expect(screen.getByRole("heading", { name: "Welcome to Midnight" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Let's go" }));

  expect(await screen.findByRole("heading", { name: "Company details" })).toBeTruthy();
  const next = () => screen.getByRole("button", { name: "Continue" });
  expect((next() as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Ada Lovelace" } });
  fireEvent.click(screen.getByRole("switch", { name: /Use my name as the company name/ }));
  fireEvent.click(next());
  await waitFor(() => expect(updateSettings).toHaveBeenCalledWith(expect.objectContaining({ company_owner: "Ada Lovelace", company_name: "Ada Lovelace", invoice_note: "Thank you for your business." })));

  expect(await screen.findByRole("heading", { name: "Tax and currency" })).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: /Small business under/ }));
  fireEvent.click(next());
  await waitFor(() => expect(updateSettings).toHaveBeenLastCalledWith({ base_currency: "EUR", small_business: true }));

  expect(await screen.findByRole("heading", { name: "A few settings" })).toBeTruthy();
  fireEvent.click(next());
  expect(await screen.findByRole("heading", { name: "Ready to go" })).toBeTruthy();
  await waitFor(() => expect(updateSettings).toHaveBeenLastCalledWith({ onboarded: true }), { timeout: 10000 });
}, 15000);

test("stays on the step when saving fails", async () => {
  updateSettings.mockImplementation(async () => false);
  renderOnboarding();
  fireEvent.click(screen.getByRole("button", { name: "Let's go" }));
  fireEvent.change(await screen.findByLabelText("Company name"), { target: { value: "Midnight Studio" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(updateSettings).toHaveBeenCalled());
  expect(screen.getByRole("heading", { name: "Company details" })).toBeTruthy();
});
