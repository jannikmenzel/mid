import { lang, t } from "@mid/ui";
import { writeFile } from "@tauri-apps/plugin-fs";
import { api, type Category, type Transaction } from "./api";
import { translated } from "./labels";

const PAGE = 1000;

const ANDROID = navigator.userAgent.includes("Android");

export async function saveCsv(path: string, csv: string): Promise<void> {
  if (ANDROID) await writeFile(path, new TextEncoder().encode(`\uFEFF${csv}`));
  else await api.saveCsv(path, csv);
}

export async function allTransactions(): Promise<Transaction[]> {
  const items: Transaction[] = [];
  for (;;) {
    const page = await api.listTransactions({ limit: PAGE, offset: items.length });
    items.push(...page.items);
    if (page.items.length < PAGE || items.length >= page.total_count) return items;
  }
}

const FORMULA = /^[=+\-@\t\r]/;

function text(value: string | null | undefined): string {
  const s = value ?? "";
  return FORMULA.test(s) ? `'${s}` : s;
}

function quote(value: string, sep: string): string {
  return value.includes(sep) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function transactionsCsv(items: Transaction[], categories: Category[], de = lang() === "de"): string {
  const sep = de ? ";" : ",";
  const date = (iso: string | null) => {
    if (!iso) return "";
    if (!de) return iso;
    const [y, m, d] = iso.split("-");
    return `${d}.${m}.${y}`;
  };
  const amount = (cents: number) => {
    const abs = Math.abs(cents);
    const value = `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
    return de ? value.replace(".", ",") : value;
  };
  const byCategory = new Map(categories.map((c) => [c.id, c]));
  const byId = new Map(items.map((i) => [i.id, i]));
  const categoryOf = (i: Transaction) => (i.category_name ? translated(i.category_name, i.category_builtin) : "");
  const parentOf = (i: Transaction) => {
    const own = i.category_id ? byCategory.get(i.category_id) : undefined;
    if (!own) return "";
    const parent = own.parent_id ? byCategory.get(own.parent_id) : undefined;
    return parent ? translated(parent.name, parent.builtin) : translated(own.name, own.builtin);
  };
  const refundOf = (i: Transaction) => {
    const peer = i.refund_peer_id ? byId.get(i.refund_peer_id) : undefined;
    return peer ? `${date(peer.date)} ${amount(peer.amount_cents)}` : "";
  };
  const header = [
    t("Date"),
    t("Value date"),
    t("Account"),
    t("Amount"),
    t("Currency"),
    t("Status"),
    t("Name"),
    t("Recipient / sender"),
    t("IBAN"),
    t("Purpose"),
    t("Note"),
    t("Parent category"),
    t("Category"),
    t("Contract"),
    t("Transfer with"),
    t("Linked refund"),
    t("ID"),
  ];
  const rows = [...items]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((i) => [
      date(i.date),
      date(i.value_date),
      text(i.account_name),
      amount(i.amount_cents),
      i.currency,
      i.status === "pending" ? t("Pending") : t("Booked"),
      text(i.name),
      text(i.counterparty),
      text(i.counterparty_iban),
      text(i.purpose),
      text(i.note),
      text(parentOf(i)),
      text(categoryOf(i)),
      text(i.contract_name),
      text(i.transfer_account_name),
      refundOf(i),
      i.id,
    ]);
  return [header, ...rows].map((row) => row.map((cell) => quote(cell, sep)).join(sep) + "\r\n").join("");
}
