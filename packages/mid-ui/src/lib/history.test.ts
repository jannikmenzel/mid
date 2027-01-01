import { beforeEach, describe, expect, it, vi } from "vitest";

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

describe("history", () => {
  let history: typeof import("./history");
  let shown: string[];
  let stop: () => void;

  beforeEach(async () => {
    stop?.();
    vi.resetModules();
    window.history.pushState(null, "");
    history = await import("./history");
    shown = [];
    stop = history.startHistory("start", (route, params) => void shown.push(params.id ?? route));
  });

  it("does not add a step for the page that is already open", async () => {
    history.navigateTo("page", { id: "a" }, true);
    history.navigateTo("page", { id: "b" }, true);
    history.navigateTo("page", { id: "b" }, true);
    window.history.back();
    await settle();
    expect(shown).toEqual(["a"]);
  });

  it("opens a page right after an overlay closed", async () => {
    history.navigateTo("page", { id: "a" }, true);
    const token = history.openOverlay(() => {});
    history.closeOverlay(token);
    history.navigateTo("page", { id: "b" }, true);
    await settle();
    expect(window.history.state.params).toEqual({ id: "b" });
    window.history.back();
    await settle();
    expect(shown).toEqual(["a"]);
  });

  it("counts the steps back and forward", async () => {
    const at = () => [history.stepsBack(), history.stepsForward()];
    history.navigateTo("page", { id: "a" }, true);
    history.navigateTo("page", { id: "b" }, true);
    expect(at()).toEqual([2, 0]);
    history.stepHistory(-1);
    await settle();
    expect(at()).toEqual([1, 1]);
    history.stepHistory(1);
    await settle();
    expect(shown).toEqual(["a", "b"]);
    history.stepHistory(-1);
    await settle();
    history.navigateTo("page", { id: "c" }, true);
    expect(at()).toEqual([2, 0]);
    history.stepHistory(1);
    history.closeOverlay(history.openOverlay(() => {}));
    await settle();
    expect(at()).toEqual([2, 0]);
  });

  it("keeps values with their entry", async () => {
    history.navigateTo("page", { id: "a" }, true);
    history.keepInEntry("view", "table");
    history.navigateTo("page", { id: "b" }, true);
    expect(history.keptInEntry("view")).toBeNull();
    window.history.back();
    await settle();
    expect(history.keptInEntry("view")).toBe("table");
  });
});
