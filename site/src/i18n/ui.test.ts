import { describe, expect, it } from "vitest";
import de from "./de.json";
import en from "./en.json";
import { getLocalizedPath, langFromUrl, t } from "./ui";

function keys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

describe("translations", () => {
  it("have the same keys in German and English", () => {
    expect(keys(en).sort()).toEqual(keys(de).sort());
  });

  it("have no empty texts", () => {
    for (const [lang, table] of [["de", de], ["en", en]] as const) {
      for (const key of keys(table)) {
        const value = key.split(".").reduce<unknown>((v, k) => (v as Record<string, unknown>)[k], table);
        expect(Array.isArray(value) ? value.length : String(value).trim().length, `${lang}: ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it.each(Object.entries(de.apps))("have eight areas for %s", (_, app) => {
    expect(Object.keys(app.areas)).toHaveLength(8);
  });

  it("throws on a missing key", () => {
    expect(() => t("de", "nope.missing")).toThrow('Missing translation "nope.missing" for "de"');
  });

  it("reads nested keys", () => {
    expect(t("en", "nav.download")).toBe(en.nav.download);
  });
});

describe("paths", () => {
  it.each([
    ["de", "/", "/"],
    ["en", "/", "/en/"],
    ["en", "/midas/", "/en/midas/"],
    ["de", "/en/midas/", "/midas/"],
    ["de", "/en/", "/"],
    ["en", "/en/midnight/", "/en/midnight/"],
    ["en", "/midas/#download", "/en/midas/#download"],
    ["de", "/en/midas/#download", "/midas/#download"],
  ] as const)("%s %s → %s", (lang, path, expected) => {
    expect(getLocalizedPath(lang, path)).toBe(expected);
  });

  it("reads the language from the URL", () => {
    expect(langFromUrl(new URL("https://mid.jannikmenzel.me/en/midas/"))).toBe("en");
    expect(langFromUrl(new URL("https://mid.jannikmenzel.me/midas/"))).toBe("de");
    expect(langFromUrl(new URL("https://mid.jannikmenzel.me/english/"))).toBe("de");
  });
});
