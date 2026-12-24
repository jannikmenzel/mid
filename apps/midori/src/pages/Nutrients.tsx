import { useState } from "react";
import { Utensils } from "lucide-react";
import { Card, Empty, ErrorNote, ListGroup, Meter, Select, Skeleton, addDays, cx, t, todayIso, useDataChanged } from "@mid/ui";
import { DaySwitch } from "../components/DaySwitch";
import { NutrientSheet, nutrientName } from "../components/NutrientSheet";
import { NutritionHeader } from "../components/NutritionHeader";
import { type NutrientRow } from "../lib/api";
import { useApp } from "../lib/app";
import { useChoice } from "../lib/choice";
import { rounded } from "../lib/format";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";

const RANGES = [
  { value: "1", label: t("Single day") },
  ...[7, 14, 30, 90].map((n) => ({ value: String(n), label: t("Avg. {n} days", { n }) })),
  { value: "182", label: t("Avg. 6 months") },
  { value: "365", label: t("Avg. 1 year") },
];

const GROUPS = [
  { title: t("Vitamins"), groups: ["vitamin"] },
  { title: t("Minerals"), groups: ["mineral"] },
  { title: t("Fats and others"), groups: ["fat", "macro", "other"] },
];

const star = (row: NutrientRow) => (row.average !== null && row.unknown > 0 ? "*" : "");

const LOW = 0.7;
const HIGH = 1.3;
const GAPS = 0.1;

const OWN = { protein: "protein_g", carbs: "carbs_g", fat: "fat_g" } as const;

function Cell({ row, reference, off, onOpen }: { row: NutrientRow; reference: number; off: boolean; onOpen: () => void }) {
  const name = nutrientName(row);
  const { average } = row;
  return (
    <li className="relative -m-2 flex min-w-0 flex-col gap-1.5 rounded-md p-2 hover:bg-subtle active:bg-subtle">
      <button
        type="button"
        onClick={onOpen}
        className="text-left text-xs break-words text-muted after:absolute after:inset-0 after:z-10 after:rounded-md focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-fg/20"
      >
        {name}
      </button>
      <div className="flex flex-col gap-1.5">
        <span className="tabular text-sm font-medium">
          <span className={cx(off && "text-neg")}>
            {average === null ? "-" : rounded(average)}
            {star(row)}
          </span>
          <span className="ml-1.5 text-xs font-normal whitespace-nowrap text-muted">{t(row.maximum ? "max. {value}" : "of {value}", { value: `${rounded(reference)} ${row.unit}` })}</span>
        </span>
        <Meter tone={off ? "neg" : "pos"} label={name} value={average ?? 0} max={reference} />
      </div>
    </li>
  );
}

export default function Nutrients() {
  const { day } = useApp();
  const date = day ?? todayIso();
  const [range, setRange] = useChoice("nutrients-range", RANGES, "1");
  const from = addDays(date, 1 - Number(range));
  const report = useShown(queries.nutrients(from, date), (d) => d.from === from && d.to === date);
  const data = report.data?.rows ?? null;
  const [open, setOpen] = useState<string | null>(null);
  const targets = useShown(queries.targets(date), (d) => d.date === date);
  const averaged = report.data !== null && report.data.from !== report.data.to;
  const own = (row: NutrientRow) => (row.key in OWN ? targets.data?.[OWN[row.key as keyof typeof OWN]] : null) ?? null;
  const complete = averaged || (report.data?.to ?? date) < todayIso();
  const off = (row: NutrientRow, reference: number) => {
    if (row.average === null) return false;
    if (row.maximum) return row.average > reference;
    if (own(row) !== null && row.average > reference * HIGH) return true;
    return complete && row.unknown <= row.entries * GAPS && row.average < reference * LOW;
  };

  const opened = data?.find((row) => row.key === open);
  const openedReference = opened && (own(opened) ?? opened.reference);

  useDataChanged(() => {
    void report.reload();
    void targets.reload();
  });

  const picker = (className: string) => (
    <Select className={className} aria-label={t("Period")} value={range} onChange={(e) => setRange(e.target.value)}>
      {RANGES.map((r) => (
        <option key={r.value} value={r.value}>
          {r.label}
        </option>
      ))}
    </Select>
  );

  return (
    <div className="flex flex-col gap-4">
      <NutritionHeader tab="nutrients" actions={picker("w-52 max-md:hidden")} />
      {picker("w-full md:hidden")}

      {report.error && <ErrorNote message={report.error} />}

      <Card className="overflow-hidden" actions={<DaySwitch days={Number(range)} />}>
        {!data || (!targets.data && targets.loading) ? (
          (report.loading || targets.loading) && <Skeleton rows={6} />
        ) : !data[0]?.entries ? (
          <Empty icon={<Utensils className="size-6" />} title={t("Nothing logged yet")} />
        ) : (
          <>
            {GROUPS.map(({ title, groups }) => (
              <ListGroup key={title} title={title} aside={averaged && t("Avg. per day with entries")}>
                <li>
                  <ul className="grid grid-cols-2 gap-x-5 gap-y-5 p-4 md:gap-x-10">
                    {data
                      .filter((row) => groups.includes(row.group))
                      .map((row) => {
                        const reference = own(row) ?? row.reference;
                        return reference === null ? null : <Cell key={row.key} row={row} reference={reference} off={off(row, reference)} onOpen={() => setOpen(row.key)} />;
                      })}
                  </ul>
                </li>
              </ListGroup>
            ))}
            {data.some((row) => row.average !== null && row.unknown > 0) && <p className="border-t border-line px-4 py-2 text-xs text-muted">{t("* Some foods have no value, the real amount can be higher")}</p>}
          </>
        )}
      </Card>

      <NutrientSheet target={opened && openedReference ? { row: opened, reference: openedReference, from, to: date } : null} onClose={() => setOpen(null)} />
    </div>
  );
}
