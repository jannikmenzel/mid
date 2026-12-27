import { expect, it } from "vitest";
import { de as kit } from "../../../../packages/mid-ui/src/lib/i18n.de";
import { de } from "./i18n.de";

const files = import.meta.glob<string>(["../**/*.ts", "../**/*.tsx", "!../**/*.test.*"], { query: "?raw", import: "default", eager: true });

const used = new Set(Object.values(files).flatMap((source) => [...source.matchAll(/\bt\((?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/g)].map((match) => match[1] ?? match[2])));

it("has a German text for everything the app shows and no spare ones", () => {
  expect([...used].filter((text) => !(text in de) && !(text in kit))).toEqual([]);
  expect(Object.keys(de).filter((text) => !used.has(text))).toEqual([]);
});
