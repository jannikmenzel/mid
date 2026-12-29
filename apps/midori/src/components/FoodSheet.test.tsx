import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type OwnFood } from "../lib/api";
import { FoodSheet, type FoodTarget } from "./FoodSheet";

const { saveFood, deleteFood, findBarcode } = vi.hoisted(() => ({ saveFood: vi.fn(), deleteFood: vi.fn(), findBarcode: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, saveFood, deleteFood, findBarcode } };
});

const skyr: OwnFood = { id: "f1", name: "Skyr", brand: "Hofgut", barcode: null, portion_name: "Becher", portion_mg: 150000, diet: null, nutrients: { energy_kcal: 60, protein: 10.5, iron: 0.1 } };

function show(target: FoodTarget, onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <ToastProvider>
      <FoodSheet target={target} onClose={onClose} onSaved={onSaved} />
    </ToastProvider>,
  );
  return { onSaved, onClose };
}

const field = (name: RegExp) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const type = (name: RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const save = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));

beforeEach(() => {
  vi.clearAllMocks();
  saveFood.mockResolvedValue("f9");
  deleteFood.mockResolvedValue(undefined);
});

describe("FoodSheet", () => {
  it("leaves empty fields unknown and keeps a typed zero", async () => {
    const { onSaved, onClose } = show({ new: true, name: "Skyr" });
    expect(field(/^Name$/).value).toBe("Skyr");
    type(/Calories/, "60");
    type(/^Protein/, "10,5");
    type(/^Fat/, "0");
    type(/Salt/, "0.005");
    await save();
    expect(saveFood).toHaveBeenCalledWith({ id: null, name: "Skyr", brand: null, barcode: null, portion_name: null, portion_mg: null, diet: null, nutrients: { energy_kcal: 60, protein: 10.5, fat: 0, salt: 0.005 } });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledWith("f9");
  });

  it("keeps nutrients without a field and forgets a cleared one", async () => {
    show(skyr);
    expect(field(/^Protein/).value).toBe("10.5");
    type(/^Protein/, "");
    await save();
    expect(saveFood).toHaveBeenCalledWith({ id: "f1", name: "Skyr", brand: "Hofgut", barcode: null, portion_name: "Becher", portion_mg: 150000, diet: null, nutrients: { energy_kcal: 60, iron: 0.1 } });
  });

  it("shows a product to check and saves it with its barcode", async () => {
    const product = { barcode: "4006381333931", name: "Riegel", brand: "Kornhof", portion_mg: 40000, diet: null, nutrients: { energy_kcal: 400, fat: 10, carbs: 60, protein: 12 } };
    show({ new: true, name: "", product });
    expect(screen.getByText("per 100 g, from Open Food Facts")).toBeTruthy();
    expect(screen.queryByText(/do not match/)).toBeNull();
    type(/Calories/, "95");
    expect(screen.getByText(/do not match/)).toBeTruthy();
    type(/Calories/, "410");
    await save();
    expect(saveFood).toHaveBeenCalledWith({ id: null, name: "Riegel", brand: "Kornhof", barcode: "4006381333931", portion_name: null, portion_mg: 40000, diet: null, nutrients: { ...product.nutrients, energy_kcal: 410 } });
  });

  it("says when a product does not fit the diet until it is corrected", async () => {
    const product = { barcode: "4006381333931", name: "Riegel", brand: null, portion_mg: null, diet: "vegetarian" as const, nutrients: {} };
    show({ new: true, name: "", product, dietCheck: { diet: "vegan", suits: "maybe" } });
    expect(screen.getByText("Maybe not vegan")).toBeTruthy();
    fireEvent.click(screen.getByText("Vegetarian"));
    fireEvent.click(screen.getByText("Vegan"));
    expect(screen.queryByText("Maybe not vegan")).toBeNull();
    await save();
    expect(saveFood).toHaveBeenCalledWith(expect.objectContaining({ diet: "vegan" }));
  });

  it("labels a product with its diet and allergens", () => {
    const labels = { diet: "vegetarian" as const, allergens: ["gluten", "milk"], traces: ["nuts"], free_from: ["lactose"] };
    show({ new: true, name: "Riegel", labels });
    expect(screen.getByText("Vegetarian")).toBeTruthy();
    expect(screen.getByText("Lactose-free")).toBeTruthy();
    expect(screen.getByText("Contains Gluten, Milk")).toBeTruthy();
    expect(screen.getByText("May contain traces: Nuts")).toBeTruthy();
    expect(screen.queryByText("Allergens unknown")).toBeNull();
  });

  it("does not call all allergens unknown when it is free of one", () => {
    show({ new: true, name: "Haferdrink", labels: { diet: "vegan", allergens: [], traces: [], free_from: ["gluten"] } });
    expect(screen.getByText("Gluten-free")).toBeTruthy();
    expect(screen.getByText("Other allergens unknown")).toBeTruthy();
  });

  it("looks up the labels of a saved product and says when allergens are unknown", async () => {
    findBarcode.mockResolvedValue({ labels: { diet: "vegan", allergens: [], traces: [], free_from: [] } });
    show({ ...skyr, barcode: "4006381333931" });
    expect(await screen.findByText("Allergens unknown")).toBeTruthy();
    expect(findBarcode).toHaveBeenCalledWith("4006381333931");
  });

  it("does not save a value that is no number", async () => {
    show({ new: true, name: "A" });
    for (const value of ["abc", "-1", "1,2,3"]) {
      type(/Calories/, value);
      await save();
    }
    expect(saveFood).not.toHaveBeenCalled();
  });
});
