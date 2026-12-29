import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MomentProvider, ToastProvider, todayIso } from "@mid/ui";
import { type Entry } from "../lib/api";
import { EntrySheet, type EntryTarget } from "./EntrySheet";

const { addEntries, usualFoods, getToday, saveRecipe, searchFoods, saveEntry, deleteEntry, getFood, setFavourite, saveFood, findBarcode, scanBarcode } = vi.hoisted(() => ({
  addEntries: vi.fn(),
  usualFoods: vi.fn(),
  getToday: vi.fn(),
  saveRecipe: vi.fn(),
  findBarcode: vi.fn(),
  scanBarcode: vi.fn(),
  getFood: vi.fn(),
  setFavourite: vi.fn(),
  saveFood: vi.fn(),
  searchFoods: vi.fn(),
  saveEntry: vi.fn(),
  deleteEntry: vi.fn(),
}));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, addEntries, usualFoods, getToday, saveRecipe, searchFoods, saveEntry, deleteEntry, getFood, setFavourite, saveFood, findBarcode, scanBarcode } };
});

vi.mock("@mid/ui", async (original) => ({ ...(await original<typeof import("@mid/ui")>()), IS_ANDROID: true }));

const CODE = "4006381333931";
const product = { barcode: CODE, name: "Riegel", brand: "Kornhof", portion_mg: 40000, nutrients: { energy_kcal: 400, fat: 10, carbs: 60, protein: 12 } };
const bar = { food_ref: "own:f9", name: "Riegel", brand: "Kornhof", portion_name: null, portion_mg: 40000, favourite: false, nutrients: product.nutrients };

const apple = { food_ref: "bls:F110100", name: "Apfel roh", brand: null, portion_name: null, portion_mg: null, favourite: false, kcal: 60, protein: 0.3, carbs: 12, fat: null };

const bread = { ...apple, food_ref: "bls:B101000", name: "Brot", portion_name: "Slice", portion_mg: 50000, kcal: 200 };

const skyr = { ...apple, food_ref: "own:s1", name: "Skyr", portion_name: null, portion_mg: null };

const entry: Entry = { id: "e1", date: "2026-03-01", meal: "lunch", food_ref: "bls:F110100", name: "Apfel roh", amount_mg: 150000, kcal: 90, protein: 0.45, carbs: 18, fat: null };

function show(target: EntryTarget, onClose = () => {}) {
  render(
    <ToastProvider>
      <EntrySheet target={target} date="2026-03-01" onClose={onClose} />
    </ToastProvider>,
  );
}

const amount = () => screen.getByRole("textbox", { name: /Amount/ }) as HTMLInputElement;

beforeEach(() => {
  vi.clearAllMocks();
  searchFoods.mockResolvedValue([apple]);
  saveEntry.mockResolvedValue(entry);
  addEntries.mockResolvedValue([entry]);
  usualFoods.mockResolvedValue([]);
  getToday.mockRejectedValue(new Error("offline"));
  saveRecipe.mockResolvedValue("r1");
  deleteEntry.mockResolvedValue(undefined);
  setFavourite.mockResolvedValue(undefined);
  saveFood.mockResolvedValue("f9");
  getFood.mockResolvedValue({ ...apple, nutrients: { energy_kcal: 60 } });
});

async function pickApple() {
  fireEvent.change(screen.getByRole("textbox", { name: /Food/ }), { target: { value: "apf" } });
  fireEvent.click(await screen.findByRole("button", { name: "Apfel roh" }));
}

describe("EntrySheet", () => {
  it("searches once after typing stops", async () => {
    show({ new: true, meal: "breakfast" });
    const search = screen.getByRole("textbox", { name: /Food/ });
    fireEvent.change(search, { target: { value: "a" } });
    fireEvent.change(search, { target: { value: "apf" } });
    await screen.findByRole("button", { name: "Apfel roh" });
    expect(searchFoods.mock.calls).toEqual([[""], ["apf"]]);
  });

  it("logs a searched food with a decimal comma amount", async () => {
    const onClose = vi.fn();
    show({ new: true, meal: "breakfast" }, onClose);
    await pickApple();
    fireEvent.change(amount(), { target: { value: "12,5" } });
    expect(screen.getByText(/8 kcal/)).toBeTruthy();
    fireEvent.keyDown(amount(), { key: "Enter" });
    fireEvent.keyDown(amount(), { key: "Enter" });
    expect(await screen.findByRole("button", { name: "Logged" })).toBeTruthy();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(addEntries.mock.calls).toEqual([["2026-03-01", "breakfast", [{ food_ref: "bls:F110100", amount_mg: 12500 }]]]);
  });

  it("does not save without an amount", async () => {
    show({ new: true, meal: "breakfast" });
    expect((screen.getByRole("button", { name: "Log" }) as HTMLButtonElement).disabled).toBe(true);
    await pickApple();
    for (const value of ["", "0", "abc", "-5"]) {
      fireEvent.change(amount(), { target: { value } });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Log" })));
    }
    expect(addEntries).not.toHaveBeenCalled();
  });

  it("collects usual and searched foods and logs them together", async () => {
    usualFoods.mockResolvedValue([
      { ...bread, amount_mg: 100000 },
      { ...skyr, amount_mg: 170000 },
    ]);
    show({ new: true, meal: "breakfast" });
    expect(await screen.findByText("Often eaten")).toBeTruthy();
    expect(usualFoods).toHaveBeenCalledWith("2026-03-01", "breakfast");
    fireEvent.click(screen.getByRole("button", { name: "Brot" }));
    fireEvent.click(screen.getByRole("button", { name: "Skyr" }));
    expect(screen.queryByText("Often eaten")).toBeNull();
    expect((screen.getByRole("textbox", { name: "Amount of Brot" }) as HTMLInputElement).value).toBe("2");
    expect((screen.getByRole("textbox", { name: "Amount of Skyr" }) as HTMLInputElement).value).toBe("170");
    await pickApple();
    fireEvent.change(screen.getByRole("textbox", { name: "Amount of Apfel roh" }), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove Skyr" }));
    expect(screen.getByRole("button", { name: "Skyr" })).toBeTruthy();
    expect(screen.getByText("230 kcal")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Log 2" })));
    expect(addEntries).toHaveBeenCalledWith("2026-03-01", "breakfast", [
      { food_ref: "bls:B101000", amount_mg: 100000 },
      { food_ref: "bls:F110100", amount_mg: 50000 },
    ]);
  });

  it("keeps the selection when logging fails", async () => {
    const onClose = vi.fn();
    addEntries.mockRejectedValue(new Error("Disk full"));
    usualFoods.mockResolvedValue([{ ...bread, amount_mg: 50000 }]);
    show({ new: true, meal: "breakfast" }, onClose);
    fireEvent.click(await screen.findByRole("button", { name: "Brot" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Log" })));
    expect(screen.getByText("Disk full")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Amount of Brot" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("saves the selection as a dish", async () => {
    usualFoods.mockResolvedValue([
      { ...bread, amount_mg: 100000 },
      { ...skyr, amount_mg: 170000 },
    ]);
    show({ new: true, meal: "breakfast" });
    fireEvent.click(await screen.findByRole("button", { name: "Brot" }));
    fireEvent.click(screen.getByRole("button", { name: "Skyr" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as dish" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), { target: { value: "Mein Frühstück" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveRecipe).toHaveBeenCalledWith({
      id: null,
      name: "Mein Frühstück",
      servings: 1,
      yield_mg: null,
      ingredients: [
        { food_ref: "bls:B101000", amount_mg: 100000 },
        { food_ref: "own:s1", amount_mg: 170000 },
      ],
    });
    expect(screen.getByRole("button", { name: "Log 2" })).toBeTruthy();
  });

  it("celebrates when the entries reach the protein target", async () => {
    const day = (sum: number) => ({ eaten: { protein: { sum, unknown: 0 } }, targets: { protein_g: 100 } });
    getToday.mockReset();
    getToday.mockResolvedValueOnce(day(90)).mockResolvedValueOnce(day(104));
    usualFoods.mockResolvedValue([{ ...bread, amount_mg: 50000 }]);
    render(
      <ToastProvider>
        <MomentProvider>
          <EntrySheet target={{ new: true, meal: "breakfast" }} date={todayIso()} onClose={() => {}} />
        </MomentProvider>
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Brot" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Log" })));
    expect(await screen.findByText("Protein target reached")).toBeTruthy();
    expect(screen.getByText("104 g")).toBeTruthy();
  });

  it("lists the favourites before anything is typed and sets the star", async () => {
    searchFoods.mockResolvedValue([{ ...apple, favourite: true }]);
    show({ new: true, meal: "breakfast" });
    fireEvent.click(await screen.findByRole("button", { name: "Apfel roh" }));
    expect(searchFoods).toHaveBeenCalledWith("");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove from favourites" })));
    expect(setFavourite).toHaveBeenCalledWith("bls:F110100", false);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add to favourites" })));
    expect(setFavourite).toHaveBeenLastCalledWith("bls:F110100", true);
  });

  it("starts with one portion and counts portions or grams", async () => {
    searchFoods.mockResolvedValue([{ ...apple, food_ref: "recipe:r1", portion_name: "Serving", portion_mg: 250000 }]);
    show({ new: true, meal: "breakfast" });
    await pickApple();
    expect(amount().value).toBe("1");
    expect(screen.getByText("150 kcal")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unit of Apfel roh" }));
    fireEvent.click(within(await screen.findByRole("option", { name: "g" })).getByRole("button"));
    expect(amount().value).toBe("250");
  });

  it("creates a food from an empty result and picks it", async () => {
    searchFoods.mockResolvedValue([]);
    getFood.mockResolvedValue({ food_ref: "own:f9", name: "Kimchi", brand: null, portion_name: null, portion_mg: null, favourite: false, nutrients: { energy_kcal: 20 } });
    show({ new: true, meal: "breakfast" });
    fireEvent.change(screen.getByRole("textbox", { name: /Food/ }), { target: { value: "Kimchi" } });
    fireEvent.click(await screen.findByRole("button", { name: "Create food" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveFood).toHaveBeenCalledWith(expect.objectContaining({ id: null, name: "Kimchi", nutrients: {} }));
    expect(getFood).toHaveBeenCalledWith("own:f9");
    await screen.findByRole("textbox", { name: /Amount/ });
  });

  it("finds a product by its typed barcode and logs it once saved", async () => {
    searchFoods.mockResolvedValue([]);
    findBarcode.mockResolvedValue({ barcode: CODE, food: null, product, database: true });
    getFood.mockResolvedValue(bar);
    show({ new: true, meal: "breakfast" });
    fireEvent.change(screen.getByRole("textbox", { name: "Food" }), { target: { value: CODE } });
    fireEvent.click(await screen.findByRole("button", { name: "Riegel" }));
    expect(screen.queryByText("No foods found")).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveFood).toHaveBeenCalledWith(expect.objectContaining({ name: "Riegel", barcode: CODE, nutrients: product.nutrients }));
    await waitFor(() => expect(amount().value).toBe("1"));
  });

  it("goes from a scanned own food straight to the amount", async () => {
    scanBarcode.mockResolvedValue(CODE);
    findBarcode.mockResolvedValue({ barcode: CODE, food: bar, product: null, database: false });
    show({ new: true, meal: "breakfast" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Scan barcode" })));
    expect(amount().value).toBe("1");
    expect(screen.getByText("160 kcal")).toBeTruthy();
  });

  it("keeps the labels of a scanned food next to its amount", async () => {
    const labels = { diet: "vegan", allergens: ["soy"], traces: [], free_from: [] };
    scanBarcode.mockResolvedValue(CODE);
    findBarcode.mockResolvedValue({ barcode: CODE, food: null, product, labels, database: true });
    getFood.mockResolvedValue({ ...bar, diet: null });
    show({ new: true, meal: "breakfast" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Scan barcode" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    await waitFor(() => expect(amount().value).toBe("1"));
    const selection = within(screen.getByRole("list", { name: "Selection" }));
    expect(selection.getByText("Vegan")).toBeTruthy();
    expect(selection.getByText("Contains Soy")).toBeTruthy();
  });

  it("warns when a scanned own food does not fit the diet", async () => {
    scanBarcode.mockResolvedValue(CODE);
    findBarcode.mockResolvedValue({ barcode: CODE, food: bar, product: null, diet_check: { diet: "vegan", suits: "no" }, database: false });
    show({ new: true, meal: "breakfast" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Scan barcode" })));
    expect(screen.getByText("Not vegan")).toBeTruthy();
    expect(amount().value).toBe("1");
  });

  it("offers a new food for an unknown scanned barcode", async () => {
    scanBarcode.mockResolvedValue(CODE);
    findBarcode.mockResolvedValue({ barcode: CODE, food: null, product: null, database: true });
    show({ new: true, meal: "breakfast" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Scan barcode" })));
    expect((screen.getByRole("textbox", { name: "Barcode" }) as HTMLInputElement).value).toBe(CODE);
    expect(screen.getByText(/Unknown product/)).toBeTruthy();
  });

  it("opens the scanner at once when asked to", async () => {
    scanBarcode.mockResolvedValue(CODE);
    findBarcode.mockResolvedValue({ barcode: CODE, food: bar, product: null, database: false });
    show({ new: true, meal: "breakfast", scan: true });
    await waitFor(() => expect(amount().value).toBe("1"));
    expect(scanBarcode).toHaveBeenCalledTimes(1);
  });

  it("stays in the search when the scanner is closed", async () => {
    scanBarcode.mockResolvedValue(null);
    show({ new: true, meal: "breakfast" });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Scan barcode" })));
    expect(findBarcode).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Food" })).toBeTruthy();
  });

  it("focuses the food field on a touch screen", async () => {
    const plain = window.matchMedia;
    const keyboard = vi.fn();
    window.matchMedia = ((query: string) => ({ matches: query.includes("pointer: coarse"), media: query })) as unknown as typeof window.matchMedia;
    Object.assign(window, { MidAndroid: { showKeyboard: keyboard } });
    show({ new: true, meal: "breakfast" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /Food/ })));
    expect(keyboard).toHaveBeenCalled();
    window.matchMedia = plain;
    Object.assign(window, { MidAndroid: undefined });
  });

  it("leaves the keyboard closed when usual foods are there to tap", async () => {
    const plain = window.matchMedia;
    const keyboard = vi.fn();
    usualFoods.mockResolvedValue([{ ...bread, amount_mg: 50000 }]);
    window.matchMedia = ((query: string) => ({ matches: query.includes("pointer: coarse"), media: query })) as unknown as typeof window.matchMedia;
    Object.assign(window, { MidAndroid: { showKeyboard: keyboard } });
    show({ new: true, meal: "breakfast" });
    await screen.findByRole("button", { name: "Brot" });
    expect(keyboard).not.toHaveBeenCalled();
    window.matchMedia = plain;
    Object.assign(window, { MidAndroid: undefined });
  });

  it("edits an entry and keeps its food", async () => {
    show(entry);
    expect(amount().value).toBe("150");
    fireEvent.change(amount(), { target: { value: "300" } });
    expect(screen.getByText(/180 kcal/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveEntry).toHaveBeenCalledWith({ id: "e1", date: "2026-03-01", meal: "lunch", food_ref: "bls:F110100", amount_mg: 300000 });
  });

  it("takes the current values when the same food is picked again", async () => {
    searchFoods.mockResolvedValue([{ ...apple, kcal: 80 }]);
    show(entry);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Change food" })));
    await pickApple();
    expect(screen.getByText(/120 kcal/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(saveEntry).toHaveBeenCalledWith({ id: "e1", date: "2026-03-01", meal: "lunch", food_ref: "bls:F110100", amount_mg: 150000, refresh: true });
  });

  it("deletes after a second click", async () => {
    show(entry);
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    expect(deleteEntry).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /Delete|Sure/ })));
    expect(deleteEntry).toHaveBeenCalledWith("e1");
  });
});
