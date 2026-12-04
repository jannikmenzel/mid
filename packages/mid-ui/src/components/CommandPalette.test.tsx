import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CommandPalette, type PaletteItem } from "./CommandPalette";

const item = (id: string, title: string): PaletteItem => ({ id, group: "Actions", title, icon: null, run: () => {} });
const items = [item("a-new", "New note"), item("a-tour", "Start tutorial")];
const titles = () => screen.getAllByRole("listitem").map((li) => li.textContent);

describe("CommandPalette", () => {
  it("puts the hide action after the other actions", () => {
    render(<CommandPalette open onClose={() => {}} items={items} />);
    expect(titles()[2]).toContain("Hide amounts");
  });

  it("takes the app's own label and position for the hide action", () => {
    render(<CommandPalette open onClose={() => {}} items={items} mask={{ hide: "Hide amounts and names", show: "Show amounts and names", before: "a-tour" }} />);
    const list = titles();
    expect(list[1]).toContain("Hide amounts and names");
    expect(list[2]).toContain("Start tutorial");
  });
});
