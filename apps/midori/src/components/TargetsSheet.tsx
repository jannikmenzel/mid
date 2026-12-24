import { useEffect, useState } from "react";
import { Button, ErrorNote, Sheet, dataChanged, errorMessage, t, todayIso, useDataChanged, useQuery, useToast } from "@mid/ui";
import { api, type Targets } from "../lib/api";
import { kcal, parseSigned } from "../lib/format";
import { queries } from "../lib/queries";
import { NeedSection, measuredNeed, type NeedSource } from "./NeedSection";
import { GoalFields, useProfileForm } from "./ProfileFields";
import { REASONS } from "./TargetBreakdown";

export function TargetsSheet({ open, targets, onClose }: { open: boolean; targets: Targets | null; onClose: () => void }) {
  const toast = useToast();
  const profile = useProfileForm();
  const need = useQuery(queries.energyNeed(todayIso()));
  const [picked, setPicked] = useState<NeedSource | null>(null);
  const [saving, setSaving] = useState(false);
  const stored: NeedSource = targets && targets.measured_kcal !== null ? "measured" : "formula";
  const source = picked ?? stored;
  const measured = targets && measuredNeed(targets, need.data);
  const everyday = source === "measured" ? (measured?.value ?? null) : (targets?.formula_kcal ?? null);
  const adjust = parseSigned(profile.form.adjust_kcal);
  const preview =
    targets && targets.kcal !== null && targets.everyday_kcal !== null && everyday !== null
      ? targets.kcal + everyday - targets.everyday_kcal + (adjust === undefined ? 0 : (adjust ?? 0) - targets.adjust_kcal)
      : (targets?.kcal ?? null);
  const reason = preview !== null && preview <= 0 ? "no_positive_target" : targets?.reason;
  const error = profile.error ?? need.error;

  useDataChanged(need.reload);

  useEffect(() => {
    if (!open) return;
    profile.reset();
    setPicked(null);
  }, [open]);

  const save = async () => {
    const input = profile.read();
    if (!input) return toast.error(t("Check the date and the numbers"));
    setSaving(true);
    try {
      await api.saveProfile(input);
      profile.saved();
      try {
        if (source !== stored || (source === "measured" && measured?.renewed)) await api.applyEnergyNeed(source === "measured");
      } finally {
        dataChanged();
      }
      toast.success(t("Saved"));
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t("Targets")}
      footer={
        <>
          <Button className="max-md:hidden" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button variant="primary" loading={saving} disabled={!profile.loaded} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <ErrorNote message={error} />}
        <GoalFields form={profile.form} set={profile.set} weight={targets?.weight_g ?? null} />
        {targets && need.data && <NeedSection targets={targets} need={need.data} value={source} onChange={setPicked} />}
        {targets && targets.reason !== "no_profile" && (
          <div className="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2 text-body">
            <span className="shrink-0 text-muted">{t("Calorie target")}</span>
            <span className="tabular text-right font-medium">{preview === null || preview <= 0 ? reason && REASONS[reason] : kcal(preview)}</span>
          </div>
        )}
      </div>
    </Sheet>
  );
}
