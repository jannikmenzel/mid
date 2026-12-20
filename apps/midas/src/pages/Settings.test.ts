import { describe, expect, it } from "vitest";
import type { Account, Rule } from "../lib/api";
import { ACCOUNT_KINDS, KIND_ORDER } from "../lib/labels";
import { byAction, byKind } from "./Settings";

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

describe("byKind", () => {
  const account = (id: string, kind: Account["kind"]) => ({ id, kind }) as Account;
  it("groups accounts by kind and keeps their order within a group", () => {
    const groups = byKind([account("visa", "credit_card"), account("giro", "checking"), account("amex", "credit_card"), account("kredit", "loan"), account("giro2", "checking")]);
    expect(groups.map((g) => [g.kind, g.accounts.map((a) => a.id)])).toEqual([
      ["checking", ["giro", "giro2"]],
      ["credit_card", ["visa", "amex"]],
      ["loan", ["kredit"]],
    ]);
  });

  it("knows every account kind", () => {
    expect([...KIND_ORDER].sort()).toEqual(Object.keys(ACCOUNT_KINDS).sort());
  });
});
