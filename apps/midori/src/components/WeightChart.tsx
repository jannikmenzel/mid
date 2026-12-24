import { useId, useState } from "react";
import { COMPACT_PAD, ChartTip, Swatch, TipRow, YGrid, date, niceStep, smoothPath, t, useWidth } from "@mid/ui";
import { type Measurement, type TrendPoint } from "../lib/api";
import { MEASURES, amount, measureText } from "../lib/format";

const PAD = { ...COMPACT_PAD, left: 46 };
const HEIGHT = 220;
const VALUE = "color-mix(in srgb, var(--pos) 50%, var(--panel))";
const TREND = "var(--pos)";
const GOAL = "var(--muted)";
const MIN_ROOM = 2000;

const day = (iso: string) => Date.parse(iso) / 86_400_000;

export function WeightChart({ values, trend, target, from, to }: { values: Measurement[]; trend: TrendPoint[]; target: number | null; from: string; to: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const gradient = useId();
  const [hover, setHover] = useState<string | null>(null);
  const weights = values.flatMap((m) => (m.weight_g === null ? [] : [{ date: m.date, weight: m.weight_g }]));
  const measured = [...weights.map((w) => w.weight), ...trend.map((p) => p.weight_g)];
  const room = Math.max(MIN_ROOM, Math.max(...measured) - Math.min(...measured));
  const goal = target !== null && target >= Math.min(...measured) - room && target <= Math.max(...measured) + room ? target : null;
  const all = goal === null ? measured : [...measured, goal];
  const low = Math.min(...all);
  const high = Math.max(...all);
  const step = niceStep(Math.max(500, (high - low) / 3));
  const min = Math.floor(low / step) * step;
  const max = Math.max(min + step, Math.ceil(high / step) * step);
  const ticks: number[] = [];
  for (let v = min; v <= max; v += step) ticks.push(v);

  const span = day(to) - day(from);
  const plotW = Math.max(1, width - PAD.left - PAD.right);
  const x = (iso: string) => PAD.left + (span ? ((day(iso) - day(from)) / span) * plotW : plotW / 2);
  const y = (v: number) => PAD.top + ((max - v) / (max - min)) * (HEIGHT - PAD.top - PAD.bottom);
  const dates = [...new Set([...weights.map((w) => w.date), ...trend.map((p) => p.date)])];

  const line = smoothPath(trend.map((p) => p.weight_g), (i) => x(trend[i].date), y);
  const floor = HEIGHT - PAD.bottom;

  const weight = MEASURES[0];
  const point = trend.find((p) => p.date === hover);
  const own = weights.filter((w) => w.date === hover);

  return (
    <div className="p-4">
      <div className="mb-2 flex justify-end gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Swatch color={VALUE} />
          {weight.label}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Swatch color={TREND} />
          {t("Trend")}
        </span>
        {goal !== null && (
          <span className="inline-flex items-center gap-1.5">
            <Swatch color={GOAL} />
            {t("Target")}
          </span>
        )}
      </div>
      <div ref={ref} className="relative select-none" style={{ height: HEIGHT }}>
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={weight.label}
            className="block touch-pan-y"
            onPointerDown={(e) => e.currentTarget.releasePointerCapture?.(e.pointerId)}
            onPointerMove={(e) => {
              const at = e.clientX - e.currentTarget.getBoundingClientRect().left;
              setHover(dates.reduce((best, d) => (Math.abs(x(d) - at) < Math.abs(x(best) - at) ? d : best)));
            }}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={TREND} stopOpacity="0.22" />
                <stop offset="1" stopColor={TREND} stopOpacity="0" />
              </linearGradient>
            </defs>
            {trend.length > 1 && <path d={`${line} L${x(trend[trend.length - 1].date)},${floor} L${x(trend[0].date)},${floor} Z`} fill={`url(#${gradient})`} />}
            <YGrid ticks={ticks} y={y} width={width} pad={PAD} format={(v) => amount(v / weight.factor)} />
            {goal !== null && <line data-goal x1={PAD.left} x2={width - PAD.right} y1={y(goal)} y2={y(goal)} stroke={GOAL} strokeDasharray="3 4" />}
            {hover && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={HEIGHT - PAD.bottom} stroke="var(--line)" />}
            {weights.map((w, i) => (
              <circle key={i} cx={x(w.date)} cy={y(w.weight)} r={2.5} fill={VALUE} />
            ))}
            <path d={line} fill="none" stroke={TREND} strokeWidth={1.75} strokeLinejoin="round" />
            <text x={PAD.left} y={HEIGHT - 5} fontSize={11} fill="var(--muted)">
              {date(from)}
            </text>
            <text x={width - PAD.right} y={HEIGHT - 5} textAnchor="end" fontSize={11} fill="var(--muted)">
              {date(to)}
            </text>
          </svg>
        )}
        {hover && (
          <ChartTip from={x(hover)} to={x(hover)} width={width}>
            <div className="mb-1 font-medium">{date(hover)}</div>
            {own.map((w, i) => (
              <TipRow key={i} label={weight.label} value={measureText(w.weight, weight)} marker={<Swatch color={VALUE} />} />
            ))}
            {point && <TipRow label={t("Trend")} value={measureText(point.weight_g, weight)} marker={<Swatch color={TREND} />} />}
          </ChartTip>
        )}
      </div>
    </div>
  );
}
