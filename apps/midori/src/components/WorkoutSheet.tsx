import { useEffect, useState } from "react";
import { Button, DateInput, DeleteButton, Field, Input, PickSelect, Sheet, Textarea, TimeInput, dataChanged, errorMessage, t, useToast } from "@mid/ui";
import { api, type Workout, type WorkoutKind } from "../lib/api";
import { KINDS, parseCount } from "../lib/format";

export type WorkoutTarget = Workout | { new: true } | null;

const EMPTY = { date: "", time: "", minutes: "", kind: "walking" as WorkoutKind, calories: "", note: "" };

export function WorkoutSheet({ target, date, onClose }: { target: WorkoutTarget; date: string; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const existing = target && !("new" in target) ? target : null;

  useEffect(() => {
    if (!target) return;
    if ("new" in target) return setForm({ ...EMPTY, date });
    setForm({
      date: target.date,
      time: target.start_time ?? "",
      minutes: String(target.minutes ?? ""),
      kind: target.kind,
      calories: String(target.active_kcal ?? ""),
      note: target.note ?? "",
    });
  }, [target]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    const minutes = parseCount(form.minutes);
    const active_kcal = parseCount(form.calories);
    if (minutes === undefined || active_kcal === undefined) return toast.error(t("Enter a valid number"));
    setSaving(true);
    try {
      await api.saveWorkout({ id: existing?.id ?? null, date: form.date, start_time: form.time || null, minutes, kind: form.kind, active_kcal, note: form.note.trim() || null });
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
    if (!existing) return;
    try {
      await api.deleteWorkout(existing.id);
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
      title={existing ? t("Edit workout") : t("Add workout")}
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
        <Field label={t("Kind")}>
          <PickSelect value={form.kind} onChange={(v) => set({ kind: v as WorkoutKind })} options={KINDS.map((k) => ({ value: k.key, label: k.label }))} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Date")}>
            <DateInput value={form.date} onChange={(iso) => iso && set({ date: iso })} />
          </Field>
          <Field label={t("Start time")}>
            <TimeInput value={form.time} onChange={(time) => set({ time })} />
          </Field>
          <Field label={t("Duration in minutes")}>
            <Input inputMode="numeric" className="tabular text-right" value={form.minutes} onChange={(e) => set({ minutes: e.target.value })} />
          </Field>
          <Field label={t("Calories (kcal)")}>
            <Input inputMode="numeric" className="tabular text-right" value={form.calories} onChange={(e) => set({ calories: e.target.value })} />
          </Field>
        </div>
        <Field label={t("Note")}>
          <Textarea rows={2} value={form.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      </div>
    </Sheet>
  );
}
