import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import "../lib/i18n";
import { MeasurementSheet, type MeasurementTarget } from "./MeasurementSheet";

const { saveMeasurement, deleteMeasurement } = vi.hoisted(() => {
  localStorage.setItem("language", "de");
  return { saveMeasurement: vi.fn(), deleteMeasurement: vi.fn() };
});

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, saveMeasurement, deleteMeasurement } };
});

function show(target: MeasurementTarget) {
  render(
    <ToastProvider>
      <MeasurementSheet target={target} onClose={() => {}} />
    </ToastProvider>,
  );
}

const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const save = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Speichern" })));

beforeEach(() => {
  vi.clearAllMocks();
  saveMeasurement.mockResolvedValue("m1");
});

describe("MeasurementSheet", () => {
  it("saves kg and percent as whole units", async () => {
    show({ new: true });
    fireEvent.change(field("Gewicht in kg"), { target: { value: "82,4" } });
    fireEvent.change(field("Körperfett in %"), { target: { value: "18,5" } });
    await save();
    expect(saveMeasurement).toHaveBeenCalledWith(expect.objectContaining({ id: null, time: null, weight_g: 82400, body_fat_permille: 185 }));
  });

  it("asks for at least one valid value", async () => {
    show({ new: true });
    await save();
    fireEvent.change(field("Gewicht in kg"), { target: { value: "abc" } });
    await save();
    expect(saveMeasurement).not.toHaveBeenCalled();
  });

  it("keeps all values of an edited measurement", async () => {
    show({ id: "m1", date: "2026-03-01", time: "07:30", weight_g: 82450, body_fat_permille: 185, source: "manual", imported: false });
    expect(field("Gewicht in kg").value).toBe("82,45");
    expect(field("Körperfett in %").value).toBe("18,5");
    await save();
    expect(saveMeasurement).toHaveBeenCalledWith({ id: "m1", date: "2026-03-01", time: "07:30", weight_g: 82450, body_fat_permille: 185 });
  });
});
