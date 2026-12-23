import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type Day } from "../lib/api";
import { targets } from "../lib/targets.fixture";
import { AppContext } from "../lib/app";
import Nutrition from "./Nutrition";

const { getFood, getDiary, copyDay, getTargets, diaryDays } = vi.hoisted(() => ({ getFood: vi.fn(), diaryDays: vi.fn(), getDiary: vi.fn(), copyDay: vi.fn(), getTargets: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, getFood, getDiary, copyDay, getTargets, diaryDays } };
});

const day = (date: string): Day => ({
  date,
  entries: [{ id: "e1", date, meal: "lunch", food_ref: "bls:F110100", name: "Apfel roh", amount_mg: 150000, kcal: 1234.4, protein: 0.5, carbs: 18, fat: null }],
  totals: {
    kcal: { sum: 1234.4, unknown: 0 },
    protein: { sum: 0.5, unknown: 0 },
    carbs: { sum: 18, unknown: 1 },
    fat: { sum: null, unknown: 1 },
  },
});

const setDay = vi.fn();

function show(date: string | null) {
  const app = { route: "nutrition", params: {}, go: () => {}, day: date, setDay, settings: {}, updateSettings: async () => true } as never;
  render(
    <AppContext.Provider value={app}>
      <ToastProvider>
        <Nutrition />
      </ToastProvider>
    </AppContext.Provider>,
  );
}

const total = (label: string) => within(screen.getByRole("group", { name: label }));

beforeEach(() => {
  vi.clearAllMocks();
  getDiary.mockImplementation(async (date: string) => day(date));
  copyDay.mockResolvedValue(1);
  diaryDays.mockResolvedValue([]);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, left: 0 } as DOMRect);
  getTargets.mockImplementation(async (date: string) => targets({ date, kcal: null, reason: "no_profile" }));
});

describe("Nutrition", () => {
  it("shows the totals and the meals of the day", async () => {
    show("2026-03-01");
    await screen.findByText("Apfel roh");
    expect(getDiary).toHaveBeenCalledWith("2026-03-01");
    expect(total("Calories").getByText("1,234 kcal")).toBeTruthy();
    expect(total("Left").getByText("No profile yet")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Energy from" })).toBeNull();
    expect(screen.getByText("Without value: Carbs (1), Fat (1)")).toBeTruthy();
    expect(screen.getByText("Lunch")).toBeTruthy();
    expect(screen.queryByText("Dinner")).toBeNull();
  });

  it("shows what is left, the protein per kilo and explains the target", async () => {
    getTargets.mockImplementation(async (date: string) => targets({ date, protein_g: 120, weight_g: 80000 }));
    show("2026-03-01");
    expect(await screen.findByText("1,666 kcal")).toBeTruthy();
    expect(total("Left").getByText("57 % of target")).toBeTruthy();
    expect(total("Calories").getByText("of 2,900 kcal")).toBeTruthy();
    expect(total("Protein per kg").getByText("of 1.5 g")).toBeTruthy();
    expect(total("Protein per kg").getByText("0 g")).toBeTruthy();
    fireEvent.click(screen.getByText("1,666 kcal"));
    expect(screen.getByText("Resting energy")).toBeTruthy();
  });

  it("says when the target is exceeded", async () => {
    getTargets.mockImplementation(async (date: string) => targets({ date, kcal: 1000 }));
    show("2026-03-01");
    await screen.findByText("234 kcal");
    expect(total("Over target").getByText("23 % of target")).toBeTruthy();
  });

  it("compares the day with the average of the chosen range", async () => {
    const totals = (kcal: number, protein: number, carbs: number, fat: number) => ({ kcal: { sum: kcal, unknown: 0 }, protein: { sum: protein, unknown: 0 }, carbs: { sum: carbs, unknown: 0 }, fat: { sum: fat, unknown: 0 } });
    getTargets.mockImplementation(async (date: string) => targets({ date }));
    getDiary.mockImplementation(async (date: string) => ({ ...day(date), totals: totals(2000, 100, 200, 80) }));
    diaryDays.mockResolvedValue([
      { date: "2026-02-10", entries: 1, totals: totals(1000, 40, 100, 40) },
      { date: "2026-03-01", entries: 1, totals: totals(2000, 100, 200, 80) },
    ]);
    show("2026-03-01");
    expect(await screen.findByText("Compared with Avg. 7 days")).toBeTruthy();
    expect(total("Calories").getByText("Avg. 2,000 kcal").className).toContain("max-sm:hidden");
    expect(total("Calories").getByText("of 2,900 kcal").className).not.toContain("max-sm:hidden");
    expect(total("Protein per kg").getByText("1.3 g")).toBeTruthy();
    expect(total("Energy from").getByText("21 %")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "1M" }));
    expect(total("Calories").getByText("Avg. 1,500 kcal")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Calories" })).toBeTruthy();
  });

  it("says that there is no calorie target", async () => {
    getTargets.mockImplementation(async (date: string) => targets({ date, kcal: null, reason: "no_weight" }));
    show("2026-03-01");
    fireEvent.click(await screen.findByText("1,234 kcal", { selector: "button *" }));
    expect(within(screen.getByRole("dialog")).getByText("Add a weight under Fitness")).toBeTruthy();
  });

  it("shows zero for a day without entries", async () => {
    const none = { sum: null, unknown: 0 };
    getDiary.mockResolvedValue({ date: "2026-03-02", entries: [], totals: { kcal: none, protein: none, carbs: none, fat: none } });
    show("2026-03-02");
    expect(await total("Calories").findByText("0 kcal")).toBeTruthy();
  });

  it("copies the day before, whole or one meal", async () => {
    const none = { sum: null, unknown: 0 };
    getDiary.mockImplementation(async (date: string) => (date === "2026-03-01" ? { date, entries: [], totals: { kcal: none, protein: none, carbs: none, fat: none } } : day(date)));
    show("2026-03-01");
    const [all, lunch, ...more] = await screen.findAllByRole("button", { name: "Like the day before" });
    expect(more).toHaveLength(0);
    fireEvent.click(all);
    expect(copyDay).toHaveBeenCalledWith("2026-02-28", "2026-03-01", null);
    expect(lunch.closest("li")!.textContent).toContain("Apfel roh");
    fireEvent.click(lunch);
    expect(copyDay).toHaveBeenLastCalledWith("2026-02-28", "2026-03-01", "lunch");
  });

  it("saves a meal with several entries as a dish", async () => {
    getDiary.mockImplementation(async (date: string) => {
      const one = day(date);
      return { ...one, entries: [one.entries[0], { ...one.entries[0], id: "second", name: "Brot", food_ref: "own:gone" }] };
    });
    show("2026-03-01");
    getFood.mockImplementation(async (food_ref: string) => {
      if (food_ref === "own:gone") throw new Error("Unknown food");
      return { food_ref, name: "Apfel roh", brand: null, portion_name: null, portion_mg: null, favourite: false, nutrients: { energy_kcal: 58 } };
    });
    fireEvent.click(await screen.findByRole("button", { name: "Save Lunch as dish" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("New dish")).toBeTruthy();
    expect(dialog.getByText("Apfel roh")).toBeTruthy();
    expect(dialog.queryByText("Brot")).toBeNull();
    expect(screen.getByText("No longer available: Brot")).toBeTruthy();
  });

  it("switches the day", async () => {
    show("2026-03-01");
    await screen.findByText("Apfel roh");
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(setDay).toHaveBeenCalledWith("2026-02-28");
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(setDay).toHaveBeenCalledWith("2026-03-02");
  });
});
