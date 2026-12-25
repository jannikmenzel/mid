import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, addDays, todayIso } from "@mid/ui";
import { type Measurement } from "../lib/api";
import { AppContext } from "../lib/app";
import Body from "./Body";

const { listMeasurements, weightTrend, weightGoal } = vi.hoisted(() => ({ listMeasurements: vi.fn(), weightTrend: vi.fn(), weightGoal: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, listMeasurements, weightTrend, weightGoal } };
});

const today = todayIso();
const goal = { date: today, target_weight_g: null, weight_g: 82400, change_g_per_week: null, reach_date: null, reached: false };
const row = (id: string, ago: number, weight_g: number): Measurement => ({
  id,
  date: addDays(today, -ago),
  time: null,
  weight_g,
  body_fat_permille: null,
  source: "manual",
  imported: false,
});

function show(day: string | null = null) {
  const app = { route: "body", params: {}, go: () => {}, day, setDay: () => {}, settings: {}, updateSettings: async () => true } as never;
  render(
    <AppContext.Provider value={app}>
      <ToastProvider>
        <Body />
      </ToastProvider>
    </AppContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, left: 0 } as DOMRect);
  listMeasurements.mockResolvedValue([row("a", 200, 90000), row("b", 30, 84000), row("c", 0, 82400)]);
  weightGoal.mockResolvedValue(goal);
  weightTrend.mockImplementation(async () => [{ date: today, weight_g: 82400, fat_mass_g: null }]);
});

describe("Body", () => {
  it("shows the latest value with its change", async () => {
    show();
    const weight = within(await screen.findByRole("group", { name: "Weight" }));
    expect(weight.getByText("82.4 kg")).toBeTruthy();
    expect(weight.getByText(/^-1\.6 kg since /)).toBeTruthy();
  });

  it("draws the trend over the full width, also when the data is shorter than the range", async () => {
    weightTrend.mockResolvedValue([
      { date: addDays(today, -60), weight_g: 84000, fat_mass_g: null },
      { date: addDays(today, -10), weight_g: 83000, fat_mass_g: null },
      { date: today, weight_g: 82400, fat_mass_g: null },
    ]);
    show();
    const line = async () => (await screen.findByRole("img", { name: "Weight trend" })).querySelectorAll("path")[1].getAttribute("d")!;
    expect(weightTrend).toHaveBeenLastCalledWith("2000-01-01", today);
    fireEvent.click(await screen.findByRole("button", { name: "1Y" }));
    expect(await line()).toMatch(/^M ?0[ ,]/);
    expect(await line()).toMatch(/360[ ,][\d.]+$/);
    expect(screen.getByText("-1.6 kg")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "1M" }));
    expect(await line()).toMatch(/^M ?0[ ,]/);
    expect(screen.getByText("-0.6 kg")).toBeTruthy();
  });

  it("shows the target weight with the month the trend leads to", async () => {
    weightGoal.mockResolvedValue({ ...goal, target_weight_g: 81000, reach_date: "2027-04-12" });
    show();
    expect(await screen.findByText("Target weight 81 kg")).toBeTruthy();
    expect(screen.getByText("At this trend in April 2027")).toBeTruthy();
  });

  it("gives no month without a trend", async () => {
    weightGoal.mockResolvedValue({ ...goal, target_weight_g: 60000 });
    show();
    expect(await screen.findByText("Target weight 60 kg")).toBeTruthy();
    expect(screen.queryByText(/^At this trend/)).toBeNull();
  });

  it("opens the measurement of the day", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Weight/ }));
    expect((screen.getByRole("textbox", { name: "Weight in kg" }) as HTMLInputElement).value).toBe("82.4");
  });

  it("shows the last values up to the chosen day", async () => {
    show(addDays(today, -10));
    const weight = within(await screen.findByRole("group", { name: "Weight" }));
    expect(weight.getByText("84 kg")).toBeTruthy();
    expect(weight.queryByText(/since/)).toBeNull();
    expect(within(screen.getByRole("group", { name: "Body fat" })).getByText("-")).toBeTruthy();
    expect(screen.queryByText("Measurements")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Weight/ }));
    expect((screen.getByRole("textbox", { name: "Weight in kg" }) as HTMLInputElement).value).toBe("");
  });

  it("shows the weight while the line also follows body fat", async () => {
    listMeasurements.mockResolvedValue([
      { ...row("a", 10, 80000), body_fat_permille: 250 },
      { ...row("b", 0, 80000), body_fat_permille: 230 },
    ]);
    weightTrend.mockResolvedValue([
      { date: addDays(today, -10), weight_g: 80000, fat_mass_g: 20000 },
      { date: today, weight_g: 80000, fat_mass_g: 18400 },
    ]);
    show();
    const line = (await screen.findByRole("img", { name: "Weight trend" })).querySelectorAll("path")[1].getAttribute("d")!;
    const heights = [...line.matchAll(/,([\d.]+)/g)].map((m) => Number(m[1]));
    expect(heights[heights.length - 1]).toBeGreaterThan(heights[0] + 50);
    expect(screen.getAllByText("80 kg")).toHaveLength(2);
    expect(screen.queryByText("18.4 kg")).toBeNull();
  });
});
