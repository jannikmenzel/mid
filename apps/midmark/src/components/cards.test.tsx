import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "@mid/ui";
import { beforeEach, expect, it, vi } from "vitest";
import type { Formulas } from "../lib/api";
import { FormulasCard } from "./FormulasCard";

const store = vi.hoisted(() => ({ formulas: { on: true, shortcuts: "" } as Formulas }));
const later = () => new Promise((done) => setTimeout(done, 20));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: { formulas: Formulas }) => {
    if (command === "get_formulas") return store.formulas;
    if (command === "save_formulas") {
      await later();
      return (store.formulas = args.formulas);
    }
    return null;
  },
}));

const shown = async (card: React.ReactNode) => {
  const page = render(<ToastProvider>{card}</ToastProvider>);
  const field = await screen.findByRole("textbox");
  await act(later);
  return { field, ...page };
};

beforeEach(() => {
  store.formulas = { on: true, shortcuts: "" };
});

it("keeps what was typed when the page is left", async () => {
  const card = await shown(<FormulasCard />);
  fireEvent.change(card.field, { target: { value: "zz \\zeta" } });
  card.unmount();
  await waitFor(() => expect(store.formulas.shortcuts).toBe("zz \\zeta"));
});

it("keeps new short forms when the switch is pressed right after", async () => {
  const { field } = await shown(<FormulasCard />);
  fireEvent.change(field, { target: { value: "zz \\zeta" } });
  fireEvent.blur(field);
  fireEvent.click(screen.getByRole("switch"));
  await waitFor(() => expect(store.formulas).toEqual({ on: false, shortcuts: "zz \\zeta" }));
  await act(later);
});
