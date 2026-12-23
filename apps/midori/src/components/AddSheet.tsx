import { useEffect, useRef, useState } from "react";
import { Star, X } from "lucide-react";
import { Button, DateInput, Field, IconButton, Input, Meta, PickSelect, Sheet, dataChanged, errorMessage, prefersReducedMotion, t, useToast } from "@mid/ui";
import { api, type FoodSummary, type Meal } from "../lib/api";
import { MEALS, grams, kcal, macroParts, scale, sumMacros } from "../lib/format";
import { useProteinGoal } from "../lib/goals";
import { amountMg, amountOf, firstAmount, inUnit, type AmountInput, type Unit } from "../lib/portion";
import { CHECK_MS, DrawnCheck } from "./DrawnCheck";
import { useFoodPicker } from "./FoodPicker";
import { RecipeSheet, type RecipeTarget } from "./RecipeSheet";

export type AddTarget = { new: true; meal: Meal; scan?: boolean } | null;

interface Item {
  key: number;
  food: FoodSummary;
  amount: AmountInput;
}

const mgOf = (item: Item) => amountMg(item.amount, item.food.portion_mg);
const eatenOf = (item: Item) => scale(item.food, (mgOf(item) ?? 0) / 100_000);

function ItemRow({ item, onChange, onEnter, onStar, onRemove }: { item: Item; onChange: (amount: AmountInput) => void; onEnter: () => void; onStar: () => void; onRemove: () => void }) {
  const { food, amount } = item;
  return (
    <li className="flex flex-col gap-1.5 py-2 pr-1 pl-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-body">{food.name}</span>
        <span className="tabular shrink-0 text-body">{kcal(eatenOf(item).kcal)}</span>
        <IconButton label={t("Remove {name}", { name: food.name })} onClick={onRemove}>
          <X className="size-4" />
        </IconButton>
      </div>
      <div className="flex items-center gap-2">
        <Input
          aria-label={t("Amount of {name}", { name: food.name })}
          autoFocus={!amount.text}
          inputMode="decimal"
          className="tabular w-20 shrink-0 text-right"
          value={amount.text}
          onChange={(e) => onChange({ text: e.target.value, unit: amount.unit })}
          onKeyDown={(e) => e.key === "Enter" && onEnter()}
        />
        {food.portion_mg ? (
          <PickSelect
            className="min-w-0 flex-1"
            aria-label={t("Unit of {name}", { name: food.name })}
            value={amount.unit}
            onChange={(unit) => onChange(inUnit(amount, unit as Unit, food.portion_mg))}
            options={[
              { value: "portion", label: `${food.portion_name ?? t("Portion")}, ${grams(food.portion_mg / 1000)}` },
              { value: "g", label: "g" },
            ]}
          />
        ) : (
          <span className="flex-1 text-xs text-muted">g</span>
        )}
        <IconButton label={food.favourite ? t("Remove from favourites") : t("Add to favourites")} aria-pressed={food.favourite} onClick={onStar}>
          <Star className={food.favourite ? "size-4 fill-current text-fg touch:size-5" : "size-4 touch:size-5"} />
        </IconButton>
      </div>
    </li>
  );
}

export function AddSheet({ target, date, onClose }: { target: AddTarget; date: string; onClose: () => void }) {
  const toast = useToast();
  const withProteinGoal = useProteinGoal();
  const [items, setItems] = useState<Item[]>([]);
  const [meal, setMeal] = useState<Meal>("breakfast");
  const [day, setDay] = useState(date);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [dish, setDish] = useState<RecipeTarget>(null);
  const nextKey = useRef(0);
  const closing = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    clearTimeout(closing.current);
    if (!target) return;
    setItems([]);
    setDone(false);
    setMeal(target.meal);
    setDay(date);
  }, [target]);

  useEffect(() => () => clearTimeout(closing.current), []);

  const add = (food: FoodSummary, amount_mg?: number) => {
    const amount = amount_mg ? amountOf(amount_mg, food.portion_mg) : firstAmount(food.portion_mg);
    setItems((all) => [...all, { key: nextKey.current++, food, amount }]);
  };

  const picker = useFoodPicker({ active: target !== null, target, scanAtOnce: target?.scan, usual: { date: day, meal }, taken: items.map((i) => i.food.food_ref), onPick: add });

  const change = (key: number, patch: (item: Item) => Partial<Item>) => setItems((all) => all.map((item) => (item.key === key ? { ...item, ...patch(item) } : item)));

  const star = async ({ key, food }: Item) => {
    const favourite = !food.favourite;
    try {
      await api.setFavourite(food.food_ref, favourite);
      change(key, (item) => ({ food: { ...item.food, favourite } }));
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const complete = items.every(mgOf);
  const total = sumMacros(items.map(eatenOf));

  const save = async () => {
    if (saving || done) return;
    if (!complete) return toast.error(t("Enter an amount"));
    setSaving(true);
    try {
      const foods = items.map((i) => ({ food_ref: i.food.food_ref, amount_mg: mgOf(i) as number }));
      const { reached } = await withProteinGoal(day, () => api.addEntries(day, meal, foods));
      dataChanged();
      if (reached || prefersReducedMotion()) return onClose();
      setDone(true);
      closing.current = setTimeout(onClose, CHECK_MS);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const asDish = () => {
    if (!complete) return toast.error(t("Enter an amount"));
    setDish({ new: true, parts: items.map((i) => ({ food_ref: i.food.food_ref, name: i.food.name, per100: i.food, amount_mg: mgOf(i) as number })) });
  };

  return (
    <>
      <Sheet
        open={target !== null}
        onClose={onClose}
        title={t("Add food")}
        footer={
          <>
            <Button className="max-md:hidden" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button variant="primary" loading={saving} disabled={items.length === 0 || done} icon={done && <DrawnCheck />} onClick={save}>
              {done ? t("Logged") : items.length > 1 ? t("Log {n}", { n: items.length }) : t("Log")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Meal")}>
              <PickSelect value={meal} onChange={(v) => setMeal(v as Meal)} options={MEALS.map((m) => ({ value: m.key, label: m.label }))} />
            </Field>
            <Field label={t("Date")}>
              <DateInput value={day} onChange={(iso) => iso && setDay(iso)} />
            </Field>
          </div>
          {items.length > 0 && (
            <div className="flex flex-col gap-2">
              <ul aria-label={t("Selection")} className="divide-y divide-line rounded-md border border-line">
                {items.map((item) => (
                  <ItemRow
                    key={item.key}
                    item={item}
                    onChange={(amount) => change(item.key, () => ({ amount }))}
                    onEnter={() => void save()}
                    onStar={() => void star(item)}
                    onRemove={() => setItems((all) => all.filter((other) => other.key !== item.key))}
                  />
                ))}
              </ul>
              <div className="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2 text-body">
                <Meta className="text-xs text-muted" parts={macroParts(total)} />
                {items.length > 1 && <span className="tabular shrink-0 font-medium">{kcal(total.kcal)}</span>}
              </div>
              {items.length > 1 && (
                <Button size="sm" variant="ghost" className="self-start" onClick={asDish}>
                  {t("Save as dish")}
                </Button>
              )}
            </div>
          )}
          {picker.body}
        </div>
      </Sheet>
      {picker.sheet}
      <RecipeSheet target={dish} onClose={() => setDish(null)} />
    </>
  );
}
