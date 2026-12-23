import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, dataChanged } from "@mid/ui";
import { need, targets } from "../lib/targets.fixture";
import { ProfileCard } from "./ProfileCard";

const { getProfile, saveProfile, getTargets, energyNeed } = vi.hoisted(() => ({ getProfile: vi.fn(), saveProfile: vi.fn(), getTargets: vi.fn(), energyNeed: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, getProfile, saveProfile, getTargets, energyNeed } };
});

const profile = {
  sex: "male",
  birth_date: "1990-06-15",
  height_mm: 1800,
  activity_factor_percent: 140,
  adjust_kcal: -200,
  protein_g: 120,
  carbs_g: null,
  fat_g: null,
  water_ml: 2000,
  steps: 8000,
};

beforeEach(() => {
  vi.clearAllMocks();
  getProfile.mockResolvedValue(profile);
  saveProfile.mockResolvedValue(undefined);
  getTargets.mockResolvedValue(targets());
  energyNeed.mockResolvedValue(need());
});

describe("ProfileCard", () => {
  it("shows the stored profile and saves every field", async () => {
    render(
      <ToastProvider>
        <ProfileCard />
      </ToastProvider>,
    );
    const height = (await screen.findByDisplayValue("180")) as HTMLInputElement;
    expect((screen.getByRole("textbox", { name: /^Steps/ }) as HTMLInputElement).value).toBe("8000");
    fireEvent.change(height, { target: { value: "181.5" } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Steps/ }), { target: { value: "10,000" } });
    const birth = screen.getByRole("textbox", { name: /^Birth date/ }) as HTMLInputElement;
    expect(birth.value).toBe("15/06/1990");
    fireEvent.change(birth, { target: { value: "2/3/1988" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveProfile).toHaveBeenCalledWith({ ...profile, birth_date: "1988-03-02", height_mm: 1815, steps: 10000 });
  });

  it("does not save a value it cannot read", async () => {
    render(
      <ToastProvider>
        <ProfileCard />
      </ToastProvider>,
    );
    fireEvent.change(await screen.findByDisplayValue("120"), { target: { value: "12.5" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveProfile).not.toHaveBeenCalled();
    expect(screen.getByText("Check the date and the numbers")).toBeTruthy();
  });

  it("keeps unsaved edits when the data is reloaded", async () => {
    render(
      <ToastProvider>
        <ProfileCard />
      </ToastProvider>,
    );
    const height = (await screen.findByDisplayValue("180")) as HTMLInputElement;
    const steps = screen.getByRole("textbox", { name: /^Steps/ }) as HTMLInputElement;
    fireEvent.change(height, { target: { value: "181.5" } });
    getProfile.mockResolvedValue({ ...profile, height_mm: 1700, steps: 9000 });
    await act(async () => dataChanged());
    expect(height.value).toBe("181.5");
    expect(steps.value).toBe("9000");
  });

  it("follows the stored profile again after saving", async () => {
    render(
      <ToastProvider>
        <ProfileCard />
      </ToastProvider>,
    );
    const steps = (await screen.findByDisplayValue("8000")) as HTMLInputElement;
    fireEvent.change(steps, { target: { value: "10,000" } });
    getProfile.mockResolvedValue({ ...profile, steps: 10000 });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(steps.value).toBe("10000");
    getProfile.mockResolvedValue({ ...profile, steps: 12000 });
    await act(async () => dataChanged());
    expect(steps.value).toBe("12000");
  });
});
