import { useState } from "react";
import { Button, ErrorNote, Section, dataChanged, date, errorMessage, t, todayIso, useDataChanged, useQuery, useToast } from "@mid/ui";
import { api, type EnergyNeed, type Targets } from "../lib/api";
import { amount, kcal } from "../lib/format";
import { queries } from "../lib/queries";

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

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted">{label}</span>
      <span className="tabular text-right font-medium">{value}</span>
    </div>
  );
}

export function NeedSection({ targets }: { targets: Targets }) {
  const toast = useToast();
  const { data: need, error, reload } = useQuery(queries.energyNeed(todayIso()));
  const [busy, setBusy] = useState(false);

  useDataChanged(reload);

  const apply = async (on: boolean) => {
    setBusy(true);
    try {
      await api.applyEnergyNeed(on);
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorNote message={error} />;
  const used = targets.measured_kcal;
  if (!need || (need.reason === "no_resting" && used === null)) return null;
  const found = need.everyday_kcal;
  const estimate = `${amount(found ?? 0, 0)} ± ${kcal(need.range_kcal)}`;
  const offered = found !== null && (used === null || Math.abs(found - used) >= NOTICEABLE);

  return (
    <Section title={t("Measured need")}>
      {used === null && found === null ? (
        <p className="text-body text-muted">{missing(need)}</p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5 rounded-md bg-subtle px-3 py-2 text-body">
            {used !== null && <Row label={t("Measured")} value={kcal(used)} />}
            {offered && <Row label={used === null ? t("Measured") : t("New estimate")} value={estimate} />}
            {targets.formula_kcal !== null && <Row label={t("Formula")} value={kcal(targets.formula_kcal)} />}
          </div>
          <p className="text-xs text-muted">
            {used !== null && targets.measured_on
              ? t("Without workouts, applied on {date}.", { date: date(targets.measured_on) })
              : t("Without workouts, from your diary and weight of the last {n} days.", { n: need.days })}
          </p>
          <div className="flex gap-2 max-sm:[&>button]:flex-1">
            {offered && (
              <Button disabled={busy} onClick={() => void apply(true)}>
                {t("Apply")}
              </Button>
            )}
            {used !== null && (
              <Button disabled={busy} onClick={() => void apply(false)}>
                {t("Back to the formula")}
              </Button>
            )}
          </div>
        </>
      )}
    </Section>
  );
}
