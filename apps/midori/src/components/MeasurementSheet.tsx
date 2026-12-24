import { useEffect, useState } from "react";
import { Button, DateInput, DeleteButton, Field, Input, Sheet, TimeInput, dataChanged, errorMessage, t, todayIso, useToast } from "@mid/ui";
import { api, type Measurement, type MeasurementValues } from "../lib/api";
import { MEASURES, fromUnit, toUnit } from "../lib/format";
import { useWeightGoal } from "../lib/goals";

export type MeasurementTarget = Measurement | { new: true } | null;

const EMPTY = { date: "", time: "", values: {} as Record<string, string> };

export function MeasurementSheet({ target, onClose }: { target: MeasurementTarget; onClose: () => void }) {
  const toast = useToast();
  const towardsGoal = useWeightGoal();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const existing = target && !("new" in target) ? target : null;

  useEffect(() => {
    if (!target) return;
    if ("new" in target) return setForm({ ...EMPTY, date: todayIso() });
    setForm({ date: target.date, time: target.time ?? "", values: Object.fromEntries(MEASURES.map((m) => [m.key, toUnit(target[m.key], m)])) });
  }, [target]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    const values = {} as MeasurementValues;
    for (const measure of MEASURES) {
      const value = fromUnit(form.values[measure.key] ?? "", measure);
      if (value === undefined) return toast.error(t("Enter a valid number"));
      values[measure.key] = value;
    }
    if (Object.values(values).every((v) => v === null)) return toast.error(t("Enter at least one value"));
    setSaving(true);
    try {
      const { reached } = await towardsGoal(() => api.saveMeasurement({ id: existing?.id ?? null, date: form.date, time: form.time || null, ...values }));
      dataChanged();
      if (!reached) toast.success(t("Saved"));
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
      await api.deleteMeasurement(existing.id);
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
      title={existing ? t("Edit measurement") : t("Add measurement")}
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
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Date")}>
            <DateInput value={form.date} onChange={(iso) => iso && set({ date: iso })} />
          </Field>
          <Field label={t("Time")}>
            <TimeInput value={form.time} onChange={(time) => set({ time })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 items-end gap-3">
          {MEASURES.map((m) => (
            <Field key={m.key} label={t("{name} in {unit}", { name: m.label, unit: m.unit })}>
              <Input inputMode="decimal" className="tabular text-right" value={form.values[m.key] ?? ""} onChange={(e) => set({ values: { ...form.values, [m.key]: e.target.value } })} />
            </Field>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
