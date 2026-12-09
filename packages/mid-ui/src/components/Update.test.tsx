import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Release } from "../lib/api";
import { setAppName } from "../lib/app";
import { UPDATE_EVENT } from "../lib/events";
import { MomentProvider } from "./ActionMoment";
import { ToastProvider } from "./ui";
import { inline, UpdateDialog, useInstalledNotice, useUpdate } from "./Update";

const mocks = vi.hoisted(() => ({
  updateStatus: vi.fn(),
  installUpdate: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: mocks,
}));

const release: Release = { version: "0.2.0", notes: [] };

function Install({ ready }: { ready: boolean }) {
  const update = useUpdate();
  useInstalledNotice(update.current, ready);
  return (
    <button type="button" data-current={update.current ?? ""} disabled={!update.available} onClick={update.install}>
      install
    </button>
  );
}

function setup({ last, available = null, ready = true, restarts = true }: { last: string | null; available?: Release | null; ready?: boolean; restarts?: boolean }) {
  if (last) localStorage.setItem("last-version", last);
  mocks.updateStatus.mockResolvedValue({ current: "0.1.5", available, restarts });
  const tree = (ready: boolean) => (
    <ToastProvider>
      <MomentProvider>
        <Install ready={ready} />
      </MomentProvider>
    </ToastProvider>
  );
  const { rerender } = render(tree(ready));
  return { unlock: () => rerender(tree(true)) };
}

const settled = () =>
  waitFor(() => {
    expect(screen.getByText("install").dataset.current).toBe("0.1.5");
    expect(localStorage.getItem("last-version")).toBe("0.1.5");
  });
const loaded = () => waitFor(() => expect(screen.getByText<HTMLButtonElement>("install").disabled).toBe(false));

describe("release note markup", () => {
  it("renders backticks as code and keeps bold", () => {
    render(<span>{inline("Lists live in `src-tauri/data/` and **Open Anyway**")}</span>);
    expect(screen.getByText("src-tauri/data/").tagName).toBe("CODE");
    expect(screen.getByText("Open Anyway").tagName).toBe("STRONG");
  });
});

describe("update moment", () => {
  beforeEach(() => {
    setAppName("Atlas");
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("appears after the version changed and remembers the new one", async () => {
    setup({ last: "0.1.4" });
    expect(await screen.findByText("Atlas 0.1.5")).toBeTruthy();
    expect(localStorage.getItem("last-version")).toBe("0.1.5");
  });

  it("waits until the app is unlocked", async () => {
    const { unlock } = setup({ last: "0.1.4", ready: false });
    await waitFor(() => expect(mocks.updateStatus).toHaveBeenCalled());
    expect(screen.queryByText("Atlas 0.1.5")).toBeNull();
    expect(localStorage.getItem("last-version")).toBe("0.1.4");
    unlock();
    expect(await screen.findByText("Atlas 0.1.5")).toBeTruthy();
  });

  it("stays away when the version is the same", async () => {
    setup({ last: "0.1.5" });
    await settled();
    await act(async () => {});
    expect(document.querySelector(".moment")).toBeNull();
  });

  it("stays away when the version went back, like after a fake update in development", async () => {
    setup({ last: "0.2.0" });
    await settled();
    await act(async () => {});
    expect(document.querySelector(".moment")).toBeNull();
  });

  it("compares versions by number, not by text", async () => {
    setup({ last: "0.1.10" });
    await settled();
    await act(async () => {});
    expect(document.querySelector(".moment")).toBeNull();
  });

  it("stays away on a fresh install", async () => {
    setup({ last: null });
    await settled();
    await act(async () => {});
    expect(document.querySelector(".moment")).toBeNull();
  });

  it("covers the screen while installing", async () => {
    mocks.installUpdate.mockReturnValue(new Promise(() => {}));
    setup({ last: "0.1.5", available: release });
    await loaded();
    fireEvent.click(screen.getByText("install"));
    expect(await screen.findByText("Installing update")).toBeTruthy();
    expect(screen.getByText("Version 0.2.0, Atlas restarts afterwards")).toBeTruthy();
  });

  it("says the app closes when it cannot restart itself, like on Android", async () => {
    mocks.installUpdate.mockReturnValue(new Promise(() => {}));
    setup({ last: "0.1.5", available: release, restarts: false });
    await loaded();
    fireEvent.click(screen.getByText("install"));
    expect(await screen.findByText("Installing update")).toBeTruthy();
    expect(screen.getByText("Version 0.2.0, Atlas closes during the install")).toBeTruthy();
  });

  it("points to the downloaded file when the system takes over", async () => {
    mocks.installUpdate.mockResolvedValue(undefined);
    setup({ last: "0.1.5", available: release, restarts: false });
    await loaded();
    fireEvent.click(screen.getByText("install"));
    expect(await screen.findByText("Download started. Open the file to install the update.", {}, { timeout: 3000 })).toBeTruthy();
  });

  it("closes and reports the error when installing fails", async () => {
    mocks.installUpdate.mockRejectedValue(new Error("offline"));
    setup({ last: "0.1.5", available: release });
    await loaded();
    fireEvent.click(screen.getByText("install"));
    await waitFor(() => expect(screen.getByText(/offline/)).toBeTruthy());
    expect(document.querySelector(".moment")).toBeNull();
  });
});

function Notes() {
  const update = useUpdate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={!update.available} onClick={() => setOpen(true)}>
        open
      </button>
      <span>{open ? "shown" : "hidden"}</span>
      <UpdateDialog update={update} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

describe("update dialog", () => {
  const notes: Release = {
    version: "0.2.0",
    notes: [
      { title: "Added", items: ["Charts for **every** account"] },
      { title: "Fixed", items: ["Import keeps the date"] },
    ],
  };

  beforeEach(() => {
    setAppName("Atlas");
    localStorage.clear();
    vi.clearAllMocks();
    mocks.updateStatus.mockResolvedValue({ current: "0.1.5", available: notes, restarts: true });
  });

  const open = async () => {
    render(
      <ToastProvider>
        <MomentProvider>
          <Notes />
        </MomentProvider>
      </ToastProvider>,
    );
    await waitFor(() => expect(screen.getByText<HTMLButtonElement>("open").disabled).toBe(false));
    fireEvent.click(screen.getByText("open"));
  };

  it("shows the release notes of the new version", async () => {
    await open();
    expect(screen.getByRole("dialog", { name: "Atlas 0.2.0" })).toBeTruthy();
    expect(screen.getByText("Takes just a moment, then Atlas restarts.")).toBeTruthy();
    expect(screen.getByText("New")).toBeTruthy();
    expect(screen.getByText("every").tagName).toBe("STRONG");
    expect(screen.getByText("Import keeps the date")).toBeTruthy();
  });

  it("installs from the dialog and closes it", async () => {
    mocks.installUpdate.mockReturnValue(new Promise(() => {}));
    await open();
    fireEvent.click(screen.getByText("Update now"));
    expect(screen.getByText("hidden")).toBeTruthy();
    expect(await screen.findByText("Installing update")).toBeTruthy();
    expect(mocks.installUpdate).toHaveBeenCalled();
  });

  it("names the sheet on phones", async () => {
    window.matchMedia = ((query: string) => ({ matches: true, media: query })) as unknown as typeof window.matchMedia;
    await open();
    expect(screen.getByRole("dialog", { name: "Atlas 0.2.0" })).toBeTruthy();
  });

  it("closes when the update is gone", async () => {
    await open();
    expect(screen.getByText("shown")).toBeTruthy();
    act(() => {
      window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: null }));
    });
    expect(screen.getByText("hidden")).toBeTruthy();
  });

  it("closes without installing on later", async () => {
    await open();
    fireEvent.click(screen.getByText("Later"));
    expect(screen.getByText("hidden")).toBeTruthy();
    expect(mocks.installUpdate).not.toHaveBeenCalled();
  });
});
