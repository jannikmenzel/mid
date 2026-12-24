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

function show() {
  const app = { route: "body", params: {}, go: () => {}, day: null, setDay: () => {}, settings: {}, updateSettings: async () => true } as never;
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
  weightTrend.mockImplementation(async () => [{ date: today, weight_g: 82400 }]);
});

describe("Body", () => {
  it("shows the latest value with its change", async () => {
    show();
    const weight = within(await screen.findByRole("group", { name: "Weight" }));
    expect(weight.getByText("82.4 kg")).toBeTruthy();
    expect(weight.getByText(/^-1\.6 kg since /)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Body fat" })).toBeNull();
  });

  it("draws the trend over the full width, also when the data is shorter than the range", async () => {
    weightTrend.mockResolvedValue([
      { date: addDays(today, -60), weight_g: 84000 },
      { date: addDays(today, -10), weight_g: 83000 },
      { date: today, weight_g: 82400 },
    ]);
    show();
    const line = async () => (await screen.findByRole("img", { name: "Weight" })).querySelectorAll("path")[1].getAttribute("d")!;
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
    expect(await screen.findByText("Target 81 kg")).toBeTruthy();
    expect(screen.getByText("At this trend in April 2027")).toBeTruthy();
  });

  it("gives no month without a trend", async () => {
    weightGoal.mockResolvedValue({ ...goal, target_weight_g: 60000 });
    show();
    expect(await screen.findByText("Target 60 kg")).toBeTruthy();
    expect(screen.queryByText(/^At this trend/)).toBeNull();
  });

  it("opens an entry from the list", async () => {
    show();
    fireEvent.click((await screen.findAllByRole("button", { name: /^\d\d\/\d\d\/\d{4}$/ }))[0]);
    expect((screen.getByRole("textbox", { name: "Weight in kg" }) as HTMLInputElement).value).toBe("82.4");
  });

  it("splits the list into pages of ten", async () => {
    listMeasurements.mockResolvedValue(Array.from({ length: 23 }, (_, i) => row(`m${i}`, 22 - i, 80000 + i)));
    show();
    const dates = () => screen.getAllByRole("button", { name: /^\d\d\/\d\d\/\d{4}$/ });
    expect(await screen.findByText("1 / 3")).toBeTruthy();
    expect(dates()).toHaveLength(10);
    expect((screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement).disabled).toBe(true);
    const next = screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement;
    fireEvent.click(next);
    fireEvent.click(next);
    expect(screen.getByText("3 / 3")).toBeTruthy();
    expect(dates()).toHaveLength(3);
    expect(next.disabled).toBe(true);
  });

  it("needs no pages for a short list", async () => {
    show();
    await screen.findByRole("group", { name: "Weight" });
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
  });

  it("names Health Connect as the source", async () => {
    listMeasurements.mockResolvedValue([row("a", 1, 84000), { ...row("hc:1", 0, 82400), source: "health_connect", imported: true }]);
    show();
    expect(await screen.findAllByText("Health Connect")).toHaveLength(1);
    expect(screen.queryByText("Manual")).toBeNull();
  });
});
