import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type Sleep as Data, type SleepSession } from "../lib/api";
import { AppContext } from "../lib/app";
import Sleep from "./Sleep";

const { listSleep, saveSleep, deleteSleep } = vi.hoisted(() => ({ listSleep: vi.fn(), saveSleep: vi.fn(), deleteSleep: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, listSleep, saveSleep, deleteSleep } };
});

const night: SleepSession = {
  id: "hc:a",
  date: "2026-03-05",
  start_time: "23:10",
  end_time: "06:40",
  minutes: 450,
  asleep_minutes: 430,
  deep_minutes: 90,
  light_minutes: 240,
  rem_minutes: 100,
  awake_minutes: 20,
  source: "health_connect",
  imported: true,
};
const nap: SleepSession = { ...night, id: "b", start_time: "13:00", end_time: "13:30", minutes: 30, asleep_minutes: 30, deep_minutes: null, light_minutes: null, rem_minutes: null, awake_minutes: null, source: "manual", imported: false };

const data = (from: string, to: string, sessions = [night, nap]): Data => ({
  from,
  to,
  days: sessions.length ? [{ date: "2026-03-05", asleep_minutes: sessions.reduce((sum, s) => sum + s.asleep_minutes, 0), deep_minutes: sessions[0].deep_minutes, light_minutes: sessions[0].light_minutes, rem_minutes: sessions[0].rem_minutes, awake_minutes: sessions[0].awake_minutes }] : [],
  sessions,
});

function show(params = {}) {
  const app = { route: "sleep", params, go: () => {}, day: "2026-03-05", setDay: () => {}, settings: {}, updateSettings: async () => true } as never;
  render(
    <AppContext.Provider value={app}>
      <ToastProvider>
        <Sleep />
      </ToastProvider>
    </AppContext.Provider>,
  );
}

const group = (label: string) => within(screen.getByRole("group", { name: label }));

beforeEach(() => {
  vi.clearAllMocks();
  listSleep.mockImplementation(async (from: string, to: string) => data(from, to));
  saveSleep.mockResolvedValue("b");
  deleteSleep.mockResolvedValue(undefined);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, left: 0 } as DOMRect);
});

describe("Sleep", () => {
  it("adds up the day and takes the times from the night", async () => {
    show();
    expect(await screen.findByText("7 h 40 min")).toBeTruthy();
    expect(group("Asleep").getByText("Avg. 7 h 40 min")).toBeTruthy();
    expect(group("Fell asleep").getByText("23:10")).toBeTruthy();
    expect(group("Woke up").getByText("06:40")).toBeTruthy();
    expect(screen.getByText("1 h 30 min")).toBeTruthy();
    expect(screen.getAllByText("Awake")).toHaveLength(1);
    expect(screen.getAllByText(/^Avg\. \d+ %$/)).toHaveLength(4);
    expect(screen.getByRole("img", { name: "Asleep" }).querySelectorAll('path[fill="var(--pos)"]')).toHaveLength(1);
  });

  it("rates the night at the top", async () => {
    show();
    expect(await screen.findByText("Slept well")).toBeTruthy();
    cleanup();
    listSleep.mockImplementation(async (from: string, to: string) => data(from, to, []));
    show();
    expect(await screen.findByText("No sleep recorded")).toBeTruthy();
  });

  it("labels the axis in whole hours", async () => {
    listSleep.mockImplementation(async (from: string, to: string) => data(from, to, [night]));
    show();
    await screen.findByRole("img", { name: "Asleep" });
    expect([...screen.getByRole("img", { name: "Asleep" }).querySelectorAll("text.tabular")].map((n) => n.textContent)).toEqual(["0 h", "3 h", "6 h", "9 h"]);
  });

  it("shows no phases where none are known", async () => {
    listSleep.mockImplementation(async (from: string, to: string) => data(from, to, [nap]));
    show();
    expect((await screen.findAllByText("30 min")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Deep")).toBeNull();
  });

  it("offers to add sleep on an empty day", async () => {
    listSleep.mockImplementation(async (from: string, to: string) => data(from, to, []));
    show();
    expect(await screen.findByText("No sleep in this range")).toBeTruthy();
    expect(screen.queryByText(/Avg/)).toBeNull();
    fireEvent.click(group("Asleep").getByText("-"));
    expect(screen.getByRole("dialog", { name: "Add sleep" })).toBeTruthy();
  });

  it("edits a night and keeps its id", async () => {
    show();
    await screen.findAllByText("23:10");
    fireEvent.click(group("Fell asleep").getByText("23:10"));
    const start = screen.getByRole("textbox", { name: "Fell asleep" });
    fireEvent.change(start, { target: { value: "23:30" } });
    fireEvent.blur(start);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveSleep).toHaveBeenCalledWith({ id: "hc:a", date: "2026-03-05", start_time: "23:30", end_time: "06:40" });
  });

  it("shows the average of the chosen range", async () => {
    listSleep.mockImplementation(async (from: string, to: string) => {
      const older = { ...night, id: "c", date: "2026-02-10", start_time: "00:10", asleep_minutes: 370, minutes: 390 };
      return { from, to, sessions: [older, night], days: [older, night] };
    });
    show();
    expect(await screen.findByText("Compared with Avg. 7 days")).toBeTruthy();
    expect(group("Asleep").getByText("Avg. 7 h 10 min")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "1M" }));
    expect(screen.getByText("Compared with Avg. 30 days")).toBeTruthy();
    expect(group("Asleep").getByText("Avg. 6 h 40 min")).toBeTruthy();
    expect(group("Fell asleep").getByText("Avg. 23:40")).toBeTruthy();
    expect(group("Woke up").getByText("Avg. 06:40")).toBeTruthy();
    expect(group("Fell asleep").getByText("23:10")).toBeTruthy();
  });

  it("opens with the range chosen last", async () => {
    show();
    await screen.findByText("Compared with Avg. 7 days");
    fireEvent.click(screen.getByRole("button", { name: "3M" }));
    cleanup();
    show();
    expect(await screen.findByText("Compared with Avg. 3 months")).toBeTruthy();
  });

  it("wants both times for a new entry", async () => {
    show({ new: "1" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveSleep).not.toHaveBeenCalled();
    expect(screen.getByText("Enter both times")).toBeTruthy();
  });
});
