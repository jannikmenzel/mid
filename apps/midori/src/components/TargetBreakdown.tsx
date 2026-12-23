import { ListGroup, ListRow, date, t } from "@mid/ui";
import { type TargetReason, type Targets } from "../lib/api";
import { MEASURES, amount, kcal, measureText } from "../lib/format";

export const REASONS: Record<TargetReason, string> = {
  no_profile: t("No profile yet"),
  no_birth_date: t("Add your birth date"),
  underage: t("No calorie target under 18, the formula is for adults"),
  no_formula: t("Choose a calculation basis"),
  no_height: t("Add your height"),
  no_weight: t("Add a weight under Fitness"),
  no_factor: t("Choose your everyday activity"),
  no_positive_target: t("These values give no calorie target"),
};

const signed = (value: number) => `${value > 0 ? "+" : ""}${kcal(value)}`;

function withoutCalories(count: number) {
  if (!count) return null;
  return count === 1 ? t("1 workout without calories") : t("{n} workouts without calories", { n: count });
}

export function TargetBreakdown({ targets }: { targets: Targets }) {
  if (targets.kcal === null) return <p className="px-4 py-3 text-body text-muted">{targets.reason && REASONS[targets.reason]}</p>;
  return (
    <ListGroup>
      {targets.measured_kcal === null ? (
        <>
          <ListRow
            title={t("Resting energy")}
            meta={[targets.weight_g === null ? null : measureText(targets.weight_g, MEASURES[0]), targets.weight_date && date(targets.weight_date)]}
            value={kcal(targets.resting_kcal)}
          />
          <ListRow title={t("With everyday activity")} meta={[`× ${amount((targets.factor_percent ?? 0) / 100, 2)}`]} value={kcal(targets.everyday_kcal)} />
        </>
      ) : (
        <ListRow title={t("Measured need")} meta={[targets.measured_on && date(targets.measured_on)]} value={kcal(targets.everyday_kcal)} />
      )}
      <ListRow title={t("Workouts")} meta={[withoutCalories(targets.workouts_without_kcal)]} value={signed(targets.workout_kcal)} />
      <ListRow title={t("Own adjustment")} value={signed(targets.adjust_kcal)} />
      <ListRow title={t("Calorie target")} value={<span className="font-medium">{kcal(targets.kcal)}</span>} />
    </ListGroup>
  );
}
