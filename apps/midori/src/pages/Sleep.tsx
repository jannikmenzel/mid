import { useState } from "react";
import { Plus } from "lucide-react";
import { Card, Empty, ErrorNote, PageHeader, Placeholder, RangeBar, Skeleton, StackBar, Stat, StatRow, t, todayIso, useDataChanged, useDesktop } from "@mid/ui";
import { Compared, avg } from "../components/Compared";
import { DayBars } from "../components/DayBars";
import { DaySwitch } from "../components/DaySwitch";
import { NightCard } from "../components/NightCard";
import { SleepSheet, type SleepTarget } from "../components/SleepSheet";
import { type SleepPhases } from "../lib/api";
import { useApp } from "../lib/app";
import { EARLIEST, RANGES, dayBars, rangeStart, type Range } from "../lib/bars";
import { useChoice } from "../lib/choice";
import { amount, hours } from "../lib/format";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";
import { nightOf, sleepAverage } from "../lib/sleep";

const PHASES: { key: keyof SleepPhases; label: string }[] = [
  { key: "deep_minutes", label: t("Deep") },
  { key: "light_minutes", label: t("Light sleep") },
  { key: "rem_minutes", label: t("REM") },
  { key: "awake_minutes", label: t("Awake") },
];

function Phases({ values, average }: { values: SleepPhases; average: SleepPhases | null }) {
  if (values.deep_minutes === null) return null;
  return (
    <div className="border-t border-line p-4">
      <StackBar ordered minWidth={92} color="var(--pos)" format={hours} parts={PHASES.map((p) => ({ key: p.key, label: p.label, value: values[p.key] ?? 0, average: average?.[p.key] ?? 0 }))} />
    </div>
  );
}

export default function Sleep() {
  const { day, params } = useApp();
  const date = day ?? todayIso();
  const sleep = useShown(queries.sleep(EARLIEST, date), (d) => d.to === date);
  const data = sleep.data;
  const shown = data?.to ?? date;
  const current = data?.days.find((d) => d.date === shown);
  const night = nightOf(data?.sessions ?? [], shown);
  const [range, setRange] = useChoice<Range>("sleep-range", RANGES, "week");
  const phone = !useDesktop();
  const [sheet, setSheet] = useState<SleepTarget>(() => (params.new === "1" ? { new: true } : null));

  useDataChanged(() => void sleep.reload());

  const create = () => setSheet({ new: true });
  const values = (data?.days ?? []).map((d) => ({ date: d.date, value: d.asleep_minutes / 60 }));
  const from = rangeStart(values, range, shown);
  const bars = dayBars(values, from, shown, phone);
  const average = data && sleepAverage(data.days, data.sessions, from, shown);
  const figure = (value: string | undefined) => (data ? (value ?? "-") : <Placeholder className="w-[5ch]" />);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("Sleep")} subtitle={t("Nights and naps.")} primary={{ label: t("Add sleep"), icon: <Plus className="size-3.5" />, onClick: create }} />

      {sleep.error && <ErrorNote message={sleep.error} />}

      {data && <NightCard night={current} date={shown} />}

      <Card className="overflow-hidden" actions={<DaySwitch />}>
        <button type="button" className="block w-full text-left hover:bg-subtle" onClick={() => sleep.settled && setSheet(night ?? { new: true })}>
          <StatRow>
            <Stat label={t("Asleep")} value={figure(current && hours(current.asleep_minutes))} sub={average && avg(hours(average.asleep_minutes))} />
            <Stat label={t("Fell asleep")} value={figure(night?.start_time)} sub={average && avg(average.start_time)} />
            <Stat label={t("Woke up")} value={figure(night?.end_time)} sub={average && avg(average.end_time)} />
          </StatRow>
        </button>
        {current && <Phases values={current} average={average} />}
        {average && <Compared range={range} />}
      </Card>

      <Card className="@container overflow-hidden" title={t("Duration")}>
        {!data ? (
          sleep.loading && <Skeleton rows={3} />
        ) : bars.every((b) => b.value === null) ? (
          <Empty title={t("No sleep in this range")} />
        ) : (
          <DayBars bars={bars} label={t("Asleep")} format={(v) => hours(v * 60)} axis={(v) => `${amount(v)} h`} least={6} />
        )}
        <RangeBar items={RANGES} value={range} onChange={setRange} />
      </Card>

      <SleepSheet target={sheet} date={date} onClose={() => setSheet(null)} />
    </div>
  );
}
