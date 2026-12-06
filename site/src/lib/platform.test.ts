import { describe, expect, it } from "vitest";
import { detectOs } from "./platform";

describe("detectOs", () => {
  it.each([
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", "macos"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36", "windows"],
    ["Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/133.0", "linux"],
    ["Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "linux"],
    ["Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile Safari/537.36", "android"],
  ])("detects %s", (ua, os) => {
    expect(detectOs(ua)).toBe(os);
  });

  it.each([
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) Mobile/15E148 Safari/604.1",
    "",
  ])("has no download for %s", (ua) => {
    expect(detectOs(ua)).toBeNull();
  });

  it("treats an iPad that reports a Mac as a phone or tablet", () => {
    expect(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 5)).toBeNull();
  });
});
