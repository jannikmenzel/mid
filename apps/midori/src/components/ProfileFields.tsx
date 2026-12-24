import { useEffect, useRef, useState } from "react";
import { cx, Field, Input, PickSelect, date, lang, t, useDataChanged, useQuery } from "@mid/ui";
import { type Diet, type Profile, type Sex } from "../lib/api";
import { DIETS } from "../lib/diet";
import { paces } from "../lib/goals";
import { MEASURES, amount, fromUnit, numberText, parseCount, parseDay, parseSigned, parseValue, toUnit, typeDay } from "../lib/format";
import { queries } from "../lib/queries";

const FACTORS = [
  { value: "140", label: t("Only sitting"), description: t("Desk, few errands") },
  { value: "160", label: t("Some movement"), description: t("Sitting, walking, standing") },
  { value: "180", label: t("Much on your feet"), description: t("Retail, service, care") },
  { value: "200", label: t("Physical work"), description: t("Building, farming") },
];

const COUNTS = [
  { key: "protein_g", label: t("Protein (g)") },
  { key: "carbs_g", label: t("Carbs (g)") },
  { key: "fat_g", label: t("Fat (g)") },
  { key: "water_ml", label: t("Water (ml)") },
  { key: "steps", label: t("Steps") },
] as const;

type Key = "diet" | "sex" | "birth_date" | "height_mm" | "activity_factor_percent" | "target_weight_g" | "adjust_kcal" | (typeof COUNTS)[number]["key"];

type Form = Record<Key, string>;

const EMPTY: Form = { diet: "", sex: "", birth_date: "", height_mm: "", activity_factor_percent: "", target_weight_g: "", adjust_kcal: "", protein_g: "", carbs_g: "", fat_g: "", water_ml: "", steps: "" };

const WEIGHT = MEASURES[0];

const text = (value: number | null) => (value === null ? "" : String(value));

function toForm(profile: Profile | null): Form {
  if (!profile) return EMPTY;
  return {
    diet: profile.diet ?? "",
    sex: profile.sex ?? "",
    birth_date: profile.birth_date ? date(profile.birth_date) : "",
    height_mm: profile.height_mm === null ? "" : numberText(profile.height_mm / 10),
    activity_factor_percent: text(profile.activity_factor_percent),
    target_weight_g: toUnit(profile.target_weight_g, WEIGHT),
    adjust_kcal: text(profile.adjust_kcal),
    protein_g: text(profile.protein_g),
    carbs_g: text(profile.carbs_g),
    fat_g: text(profile.fat_g),
    water_ml: text(profile.water_ml),
    steps: text(profile.steps),
  };
}

function fromForm(form: Form): Profile | undefined {
  const height = parseValue(form.height_mm);
  const target_weight_g = fromUnit(form.target_weight_g, WEIGHT);
  const adjust_kcal = parseSigned(form.adjust_kcal);
  const birth_date = parseDay(form.birth_date);
  const counts = {} as Record<(typeof COUNTS)[number]["key"], number | null>;
  for (const { key } of COUNTS) {
    const value = parseCount(form[key]);
    if (value === undefined) return undefined;
    counts[key] = value;
  }
  if (birth_date === undefined || height === undefined || target_weight_g === undefined || adjust_kcal === undefined) return undefined;
  return {
    diet: (form.diet || null) as Diet | null,
    sex: (form.sex || null) as Sex | null,
    birth_date,
    height_mm: height === null ? null : Math.round(height * 10),
    activity_factor_percent: form.activity_factor_percent ? Number(form.activity_factor_percent) : null,
    target_weight_g,
    adjust_kcal,
    ...counts,
  };
}

function keepEdits(form: Form, before: Form, stored: Form): Form {
  const keys = Object.keys(stored) as Key[];
  return Object.fromEntries(keys.map((key) => [key, form[key] === before[key] ? stored[key] : form[key]])) as Form;
}

export function useProfileForm() {
  const stored = useQuery(queries.profile());
  const [form, setForm] = useState(EMPTY);
  const loadedForm = useRef(EMPTY);
  const content = stored.data && JSON.stringify(stored.data.profile);

  useEffect(() => {
    if (!stored.data) return;
    const before = loadedForm.current;
    const next = toForm(stored.data.profile);
    loadedForm.current = next;
    setForm((current) => keepEdits(current, before, next));
  }, [content]);

  useDataChanged(stored.reload);

  return {
    form,
    set: (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch })),
    loaded: stored.data !== null,
    error: stored.error,
    empty: Object.values(form).every((value) => !value.trim()),
    read: () => fromForm(form),
    reset: () => setForm(loadedForm.current),
    saved: () => {
      loadedForm.current = form;
    },
  };
}

type FieldsProps = Pick<ReturnType<typeof useProfileForm>, "form" | "set">;

export function DietField({ form, set }: FieldsProps) {
  return (
    <Field label={t("Diet")}>
      <PickSelect value={form.diet} onChange={(diet) => set({ diet })} options={[{ value: "", label: t("No restriction") }, ...DIETS]} />
    </Field>
  );
}

export function BasicFields({ form, set, diet = false }: FieldsProps & { diet?: boolean }) {
  const factor = form.activity_factor_percent;
  const own = factor && !FACTORS.some((f) => f.value === factor);
  return (
    <>
      <Field label={t("Calculation basis")}>
        <PickSelect
          value={form.sex}
          onChange={(sex) => set({ sex })}
          options={[
            { value: "", label: t("Not set") },
            { value: "female", label: t("Female") },
            { value: "male", label: t("Male") },
          ]}
        />
      </Field>
      <div className="grid grid-cols-2 items-end gap-3">
        <Field label={t("Birth date")}>
          <Input inputMode="numeric" className="tabular" placeholder={lang() === "de" ? "TT.MM.JJJJ" : "DD/MM/YYYY"} value={form.birth_date} onChange={(e) => set({ birth_date: typeDay(e.target.value, form.birth_date) })} />
        </Field>
        <Field label={t("Height in cm")}>
          <Input inputMode="decimal" className="tabular text-right" value={form.height_mm} onChange={(e) => set({ height_mm: e.target.value })} />
        </Field>
      </div>
      <div className={cx("grid items-end gap-3", diet && "grid-cols-2")}>
        <Field label={t("Everyday activity without sport")}>
          <PickSelect
            value={factor}
            onChange={(activity_factor_percent) => set({ activity_factor_percent })}
            options={[{ value: "", label: t("Not set") }, ...FACTORS, ...(own ? [{ value: factor, label: `× ${amount(Number(factor) / 100, 2)}` }] : [])]}
          />
        </Field>
        {diet && <DietField form={form} set={set} />}
      </div>
    </>
  );
}

export function GoalFields({ form, set, weight }: FieldsProps & { weight: number | null }) {
  const adjust = parseSigned(form.adjust_kcal);
  const pace = adjust === undefined ? "own" : String(adjust ?? 0);
  const options = paces(fromUnit(form.target_weight_g, WEIGHT) ?? null, weight).map((p) => ({ value: String(p.value), label: p.label }));
  return (
    <div className="grid grid-cols-2 items-end gap-3">
      <Field label={t("Target weight in kg")}>
        <Input inputMode="decimal" className="tabular text-right" value={form.target_weight_g} onChange={(e) => set({ target_weight_g: e.target.value })} />
      </Field>
      <Field label={t("Pace")}>
        <PickSelect value={pace} onChange={(adjust_kcal) => adjust_kcal !== "own" && set({ adjust_kcal })} options={options.some((o) => o.value === pace) ? options : [...options, { value: pace, label: t("Own value") }]} />
      </Field>
      <Field label={t("Adjustment (kcal)")}>
        <Input className="tabular text-right" value={form.adjust_kcal} onChange={(e) => set({ adjust_kcal: e.target.value })} />
      </Field>
      {COUNTS.map(({ key, label }) => (
        <Field key={key} label={label}>
          <Input inputMode="numeric" className="tabular text-right" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
        </Field>
      ))}
    </div>
  );
}
