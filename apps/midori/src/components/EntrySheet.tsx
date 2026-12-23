import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { Button, DateInput, DeleteButton, Field, IconButton, Input, Meta, PickSelect, Sheet, dataChanged, errorMessage, t, useToast } from "@mid/ui";
import { api, type Entry, type FoodSummary, type Macros, type Meal } from "../lib/api";
import { MEALS, grams, kcal, macroParts, scale, toInput, toMg } from "../lib/format";
import { AddSheet, type AddTarget } from "./AddSheet";
import { useFoodPicker } from "./FoodPicker";

export type EntryTarget = Entry | AddTarget;

interface Picked {
  food_ref: string;
  name: string;
  per100: Macros;
  portion_name: string | null;
  portion_mg: number | null;
  favourite: boolean | null;
  repicked?: boolean;
}

export function EntrySheet({ target, date, onClose }: { target: EntryTarget; date: string; onClose: () => void }) {
  const adding = target && "new" in target ? target : null;
  const entry = target && !("new" in target) ? target : null;
  return (
    <>
      <AddSheet target={adding} date={date} onClose={onClose} />
      <EditSheet entry={entry} onClose={onClose} />
    </>
  );
}

function EditSheet({ entry, onClose }: { entry: Entry | null; onClose: () => void }) {
  const toast = useToast();
  const [food, setFood] = useState<Picked | null>(null);
  const [text, setText] = useState("");
  const [meal, setMeal] = useState<Meal>("breakfast");
  const [day, setDay] = useState("");
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    if (!entry) return;
    setChanging(false);
    setMeal(entry.meal);
    setFood({ food_ref: entry.food_ref, name: entry.name, per100: scale(entry, 100_000 / entry.amount_mg), portion_name: null, portion_mg: null, favourite: null });
    setText(toInput(entry.amount_mg));
    setDay(entry.date);
    let live = true;
    api
      .getFood(entry.food_ref)
      .then(({ food_ref, portion_name, portion_mg, favourite }) => live && setFood((f) => (f?.food_ref === food_ref ? { ...f, portion_name, portion_mg, favourite } : f)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [entry]);

  const pick = (f: FoodSummary) => {
    setFood({ food_ref: f.food_ref, name: f.name, per100: f, portion_name: f.portion_name, portion_mg: f.portion_mg, favourite: f.favourite, repicked: true });
    setChanging(false);
  };

  const picker = useFoodPicker({ active: entry !== null && changing, target: entry, onPick: pick });

  const star = async () => {
    if (!food) return;
    const favourite = !food.favourite;
    try {
      await api.setFavourite(food.food_ref, favourite);
      setFood((f) => f && { ...f, favourite });
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const save = async () => {
    if (!food || !entry) return;
    const amount_mg = toMg(text);
    if (!amount_mg) return toast.error(t("Enter an amount"));
    setSaving(true);
    try {
      await api.saveEntry({ id: entry.id, date: day, meal, food_ref: food.food_ref, amount_mg, ...(food.repicked && { refresh: true }) });
      dataChanged();
      toast.success(t("Saved"));
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!entry) return;
    try {
      await api.deleteEntry(entry.id);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const eaten = food && scale(food.per100, (toMg(text) ?? 0) / 100_000);

  return (
    <>
      <Sheet
        open={entry !== null}
        onClose={onClose}
        title={t("Edit entry")}
        footer={
          <>
            <DeleteButton className="mr-auto" onConfirm={remove} />
            <Button className="max-md:hidden" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button variant="primary" loading={saving} disabled={!food || changing} onClick={save}>
              {t("Save")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {changing ? (
            picker.body
          ) : (
            food && (
              <>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 text-body wrap-anywhere">{food.name}</span>
                  {food.favourite !== null && (
                    <IconButton label={food.favourite ? t("Remove from favourites") : t("Add to favourites")} aria-pressed={food.favourite} onClick={star}>
                      <Star className={food.favourite ? "size-4 fill-current text-fg touch:size-5" : "size-4 touch:size-5"} />
                    </IconButton>
                  )}
                  <Button size="sm" onClick={() => setChanging(true)}>
                    {t("Change food")}
                  </Button>
                </div>
                <Field label={t("Amount in g")}>
                  <Input
                    autoFocus
                    inputMode="decimal"
                    className="tabular text-right"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void save()}
                  />
                </Field>
                {food.portion_mg && (
                  <Button size="sm" className="self-start" onClick={() => setText(toInput(food.portion_mg as number))}>
                    {`${food.portion_name ?? t("Portion")}, ${grams(food.portion_mg / 1000)}`}
                  </Button>
                )}
                {eaten && toMg(text) && (
                  <div className="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2 text-body">
                    <Meta className="text-xs text-muted" parts={macroParts(eaten)} />
                    <span className="tabular shrink-0 font-medium">{kcal(eaten.kcal)}</span>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t("Meal")}>
                    <PickSelect value={meal} onChange={(v) => setMeal(v as Meal)} options={MEALS.map((m) => ({ value: m.key, label: m.label }))} />
                  </Field>
                  <Field label={t("Date")}>
                    <DateInput value={day} onChange={(iso) => iso && setDay(iso)} />
                  </Field>
                </div>
              </>
            )
          )}
        </div>
      </Sheet>
      {picker.sheet}
    </>
  );
}
