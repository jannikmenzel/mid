import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { AppShell } from "./AppShell";

const shell = (resizable?: boolean) => (
  <AppShell route="home" onNavigate={() => {}} rail={[]} onSearch={() => {}} resizable={resizable} side={{ label: "Side", content: "text" }}>
    page
  </AppShell>
);
const width = (name: string) => Number(screen.getByRole("separator", { name }).getAttribute("aria-valuenow"));

beforeEach(() => localStorage.clear());

it("widens the sidebars, never below their usual width, and remembers it", () => {
  window.innerWidth = 1400;
  const { unmount } = render(shell(true));
  const left = screen.getByRole("separator", { name: "Width of the navigation" });
  const right = screen.getByRole("separator", { name: "Width of the sidebar" });
  fireEvent.keyDown(left, { key: "ArrowLeft" });
  expect(width("Width of the navigation")).toBe(224);
  fireEvent.keyDown(left, { key: "ArrowRight" });
  fireEvent.keyDown(right, { key: "ArrowLeft" });
  expect(width("Width of the navigation")).toBe(240);
  expect(width("Width of the sidebar")).toBe(280);
  expect(screen.getByRole("complementary", { name: "Side" }).style.width).toBe("280px");
  unmount();
  render(shell(true));
  expect(width("Width of the sidebar")).toBe(280);
  fireEvent.doubleClick(screen.getByRole("separator", { name: "Width of the sidebar" }));
  expect(width("Width of the sidebar")).toBe(264);
});

it("has fixed sidebars unless an app asks for more", () => {
  render(shell());
  expect(screen.queryByRole("separator")).toBeNull();
});
