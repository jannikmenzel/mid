import { t, useDataChanged, useQuery, Card, ErrorNote } from "@mid/ui";
import type { Range } from "../lib/api";
import { queries } from "../lib/queries";
import { percent } from "../lib/units";
import { Stat, StatRow } from "./Stats";

export function Swings({ range }: { range: Range }) {
  const risk = useQuery(queries.risk(range));
  useDataChanged(risk.reload);
  const r = risk.data;
  const dd = r?.max_drawdown ?? null;
  return (
    <Card title={t("Swings")}>
      {!r ? (
        risk.error ? (
          <div className="p-4">
            <ErrorNote message={risk.error} />
          </div>
        ) : (
          <StatRow className="animate-pulse" aria-hidden>
            {[t("Volatility per year"), t("Largest fall"), t("Below the high")].map((label) => (
              <Stat key={label} label={label} value={<span className="inline-block h-[0.8em] w-16 rounded bg-subtle" />} />
            ))}
          </StatRow>
        )
      ) : (
        <StatRow>
          <Stat
            label={t("Volatility per year")}
            value={r.volatility_pct === null ? "–" : percent(r.volatility_pct, false)}
            sub={r.volatility_pct === null ? t("Volatility needs at least four weeks of history.") : undefined}
          />
          <Stat label={t("Largest fall")} value={dd ? percent(dd.pct) : "–"} negative={dd !== null && dd.pct < 0} />
          <Stat label={t("Below the high")} value={r.current_drawdown_pct === null ? "–" : percent(r.current_drawdown_pct)} negative={(r.current_drawdown_pct ?? 0) < 0} />
        </StatRow>
      )}
    </Card>
  );
}
