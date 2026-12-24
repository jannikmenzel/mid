import { useEffect, useState } from "react";
import { Button, ErrorNote, Sheet, dataChanged, errorMessage, t, useToast } from "@mid/ui";
import { api, type Targets } from "../lib/api";
import { kcal } from "../lib/format";
import { NeedSection } from "./NeedSection";
import { GoalFields, useProfileForm } from "./ProfileFields";
import { REASONS } from "./TargetBreakdown";

export function TargetsSheet({ open, targets, onClose }: { open: boolean; targets: Targets | null; onClose: () => void }) {
  const toast = useToast();
  const profile = useProfileForm();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) profile.reset();
  }, [open]);

  const save = async () => {
    const input = profile.read();
    if (!input) return toast.error(t("Check the date and the numbers"));
    setSaving(true);
    try {
      await api.saveProfile(input);
      profile.saved();
      dataChanged();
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
        {profile.error && <ErrorNote message={profile.error} />}
        <GoalFields form={profile.form} set={profile.set} weight={targets?.weight_g ?? null} />
        {targets && targets.reason !== "no_profile" && (
          <div className="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2 text-body">
            <span className="shrink-0 text-muted">{t("Calorie target")}</span>
            <span className="tabular text-right font-medium">{targets.kcal === null ? targets.reason && REASONS[targets.reason] : kcal(targets.kcal)}</span>
          </div>
        )}
        {targets && <NeedSection targets={targets} />}
      </div>
    </Sheet>
  );
}
