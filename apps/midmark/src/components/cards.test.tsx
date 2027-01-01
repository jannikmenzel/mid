import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "@mid/ui";
import { beforeEach, expect, it, vi } from "vitest";
import type { Formulas, TemplateTitle as Entry } from "../lib/api";
import { FormulasCard } from "./FormulasCard";
import { TemplateTitle } from "./TemplateTitle";

const store = vi.hoisted(() => ({ titles: [] as Entry[], formulas: { on: true, shortcuts: "" } as Formulas }));
const later = () => new Promise((done) => setTimeout(done, 20));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: Entry & { formulas: Formulas }) => {
    if (command === "get_template_titles") return store.titles;
    if (command === "save_template_title") return (store.titles = args.title.trim() ? [{ template: args.template, title: args.title.trim() }] : []);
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
  store.titles = [];
  store.formulas = { on: true, shortcuts: "" };
});

it("clears the title of a template right after it was saved", async () => {
  const { field } = await shown(<TemplateTitle template="Templates/Daily.md" />);
  for (const [value, count] of [["{{date}}", 1], ["", 0]] as const) {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
    await waitFor(() => expect(store.titles).toHaveLength(count));
    await act(later);
  }
});

it("keeps what was typed when the page is left", async () => {
  const title = await shown(<TemplateTitle template="Templates/Daily.md" />);
  fireEvent.change(title.field, { target: { value: "{{date}}" } });
  title.unmount();
  await waitFor(() => expect(store.titles).toHaveLength(1));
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
