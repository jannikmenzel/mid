import { useState } from "react";
import { Button, Card, ErrorNote, Section, dataChanged, errorMessage, t, todayIso, useDataChanged, useQuery, useToast } from "@mid/ui";
import { api } from "../lib/api";
import { kcal } from "../lib/format";
import { queries } from "../lib/queries";
import { BasicFields, GoalFields, useProfileForm } from "./ProfileFields";
import { NeedSection } from "./NeedSection";
import { REASONS } from "./TargetBreakdown";

export function ProfileCard() {
  const toast = useToast();
  const profile = useProfileForm();
  const targets = useQuery(queries.targets(todayIso()));
  const [saving, setSaving] = useState(false);
  const error = profile.error ?? targets.error;

  useDataChanged(targets.reload);

  const save = async () => {
    const input = profile.read();
    if (!input) return toast.error(t("Check the date and the numbers"));
    setSaving(true);
    try {
      await api.saveProfile(input);
      profile.saved();
      dataChanged();
      toast.success(t("Saved"));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title={t("Profile")}>
      <div className="flex flex-col gap-4 p-4">
        {error && <ErrorNote message={error} />}
        <BasicFields form={profile.form} set={profile.set} />
        <Section title={t("Targets")}>
          <GoalFields form={profile.form} set={profile.set} weight={targets.data?.weight_g ?? null} />
        </Section>
        {targets.data && targets.data.reason !== "no_profile" && (
          <div className="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2 text-body">
            <span className="shrink-0 text-muted">{t("Calorie target")}</span>
            <span className="tabular text-right font-medium">{targets.data.kcal === null ? targets.data.reason && REASONS[targets.data.reason] : kcal(targets.data.kcal)}</span>
          </div>
        )}
        <Button variant="primary" className="self-start max-sm:w-full" loading={saving} disabled={!profile.loaded} onClick={save}>
          {t("Save")}
        </Button>
        {targets.data && <NeedSection targets={targets.data} />}
      </div>
    </Card>
  );
}
