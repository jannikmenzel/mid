import { describe, expect, it } from "vitest";
import midas from "./fixtures/midas-latest.json";
import midnight from "./fixtures/midnight-latest.json";
import { parseRelease, releasesUrl } from "./downloads";

const BASE = "https://github.com/jannikmenzel/mid/releases/download";

describe("parseRelease", () => {
  it("lists every Midas download in a fixed order", () => {
    const release = parseRelease("Midas", midas);
    expect(release?.version).toBe("1.0.0");
    expect(release?.downloads.map((d) => [d.os, d.variant, d.url])).toEqual([
      ["macos", "apple", `${BASE}/midas-v1.0.0/Midas_1.0.0_aarch64.dmg`],
      ["macos", "intel", `${BASE}/midas-v1.0.0/Midas_1.0.0_x64.dmg`],
      ["windows", "setup", `${BASE}/midas-v1.0.0/Midas_1.0.0_x64-setup.exe`],
      ["windows", "msi", `${BASE}/midas-v1.0.0/Midas_1.0.0_x64_en-US.msi`],
      ["linux", "appimage", `${BASE}/midas-v1.0.0/Midas_1.0.0_amd64.AppImage`],
      ["linux", "deb", `${BASE}/midas-v1.0.0/Midas_1.0.0_amd64.deb`],
      ["linux", "rpm", `${BASE}/midas-v1.0.0/Midas-1.0.0-1.x86_64.rpm`],
      ["android", "apk", `${BASE}/midas-v1.0.0/Midas_1.0.0_android_aarch64.apk`],
    ]);
  });

  it("leaves out platforms a release does not have", () => {
    const release = parseRelease("Midnight", midnight);
    expect(release?.downloads.map((d) => d.variant)).toEqual(["apple", "intel", "setup", "appimage", "deb"]);
  });

  it("names the file of each download", () => {
    const release = parseRelease("Midnight", midnight);
    expect(release?.downloads[0].file).toBe("Midnight_1.0.0_aarch64.dmg");
  });

  it("keeps the publish date", () => {
    expect(parseRelease("Midas", midas)?.date).toBe("2026-12-06");
  });

  it("rejects data that is not a release", () => {
    expect(parseRelease("Midas", null)).toBeNull();
    expect(parseRelease("Midas", "nope")).toBeNull();
    expect(parseRelease("Midas", { version: "1.0.0" })).toBeNull();
    expect(parseRelease("Midas", { platforms: {} })).toBeNull();
  });

  it("ignores links outside the releases of the repository", () => {
    const release = parseRelease("Midas", {
      version: "1.0.0",
      platforms: {
        "windows-x86_64-nsis": { url: "https://example.com/Midas_1.0.0_x64-setup.exe" },
        "linux-x86_64-deb": { url: `${BASE}/midas-v1.0.0/Midas_1.0.0_amd64.deb` },
      },
    });
    expect(release?.downloads.map((d) => d.variant)).toEqual(["deb"]);
  });

  it.each([
    `${BASE}/midas-v1.0.0/%2e%2e/evil.exe`,
    `${BASE}/midas-v1.0.0/Midas.exe?redirect=x`,
    `${BASE}/midas-v1.0.0/Midas.exe#x`,
    `${BASE}/midas-v1.0.0/sub/Midas.exe`,
    `${BASE}/../../other/repo/Midas.exe`,
    `${BASE}/../Midas.exe`,
    "https://github.com.evil.com/jannikmenzel/mid/releases/download/midas-v1.0.0/Midas.exe",
  ])("rejects the link %s", (url) => {
    expect(parseRelease("Midas", { version: "1.0.0", platforms: { "windows-x86_64-nsis": { url } } })).toBeNull();
  });

  it("returns null when no download is left", () => {
    expect(parseRelease("Midas", { version: "1.0.0", platforms: { "windows-x86_64-nsis": { url: "http://x" } } })).toBeNull();
  });
});

describe("releasesUrl", () => {
  it("filters the releases page for the app", () => {
    expect(releasesUrl("midas")).toBe("https://github.com/jannikmenzel/mid/releases?q=midas&expanded=true");
  });
});
