import { Card, Meter, Placeholder, cx, t } from "@mid/ui";
import { type Macros, type Targets, type Total } from "../lib/api";
import { amount, grams, kcal } from "../lib/format";
import { DaySwitch } from "./DaySwitch";
import { OfGoal } from "./OfGoal";
import { Ring } from "./Ring";
import { REASONS } from "./TargetBreakdown";

export const MACROS = [
  { key: "protein", target: "protein_g", label: t("Protein") },
  { key: "carbs", target: "carbs_g", label: t("Carbs") },
  { key: "fat", target: "fat_g", label: t("Fat") },
] as const;

const NAMES = [{ key: "kcal", label: t("Calories") }, ...MACROS] as const;

export function WithoutValue({ totals }: { totals: Record<keyof Macros, Total> | null }) {
  const unknown = NAMES.filter((n) => totals && totals[n.key].unknown > 0).map((n) => `${n.label} (${totals![n.key].unknown})`);
  return unknown.length > 0 && <p className="border-t border-line px-4 py-2 text-xs text-muted">{t("Without value: {names}", { names: unknown.join(", ") })}</p>;
}

export function EatenCard({ totals, entries, targets, onOpen }: { totals: Record<keyof Macros, Total> | null; entries: number; targets: Targets | null; onOpen?: () => void }) {
  const eaten = (key: keyof Macros) => (!totals ? null : entries === 0 ? 0 : totals[key].sum);
  const calories = eaten("kcal");
  const max = targets?.kcal ?? null;
  const Block = onOpen ? "button" : "div";
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <Card className="overflow-hidden" actions={<DaySwitch />}>
        <div role="group" aria-label={t("Calories")}>
          <Block {...(onOpen && { type: "button" as const, onClick: onOpen })} className={cx("relative flex w-full flex-col items-center gap-2 p-4", onOpen && "hover:bg-subtle")}>
            <span className="sr-only">{t("Calories")}</span>
            <Ring label={t("Calories")} value={calories ?? 0} max={max}>
              <span className="tabular text-4xl leading-11 font-semibold tracking-tight">{!totals ? <Placeholder className="w-[4ch]" /> : calories === null ? "-" : amount(calories, 0)}</span>
              <span className="tabular text-sm text-muted">{max === null ? "kcal" : t("of {value}", { value: kcal(max) })}</span>
            </Ring>
            {targets?.reason === "no_profile" && <span className="text-center text-xs text-muted">{REASONS[targets.reason]}</span>}
          </Block>
        </div>
      </Card>
      <Card className="flex flex-col overflow-hidden" title={t("Macros")}>
        <div className="flex flex-1 flex-col justify-evenly gap-4 p-4">
          {MACROS.map(({ key, target, label }) => {
            const goal = targets?.[target] ?? null;
            return (
              <div key={key} role="group" aria-label={label} className="flex min-w-0 flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-xs text-muted">{label}</span>
                  <span className="tabular text-sm font-medium whitespace-nowrap">
                    {totals ? grams(eaten(key)) : <Placeholder className="w-[4ch]" />}
                    <OfGoal value={goal === null ? null : grams(goal)} />
                  </span>
                </div>
                {goal !== null && <Meter tone="pos" label={label} value={eaten(key) ?? 0} max={goal} />}
              </div>
            );
          })}
        </div>
        <WithoutValue totals={totals} />
      </Card>
    </div>
  );
}
