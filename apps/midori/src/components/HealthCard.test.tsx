import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type HealthStatus } from "../lib/api";

const { healthImport, healthStatus, healthConnect, healthOpenSettings } = vi.hoisted(() => ({ healthImport: vi.fn(), healthStatus: vi.fn(), healthConnect: vi.fn(), healthOpenSettings: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, healthImport, healthStatus, healthConnect, healthOpenSettings } };
});

const all: HealthStatus = { availability: "available", steps: true, active_calories: true, exercise: true, sleep: true, weight: true, body_fat: true };
const none: HealthStatus = { ...all, steps: false, active_calories: false, exercise: false, sleep: false, weight: false, body_fat: false };
const SETTINGS = "Settings";
const NOTHING = "Nothing found. Another app has to share its data with Health Connect first.";

const button = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

async function show(status: HealthStatus) {
  healthStatus.mockResolvedValue(status);
  const { HealthCard } = await import("./HealthCard");
  await act(async () => void render(<HealthCard />));
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  healthImport.mockResolvedValue({ status: all, found: true, days: 3, workouts: 1, sleep: 0, body: 0 });
  healthOpenSettings.mockResolvedValue(undefined);
});

describe("HealthCard", () => {
  it("says that Health Connect is not available", async () => {
    await show({ ...none, availability: "unsupported" });
    expect(screen.getByText("Not available")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says that an update is required", async () => {
    await show({ ...none, availability: "update_required" });
    expect(screen.getByText("Update required")).toBeTruthy();
    expect(button("Connect")).toBeNull();
  });

  it("offers to connect and leads to the settings after a refusal", async () => {
    await show(none);
    expect(screen.getByText("Not connected")).toBeTruthy();
    expect(button("Read now")).toBeNull();
    healthConnect.mockResolvedValue(none);
    await press("Connect");
    expect(screen.getByText("Android only asks twice. Allow access in the Health Connect settings.")).toBeTruthy();
    await press(SETTINGS);
    expect(healthOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("names the data of a partial grant", async () => {
    await show({ ...none, steps: true, exercise: true });
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.getByText("Reads Steps, Workouts")).toBeTruthy();
    expect(button("Read now")).toBeTruthy();
    expect(button("Connect")).toBeNull();
    expect(button(SETTINGS)).toBeNull();
    const partial = { ...none, steps: true, exercise: true };
    healthConnect.mockResolvedValue(partial);
    healthImport.mockResolvedValue({ status: partial, found: true, days: 1, workouts: 0, sleep: 0, body: 0 });
    await press("Allow more");
    expect(button("Allow more")).toBeNull();
    await press(SETTINGS);
    expect(healthOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("asks for data that was added later", async () => {
    await show({ ...all, weight: false, body_fat: false });
    healthConnect.mockResolvedValue(all);
    await press("Allow more");
    expect(screen.getByText("Reads Steps, Active calories, Workouts, Sleep, Weight, Body fat")).toBeTruthy();
    expect(healthImport).toHaveBeenCalledTimes(1);
    expect(button("Allow more")).toBeNull();
    expect(button(SETTINGS)).toBeNull();
  });

  it("reads now and shows the result", async () => {
    await show(all);
    expect(button("Connect")).toBeNull();
    expect(button(SETTINGS)).toBeNull();
    await press("Read now");
    expect(screen.getByText("Last read just now")).toBeTruthy();
    healthImport.mockResolvedValue({ status: all, found: true, days: 0, workouts: 0, sleep: 0, body: 0 });
    await press("Read now");
    expect(screen.getByText("Last read just now")).toBeTruthy();
    expect(screen.queryByText(NOTHING)).toBeNull();
  });

  it("says that another app has to share its data", async () => {
    await show(all);
    healthImport.mockResolvedValue({ status: all, found: false, days: 0, workouts: 0, sleep: 0, body: 0 });
    await press("Read now");
    expect(screen.getByText(NOTHING)).toBeTruthy();
  });

  it("shows why reading failed", async () => {
    await show(all);
    healthImport.mockRejectedValue("Health Connect was read too often. Try again in a few minutes.");
    await press("Read now");
    expect(screen.getByText("Health Connect was read too often. Try again in a few minutes.")).toBeTruthy();
  });
});
