import { describe, expect, test } from "vitest";
import { type Category, type Transaction } from "./api";
import { transactionsCsv } from "./export";

function tx(over: Partial<Transaction>): Transaction {
  return {
    id: "t",
    account_id: "giro",
    account_name: "Girokonto",
    account_color: "#000000",
    date: "2026-05-01",
    value_date: null,
    amount_cents: 0,
    currency: "EUR",
    counterparty: null,
    counterparty_iban: null,
    purpose: null,
    note: null,
    category_id: null,
    category_name: null,
    category_color: null,
    category_builtin: false,
    category_kind: null,
    category_source: null,
    category_locked: false,
    rule_id: null,
    rule_name: null,
    name: null,
    contract_id: null,
    contract_name: null,
    contract_locked: false,
    transfer_peer_id: null,
    refund_peer_id: null,
    transfer_account_id: null,
    transfer_account_name: null,
    status: "booked",
    source: "csv",
    imported: true,
    mirror: false,
    business: false,
    business_account: false,
    business_expense: false,
    business_income: false,
    learned: 0,
    renamed: 0,
    remembered: false,
    ...over,
  };
}

const categories: Category[] = [
  { id: "food", parent_id: null, name: "Food", kind: "expense", color: "#111111", builtin: false, transaction_count: 1 },
  { id: "groceries", parent_id: "food", name: "Groceries", kind: "expense", color: "#222222", builtin: false, transaction_count: 1 },
];

const items = [
  tx({ id: "pay", date: "2026-05-02", amount_cents: -2525, counterparty: "Beispiel Markt", counterparty_iban: "DE02120300000000202051", purpose: "Einkauf; Rechnung \"42\"", name: "Markt", category_id: "groceries", category_name: "Groceries", contract_name: "Abo", refund_peer_id: "back" }),
  tx({ id: "back", date: "2026-05-10", amount_cents: 1000, counterparty: "=HYPERLINK(1)", refund_peer_id: "pay", status: "pending" }),
  tx({ id: "move", date: "2026-05-01", value_date: "2026-05-02", amount_cents: -5000, transfer_account_name: "Depot", note: "Sparen" }),
];

describe("transactionsCsv", () => {
  test("writes one row per booking, oldest first, with categories, contracts and links", () => {
    const lines = transactionsCsv(items, categories, false).split("\r\n");
    expect(lines[0]).toBe("Date,Value date,Account,Amount,Currency,Status,Name,Recipient / sender,IBAN,Purpose,Note,Parent category,Category,Contract,Transfer with,Linked refund,ID");
    expect(lines[1]).toBe("2026-05-01,2026-05-02,Girokonto,-50.00,EUR,Booked,,,,,Sparen,,,,Depot,,move");
    expect(lines[2]).toBe('2026-05-02,,Girokonto,-25.25,EUR,Booked,Markt,Beispiel Markt,DE02120300000000202051,"Einkauf; Rechnung ""42""",,Food,Groceries,Abo,,2026-05-10 10.00,pay');
    expect(lines[3]).toBe("2026-05-10,,Girokonto,10.00,EUR,Pending,,'=HYPERLINK(1),,,,,,,,2026-05-02 -25.25,back");
    expect(lines).toHaveLength(5);
    expect(lines[4]).toBe("");
  });

  test("uses semicolons, decimal commas and German dates for German", () => {
    const lines = transactionsCsv(items, categories, true).split("\r\n");
    expect(lines[0].split(";")).toHaveLength(17);
    expect(lines[1]).toBe("01.05.2026;02.05.2026;Girokonto;-50,00;EUR;Booked;;;;;Sparen;;;;Depot;;move");
    expect(lines[2]).toContain(';"Einkauf; Rechnung ""42""";');
    expect(lines[2]).toContain(";10.05.2026 10,00;pay");
  });
});
