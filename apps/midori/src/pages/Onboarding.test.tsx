import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import Onboarding from "./Onboarding";

const { getProfile, saveProfile, updateSettings } = vi.hoisted(() => ({ getProfile: vi.fn(), saveProfile: vi.fn(), updateSettings: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, getProfile, saveProfile } };
});
vi.mock("../lib/app", () => ({ useApp: () => ({ updateSettings }) }));

beforeEach(() => {
  vi.clearAllMocks();
  getProfile.mockResolvedValue(null);
  saveProfile.mockResolvedValue(undefined);
  updateSettings.mockResolvedValue(undefined);
});

const click = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

async function toDiet() {
  await act(async () => {
    render(
      <ToastProvider>
        <Onboarding />
      </ToastProvider>,
    );
  });
  await click("Let's go");
  await click("Continue");
}

it("asks for the diet and saves it without other details", async () => {
  await toDiet();
  fireEvent.click(screen.getByText("No restriction"));
  fireEvent.click(screen.getByText("Vegan"));
  await click("Continue");
  await click("Done");
  expect(saveProfile).toHaveBeenCalledWith(expect.objectContaining({ diet: "vegan", sex: null }));
  expect(updateSettings).toHaveBeenCalledWith({ onboarded: true });
});

it("saves nothing when everything is skipped", async () => {
  await toDiet();
  await click("Continue");
  await click("Skip");
  expect(saveProfile).not.toHaveBeenCalled();
  expect(updateSettings).toHaveBeenCalledWith({ onboarded: true });
});
