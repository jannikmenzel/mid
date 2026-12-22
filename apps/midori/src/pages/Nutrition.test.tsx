import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type Day } from "../lib/api";
import { targets } from "../lib/targets.fixture";
import { AppContext } from "../lib/app";
import Nutrition from "./Nutrition";

const { getDiary, copyDay, getTargets } = vi.hoisted(() => ({ getDiary: vi.fn(), copyDay: vi.fn(), getTargets: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, getDiary, copyDay, getTargets } };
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
  getTargets.mockImplementation(async (date: string) => targets({ date, kcal: null, reason: "no_profile" }));
});

describe("Nutrition", () => {
  it("shows the totals and the meals of the day", async () => {
    show("2026-03-01");
    await screen.findByText("Apfel roh");
    expect(getDiary).toHaveBeenCalledWith("2026-03-01");
    expect(total("Calories").getByText("1,234")).toBeTruthy();
    expect(total("Protein").getByText("0.5 g")).toBeTruthy();
    expect(total("Carbs").getByText("18 g")).toBeTruthy();
    expect(screen.getByText("Without value: Carbs (1), Fat (1)")).toBeTruthy();
    expect(total("Fat").getByText("-")).toBeTruthy();
    expect(screen.getByText("Lunch")).toBeTruthy();
    expect(screen.queryByText("Dinner")).toBeNull();
  });

  it("shows calories and macros against the target and explains it", async () => {
    getTargets.mockImplementation(async (date: string) => targets({ date, protein_g: 120 }));
    show("2026-03-01");
    expect(await total("Calories").findByText("of 2,900 kcal")).toBeTruthy();
    expect(total("Calories").getByRole("progressbar")).toBeTruthy();
    expect(total("Protein").getByText("of 120 g")).toBeTruthy();
    expect(total("Carbs").queryByRole("progressbar")).toBeNull();
    fireEvent.click(total("Calories").getByRole("button"));
    expect(screen.getByText("Resting energy")).toBeTruthy();
  });

  it("says that there is no calorie target", async () => {
    getTargets.mockImplementation(async (date: string) => targets({ date, kcal: null, reason: "no_weight" }));
    show("2026-03-01");
    fireEvent.click(await total("Calories").findByRole("button"));
    expect(within(screen.getByRole("dialog")).getByText("Add a weight under Fitness")).toBeTruthy();
  });

  it("shows zero for a day without entries", async () => {
    const none = { sum: null, unknown: 0 };
    getDiary.mockResolvedValue({ date: "2026-03-02", entries: [], totals: { kcal: none, protein: none, carbs: none, fat: none } });
    show("2026-03-02");
    expect(await total("Fat").findByText("0 g")).toBeTruthy();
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

  it("switches the day", async () => {
    show("2026-03-01");
    await screen.findByText("Apfel roh");
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(setDay).toHaveBeenCalledWith("2026-02-28");
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(setDay).toHaveBeenCalledWith("2026-03-02");
  });
});
