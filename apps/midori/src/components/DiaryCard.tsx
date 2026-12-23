import { Card, Placeholder, StackBar, Stat, StatRow, cx, t } from "@mid/ui";
import { type Day, type Macros, type Targets } from "../lib/api";
import { type Range } from "../lib/bars";
import { macroEnergy, sums } from "../lib/eaten";
import { amount, kcal, percent } from "../lib/format";
import { Compared, avg } from "./Compared";
import { DaySwitch } from "./DaySwitch";
import { MACROS, WithoutValue } from "./EatenCard";
import { REASONS } from "./TargetBreakdown";

const NONE: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };

export function DiaryCard({ day, targets, average, range, onOpen }: { day: Day | null; targets: Targets | null; average: Macros | null; range: Range; onOpen?: () => void }) {
  const eaten = day && (day.entries.length === 0 ? NONE : sums(day.totals));
  const target = targets?.kcal ?? null;
  const left = target === null || eaten?.kcal == null ? null : target - eaten.kcal;
  const kilos = targets?.weight_g ? targets.weight_g / 1000 : null;
  const perKilo = (protein: number | null | undefined) => (protein == null || kilos === null ? null : `${amount(protein / kilos)} g`);
  const energy = eaten && macroEnergy(eaten);
  const sources = energy && energy.protein + energy.carbs + energy.fat > 0;
  const usual = average && macroEnergy(average);
  const figure = (value: string | null) => (eaten ? <span className="max-sm:text-sm max-sm:tracking-tight">{value ?? "-"}</span> : <Placeholder className="w-[5ch]" />);
  const below = (goal: string | null, usually: string | null) =>
    [goal !== null && t("of {value}", { value: goal }), usually !== null && avg(usually)].filter((line) => line !== false).map((line, i) => (
      <span key={line} className={cx("block truncate", i > 0 && "max-sm:hidden")}>
        {line}
      </span>
    ));
  const Block = onOpen ? "button" : "div";
  return (
    <Card className="overflow-hidden" actions={<DaySwitch />}>
      <Block {...(onOpen && { type: "button" as const, onClick: onOpen })} className={cx("block w-full text-left", onOpen && "hover:bg-subtle")}>
        <StatRow>
          <Stat label={t("Calories")} value={figure(eaten && kcal(eaten.kcal))} sub={below(target === null ? null : kcal(target), average && average.kcal !== null ? kcal(average.kcal) : null)} />
          <Stat
            label={left !== null && left < 0 ? t("Over target") : t("Left")}
            value={figure(left === null ? null : kcal(Math.abs(left)))}
            sub={target && left !== null ? t("{value} of target", { value: percent((Math.abs(left) / target) * 100) }) : targets?.reason === "no_profile" && REASONS.no_profile}
          />
          <Stat label={t("Protein per kg")} value={figure(perKilo(eaten?.protein))} sub={below(perKilo(targets?.protein_g), perKilo(average?.protein))} />
        </StatRow>
      </Block>
      {sources && (
        <div role="group" aria-label={t("Energy from")} className="flex flex-col gap-3 border-t border-line p-4">
          <span className="text-xs text-muted">{t("Energy from")}</span>
          <StackBar ordered minWidth={92} color="var(--pos)" format={kcal} parts={MACROS.map(({ key, label }) => ({ key, label, value: energy[key], average: usual?.[key] ?? 0 }))} />
        </div>
      )}
      <WithoutValue totals={day && day.totals} />
      {average && (
        <div className={cx(!sources && target !== null && "max-sm:hidden")}>
          <Compared range={range} />
        </div>
      )}
    </Card>
  );
}
