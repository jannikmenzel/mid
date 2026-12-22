import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { ProductsCard } from "./ProductsCard";

const { productDatabase, loadProducts, deleteProducts } = vi.hoisted(() => ({ productDatabase: vi.fn(), loadProducts: vi.fn(), deleteProducts: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, productDatabase, loadProducts, deleteProducts } };
});

const database = { date: "2026-03-01", products: 239047, bytes: 21_217_280 };

const show = () =>
  act(async () => {
    render(
      <ToastProvider>
        <ProductsCard />
      </ToastProvider>,
    );
  });
const press = (name: RegExp) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

beforeEach(() => {
  vi.clearAllMocks();
  productDatabase.mockResolvedValue(null);
  loadProducts.mockResolvedValue(database);
  deleteProducts.mockResolvedValue(undefined);
});

describe("ProductsCard", () => {
  it("downloads only when asked and deletes after a second click", async () => {
    await show();
    expect(loadProducts).not.toHaveBeenCalled();
    expect(screen.getByText("Open Food Facts, ODbL")).toBeTruthy();
    await press(/Download/);
    expect(screen.getByText("As of 01/03/2026")).toBeTruthy();
    expect(screen.getByText(/21 MB/)).toBeTruthy();
    await press(/Delete/);
    expect(deleteProducts).not.toHaveBeenCalled();
    await press(/Delete|Sure/);
    expect(deleteProducts).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Download/ })).toBeTruthy();
  });

  it("says when there is nothing newer", async () => {
    productDatabase.mockResolvedValue(database);
    await show();
    await press(/Update/);
    expect(screen.getByText("The product database is up to date")).toBeTruthy();
  });

  it("lets a damaged database be deleted", async () => {
    productDatabase.mockRejectedValue("damaged");
    await show();
    expect(screen.getByText("damaged")).toBeTruthy();
    await press(/Delete/);
    await press(/Delete|Sure/);
    expect(screen.queryByText("damaged")).toBeNull();
  });
});
