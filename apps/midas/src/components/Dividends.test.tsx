import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import type { DividendCalendar } from "../lib/api";
import { calendarYears, Dividends, monthLabel, trimMonths } from "./Dividends";

const mock = vi.hoisted(() => ({ dividendCalendar: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, ...mock } };
});

const calendar: DividendCalendar = {
  months: [
    { month: "2026-06", received_cents: 1_400, projected_cents: 0 },
    { month: "2026-12", received_cents: 0, projected_cents: 1_200 },
  ],
  items: [
    { date: "2026-06-20", security_id: "s", name: "Beispiel AG", status: "received", amount_cents: 1_400, per_share_micros: null, quantity: null, basis: null },
    { date: "2026-12-20", security_id: "s", name: "Beispiel AG", status: "projected", amount_cents: 1_200, per_share_micros: 600_000, quantity: 2_000_000_000, basis: "yahoo" },
    { date: "2027-06-20", security_id: "s", name: "Beispiel AG", status: "projected", amount_cents: 1_400, per_share_micros: 700_000, quantity: 2_000_000_000, basis: "yahoo" },
  ],
  received_cents: 1_400,
  expected_cents: 2_600,
  value_cents: 100_000,
  yield_pct: 3,
};

describe("Dividends", () => {
  beforeEach(() => {
    mock.dividendCalendar.mockResolvedValue(calendar);
  });

  it("lists expected dividends with the totals", async () => {
    render(
      <ToastProvider>
        <Dividends />
      </ToastProvider>,
    );
    expect((await screen.findAllByText("Expected")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Announced")).toBeNull();
    expect(screen.getByText("Received (1)")).toBeTruthy();
    expect(mock.dividendCalendar).toHaveBeenCalledWith(12);
  });

  it("shows the month's amounts on hover", async () => {
    render(
      <ToastProvider>
        <Dividends />
      </ToastProvider>,
    );
    const chart = await screen.findByRole("img", { name: "Dividends per month" });
    expect(screen.queryByText("Total")).toBeNull();
    fireEvent.pointerOver(chart.children[0]);
    expect(screen.getByText("Total")).toBeTruthy();
    expect(screen.getAllByText(/14[.,]00/).length).toBeGreaterThan(1);
    fireEvent.pointerLeave(chart);
    expect(screen.queryByText("Total")).toBeNull();
  });

  it("names the calendar of each year", async () => {
    render(
      <ToastProvider>
        <Dividends />
      </ToastProvider>,
    );
    expect(await screen.findByRole("list", { name: "Dividends per month 2026" })).toBeTruthy();
  });

  it("trims empty months at both ends", () => {
    const m = (month: string, received_cents: number, projected_cents = 0) => ({ month, received_cents, projected_cents });
    const months = [m("2026-07", 0), m("2026-08", 0), m("2026-09", 500), m("2026-10", 0), m("2026-11", 0, 300), m("2026-12", 0)];
    expect(trimMonths(months).map((x) => x.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(trimMonths([m("2026-07", 0)])).toEqual([]);
  });

  it("fills the calendar up to whole quarters per year", () => {
    const m = (month: string) => ({ month, received_cents: 100, projected_cents: 0 });
    const years = calendarYears([m("2026-11"), m("2026-12"), m("2027-01"), m("2027-02"), m("2027-03"), m("2027-04")]);
    expect(years.map((y) => [y.year, y.months.length])).toEqual([
      ["2026", 3],
      ["2027", 6],
    ]);
    expect(years[0].months[0]).toEqual({ month: "2026-10", received_cents: 0, projected_cents: 0 });
    expect(years[1].months[5].month).toBe("2027-06");
    expect(calendarYears([])).toEqual([]);
  });

  it("names months short", () => {
    expect(monthLabel("2026-12").length).toBeGreaterThan(0);
  });
});
