import { money, useQuery, locale, t, useDataChanged, Card, cx, Skeleton, FIGURE_LG, Meta, ErrorNote } from "@mid/ui";
import { type Reserve } from "../lib/api";
import { queries } from "../lib/queries";

export type ReserveStatus = "reached" | "partly" | "low";

export function reserveStatus(r: Reserve): ReserveStatus | null {
  if (r.target_cents === null) return null;
  if (r.liquid_cents >= r.target_cents) return "reached";
  return r.liquid_cents >= r.target_cents / 2 ? "partly" : "low";
}

const STATUS: Record<ReserveStatus, { label: string; tone: string; bar: string }> = {
  reached: { label: t("Reached"), tone: "text-pos", bar: "bg-pos" },
  partly: { label: t("Partly covered"), tone: "text-warn", bar: "bg-warn" },
  low: { label: t("Too low"), tone: "text-neg", bar: "bg-neg" },
};

export function months(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  const text = new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(rounded);
  return rounded === 1 ? t("1 month") : t("{n} months", { n: text });
}

export function EmergencyFund() {
  const query = useQuery(queries.reserve());
  useDataChanged(query.reload);
  const r = query.data;

  if (!r)
    return (
      <Card title={t("Emergency fund")}>
        <div className="p-4">
          {query.error ? <ErrorNote message={query.error} /> : <Skeleton rows={3} />}
        </div>
      </Card>
    );

  const status = reserveStatus(r);
  const s = status && STATUS[status];
  const target = r.target_cents ?? 0;
  const share = target > 0 ? Math.min(1, Math.max(0, r.liquid_cents / target)) : 0;

  const lasts = r.covered_months !== null ? t("Lasts {months}", { months: months(r.covered_months) }) : null;
  const goal = r.target_cents !== null ? t("Target {amount}", { amount: money(r.target_cents) }) : null;

  return (
    <Card title={t("Emergency fund")} meta={s && <span className={cx("text-xs", s.tone)}>{s.label}</span>}>
      <div className="flex flex-col gap-3 p-4">
        <div className={FIGURE_LG}>{money(r.liquid_cents)}</div>
        {s ? (
          <>
            <div className="h-2 overflow-hidden rounded-full bg-subtle" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label={t("Emergency fund")}>
              <div className={cx("h-full rounded-full", s.bar)} style={{ width: `${share * 100}%` }} />
            </div>
            <Meta className="tabular text-xs text-muted" parts={[lasts, goal]} />
          </>
        ) : (
          <p className="text-body text-muted">{t("Midas works out your target once there are three full months of bookings.")}</p>
        )}
      </div>
    </Card>
  );
}
