import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useToday } from "./today";

afterEach(() => vi.useRealTimers());

it("moves on at midnight", () => {
  vi.useFakeTimers({ now: new Date(2026, 2, 1, 23, 59, 30) });
  const { result } = renderHook(useToday);
  expect(result.current).toBe("2026-03-01");
  act(() => void vi.advanceTimersByTime(40_000));
  expect(result.current).toBe("2026-03-02");
});
