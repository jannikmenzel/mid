/// <reference types="vite/client" />
import { expect, it } from "vitest";

const files = import.meta.glob<string>(["../**/*.tsx", "../../../../apps/*/src/**/*.tsx", "../../../../app/src/**/*.tsx", "!../**/*.test.tsx", "!../../../../apps/*/src/**/*.test.tsx", "!../../../../app/src/**/*.test.tsx"], { query: "?raw", import: "default", eager: true });
const SOLID = /(^|\s)(hover|active|touch:active):bg-(subtle|panel|bg|line)(\s|$)/;
const ICON = /(^|\s)size-\d+(\.\d+)?!?(\s|$)/;

it("keeps the background of hovered icons translucent", () => {
  const solid = Object.entries(files).flatMap(([file, source]) => [
    ...[...source.matchAll(/"([^"\n]*)"/g)].filter(([, classes]) => SOLID.test(classes) && ICON.test(classes)).map(([, classes]) => `${file}: ${classes}`),
    ...[...source.matchAll(/<(?:IconButton|ToolButton)\b[^<]*?className=(?:"([^"]*)"|\{([^}]*)\})/g)].filter(([, plain, built]) => /hover:bg-(?!transparent)/.test(plain ?? built)).map(([tag]) => `${file}: ${tag}`),
  ]);
  expect(Object.keys(files).length).toBeGreaterThan(50);
  expect(solid).toEqual([]);
});
