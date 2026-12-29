import { useMemo, useState } from "react";
import { date, money, smoothPath, smoothSpread, smoothValues, TrendLine } from "@mid/ui";
import { type Point, type ReturnPoint } from "../lib/api";
import { percent } from "../lib/units";

export type Series = "total" | "depot" | "brokerage";

const SPREAD = 2;

const BENCHMARK_COLOR = "color-mix(in srgb, var(--fg) 55%, transparent)";

export function worthCurve(values: number[]): number[] {
  if (values.length < 3) return values;
  return smoothValues(values, smoothSpread(values.length, SPREAD));
}

interface TrendProps {
  dates: string[];
  main: number[];
  base?: (number | null)[] | null;
  curve?: number[];
  baseCurve?: (number | null)[] | null;
  baseLabel?: string;
  format: (v: number) => string;
  zero?: boolean;
  height?: number;
}

function TrendChart({ dates, main, base = null, curve = main, baseCurve = base, baseLabel, format, zero = false, height = 220 }: TrendProps) {
  const [picked, setHover] = useState<number | null>(null);
  const hover = picked !== null && picked < dates.length ? picked : null;
  const up = main.length < 2 || main[main.length - 1] >= main[0];

  const y = useMemo(() => {
    const all = [...curve, ...(baseCurve ?? []).filter((v): v is number => v !== null), ...(zero ? [0] : [])];
    let min = Math.min(...all);
    let max = Math.max(...all);
    if (max === min) {
      max += 100;
      min -= 100;
    }
    const pad = (max - min) * 0.08;
    const top = (base ? 60 : 44) + 8;
    const bottom = 8;
    return (v: number) => top + (1 - (v - (min - pad)) / (max + pad - (min - pad))) * (height - top - bottom);
  }, [curve, baseCurve, base, zero, height]);

  const baseValue = hover === null ? null : (base?.[hover] ?? null);
  const benchmark = Boolean(baseLabel);
  const baseEnd = base ? base.reduce<number>((last, v, i) => (v === null ? last : i), -1) : -1;
  const baseEndValue = baseEnd >= 0 ? base?.[baseEnd] : null;

  return (
    <TrendLine
      values={curve}
      height={height}
      x={(i, width) => (dates.length <= 1 ? width / 2 : (i / (dates.length - 1)) * width)}
      y={y}
      color={up ? "var(--pos)" : "var(--neg)"}
      floor={zero ? y(0) : height}
      hover={hover}
      onHover={setHover}
      back={(x, width) => (
        <>
          {zero && <line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke="var(--line)" />}
          {baseCurve &&
            (benchmark ? (
              <path d={smoothPath(baseCurve, x, y)} fill="none" stroke={BENCHMARK_COLOR} strokeWidth={1.5} strokeLinejoin="round" />
            ) : (
              <path d={smoothPath(baseCurve, x, y)} fill="none" stroke="var(--muted)" strokeWidth={1} strokeDasharray="3 4" />
            ))}
        </>
      )}
      front={(x) => (
        <>
          {benchmark && hover === null && baseEndValue != null && <circle cx={x(baseEnd)} cy={y(baseEndValue)} r={2.5} fill={BENCHMARK_COLOR} />}
          {benchmark && hover !== null && baseValue !== null && <circle cx={x(hover)} cy={y(baseValue)} r={3} fill={BENCHMARK_COLOR} stroke="var(--panel)" strokeWidth={1.5} />}
        </>
      )}
      tipClassName="w-40"
      tip={
        hover !== null && (
          <>
            <div className="text-muted">{date(dates[hover])}</div>
            <div className="tabular font-medium">{format(main[hover])}</div>
            {baseValue !== null && (
              <div className="flex gap-1 text-muted">
                {baseLabel && <span className="min-w-0 truncate">{baseLabel}</span>}
                <span className="tabular ml-auto shrink-0">{format(baseValue)}</span>
              </div>
            )}
          </>
        )
      }
    />
  );
}

export function NetWorthChart({ points, series, height }: { points: Point[]; series: Exclude<Series, "brokerage">; height?: number }) {
  const dates = useMemo(() => points.map((p) => p.date), [points]);
  const main = useMemo(() => points.map((p) => (series === "total" ? p.total_cents : p.securities_cents)), [points, series]);
  const base = useMemo(() => (series === "depot" ? points.map((p) => p.invested_cents) : null), [points, series]);
  const curve = useMemo(() => worthCurve(main), [main]);
  const baseCurve = useMemo(() => base && worthCurve(base), [base]);
  return <TrendChart dates={dates} main={main} base={base} curve={curve} baseCurve={baseCurve} format={(v) => money(v)} height={height} />;
}

export function ReturnChart({ points, benchmark, height }: { points: ReturnPoint[]; benchmark?: string; height?: number }) {
  const dates = useMemo(() => points.map((p) => p.date), [points]);
  const main = useMemo(() => points.map((p) => p.return_pct), [points]);
  const base = useMemo(() => (benchmark ? points.map((p) => p.benchmark_pct) : null), [points, benchmark]);
  return <TrendChart dates={dates} main={main} base={base} baseLabel={benchmark} format={(v) => percent(v)} zero height={height} />;
}
