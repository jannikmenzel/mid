import { money, cx, t, FIGURE, Meter } from "@mid/ui";
import { type SmallBusiness } from "../lib/api";

export function SmallBusinessCard({ data, currency, className, projectedCents, bare }: { data: SmallBusiness; currency: string; className?: string; projectedCents?: number | null; bare?: boolean }) {
  const pct = data.limit_cents > 0 ? (data.revenue_cents / data.limit_cents) * 100 : 0;
  const over = data.revenue_cents > data.limit_cents;
  const overUpper = data.revenue_cents > data.upper_limit_cents;
  const previousOver = data.previous_year_revenue_cents > data.limit_cents;
  const tone = overUpper || over || previousOver ? "neg" : pct >= 80 ? "warn" : "pos";
  const projected = projectedCents && projectedCents > data.revenue_cents ? projectedCents : null;
  const projectedPct = projected && data.limit_cents > 0 ? Math.min(100, (projected / data.limit_cents) * 100) : 0;
  const projectedOver = projected !== null && projected > data.limit_cents && !over;
  const note = overUpper
    ? t("Over {limit}: the small business scheme no longer applies, effective immediately.", { limit: money(data.upper_limit_cents, currency) })
    : previousOver
      ? t("Previous year over {limit}: the small business scheme does not apply in {year}.", { limit: money(data.limit_cents, currency), year: data.year })
      : over
      ? t("Over {limit}: the small business scheme no longer applies from {year}.", { limit: money(data.limit_cents, currency), year: data.year + 1 })
      : t("{amount} left until the limit for {year}.", { amount: money(data.limit_cents - data.revenue_cents, currency), year: data.year + 1 });

  return (
    <div className={cx("flex flex-col gap-2", !bare && "surface rounded-[10px] border border-line bg-panel p-4", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted">{t("Small business limit {year}", { year: data.year })}</span>
        <span className="tabular text-xs text-muted">{Math.round(pct)} %</span>
      </div>
      <div className={FIGURE}>
        {money(data.revenue_cents, currency)} <span className="text-body font-normal text-muted">{t("of")} {money(data.limit_cents, currency)}</span>
      </div>
      <Meter value={pct} ahead={projected === null ? undefined : projectedPct} tone={tone} aheadTone={projectedOver ? "warn" : tone} label={t("Small business limit {year}", { year: data.year })} />
      {over || previousOver || overUpper ? (
        <span className="text-xs text-neg">{note}</span>
      ) : projectedOver ? (
        <span className="text-xs text-warn">{t("At the current pace about {amount} by year end – above the limit.", { amount: money(projected, currency, { compact: true }) })}</span>
      ) : (
        <span className="text-xs text-muted">{note}</span>
      )}
    </div>
  );
}
