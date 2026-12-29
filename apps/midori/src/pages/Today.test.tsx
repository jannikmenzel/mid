import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MomentProvider, ToastProvider, addDays, setSyncInfo, todayIso } from "@mid/ui";
import { type Today as Data } from "../lib/api";
import { AppContext } from "../lib/app";
import { targets } from "../lib/targets.fixture";
import { HealthTrend } from "../components/HealthTrend";
import Today from "./Today";

const { healthScore, weekReview, syncAll, weightTrend, getToday, addWater, deleteWater } = vi.hoisted(() => ({ healthScore: vi.fn(), weekReview: vi.fn(), syncAll: vi.fn(), weightTrend: vi.fn(), getToday: vi.fn(), addWater: vi.fn(), deleteWater: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, healthScore, weekReview, weightTrend, getToday, addWater, deleteWater } };
});

vi.mock("../lib/health", async (original) => ({ ...(await original<typeof import("../lib/health")>()), syncAll }));

const none = { sum: null, unknown: 0 };

const empty = (date: string): Data => ({
  date,
  entries: 0,
  eaten: { kcal: none, protein: none, carbs: none, fat: none },
  targets: targets({ date, kcal: null, reason: "no_profile", weight_g: null, weight_date: null }),
  water_ml: 0,
  last_water_id: null,
  steps: null,
  steps_source: null,
  active_kcal: null,
  active_kcal_source: null,
  workouts: [],
  weight_trend_g: null,
});

const full = (date: string): Data => ({
  ...empty(date),
  entries: 2,
  eaten: { kcal: { sum: 1900, unknown: 0 }, protein: { sum: 130, unknown: 0 }, carbs: { sum: 200.5, unknown: 1 }, fat: { sum: null, unknown: 2 } },
  targets: targets({ date, kcal: 2900, protein_g: 120, carbs_g: 250, fat_g: 70, water_ml: 2000, steps: 8000, weight_g: 80000, weight_date: "2026-02-27" }),
  water_ml: 700,
  last_water_id: "w2",
  steps: 5000,
  steps_source: "manual",
  active_kcal: 300,
  active_kcal_source: "health_connect",
  workouts: [{ id: "a", kind: "running", start_time: "18:05", minutes: 42, active_kcal: 312 }],
  weight_trend_g: 80500,
});

let days = 0;
const go = vi.fn();

function show(data: (date: string) => Data) {
  const day = `2026-04-${String(++days).padStart(2, "0")}`;
  getToday.mockImplementation(async (date: string) => data(date));
  const app = { route: "today", params: {}, go, day, setDay: () => {}, settings: {}, updateSettings: async () => true } as never;
  render(
    <AppContext.Provider value={app}>
      <ToastProvider>
        <Today />
      </ToastProvider>
    </AppContext.Provider>,
  );
  return day;
}

const block = async (name: string) => within(await screen.findByRole("group", { name }));
const press = async (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

beforeEach(() => {
  vi.clearAllMocks();
  weightTrend.mockResolvedValue([]);
  healthScore.mockResolvedValue([]);
  weekReview.mockImplementation(async (date: string) => ({ date, from: "2026-03-23", to: "2026-03-29", changes: [] }));
  syncAll.mockResolvedValue("downloaded");
  addWater.mockResolvedValue("w3");
  deleteWater.mockResolvedValue(undefined);
});

describe("Today", () => {
  it("shows the health over time with its parts", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, left: 0 } as DOMRect);
    const to = `2026-04-${String(days + 1).padStart(2, "0")}`;
    healthScore.mockImplementation(async () => [
      { date: addDays(to, -200), score: 10, steps: 10, sleep: 10, calories: null, water: null },
      { date: addDays(to, -2), score: 60, steps: 20, sleep: 100, calories: null, water: null },
      { date: to, score: 75, steps: 50, sleep: 100, calories: null, water: null },
    ]);
    show(full);
    const health = await block("Health");
    expect(health.getByText("75 %")).toBeTruthy();
    expect(health.getByText("+15 points")).toBeTruthy();
    fireEvent.pointerMove(screen.getByRole("img", { name: "Health" }), { clientX: 5 });
    const tip = within(screen.getByRole("img", { name: "Health" }).nextElementSibling as HTMLElement);
    expect(health.getByText("60 %")).toBeTruthy();
    expect(health.getByText("0 points")).toBeTruthy();
    expect(tip.queryByText("60 %")).toBeNull();
    expect(tip.getByText("20 %")).toBeTruthy();
    expect(tip.getByText("Water").textContent).toBe("Water-");
    fireEvent.pointerLeave(screen.getByRole("img", { name: "Health" }));
    expect(health.getByText("75 %")).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("gives every recorded day the same width in the health chart", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, left: 0 } as DOMRect);
    const part = { steps: 50, sleep: 50, calories: null, water: null };
    const to = `2026-04-${String(days + 1).padStart(2, "0")}`;
    healthScore.mockImplementation(async () => [
      { date: addDays(to, -20), score: 10, ...part },
      { date: addDays(to, -1), score: 60, ...part },
      { date: to, score: 75, ...part },
    ]);
    show(full);
    const health = await block("Health");
    fireEvent.pointerMove(screen.getByRole("img", { name: "Health" }), { clientX: 150 });
    expect(health.getByText("60 %")).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("sums up what changed in the last week", async () => {
    weekReview.mockImplementation(async (date: string) => ({
      date,
      from: "2026-03-23",
      to: "2026-03-29",
      changes: [
        { measure: "steps", value: 5000, before: 8000 },
        { measure: "workouts", value: 3, before: 1 },
        { measure: "weight", value: 79400, before: 80000 },
      ],
    }));
    show(full);
    expect(await screen.findByText("Week in review")).toBeTruthy();
    expect(screen.getByText("23/03 - 29/03")).toBeTruthy();
    const tile = (name: RegExp) => screen.getByRole("button", { name });
    expect(tile(/^Steps per day/).textContent).toBe("Steps per day5,000 instead of 8,000-3,000");
    expect(tile(/^Workouts/).textContent).toBe("Workouts3 instead of 1+2");
    expect(tile(/^Weight79/).textContent).toBe("Weight79.4 kg instead of 80 kg-0.6 kg");
    fireEvent.click(tile(/^Steps per day/));
    expect(go).toHaveBeenLastCalledWith("activity");
  });

  it("has no week in review without a noticeable change", async () => {
    show(full);
    await block("Calories");
    expect(weekReview).toHaveBeenCalled();
    expect(screen.queryByText("Week in review")).toBeNull();
  });

  it("leaves the running day out of the health chart", async () => {
    render(
      <ToastProvider>
        <HealthTrend date={todayIso()} />
      </ToastProvider>,
    );
    expect(await screen.findByText("Not enough data in this range")).toBeTruthy();
    expect(healthScore).toHaveBeenCalledWith("2000-01-01", addDays(todayIso(), -1));
  });

  it("adds water with one tap and reloads the day", async () => {
    const day = show(full);
    expect((await block("Water")).getByText("700")).toBeTruthy();
    const loads = getToday.mock.calls.length;
    await press("+250 ml");
    await press("+250 ml");
    expect(addWater.mock.calls).toEqual([[day, 250], [day, 250]]);
    expect(getToday.mock.calls.length).toBe(loads + 2);
  });

  it("celebrates the glass that reaches the water target", async () => {
    getToday.mockImplementation(async (date: string) => ({ ...full(date), water_ml: 1800 }));
    const app = { route: "today", params: {}, go, day: todayIso(), setDay: () => {}, settings: {}, updateSettings: async () => true } as never;
    render(
      <AppContext.Provider value={app}>
        <ToastProvider>
          <MomentProvider>
            <Today />
          </MomentProvider>
        </ToastProvider>
      </AppContext.Provider>,
    );
    await block("Water");
    await press("+250 ml");
    expect(await screen.findByText("Water target reached")).toBeTruthy();
  });

  it("undoes the last entry", async () => {
    show(full);
    await block("Water");
    await press("Undo");
    expect(deleteWater).toHaveBeenCalledWith("w2");
  });

  it("offers no undo without water and shows nothing made up", async () => {
    show(empty);
    expect((await block("Water")).getByText("0 ml")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    const calories = await block("Calories");
    expect(calories.getByText("0")).toBeTruthy();
    expect(calories.queryByText("No profile yet")).toBeNull();
    expect(calories.queryByRole("progressbar")).toBeNull();
    for (const name of ["Steps", "Weight"]) expect((await block(name)).getByText("-")).toBeTruthy();
    expect(screen.queryByText(/active$|^Workouts$/)).toBeNull();
  });

  it("shows the day against the targets", async () => {
    show(full);
    const calories = await block("Calories");
    expect(calories.getByText("1,900")).toBeTruthy();
    expect(screen.queryByText(/^(Workouts|Running)$/)).toBeNull();
    expect(calories.getByText("of 2,900 kcal")).toBeTruthy();
    expect((await block("Protein")).getByText("of 120 g")).toBeTruthy();
    expect(screen.getByText("Without value: Carbs (1), Fat (2)")).toBeTruthy();
    const fat = await block("Fat");
    expect(fat.getByText("-")).toBeTruthy();
    expect((await block("Water")).getByText("of 2,000 ml")).toBeTruthy();
    expect((await block("Steps")).getByText("of 8,000")).toBeTruthy();
    expect((await block("Steps")).getByText("300 kcal active")).toBeTruthy();
  });

  it("keeps quiet about a missing calorie target", async () => {
    show((date) => ({ ...full(date), targets: targets({ date, kcal: null, reason: "no_positive_target" }) }));
    const calories = await block("Calories");
    expect(calories.getByText("kcal")).toBeTruthy();
    expect(calories.queryByText("These values give no calorie target")).toBeNull();
  });

  it("leads from every block to its page", async () => {
    show(full);
    await block("Calories");
    for (const [name, route] of [[/^Calories/, "nutrition"], [/^Steps/, "activity"], [/^Weight/, "body"]] as const) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(go).toHaveBeenLastCalledWith(route);
    }
    expect(screen.queryByRole("button", { name: "Add food" })).toBeNull();
  });

  it("syncs from the header once a source is set up", async () => {
    show(full);
    await block("Calories");
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    act(() => setSyncInfo({ configured: true } as never));
    await press("Sync now");
    expect(syncAll).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Changes downloaded")).toBeTruthy();
    syncAll.mockRejectedValue(new Error("No connection"));
    await press("Sync now");
    expect(await screen.findByText("No connection")).toBeTruthy();
    act(() => setSyncInfo({ configured: false } as never));
  });
});
