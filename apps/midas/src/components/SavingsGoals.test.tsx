import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { monthLabel, ToastProvider } from "@mid/ui";
import { type SavingsGoal, type SavingsGoals as Goals } from "../lib/api";
import { SavingsGoals, expectedNote, goalStatus } from "./SavingsGoals";

const { savingsGoals, saveSavingsGoal, deleteSavingsGoal, netWorthHistory } = vi.hoisted(() => ({
  savingsGoals: vi.fn(),
  saveSavingsGoal: vi.fn(async () => "new-id"),
  deleteSavingsGoal: vi.fn(async () => {}),
  netWorthHistory: vi.fn(async () => []),
}));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, savingsGoals, saveSavingsGoal, deleteSavingsGoal, netWorthHistory } };
});

const goal = (over: Partial<SavingsGoal> = {}): SavingsGoal => ({
  id: "trip",
  name: "Urlaub",
  target_cents: 1_000_000,
  target_date: null,
  remaining_cents: 600_000,
  progress: 0.4,
  reached: false,
  eta: "2026-07-15",
  needed_monthly_cents: null,
  on_track: null,
  ...over,
});

const overview = (goals: SavingsGoal[]): Goals => ({ net_worth_cents: 400_000, monthly_change_cents: 100_000, goals });

function show() {
  render(
    <ToastProvider>
      <SavingsGoals />
    </ToastProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

describe("goalStatus", () => {
  it("says whether a goal is reached, too slow or when it arrives", () => {
    expect(goalStatus(goal({ reached: true, remaining_cents: 0 }))).toEqual({ label: "Reached", tone: "pos" });
    expect(goalStatus(goal({ target_date: "2026-04-15", on_track: false })).tone).toBe("warn");
    expect(goalStatus(goal()).label).toBe(monthLabel(goal().eta!.slice(0, 7)));
    expect(goalStatus(goal({ eta: null }))).toEqual({ label: null, tone: "fg" });
  });
});

describe("expectedNote", () => {
  const now = new Date(2026, 0, 15);

  it("says how far away the expected date is", () => {
    expect(expectedNote(goal({ eta: "2026-02-15" }), 0, 1, now)).toBe("in 1 month");
    expect(expectedNote(goal({ eta: "2027-04-15" }), 0, 1, now)).toBe("in 15 months");
    expect(expectedNote(goal({ eta: "2031-04-15" }), 0, 1, now)).toBe("in 5 years");
  });

  it("explains a missing date and shows the surplus of a reached goal", () => {
    expect(expectedNote(goal({ eta: null }), 0, null, now)).toBe("Not enough history yet");
    expect(expectedNote(goal({ eta: null }), 0, -500, now)).toBe("Not in sight at the current pace");
    expect(expectedNote(goal({ reached: true, eta: null }), 1_250_000, 1, now)).toBe("€2,500.00 above the target");
  });
});

describe("SavingsGoals", () => {
  it("adds a first goal from the empty card", async () => {
    savingsGoals.mockResolvedValue(overview([]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add savings goal" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.change(within(sheet).getByLabelText("Name"), { target: { value: "Auto" } });
    fireEvent.change(within(sheet).getByLabelText("Net worth to reach"), { target: { value: "20000" } });
    expect((within(sheet).getByLabelText("Net worth to reach") as HTMLInputElement).value).toBe("20,000");
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveSavingsGoal).toHaveBeenCalledWith({ id: null, name: "Auto", target_cents: 2_000_000, target_date: null }));
  });

  it("lists goals and opens their details", async () => {
    savingsGoals.mockResolvedValue(overview([goal(), goal({ id: "car", name: "Auto", target_date: "2026-04-15", on_track: false, needed_monthly_cents: 200_000 })]));
    show();
    expect(await screen.findByText("Urlaub")).toBeTruthy();
    expect(screen.getAllByText("€4,000.00 of €10,000.00")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /Auto/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Needed per month")).toBeTruthy();
    expect(within(sheet).getByText("€2,000.00")).toBeTruthy();
    expect((within(sheet).getByLabelText("Name") as HTMLInputElement).value).toBe("Auto");
  });
});
