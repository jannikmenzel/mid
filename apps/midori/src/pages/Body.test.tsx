import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, addDays, setMasked, todayIso } from "@mid/ui";
import { type Measurement } from "../lib/api";
import { AppContext } from "../lib/app";
import Body from "./Body";

const { listMeasurements, weightTrend } = vi.hoisted(() => ({ listMeasurements: vi.fn(), weightTrend: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, listMeasurements, weightTrend } };
});

const today = todayIso();
const row = (id: string, ago: number, weight_g: number): Measurement => ({
  id,
  date: addDays(today, -ago),
  time: null,
  weight_g,
  body_fat_permille: null,
  muscle_g: null,
  waist_mm: null,
  hip_mm: null,
  chest_mm: null,
  arm_mm: null,
  thigh_mm: null,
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
  weightTrend.mockImplementation(async () => [{ date: today, weight_g: 82400 }]);
});

describe("Body", () => {
  it("shows the latest value with its change", async () => {
    show();
    const weight = within(await screen.findByRole("group", { name: "Weight" }));
    expect(weight.getByText("82.4 kg")).toBeTruthy();
    expect(weight.getByText(/^-1\.6 kg since /)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Waist" })).toBeNull();
  });

  it("draws the weights of the chosen range with the trend", async () => {
    show();
    const chart = await screen.findByRole("img", { name: "Weight" });
    expect(chart.querySelectorAll("circle")).toHaveLength(2);
    expect(weightTrend).toHaveBeenLastCalledWith(addDays(today, -89), today);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect((await screen.findByRole("img", { name: "Weight" })).querySelectorAll("circle")).toHaveLength(3);
    expect(weightTrend).toHaveBeenLastCalledWith(addDays(today, -200), today);
  });

  it("hides weights, the change and the chart axis when values are hidden", async () => {
    setMasked(true);
    show();
    const weight = within(await screen.findByRole("group", { name: "Weight" }));
    expect(weight.getByText("•••• kg")).toBeTruthy();
    expect(weight.getByText(/^•••• kg since /)).toBeTruthy();
    const chart = await screen.findByRole("img", { name: "Weight" });
    const axis = [...chart.querySelectorAll("g text")].map((node) => node.textContent);
    expect(axis.length).toBeGreaterThan(0);
    expect(axis.every((text) => text === "••••")).toBe(true);
    fireEvent.pointerMove(chart, { clientX: 360 });
    expect(document.body.textContent).not.toMatch(/8[24]\.4/);
    setMasked(false);
  });

  it("opens an entry from the list", async () => {
    show();
    fireEvent.click((await screen.findAllByRole("button", { name: /^\d\d\/\d\d\/\d{4}$/ }))[0]);
    expect((screen.getByRole("textbox", { name: "Weight in kg" }) as HTMLInputElement).value).toBe("82.4");
  });
});
