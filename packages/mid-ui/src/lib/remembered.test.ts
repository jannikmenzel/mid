import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useRemembered } from "./hooks";

const ITEMS = [{ value: "week" as const }, { value: "month" as const }];
const use = (key = "a") => renderHook(() => useRemembered<"week" | "month">(key, "week", ITEMS));

describe("useRemembered", () => {
  it("remembers the last choice per key", () => {
    const first = use();
    expect(first.result.current[0]).toBe("week");
    act(() => first.result.current[1]("month"));
    expect(first.result.current[0]).toBe("month");
    first.unmount();
    expect(use().result.current[0]).toBe("month");
    expect(use("b").result.current[0]).toBe("week");
  });

  it("ignores a choice that no longer exists", () => {
    localStorage.setItem("a", "decade");
    expect(use().result.current[0]).toBe("week");
  });
});
