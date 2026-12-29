import { useEffect, useState } from "react";
import { Button, DeleteButton, Field, Input, PickSelect, Sheet, dataChanged, errorMessage, t, useToast } from "@mid/ui";
import { api, type Diet, type DietCheck, type OwnFood, type Product, type ProductLabels } from "../lib/api";
import { energyDiffers } from "../lib/barcode";
import { ProductBadges } from "./ProductBadges";
import { DIETS, dietHint } from "../lib/diet";
import { numberText, parseValue, toInput, toMg } from "../lib/format";

export type FoodTarget = OwnFood | { new: true; name: string; barcode?: string | null; product?: Product | null; dietCheck?: DietCheck | null; labels?: ProductLabels | null } | null;

const FIELDS: { key: string; label: string }[] = [
  { key: "energy_kcal", label: t("Calories (kcal)") },
  { key: "fat", label: t("Fat (g)") },
  { key: "saturated_fat", label: t("Saturated fat (g)") },
  { key: "carbs", label: t("Carbs (g)") },
  { key: "sugar", label: t("Sugars (g)") },
  { key: "fibre", label: t("Fibre (g)") },
  { key: "protein", label: t("Protein (g)") },
  { key: "salt", label: t("Salt (g)") },
];

const EMPTY = { name: "", brand: "", barcode: "", portionName: "", portion: "", diet: "", values: {} as Record<string, string> };

function toForm(target: Exclude<FoodTarget, null>): typeof EMPTY {
  if ("new" in target) {
    if (!target.product) return { ...EMPTY, name: target.name, barcode: target.barcode ?? "" };
    return toForm({ ...target.product, id: "", portion_name: null });
  }
  return {
    name: target.name,
    brand: target.brand ?? "",
    barcode: target.barcode ?? "",
    portionName: target.portion_name ?? "",
    portion: target.portion_mg ? toInput(target.portion_mg) : "",
    diet: target.diet ?? "",
    values: Object.fromEntries(FIELDS.filter((f) => f.key in target.nutrients).map((f) => [f.key, numberText(target.nutrients[f.key])])),
  };
}

export function FoodSheet({ target, onClose, onSaved }: { target: FoodTarget; onClose: () => void; onSaved?: (id: string) => void }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [labels, setLabels] = useState<ProductLabels | null>(null);
  const existing = target && !("new" in target) ? target : null;
  const product = target && "new" in target ? target.product : null;
  const hint = target && "new" in target && form.diet === (product?.diet ?? "") ? dietHint(target.dietCheck) : null;
  const differs = energyDiffers(Object.fromEntries(FIELDS.map(({ key }) => [key, parseValue(form.values[key] ?? "")])));

  useEffect(() => {
    if (!target) return;
    setForm(toForm(target));
    setLabels("new" in target ? (target.labels ?? null) : null);
    if ("new" in target || !target.barcode) return;
    let live = true;
    api
      .findBarcode(target.barcode)
      .then((found) => live && setLabels(found.labels))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [target]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    if (!form.name.trim()) return toast.error(t("Enter a name"));
    const nutrients = { ...existing?.nutrients };
    for (const { key } of FIELDS) {
      const value = parseValue(form.values[key] ?? "");
      if (value === undefined) return toast.error(t("Enter a valid number"));
      if (value === null) delete nutrients[key];
      else nutrients[key] = value;
    }
    delete nutrients.energy_kj;
    const portion_mg = toMg(form.portion);
    if (form.portion.trim() && !portion_mg) return toast.error(t("Enter a valid number"));
    setSaving(true);
    try {
      const id = await api.saveFood({
        id: existing?.id ?? null,
        name: form.name.trim(),
        brand: form.brand.trim() || null,
        barcode: form.barcode.trim() || null,
        portion_name: form.portionName.trim() || null,
        portion_mg,
        diet: (form.diet || null) as Diet | null,
        nutrients,
      });
      dataChanged();
      toast.success(t("Saved"));
      onSaved?.(id);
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
      await api.deleteFood(existing.id);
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
      title={existing ? t("Edit food") : t("New food")}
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
        {hint && <p className="text-body text-warn">{hint}</p>}
        {labels && <ProductBadges labels={labels} diet={hint === t("Not vegetarian") ? null : ((form.diet || labels.diet) as Diet | null)} />}
        <Field label={t("Name")}>
          <Input autoFocus value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={t("Brand")}>
          <Input value={form.brand} onChange={(e) => set({ brand: e.target.value })} />
        </Field>
        <Field label={t("Barcode")}>
          <Input inputMode="numeric" className="tabular" value={form.barcode} onChange={(e) => set({ barcode: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Portion name")}>
            <Input value={form.portionName} onChange={(e) => set({ portionName: e.target.value })} />
          </Field>
          <Field label={t("Portion in g")}>
            <Input inputMode="decimal" className="tabular text-right" value={form.portion} onChange={(e) => set({ portion: e.target.value })} />
          </Field>
        </div>
        <Field label={t("Diet")}>
          <PickSelect value={form.diet} onChange={(diet) => set({ diet })} options={[{ value: "", label: t("Not set") }, ...DIETS, { value: "omnivore", label: t("None of these") }]} />
        </Field>
        <span className="text-xs text-muted">{product ? t("per 100 g, from Open Food Facts") : t("per 100 g")}</span>
        <div className="grid grid-cols-2 items-end gap-3">
          {FIELDS.map((f) => (
            <Field key={f.key} label={f.label}>
              <Input inputMode="decimal" className="tabular text-right" value={form.values[f.key] ?? ""} onChange={(e) => set({ values: { ...form.values, [f.key]: e.target.value } })} />
            </Field>
          ))}
        </div>
        {differs && <p className="text-xs text-warn">{t("Calories and nutrients do not match. Check the package.")}</p>}
      </div>
    </Sheet>
  );
}
