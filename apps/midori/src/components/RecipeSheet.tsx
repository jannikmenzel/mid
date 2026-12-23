import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button, DeleteButton, Field, IconButton, Input, Meta, Sheet, dataChanged, errorMessage, t, useMoment, useToast } from "@mid/ui";
import { api, type FoodSummary, type Macros, type Recipe } from "../lib/api";
import { grams, kcal, macroParts, scale, sumMacros, toInput, toMg } from "../lib/format";
import { FoodResults, useFoodSearch } from "./FoodSearch";

export interface NewPart {
  food_ref: string;
  name: string;
  per100: Macros;
  amount_mg: number;
}

export type RecipeTarget = Recipe | { new: true; parts?: NewPart[] } | null;

interface Part {
  food_ref: string;
  name: string;
  per100: Macros;
  text: string;
}

const EMPTY = { name: "", servings: "1", weight: "", parts: [] as Part[] };
const KEYS: (keyof Macros)[] = ["kcal", "protein", "carbs", "fat"];

function toForm(target: Exclude<RecipeTarget, null>): typeof EMPTY {
  if ("new" in target) return { ...EMPTY, parts: (target.parts ?? []).map(({ amount_mg, ...part }) => ({ ...part, text: toInput(amount_mg) })) };
  return {
    name: target.name,
    servings: String(target.servings),
    weight: target.yield_mg ? toInput(target.yield_mg) : "",
    parts: target.ingredients.map((i) => ({ food_ref: i.food_ref, name: i.name, per100: i, text: toInput(i.amount_mg) })),
  };
}

export function RecipeSheet({ target, onClose }: { target: RecipeTarget; onClose: () => void }) {
  const toast = useToast();
  const moment = useMoment();
  const [form, setForm] = useState(EMPTY);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const existing = target && !("new" in target) ? target : null;
  const found = useFoodSearch(query, target !== null && query.trim() !== "");
  const results = query.trim() ? found?.filter((f) => f.food_ref !== `recipe:${existing?.id}`) : null;

  useEffect(() => {
    if (!target) return;
    setForm(toForm(target));
    setQuery("");
  }, [target]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  const amounts = form.parts.map((p) => toMg(p.text));
  const complete = form.parts.length > 0 && amounts.every(Boolean);
  const servings = /^\d+$/.test(form.servings.trim()) ? Number(form.servings) : 0;
  const weight = toMg(form.weight) ?? amounts.reduce<number>((sum, mg) => sum + (mg ?? 0), 0);
  const serving = complete && servings > 0 ? scale(sumMacros(form.parts.map((p, i) => scale(p.per100, (amounts[i] ?? 0) / 100_000))), 1 / servings) : null;
  const lacking = form.parts.filter((p) => KEYS.some((key) => p.per100[key] === null)).map((p) => p.name);

  const add = (f: FoodSummary) => {
    set({ parts: [...form.parts, { food_ref: f.food_ref, name: f.name, per100: f, text: f.portion_mg ? toInput(f.portion_mg) : "" }] });
    setQuery("");
  };

  const save = async () => {
    if (!form.name.trim()) return toast.error(t("Enter a name"));
    if (form.parts.length === 0) return toast.error(t("Add an ingredient"));
    if (!complete) return toast.error(t("Enter an amount"));
    const yield_mg = toMg(form.weight);
    if (servings < 1 || (form.weight.trim() && !yield_mg)) return toast.error(t("Enter a valid number"));
    setSaving(true);
    try {
      await api.saveRecipe({
        id: existing?.id ?? null,
        name: form.name.trim(),
        servings,
        yield_mg,
        ingredients: form.parts.map((p, i) => ({ food_ref: p.food_ref, amount_mg: amounts[i] as number })),
      });
      dataChanged();
      if (existing) toast.success(t("Saved"));
      else void moment.show({ title: t("Dish saved"), detail: form.name.trim() });
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing) return;
    try {
      await api.deleteRecipe(existing.id);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Sheet
      open={target !== null}
      onClose={onClose}
      title={existing ? t("Edit dish") : t("New dish")}
      footer={
        <>
          {existing && <DeleteButton className="mr-auto" onConfirm={remove} />}
          <Button className="max-md:hidden" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("Name")}>
          <Input autoFocus value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 items-end gap-3">
          <Field label={t("Servings")}>
            <Input inputMode="numeric" className="tabular text-right" value={form.servings} onChange={(e) => set({ servings: e.target.value })} />
          </Field>
          <Field label={t("Finished weight in g")}>
            <Input inputMode="decimal" className="tabular text-right" value={form.weight} onChange={(e) => set({ weight: e.target.value })} />
          </Field>
        </div>
        {form.parts.length > 0 && (
          <ul aria-label={t("Ingredients")} className="divide-y divide-line rounded-md border border-line">
            {form.parts.map((p, i) => (
              <li key={i} className="flex items-center gap-2 py-1.5 pr-1 pl-3">
                <span className="min-w-0 flex-1 truncate text-body">{p.name}</span>
                <Input
                  aria-label={t("Amount of {name} in g", { name: p.name })}
                  inputMode="decimal"
                  className="tabular w-20 shrink-0 text-right"
                  value={p.text}
                  onChange={(e) => set({ parts: form.parts.map((other, j) => (j === i ? { ...other, text: e.target.value } : other)) })}
                />
                <span className="text-xs text-muted">g</span>
                <IconButton label={t("Remove {name}", { name: p.name })} onClick={() => set({ parts: form.parts.filter((_, j) => j !== i) })}>
                  <X className="size-4" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <Field label={t("Add ingredient")}>
          <Input value={query} placeholder={t("Name or brand")} enterKeyHint="search" onChange={(e) => setQuery(e.target.value)} />
        </Field>
        {results && results.length === 0 && <p className="text-body text-muted">{t("No foods found")}</p>}
        {results && results.length > 0 && <FoodResults foods={results} title={t("per 100 g")} onPick={add} />}
        {serving && (
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted">{t("Per serving, {weight}", { weight: grams(weight / servings / 1000) })}</span>
            <div className="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2 text-body">
              <Meta className="text-xs text-muted" parts={macroParts(serving)} />
              <span className="tabular shrink-0 font-medium">{kcal(serving.kcal)}</span>
            </div>
            {lacking.length > 0 && <span className="text-xs text-muted">{t("Values missing for {names}", { names: lacking.join(", ") })}</span>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
