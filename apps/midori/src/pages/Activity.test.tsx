import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type Activity as Data } from "../lib/api";
import { AppContext } from "../lib/app";
import { targets } from "../lib/targets.fixture";
import Activity from "./Activity";

const { listActivity, getTargets, saveWorkout } = vi.hoisted(() => ({ listActivity: vi.fn(), getTargets: vi.fn(), saveWorkout: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, listActivity, getTargets, saveWorkout } };
});

const workout = { date: "2026-03-05", start_time: "18:05", minutes: 42, active_kcal: 300, note: null };

const data = (from: string, to: string): Data => ({
  from,
  to,
  days: [{ date: "2026-03-05", steps: 5000, steps_source: "manual", active_kcal: 301, active_kcal_source: "health_connect", manual: { steps: 5000, active_kcal: null } }],
  workouts: [
    { ...workout, id: "hc:a", kind: "running", source: "health_connect", imported: true },
    { ...workout, id: "hc:b", kind: "cycling", source: "manual", imported: true },
    { ...workout, id: "c", kind: "team_sport", source: "manual", imported: false },
  ],
});

function page(day: string) {
  const app = { route: "activity", params: {}, go: () => {}, day, setDay: () => {}, settings: {}, updateSettings: async () => true } as never;
  return (
    <AppContext.Provider value={app}>
      <ToastProvider>
        <Activity />
      </ToastProvider>
    </AppContext.Provider>
  );
}

const show = () => render(page("2026-03-05"));

const card = (label: string) => within(screen.getByRole("group", { name: label }));
const row = (title: string) => within(screen.getByRole("button", { name: title }).closest("li")!);

beforeEach(() => {
  vi.clearAllMocks();
  listActivity.mockImplementation(async (from: string, to: string) => data(from, to));
  saveWorkout.mockResolvedValue("c");
  getTargets.mockImplementation(async (date: string) => targets({ date }));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, left: 0 } as DOMRect);
});

describe("Activity", () => {
  it("shows the values of the day and the source of workouts", async () => {
    show();
    expect(await screen.findByText("5,000")).toBeTruthy();
    expect(listActivity).toHaveBeenCalledWith("2000-01-01", "2026-03-05");
    expect(card("Active calories").queryByText("Health Connect")).toBeNull();
    expect(row("Running").getByText("Health Connect")).toBeTruthy();
    expect(row("Cycling").getByText("Health Connect, edited")).toBeTruthy();
    expect(row("Team sport").getByText("Manual")).toBeTruthy();
  });

  it("shows the step target only where one is set", async () => {
    getTargets.mockImplementation(async (date: string) => targets({ date, steps: 8000 }));
    show();
    expect(await screen.findByText("of 8,000")).toBeTruthy();
    expect(getTargets).toHaveBeenCalledWith("2026-03-05");
    expect(card("Steps").getByText("of 8,000")).toBeTruthy();
  });

  it("measures active calories against the everyday activity of the profile", async () => {
    show();
    expect(await card("Active calories").findByText("of 700")).toBeTruthy();
    expect(card("Steps").queryByText(/^of /)).toBeNull();
  });

  it("shows no goal for active calories without a profile", async () => {
    getTargets.mockImplementation(async (date: string) => targets({ date, kcal: null, reason: "no_profile", resting_kcal: null, everyday_kcal: null }));
    show();
    expect(await screen.findByText("5,000")).toBeTruthy();
    expect(card("Active calories").queryByText(/^of /)).toBeNull();
  });

  it("draws a bar only for days with steps", async () => {
    show();
    const chart = await screen.findByRole("img", { name: "Steps" });
    expect(chart.querySelectorAll('path[fill="var(--pos)"]')).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "1M" }));
    expect(chart.querySelectorAll('path[fill="var(--pos)"]')).toHaveLength(1);
  });

  it.each([
    { screenName: "phone", desktop: false, all: 2 },
    { screenName: "desktop", desktop: true, all: 3 },
  ])("groups long ranges and shows averages on a $screenName", async ({ desktop, all }) => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: desktop && query.includes("min-width"), media: query }) as MediaQueryList);
    listActivity.mockImplementation(async (from: string, to: string) => ({
      ...data(from, to),
      days: ["2025-03-07", "2026-02-26", "2026-02-27", "2026-03-05"].map((date, i) => ({ ...data(from, to).days[0], date, steps: (i + 1) * 1000 })),
    }));
    vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, left: 0 } as DOMRect);
    show();
    const chart = await screen.findByRole("img", { name: "Steps" });
    const count = () => chart.querySelectorAll('path[fill="var(--pos)"]').length;
    expect(count()).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "3M" }));
    expect(count()).toBe(2);
    fireEvent.pointerMove(chart, { clientX: 345 });
    expect(await screen.findByText("Avg. per day")).toBeTruthy();
    expect(screen.getByText("3,500")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "1Y" }));
    expect(count()).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(count()).toBe(all);
  });

  it("keeps the old day on screen until the new one is there", async () => {
    const view = show();
    await screen.findByText("5,000");
    let finish = () => {};
    listActivity.mockImplementation((from: string, to: string) => new Promise((resolve) => (finish = () => resolve({ ...data(from, to), days: [], workouts: [] }))));
    view.rerender(page("2026-03-06"));
    expect(screen.getByText("5,000")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Running" }));
    expect(screen.queryByRole("textbox", { name: "Duration in minutes" })).toBeNull();
    await act(async () => finish());
    expect(screen.queryByText("5,000")).toBeNull();
    expect(screen.getByText("No workouts")).toBeTruthy();
  });

  it("does not show the old day when the new one fails", async () => {
    const view = show();
    await screen.findByText("5,000");
    listActivity.mockRejectedValue("broken");
    await act(async () => view.rerender(page("2026-03-06")));
    expect(screen.queryByText("5,000")).toBeNull();
    expect(screen.getByText("broken")).toBeTruthy();
  });

  it("edits a workout and keeps its id", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Running" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Duration in minutes" }), { target: { value: "30" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveWorkout).toHaveBeenCalledWith({ id: "hc:a", date: "2026-03-05", start_time: "18:05", minutes: 30, kind: "running", active_kcal: 300, note: null });
  });
});
