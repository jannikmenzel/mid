import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { errorMessage, centsToInput, date, money, parseMoney, todayIso, t, dataChanged, Button, cx, DateInput, Field, Input, PickSelect, Sheet, Toggle, useToast, DeleteButton, DeleteIcon } from "@mid/ui";
import { IbanInput } from "./IbanInput";
import { api, type Account, type AccountInput, type AccountKind, type Valuation } from "../lib/api";
import { ACCOUNT_KINDS, COLORS, DEFAULT_COLOR, valuedByHand, withInstitution } from "../lib/labels";
import { BankLink } from "./BankSync";
import { WealthfolioSource } from "./Wealthfolio";

export type AccountTarget = Account | { kind: AccountKind } | null;

function empty(kind: AccountKind): AccountInput {
  return { name: "", kind, institution: null, iban: null, currency: "EUR", opening_balance_cents: 0, color: DEFAULT_COLOR, in_net_worth: true, archived: false, business: false };
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5 touch:gap-2.5">
      {COLORS.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={c}
          aria-pressed={value === c}
          onClick={() => onChange(c)}
          className={cx("size-6 rounded-full border-2 touch:size-9", value === c ? "border-fg" : "border-transparent")}
          style={{ background: c }}
        />
      ))}
    </div>
  );
}

function Valuations({ account }: { account: Account }) {
  const toast = useToast();
  const [items, setItems] = useState<Valuation[]>([]);
  const [day, setDay] = useState(todayIso());
  const [value, setValue] = useState("");
  const load = () => api.listValuations(account.id).then(setItems).catch((e) => toast.error(errorMessage(e)));
  useEffect(() => {
    load();
  }, [account.id]);
  const add = async () => {
    const cents = parseMoney(value);
    if (cents === null) return toast.error(t("Enter a value"));
    try {
      await api.saveValuation({ account_id: account.id, date: day, value_cents: Math.abs(cents), note: null });
      setValue("");
      await load();
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
        <Field label={t("Date")}>
          <DateInput value={day} onChange={setDay} />
        </Field>
        <Field label={account.kind === "loan" ? t("Outstanding debt") : t("Value")}>
          <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0,00" />
        </Field>
        <Button icon={<Plus className="size-3.5" />} onClick={add}>
          {t("Add")}
        </Button>
      </div>
      <ul className="divide-y divide-line rounded-md border border-line">
        {items.length === 0 && <li className="px-3 py-2 text-xs text-muted">{t("No values yet")}</li>}
        {items.map((v) => (
          <li key={v.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-body">
            <span className="text-muted">{date(v.date)}</span>
            <span className="tabular ml-auto">{money(account.kind === "loan" ? -v.value_cents : v.value_cents, account.currency)}</span>
            <DeleteIcon onConfirm={() => api.deleteValuation(v.id).then(load).then(dataChanged)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AccountSheet({ target, onClose, onSaved }: { target: AccountTarget; onClose: () => void; onSaved?: (id: string) => void }) {
  const toast = useToast();
  const existing = target && "id" in target ? target : null;
  const [form, setForm] = useState<AccountInput>(empty("checking"));
  const [opening, setOpening] = useState("");
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    if ("id" in target) {
      setForm({ ...target });
      setOpening(target.opening_balance_cents ? centsToInput(target.opening_balance_cents) : "");
    } else {
      setForm(empty(target.kind));
      setOpening("");
    }
    setValue("");
  }, [target]);

  const set = <K extends keyof AccountInput>(key: K, value: AccountInput[K]) => setForm((f) => ({ ...f, [key]: value }));
  const handValued = valuedByHand(form.kind);

  const save = async () => {
    setSaving(true);
    try {
      const businessKind = !handValued && form.kind !== "depot" && form.kind !== "crypto";
      const id = await api.saveAccount({
        ...form,
        institution: existing || withInstitution(form.kind) ? form.institution : null,
        iban: existing || !(handValued || form.kind === "cash") ? form.iban : null,
        business: businessKind && !!form.business,
        opening_balance_cents: handValued ? 0 : (parseMoney(opening) ?? 0),
      });
      const cents = !existing && handValued ? parseMoney(value) : null;
      try {
        if (cents) await api.saveValuation({ account_id: id, date: todayIso(), value_cents: Math.abs(cents), note: null });
        toast.success(existing ? t("Account saved") : t("Account created"));
      } catch (e) {
        toast.error(errorMessage(e));
      }
      dataChanged();
      onSaved?.(id);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={target !== null}
      onClose={onClose}
      title={existing ? existing.name : t("New account")}
      footer={
        <>
          {existing && (
            <div className="mr-auto">
              <DeleteButton
                onConfirm={async () => {
                  await api.deleteAccount(existing.id);
                  dataChanged();
                  onClose();
                }}
              />
            </div>
          )}
          <Button onClick={onClose} className="max-md:hidden">{t("Cancel")}</Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("Name")}>
          <Input autoFocus value={form.name} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <Field label={t("Type")}>
          <PickSelect value={form.kind} onChange={(v) => set("kind", v as AccountKind)} options={Object.entries(ACCOUNT_KINDS).map(([value, label]) => ({ value, label }))} />
        </Field>
        {withInstitution(form.kind) && (
          <Field label={t("Bank or provider")}>
            <Input value={form.institution ?? ""} onChange={(e) => set("institution", e.target.value || null)} />
          </Field>
        )}
        {!handValued && (
          <>
            {form.kind !== "cash" && (
              <Field label="IBAN">
                <IbanInput value={form.iban ?? ""} onChange={(v) => set("iban", v || null)} placeholder="DE00 0000 0000 0000 0000 00" />
              </Field>
            )}
            <Field label={t("Opening balance")} hint={t("Balance before the first transaction recorded in Midas.")}>
              <Input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0,00" />
            </Field>
          </>
        )}
        {!existing && handValued && (
          <Field label={form.kind === "loan" ? t("Outstanding debt") : t("Value")}>
            <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0,00" />
          </Field>
        )}
        <Field label={t("Color")}>
          <ColorPicker value={form.color} onChange={(c) => set("color", c)} />
        </Field>
        <Toggle checked={form.in_net_worth} onChange={(v) => set("in_net_worth", v)} label={t("Count towards net worth")} />
        {!handValued && form.kind !== "depot" && form.kind !== "crypto" && (
          <Toggle checked={form.business ?? false} onChange={(v) => set("business", v)} label={t("Business account")} />
        )}
        {existing && !handValued && (
          <WealthfolioSource
            accountId={existing.id}
            otherwise={existing.kind !== "depot" && existing.kind !== "crypto" && <BankLink accountId={existing.id} iban={existing.iban} />}
          />
        )}
        {existing && <Toggle checked={form.archived} onChange={(v) => set("archived", v)} label={t("Archived")} />}
        {existing && handValued && <Valuations account={existing} />}
      </div>
    </Sheet>
  );
}
