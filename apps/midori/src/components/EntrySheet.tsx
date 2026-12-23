import { useEffect, useRef, useState } from "react";
import { ScanBarcode, Star } from "lucide-react";
import { Button, DateInput, DeleteButton, Field, IS_ANDROID, IconButton, Input, Meta, PickSelect, Sheet, dataChanged, errorMessage, isTouch, showKeyboard, t, useToast } from "@mid/ui";
import { api, type BarcodeMatch, type Entry, type FoodSummary, type Macros, type Meal } from "../lib/api";
import { fromDetail, looksLikeBarcode, macrosOf } from "../lib/barcode";
import { MEALS, grams, kcal, macroParts, scale, toInput, toMg } from "../lib/format";
import { FoodResults, useFoodSearch } from "./FoodSearch";
import { FoodSheet, type FoodTarget } from "./FoodSheet";

export type EntryTarget = Entry | { new: true; meal: Meal; scan?: boolean } | null;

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
  const toast = useToast();
  const [food, setFood] = useState<Picked | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<FoodTarget>(null);
  const search = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [meal, setMeal] = useState<Meal>("breakfast");
  const [day, setDay] = useState(date);
  const [saving, setSaving] = useState(false);
  const entry = target && !("new" in target) ? target : null;
  const typed = query.trim();
  const searching = target !== null && food === null;
  const results = useFoodSearch(query, searching);
  const [match, setMatch] = useState<(BarcodeMatch & { typed: string }) | null>(null);
  const [scanning, setScanning] = useState(false);
  const scanned = useRef<EntryTarget>(null);
  const unknownCode = searching && results?.length === 0 && looksLikeBarcode(typed);
  const known = match?.typed === typed ? match : null;
  const product = known?.product;

  useEffect(() => {
    if (!target) return;
    setQuery("");
    setCreating(null);
    setMeal(target.meal);
    if ("new" in target) {
      setFood(null);
      setText("");
      setDay(date);
      return;
    }
    setFood({ food_ref: target.food_ref, name: target.name, per100: scale(target, 100_000 / target.amount_mg), portion_name: null, portion_mg: null, favourite: null });
    setText(toInput(target.amount_mg));
    setDay(target.date);
    let live = true;
    api
      .getFood(target.food_ref)
      .then(({ food_ref, portion_name, portion_mg, favourite }) => live && setFood((f) => (f?.food_ref === food_ref ? { ...f, portion_name, portion_mg, favourite } : f)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [target]);

  useEffect(() => {
    if (!searching || !isTouch() || (target && "scan" in target && target.scan)) return;
    search.current?.focus({ preventScroll: true });
    showKeyboard();
  }, [target, searching]);

  useEffect(() => {
    if (!unknownCode) return;
    let live = true;
    api
      .findBarcode(typed)
      .then((found) => live && setMatch({ ...found, typed }))
      .catch((e) => live && toast.error(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [unknownCode, typed]);

  const create = (found: BarcodeMatch | null) => {
    if (found?.barcode && !found.product) {
      toast.warn(found.database ? t("Unknown product. Enter the values from the package.") : t("Load the product database in the settings to recognise products."));
    }
    setCreating({ new: true, name: found?.barcode ? "" : typed, barcode: found?.barcode, product: found?.product });
  };

  const scan = async () => {
    setScanning(true);
    try {
      const code = await api.scanBarcode();
      if (!code) return;
      const found = await api.findBarcode(code);
      if (found.food) pick(fromDetail(found.food));
      else create(found);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (!target || !("new" in target) || !target.scan || scanned.current === target) return;
    scanned.current = target;
    void scan();
  }, [target]);

  const pick = (f: FoodSummary) => {
    setFood({ food_ref: f.food_ref, name: f.name, per100: f, portion_name: f.portion_name, portion_mg: f.portion_mg, favourite: f.favourite, repicked: entry !== null });
    if (!text && f.portion_mg) setText(toInput(f.portion_mg));
  };

  const pickCreated = (id: string) =>
    api
      .getFood(`own:${id}`)
      .then((f) => pick(fromDetail(f)))
      .catch((e) => toast.error(errorMessage(e)));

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
    if (!food) return;
    const amount_mg = toMg(text);
    if (!amount_mg) return toast.error(t("Enter an amount"));
    setSaving(true);
    try {
      await api.saveEntry({ id: entry?.id ?? null, date: day, meal, food_ref: food.food_ref, amount_mg, ...(food.repicked && { refresh: true }) });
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
        open={target !== null}
        onClose={onClose}
        title={entry ? t("Edit entry") : t("Add food")}
        footer={
          <>
            {entry && <DeleteButton className="mr-auto" onConfirm={remove} />}
            <Button className="max-md:hidden" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button variant="primary" loading={saving} disabled={!food} onClick={save}>
              {t("Save")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {!food ? (
            <>
              <div className="flex items-end gap-2">
                <Field className="min-w-0 flex-1" label={t("Food")}>
                  <Input ref={search} autoFocus value={query} placeholder={t("Name, brand or barcode")} enterKeyHint="search" onChange={(e) => setQuery(e.target.value)} />
                </Field>
                {IS_ANDROID && (
                  <IconButton label={t("Scan barcode")} disabled={scanning} onClick={() => void scan()}>
                    <ScanBarcode className="size-4 touch:size-5" />
                  </IconButton>
                )}
              </div>
              {product && (
                <FoodResults
                  foods={[{ ...product, ...macrosOf(product.nutrients), food_ref: product.barcode, portion_name: null, favourite: false }]}
                  title={t("per 100 g, from Open Food Facts")}
                  onPick={() => create(known)}
                />
              )}
              {typed && results?.length === 0 && !product && (!unknownCode || known) && (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-body text-muted">{t("No foods found")}</p>
                  <Button size="sm" onClick={() => create(known)}>
                    {t("Create food")}
                  </Button>
                </div>
              )}
              {results && results.length > 0 && <FoodResults foods={results} title={typed ? t("per 100 g") : t("Favourites per 100 g")} onPick={pick} />}
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-body wrap-anywhere">{food.name}</span>
                {food.favourite !== null && (
                  <IconButton label={food.favourite ? t("Remove from favourites") : t("Add to favourites")} aria-pressed={food.favourite} onClick={star}>
                    <Star className={food.favourite ? "size-4 fill-current text-fg touch:size-5" : "size-4 touch:size-5"} />
                  </IconButton>
                )}
                <Button size="sm" onClick={() => setFood(null)}>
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
          )}
        </div>
      </Sheet>
      <FoodSheet target={creating} onClose={() => setCreating(null)} onSaved={pickCreated} />
    </>
  );
}
