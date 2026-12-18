import { act, render, screen } from "@testing-library/react";
import { Home } from "lucide-react";
import { afterEach, expect, it } from "vitest";
import { AppShell } from "./AppShell";
import { setSyncStatus, SyncStatusDock } from "./SyncStatus";

afterEach(() => act(() => setSyncStatus("bank", null)));

it("stacks sync notices above the rail footer instead of over it", () => {
  render(
    <>
      <AppShell route="home" onNavigate={() => {}} rail={[{ route: "home", label: "Home", icon: Home }]} onSearch={() => {}} railFooter={<div data-testid="footer">Update available</div>}>
        page
      </AppShell>
      <SyncStatusDock />
    </>,
  );
  act(() => setSyncStatus("bank", "Fetching Bank..."));

  const status = screen.getByRole("status");
  const footer = screen.getByTestId("footer");
  expect(status.closest("aside")).toBe(footer.closest("aside"));
  expect(status.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
