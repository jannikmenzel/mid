import { expect, it } from "vitest";
import { fillTemplate } from "./template";

it("fills title, date and time", () => {
  const now = new Date(2027, 0, 5, 9, 7);
  expect(fillTemplate("# {{title}}\n{{date}} {{time}} {{date:dddd, DD. MMMM YYYY [at] HH}} {{other}}", "Plan", now)).toBe("# Plan\n2027-01-05 09:07 Tuesday, 05. January 2027 at 09 {{other}}");
});
