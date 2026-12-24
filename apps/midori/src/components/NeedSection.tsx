import { Section, Segmented, t } from "@mid/ui";
import { type EnergyNeed, type Targets } from "../lib/api";
import { kcal } from "../lib/format";

export type NeedSource = "formula" | "measured";

const NOTICEABLE = 100;

function missing(need: EnergyNeed) {
  switch (need.reason) {
    case "few_days":
      return t("{n} of {needed} days fully logged in the last 3 weeks", { n: need.logged_days, needed: need.needed_days });
    case "few_weights":
      return t("{n} of {needed} days with a weight in the last 3 weeks", { n: need.weigh_days, needed: need.needed_weights });
    case "uneven_weights":
      return t("Weigh yourself more evenly over 3 weeks");
    case "uncertain":
      return t("Your weight still varies too much for an estimate");
    case "implausible":
      return t("The result is not plausible, entries are probably missing");
    default:
      return null;
  }
}

export function measuredNeed(targets: Targets, need: EnergyNeed | null) {
  const used = targets.measured_kcal;
  const found = need?.everyday_kcal ?? null;
  const renewed = used !== null && found !== null && Math.abs(found - used) >= NOTICEABLE;
  return { value: used === null || renewed ? found : used, renewed };
}

export function NeedSection({ targets, need, value, onChange }: { targets: Targets; need: EnergyNeed; value: NeedSource; onChange: (value: NeedSource) => void }) {
  const { value: measured, renewed } = measuredNeed(targets, need);
  if (measured === null) {
    const text = missing(need);
    return (
      text && (
        <Section title={t("Measured need")}>
          <p className="text-body text-muted">{text}</p>
        </Section>
      )
    );
  }
  const items = [
    { value: "formula" as const, label: [t("Formula"), targets.formula_kcal !== null && kcal(targets.formula_kcal)].filter(Boolean).join(" ") },
    { value: "measured" as const, label: `${t("Measured")} ${kcal(measured)}` },
  ];
  return (
    <Section title={t("Calorie need")}>
      <Segmented items={items} value={value} onChange={onChange} />
      {renewed && <p className="text-xs text-muted">{t("New measurement, {value} so far. Saving applies it.", { value: kcal(targets.measured_kcal) })}</p>}
    </Section>
  );
}
