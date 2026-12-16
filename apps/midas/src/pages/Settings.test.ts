import { describe, expect, it } from "vitest";
import type { Rule } from "../lib/api";
import { byAction } from "./Settings";

const rule = (id: string, set_name: string | null, set_category_id: string | null): Rule => ({
  id,
  name: id,
  enabled: true,
  match_counterparty: id,
  match_purpose: null,
  match_iban: null,
  match_account_id: null,
  direction: "any",
  min_cents: null,
  max_cents: null,
  set_name,
  set_category_id,
  origin: "manual",
  matches: 0,
});

describe("byAction", () => {
  it("lists rules setting both first, then categories, then names", () => {
    const rules = [rule("a", "Name", null), rule("b", null, "c1"), rule("c", "Name", "c1"), rule("d", "Name", null), rule("e", null, "c2")];
    expect(byAction(rules).map((r) => r.id)).toEqual(["c", "b", "e", "a", "d"]);
  });
});
