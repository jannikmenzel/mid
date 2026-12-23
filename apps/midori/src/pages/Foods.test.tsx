import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { AppContext } from "../lib/app";
import Foods from "./Foods";

const { addEntries, getToday, listFoods, listRecipes, saveRecipe, searchFoods } = vi.hoisted(() => ({ addEntries: vi.fn(), getToday: vi.fn(), listFoods: vi.fn(), listRecipes: vi.fn(), saveRecipe: vi.fn(), searchFoods: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, addEntries, getToday, listFoods, listRecipes, saveRecipe, searchFoods } };
});

const oats = { food_ref: "bls:C133000", name: "Hafer", brand: null, portion_name: null, portion_mg: null, favourite: false, kcal: 400, protein: 12, carbs: 60, fat: null };

beforeEach(() => {
  vi.clearAllMocks();
  listFoods.mockResolvedValue([{ id: "f1", name: "Skyr", brand: null, portion_name: null, portion_mg: null, nutrients: { energy_kcal: 60 } }]);
  listRecipes.mockResolvedValue([]);
  searchFoods.mockResolvedValue([oats]);
  saveRecipe.mockResolvedValue("r1");
  addEntries.mockResolvedValue([]);
  getToday.mockRejectedValue(new Error("offline"));
});

const bowl = { id: "r2", name: "Bowl", servings: 2, yield_mg: null, weight_mg: 500000, serving_mg: 250000, ingredients: [], kcal: 100, protein: 10, carbs: 8, fat: 2 };

function show(day: string | null = null) {
  render(
    <ToastProvider>
      <AppContext.Provider value={{ route: "foods", params: {}, go: () => {}, day, setDay: () => {}, settings: {}, updateSettings: async () => true } as never}>
        <Foods />
      </AppContext.Provider>
    </ToastProvider>,
  );
}

describe("Foods", () => {
  it("lists own foods and saves a new recipe", async () => {
    show();
    await screen.findByText("Skyr");
    await screen.findByText("No dishes yet");
    fireEvent.click(screen.getByRole("button", { name: "New dish" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Name$/ }), { target: { value: "Porridge" } });
    fireEvent.change(screen.getByRole("textbox", { name: /Add ingredient/ }), { target: { value: "haf" } });
    fireEvent.click(await screen.findByRole("button", { name: "Hafer" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Amount of Hafer in g" }), { target: { value: "50" } });
    fireEvent.change(screen.getByRole("textbox", { name: /Servings/ }), { target: { value: "2" } });
    expect(screen.getByText("100 kcal")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByText("F -")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveRecipe).toHaveBeenCalledWith({ id: null, name: "Porridge", servings: 2, yield_mg: null, ingredients: [{ food_ref: "bls:C133000", amount_mg: 50000 }] });
  });

  it("logs one serving of a dish with one tap", async () => {
    listRecipes.mockResolvedValue([bowl]);
    show("2026-03-01");
    expect(await screen.findByText("250 kcal")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Log Bowl" })));
    expect(addEntries).toHaveBeenCalledWith("2026-03-01", expect.any(String), [{ food_ref: "recipe:r2", amount_mg: 250000 }]);
    expect(await screen.findByText(/Bowl logged/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
