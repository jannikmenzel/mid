import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CommandPalette, type PaletteItem } from "./CommandPalette";
import { useEscape } from "./overlay";

const item = (id: string, title: string): PaletteItem => ({ id, group: "Actions", title, icon: null, run: () => {} });
const items = [item("a-new", "New note"), item("a-tour", "Start tutorial")];
const titles = () => screen.getAllByRole("listitem").map((li) => li.textContent);

describe("CommandPalette", () => {
  const setup = (submit = true) => {
    const run = vi.fn();
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} items={[{ ...item("a-new", "New note"), run }]} onSubmit={submit ? onSubmit : undefined} />);
    const input = screen.getByRole("textbox");
    const type = (text: string) => fireEvent.change(input, { target: { value: text } });
    const press = (key: string) => fireEvent.keyDown(input, { key });
    return { run, onSubmit, onClose, type, press };
  };

  it("hands the query to onSubmit on Enter", () => {
    const { run, onSubmit, onClose, type, press } = setup();
    type("  rewe ");
    press("Enter");
    expect(onSubmit).toHaveBeenCalledWith("rewe");
    expect(onClose).toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("runs the item picked with the arrow keys instead", () => {
    const { run, onSubmit, type, press } = setup();
    type("new");
    press("ArrowDown");
    press("Enter");
    expect(run).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("highlights an item only once it is picked when Enter searches", () => {
    const { type, press } = setup();
    type("new");
    const selected = () => screen.queryAllByRole("option", { selected: true });
    expect(selected()).toHaveLength(0);
    press("ArrowDown");
    expect(selected()).toHaveLength(1);
  });

  it("runs the highlighted item on Enter without onSubmit", () => {
    const { run, type, press } = setup(false);
    type("new");
    press("Enter");
    expect(run).toHaveBeenCalled();
  });

  it("closes only itself on Escape, wherever the focus is", () => {
    const sheet = vi.fn();
    const palette = vi.fn();
    const Under = () => (useEscape(true, sheet), null);
    render(<Under />);
    render(<CommandPalette open onClose={palette} items={items} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(palette).toHaveBeenCalledTimes(1);
    expect(sheet).not.toHaveBeenCalled();
  });

  it("puts the hide action after the other actions", () => {
    render(<CommandPalette open onClose={() => {}} items={items} />);
    expect(titles()[2]).toContain("Hide amounts");
  });

  it("has no hide action when the app turns it off", () => {
    render(<CommandPalette open onClose={() => {}} items={items} mask={false} />);
    expect(titles()).toHaveLength(items.length);
    expect(screen.queryByText("Hide amounts")).toBeNull();
  });

  it("takes the app's own label and position for the hide action", () => {
    render(<CommandPalette open onClose={() => {}} items={items} mask={{ hide: "Hide amounts and names", show: "Show amounts and names", before: "a-tour" }} />);
    const list = titles();
    expect(list[1]).toContain("Hide amounts and names");
    expect(list[2]).toContain("Start tutorial");
  });
});
