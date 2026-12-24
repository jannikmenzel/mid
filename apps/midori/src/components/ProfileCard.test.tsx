import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, dataChanged } from "@mid/ui";
import { need, targets } from "../lib/targets.fixture";
import { ProfileCard } from "./ProfileCard";

const { getProfile, saveProfile, getTargets, energyNeed, applyEnergyNeed } = vi.hoisted(() => ({ getProfile: vi.fn(), saveProfile: vi.fn(), getTargets: vi.fn(), energyNeed: vi.fn(), applyEnergyNeed: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, getProfile, saveProfile, getTargets, energyNeed, applyEnergyNeed } };
});

const profile = {
  sex: "male",
  birth_date: "1990-06-15",
  height_mm: 1800,
  activity_factor_percent: 140,
  target_weight_g: null,
  adjust_kcal: -200,
  protein_g: 120,
  carbs_g: null,
  fat_g: null,
  water_ml: 2000,
  steps: 8000,
  diet: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  getProfile.mockResolvedValue(profile);
  saveProfile.mockResolvedValue(undefined);
  getTargets.mockResolvedValue(targets());
  energyNeed.mockResolvedValue(need());
  applyEnergyNeed.mockResolvedValue(undefined);
});

async function show() {
  render(
    <ToastProvider>
      <ProfileCard />
    </ToastProvider>,
  );
  return (await screen.findByDisplayValue("180")) as HTMLInputElement;
}

async function openTargets() {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Targets" })));
  return within(await screen.findByRole("dialog"));
}

const save = async (within: Pick<typeof screen, "getByRole"> = screen) => act(async () => fireEvent.click(within.getByRole("button", { name: "Save" })));

describe("ProfileCard", () => {
  it("saves the basics and keeps the targets out of the card", async () => {
    const height = await show();
    expect(screen.queryByRole("textbox", { name: /^Steps/ })).toBeNull();
    expect(screen.getByText("2,900 kcal")).toBeTruthy();
    fireEvent.change(height, { target: { value: "181.5" } });
    const birth = screen.getByRole("textbox", { name: /^Birth date/ }) as HTMLInputElement;
    expect(birth.value).toBe("15/06/1990");
    fireEvent.change(birth, { target: { value: "2/3/1988" } });
    await save();
    expect(saveProfile).toHaveBeenCalledWith({ ...profile, birth_date: "1988-03-02", height_mm: 1815 });
  });

  it("saves the targets in their own sheet and closes it", async () => {
    const height = await show();
    fireEvent.change(height, { target: { value: "181.5" } });
    const sheet = await openTargets();
    const steps = sheet.getByRole("textbox", { name: /^Steps/ }) as HTMLInputElement;
    expect(steps.value).toBe("8000");
    fireEvent.change(steps, { target: { value: "10,000" } });
    await save(sheet);
    expect(saveProfile).toHaveBeenCalledWith({ ...profile, steps: 10000 });
    expect(applyEnergyNeed).not.toHaveBeenCalled();
    expect(height.value).toBe("181.5");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("forgets targets that were not saved", async () => {
    await show();
    let sheet = await openTargets();
    fireEvent.change(sheet.getByRole("textbox", { name: /^Steps/ }), { target: { value: "1" } });
    await act(async () => fireEvent.click(sheet.getByRole("button", { name: "Cancel" })));
    sheet = await openTargets();
    expect((sheet.getByRole("textbox", { name: /^Steps/ }) as HTMLInputElement).value).toBe("8000");
  });

  it("sets the adjustment with the pace towards the target weight", async () => {
    await show();
    const sheet = await openTargets();
    fireEvent.change(sheet.getByRole("textbox", { name: /^Target weight/ }), { target: { value: "72.5" } });
    fireEvent.click(screen.getByText("Own value"));
    expect(screen.queryByText("+0.5 kg/week")).toBeNull();
    fireEvent.click(screen.getByText("-0.5 kg/week"));
    expect((sheet.getByRole("textbox", { name: /^Adjustment/ }) as HTMLInputElement).value).toBe("-550");
    await save(sheet);
    expect(saveProfile).toHaveBeenCalledWith({ ...profile, target_weight_g: 72500, adjust_kcal: -550 });
  });

  it("previews the target and switches the need only when saving", async () => {
    await show();
    const sheet = await openTargets();
    expect(sheet.getByText("2,900 kcal")).toBeTruthy();
    fireEvent.click(sheet.getByRole("button", { name: "Measured 2,310 kcal" }));
    expect(sheet.getByText("2,760 kcal")).toBeTruthy();
    fireEvent.change(sheet.getByRole("textbox", { name: /^Adjustment/ }), { target: { value: "-300" } });
    expect(sheet.getByText("2,660 kcal")).toBeTruthy();
    expect(applyEnergyNeed).not.toHaveBeenCalled();
    await save(sheet);
    expect(applyEnergyNeed).toHaveBeenCalledWith(true);
  });

  it("goes back to the formula", async () => {
    getTargets.mockResolvedValue(targets({ measured_kcal: 2300, measured_on: "2026-02-20", everyday_kcal: 2300, kcal: 2750 }));
    await show();
    const sheet = await openTargets();
    fireEvent.click(sheet.getByRole("button", { name: "Formula 2,450 kcal" }));
    expect(sheet.getByText("2,900 kcal")).toBeTruthy();
    await save(sheet);
    expect(applyEnergyNeed).toHaveBeenCalledWith(false);
  });

  it("does not save a value it cannot read", async () => {
    await show();
    const sheet = await openTargets();
    fireEvent.change(sheet.getByDisplayValue("120"), { target: { value: "12.5" } });
    await save(sheet);
    expect(saveProfile).not.toHaveBeenCalled();
    expect(screen.getByText("Check the date and the numbers")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps unsaved edits when the data is reloaded", async () => {
    await show();
    const sheet = await openTargets();
    const steps = sheet.getByRole("textbox", { name: /^Steps/ }) as HTMLInputElement;
    const water = sheet.getByRole("textbox", { name: /^Water/ }) as HTMLInputElement;
    fireEvent.change(steps, { target: { value: "9500" } });
    getProfile.mockResolvedValue({ ...profile, water_ml: 2500, steps: 9000 });
    await act(async () => dataChanged());
    expect(steps.value).toBe("9500");
    expect(water.value).toBe("2500");
  });

  it("follows the stored profile again after saving", async () => {
    const height = await show();
    fireEvent.change(height, { target: { value: "181" } });
    getProfile.mockResolvedValue({ ...profile, height_mm: 1810 });
    await save();
    expect(height.value).toBe("181");
    getProfile.mockResolvedValue({ ...profile, height_mm: 1820 });
    await act(async () => dataChanged());
    expect(height.value).toBe("182");
  });
});
