import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, todayIso } from "@mid/ui";
import { type NutrientRow } from "../lib/api";
import { AppContext } from "../lib/app";
import { targets } from "../lib/targets.fixture";
import Nutrients from "./Nutrients";

const { nutrientReport, getTargets } = vi.hoisted(() => ({ nutrientReport: vi.fn(), getTargets: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, nutrientReport, getTargets } };
});

const row = (key: string, group: string, name_en: string, patch: Partial<NutrientRow> = {}): NutrientRow => ({
  key,
  group,
  unit: "mg",
  name_en,
  name_de: name_en,
  sum: 7,
  average: 7,
  reference: 14,
  maximum: false,
  unknown: 0,
  entries: 8,
  ...patch,
});

const rows = [
  row("energy_kcal", "energy", "Energy"),
  row("iron", "mineral", "Iron", { unknown: 3 }),
  row("vitamin_c", "vitamin", "Vitamin C", { sum: null, average: null, unknown: 8 }),
  row("salt", "other", "Salt", { unit: "g", reference: 6, maximum: true }),
  row("omega_3", "fat", "Omega-3", { unit: "g", reference: 2.25 }),
];

const setDay = vi.fn();

function show(day = "2026-03-10") {
  const app = { route: "nutrients", params: {}, go: () => {}, day, setDay, settings: {}, updateSettings: async () => true } as never;
  render(
    <AppContext.Provider value={app}>
      <ToastProvider>
        <Nutrients />
      </ToastProvider>
    </AppContext.Provider>,
  );
}

const item = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

const choose = (label: string) => {
  fireEvent.click(screen.getAllByRole("button", { name: "Period" })[0]);
  fireEvent.click(within(screen.getByRole("option", { name: label })).getByRole("button"));
};

beforeEach(() => {
  vi.clearAllMocks();
  nutrientReport.mockResolvedValue(rows);
  getTargets.mockImplementation(async (date: string) => targets({ date }));
});

describe("Nutrients", () => {
  it("groups the nutrients and says plainly what is missing", async () => {
    show();
    await screen.findByText("Iron");
    expect(nutrientReport).toHaveBeenCalledWith("2026-03-10", "2026-03-10");
    for (const group of ["Vitamins", "Minerals", "Fats and others"]) expect(screen.getByText(group)).toBeTruthy();
    expect(screen.queryByText("Energy")).toBeNull();
    expect(item("Iron").textContent).toContain("of 14 mg");
    expect(item("Iron").textContent).toContain("7*of 14 mg");
    expect(item("Iron").querySelector('[role="progressbar"]')).toBeTruthy();
    expect(item("Vitamin C").textContent).toContain("-of 14 mg");
    expect(item("Vitamin C").textContent).not.toContain("0 mg");
    expect(item("Vitamin C").querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("0");
    expect(screen.getByText(/^\* Some foods have no value/)).toBeTruthy();
    expect(item("Salt").textContent).not.toContain("*");
    expect(item("Salt").textContent).toContain("max. 6 g");
  });

  it("averages over up to a year", async () => {
    show();
    await screen.findByText("Iron");
    choose("Avg. 7 days");
    expect(nutrientReport).toHaveBeenLastCalledWith("2026-03-04", "2026-03-10");
    expect(await screen.findAllByText("Avg. per day with entries")).toHaveLength(3);
    choose("Avg. 30 days");
    expect(nutrientReport).toHaveBeenLastCalledWith("2026-02-09", "2026-03-10");
    choose("Avg. 1 year");
    expect(nutrientReport).toHaveBeenLastCalledWith("2025-03-11", "2026-03-10");
    expect(await screen.findByText(/25 - .*26$/)).toBeTruthy();
  });

  it("names the whole period and moves by it", async () => {
    show();
    await screen.findByText("Iron");
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(setDay).toHaveBeenLastCalledWith("2026-03-09");
    choose("Avg. 7 days");
    expect(await screen.findByText(/4.* - .*10/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous period" }));
    expect(setDay).toHaveBeenLastCalledWith("2026-03-03");
    fireEvent.click(screen.getByRole("button", { name: "Next period" }));
    expect(setDay).toHaveBeenLastCalledWith("2026-03-17");
  });

  it("measures macros against the own target if there is one", async () => {
    nutrientReport.mockResolvedValue([...rows, row("protein", "macro", "Protein", { reference: 50, unit: "g" }), row("fat", "fat", "Fat", { reference: 70, unit: "g" })]);
    getTargets.mockImplementation(async (date: string) => targets({ date, protein_g: 150 }));
    show();
    await screen.findByText("Protein");
    expect(item("Protein").textContent).toContain("of 150 g");
    expect(item("Fat").textContent).toContain("of 70 g");
  });

  const red = (name: string) => item(name).querySelector(".text-neg") !== null;

  it("marks what is clearly too low or too high in red", async () => {
    nutrientReport.mockResolvedValue([
      ...rows,
      row("zinc", "mineral", "Zinc", { average: 7, reference: 10 }),
      row("iodine", "mineral", "Iodine", { average: 60, reference: 150 }),
      row("chromium", "mineral", "Chromium", { average: 2, reference: 40, unknown: 4 }),
      row("sugar", "macro", "Sugars", { average: 91, reference: 90, maximum: true }),
      row("protein", "macro", "Protein", { average: 90, reference: 50 }),
      row("fat", "fat", "Fat", { average: 140, reference: 70 }),
    ]);
    getTargets.mockImplementation(async (date: string) => targets({ date, fat_g: 100 }));
    show();
    await screen.findByText("Zinc");
    expect(["Zinc", "Iodine", "Chromium", "Sugars", "Protein", "Fat", "Vitamin C"].filter(red)).toEqual(["Iodine", "Sugars", "Fat"]);
  });

  it("does not call a day too low that is not over yet", async () => {
    nutrientReport.mockResolvedValue([...rows, row("iodine", "mineral", "Iodine", { average: 60, reference: 150 }), row("sugar", "macro", "Sugars", { average: 91, reference: 90, maximum: true })]);
    show(todayIso());
    await screen.findByText("Iodine");
    expect(["Iodine", "Sugars"].filter(red)).toEqual(["Sugars"]);
  });

  it("is empty without entries", async () => {
    nutrientReport.mockResolvedValue(rows.map((r) => ({ ...r, sum: null, average: null, unknown: 0, entries: 0 })));
    show();
    expect(await screen.findByText("Nothing logged yet")).toBeTruthy();
  });
});
