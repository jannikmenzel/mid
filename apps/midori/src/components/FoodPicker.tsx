import { useEffect, useRef, useState } from "react";
import { ScanBarcode } from "lucide-react";
import { Button, Field, IS_ANDROID, IconButton, Input, errorMessage, isTouch, showKeyboard, t, useToast } from "@mid/ui";
import { api, type BarcodeMatch, type FoodSummary, type Meal, type ProductLabels, type UsualFood } from "../lib/api";
import { fromDetail, looksLikeBarcode, macrosOf } from "../lib/barcode";
import { dietHint } from "../lib/diet";
import { FoodResults, useFoodSearch } from "./FoodSearch";
import { FoodSheet, type FoodTarget } from "./FoodSheet";

export type PickedFood = FoodSummary & { labels?: ProductLabels | null };

interface Options {
  active: boolean;
  target: unknown;
  scanAtOnce?: boolean;
  usual?: { date: string; meal: Meal };
  taken?: string[];
  onPick: (food: PickedFood, amount_mg?: number) => void;
}

function useUsualFoods(active: boolean, usual: Options["usual"]) {
  const toast = useToast();
  const [foods, setFoods] = useState<UsualFood[] | null>(null);
  const { date, meal } = usual ?? {};

  useEffect(() => {
    setFoods(null);
    if (!active || !date || !meal) return;
    let live = true;
    api
      .usualFoods(date, meal)
      .then((found) => live && setFoods(found))
      .catch((e) => {
        if (!live) return;
        setFoods([]);
        toast.error(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [active, date, meal]);

  return foods;
}

export function useFoodPicker({ active, target, scanAtOnce = false, usual, taken = [], onPick }: Options) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<FoodTarget>(null);
  const [match, setMatch] = useState<(BarcodeMatch & { typed: string }) | null>(null);
  const [scanning, setScanning] = useState(false);
  const scanned = useRef<unknown>(null);
  const focused = useRef<unknown>(null);
  const search = useRef<HTMLInputElement>(null);
  const typed = query.trim();
  const results = useFoodSearch(query, active);
  const often = useUsualFoods(active, usual);
  const unknownCode = active && results?.length === 0 && looksLikeBarcode(typed);
  const known = match?.typed === typed ? match : null;
  const product = known?.product;
  const nothingUsual = !usual || often?.length === 0;

  useEffect(() => {
    setQuery("");
    setCreating(null);
  }, [target]);

  useEffect(() => {
    if (!active) focused.current = null;
    if (!active || (usual && !often) || focused.current === target) return;
    focused.current = target;
    if (!nothingUsual || !isTouch() || scanAtOnce) return;
    search.current?.focus({ preventScroll: true });
    showKeyboard();
  }, [target, active, often]);

  useEffect(() => {
    if (!unknownCode) return;
    let live = true;
    api
      .findBarcode(typed)
      .then((found) => live && setMatch({ ...found, typed }))
      .catch((e) => {
        if (!live) return;
        toast.error(errorMessage(e));
        setMatch({ barcode: typed.replace(/\s/g, ""), food: null, product: null, diet_check: null, labels: null, database: true, typed });
      });
    return () => {
      live = false;
    };
  }, [unknownCode, typed]);

  const pick = (food: PickedFood, amount_mg?: number) => {
    setQuery("");
    if (!isTouch()) search.current?.focus();
    onPick(food, amount_mg);
  };

  const create = (found: BarcodeMatch | null) => {
    if (found?.barcode && !found.product) {
      toast.warn(found.database ? t("Unknown product. Enter the values from the package.") : t("Load the product database in the settings to recognise products."));
    }
    setCreating({ new: true, name: found?.barcode ? "" : typed, barcode: found?.barcode, product: found?.product, dietCheck: found?.diet_check, labels: found?.labels });
  };

  const scan = async () => {
    setScanning(true);
    try {
      const code = await api.scanBarcode();
      if (!code) return;
      const found = await api.findBarcode(code);
      const hint = dietHint(found.diet_check);
      if (found.food && hint) toast.warn(hint);
      if (found.food) pick({ ...fromDetail(found.food), labels: found.labels });
      else create(found);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (!scanAtOnce || scanned.current === target) return;
    scanned.current = target;
    void scan();
  }, [target, scanAtOnce]);

  const pickCreated = (id: string) => {
    const labels = creating && "new" in creating ? creating.labels : null;
    return api
      .getFood(`own:${id}`)
      .then((f) => pick({ ...fromDetail(f), labels: labels && { ...labels, diet: f.diet ?? labels.diet } }))
      .catch((e) => toast.error(errorMessage(e)));
  };

  const free = <T extends FoodSummary>(foods: T[]) => foods.filter((f) => !taken.includes(f.food_ref));
  const suggested = typed ? [] : free(often ?? []);
  const found = typed ? (results ?? []) : free(results ?? []).filter((f) => !suggested.some((s) => s.food_ref === f.food_ref));

  const body = (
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
      {suggested.length > 0 && <FoodResults foods={suggested} title={t("Often eaten")} amountOf={(f) => f.amount_mg} onPick={(f) => pick(f, f.amount_mg)} />}
      {found.length > 0 && <FoodResults foods={found} title={typed ? t("per 100 g") : t("Favourites per 100 g")} onPick={(f) => pick(f)} />}
    </>
  );

  return { body, sheet: <FoodSheet target={creating} onClose={() => setCreating(null)} onSaved={pickCreated} /> };
}
