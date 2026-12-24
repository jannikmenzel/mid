import { useState } from "react";
import { Button, Card, ErrorNote, ListGroup, ListRow, dataChanged, errorMessage, t, todayIso, useDataChanged, useQuery, useToast } from "@mid/ui";
import { api } from "../lib/api";
import { kcal } from "../lib/format";
import { queries } from "../lib/queries";
import { BasicFields, useProfileForm } from "./ProfileFields";
import { REASONS } from "./TargetBreakdown";
import { TargetsSheet } from "./TargetsSheet";

export function ProfileCard() {
  const toast = useToast();
  const profile = useProfileForm();
  const targets = useQuery(queries.targets(todayIso()));
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const error = profile.error ?? targets.error;
  const target = targets.data;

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
    <Card title={t("Profile")} className="overflow-hidden">
      <div className="flex flex-col gap-4 border-b border-line p-4">
        {error && <ErrorNote message={error} />}
        <BasicFields form={profile.form} set={profile.set} diet />
        <Button variant="primary" className="self-start max-sm:w-full" loading={saving} disabled={!profile.loaded} onClick={save}>
          {t("Save")}
        </Button>
      </div>
      <ListGroup>
        <ListRow
          title={t("Targets")}
          meta={target?.reason && target.reason !== "no_profile" ? [REASONS[target.reason]] : undefined}
          value={target && target.kcal !== null ? kcal(target.kcal) : undefined}
          onClick={() => setOpen(true)}
        />
      </ListGroup>
      <TargetsSheet open={open} targets={target} onClose={() => setOpen(false)} />
    </Card>
  );
}
