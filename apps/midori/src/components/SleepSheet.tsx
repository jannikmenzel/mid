import { useEffect, useState } from "react";
import { Button, DateInput, DeleteButton, Field, Sheet, TimeInput, dataChanged, errorMessage, t, useToast } from "@mid/ui";
import { api, type SleepSession } from "../lib/api";

export type SleepTarget = SleepSession | { new: true } | null;

const EMPTY = { date: "", start: "", end: "" };

export function SleepSheet({ target, date, onClose }: { target: SleepTarget; date: string; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const existing = target && !("new" in target) ? target : null;

  useEffect(() => {
    if (!target) return;
    setForm("new" in target ? { ...EMPTY, date } : { date: target.date, start: target.start_time, end: target.end_time });
  }, [target]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    if (!form.start || !form.end) return toast.error(t("Enter both times"));
    setSaving(true);
    try {
      await api.saveSleep({ id: existing?.id ?? null, date: form.date, start_time: form.start, end_time: form.end });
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
      await api.deleteSleep(existing.id);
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
      title={existing ? t("Edit sleep") : t("Add sleep")}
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
        <Field label={t("Woke up on")}>
          <DateInput value={form.date} onChange={(iso) => iso && set({ date: iso })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Fell asleep")}>
            <TimeInput value={form.start} onChange={(start) => set({ start })} />
          </Field>
          <Field label={t("Woke up")}>
            <TimeInput value={form.end} onChange={(end) => set({ end })} />
          </Field>
        </div>
      </div>
    </Sheet>
  );
}
