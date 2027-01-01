import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DateInput, Textarea } from "./ui-fields";

describe("Textarea", () => {
  beforeAll(() => {
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return this.value.includes("\n") ? 60 : 40;
      },
    });
  });

  it("grows with a line break", () => {
    const { container, rerender } = render(<Textarea value="one" onChange={() => {}} />);
    const el = container.querySelector("textarea")!;
    const before = Number.parseFloat(el.style.height);
    rerender(<Textarea value={"one\ntwo"} onChange={() => {}} />);
    expect(Number.parseFloat(el.style.height)).toBeGreaterThan(before);
  });
});

describe("DateInput", () => {
  it("stays open while the field keeps its place and closes when it moves", () => {
    render(<DateInput aria-label="Due" value="2026-12-30" onChange={() => {}} />);
    const input = screen.getByRole("textbox", { name: "Due" });
    const place = vi.spyOn(input.parentElement!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 80, 24));
    fireEvent.focus(input);
    fireEvent.scroll(input);
    expect(screen.queryByRole("button", { name: "Next month" })).toBeTruthy();
    place.mockReturnValue(new DOMRect(60, 100, 80, 24));
    fireEvent.scroll(document);
    expect(screen.queryByRole("button", { name: "Next month" })).toBeNull();
  });
});
