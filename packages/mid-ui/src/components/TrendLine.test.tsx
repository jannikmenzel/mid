import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrendLine } from "./TrendLine";

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 100, left: 0 } as DOMRect);
});
afterEach(() => vi.restoreAllMocks());

const chart = (values: number[], hover: number | null, onHover = vi.fn()) => (
  <TrendLine label="Trend" values={values} height={100} x={(i, width) => i * i * (width / 9)} y={(v) => v} color="red" hover={hover} onHover={onHover} tip="Tip" />
);

describe("TrendLine", () => {
  it("picks the point nearest to the pointer", () => {
    const onHover = vi.fn();
    render(chart([1, 2, 3, 4], null, onHover));
    fireEvent.pointerMove(screen.getByRole("img"), { clientX: 40 });
    expect(onHover).toHaveBeenLastCalledWith(2);
    fireEvent.pointerLeave(screen.getByRole("img"));
    expect(onHover).toHaveBeenLastCalledWith(null);
  });

  it("drops a hover that no longer has a point", () => {
    const { rerender } = render(chart([1, 2, 3, 4], 3));
    expect(screen.getByText("Tip")).toBeTruthy();
    rerender(chart([1, 2], 3));
    expect(screen.queryByText("Tip")).toBeNull();
  });

  it("shows a single value as a dot", () => {
    const { container } = render(chart([5], null));
    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expect(container.querySelectorAll("path")).toHaveLength(0);
  });
});
