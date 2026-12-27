import { useMemo, useState } from "react";
import { ChartTip, COMPACT_PAD, cx, Empty, GrainBar, GrainPattern, barPath, niceStep, shortAmount, smoothPath, t, TipRow, useWidth, YGrid } from "@mid/ui";
import { barsOf, partsOf, type Bar } from "../lib/chart";
import { toNames } from "../lib/formula";
import { TITLE } from "../lib/labels";
import { cellText, presetOf } from "../lib/totals";
import type { ViewProps } from "./Views";

const HEIGHT = 240;
const FILL = "var(--ember)";

export function chartTicks(values: number[]): number[] {
  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
  const fine = niceStep((high - low || 1) / 4);
  const step = values.every(Number.isInteger) ? Math.max(1, Math.ceil(fine)) : fine;
  const ticks: number[] = [];
  for (let at = Math.floor(low / step + 1e-9); at <= Math.ceil(high / step - 1e-9) || ticks.length < 2; at++) ticks.push(Number((at * step).toPrecision(12)));
  return ticks;
}

function TimeChart({ bars, line, label }: { bars: Bar[]; line: boolean; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const ticks = chartTicks(bars.flatMap((bar) => bar.value ?? []));
  const [min, max] = [ticks[0], ticks[ticks.length - 1]];
  const pad = COMPACT_PAD;
  const slot = Math.max(1, width - pad.left - pad.right) / Math.max(1, bars.length);
  const thick = Math.max(2, Math.min(24, slot * 0.6));
  const middle = (i: number) => pad.left + (i + 0.5) * slot;
  const y = (value: number) => pad.top + ((max - value) / (max - min)) * (HEIGHT - pad.top - pad.bottom);
  const every = Math.ceil(bars.length / Math.max(1, Math.floor((width - pad.left) / 64)));
  const active = hover === null ? undefined : bars[hover];
  return (
    <div ref={ref} className="relative select-none" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={label}
          className="block touch-pan-y"
          onPointerDown={(e) => e.currentTarget.releasePointerCapture?.(e.pointerId)}
          onPointerMove={(e) => {
            const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - pad.left) / slot);
            setHover(i >= 0 && i < bars.length ? i : null);
          }}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <GrainPattern />
          </defs>
          <YGrid ticks={ticks} y={y} width={width} pad={pad} format={(value) => shortAmount(value * 100)} />
          {line && hover !== null && <line x1={middle(hover)} x2={middle(hover)} y1={pad.top} y2={HEIGHT - pad.bottom} stroke="var(--line)" />}
          {line && <path d={smoothPath(bars.map((bar) => bar.value), middle, y)} fill="none" stroke={FILL} strokeWidth={2} strokeLinecap="round" />}
          {bars.map((bar, i) => (
            <g key={bar.id} opacity={line || hover === null || hover === i ? 1 : 0.55}>
              {bar.value !== null && (line ? (hover === i || bars.length < 25) && <circle cx={middle(i)} cy={y(bar.value)} r={4} fill={FILL} stroke="var(--panel)" strokeWidth={2} /> : <GrainBar d={barPath(middle(i) - thick / 2, thick, y(0), y(bar.value))} fill={FILL} />)}
              {i % every === 0 && (
                <text x={middle(i)} y={HEIGHT - 5} textAnchor="middle" fontSize={11} fill="var(--muted)">
                  {bar.label.length > 12 ? `${bar.label.slice(0, 11)}...` : bar.label}
                </text>
              )}
            </g>
          ))}
        </svg>
      )}
      {active && hover !== null && (
        <ChartTip from={pad.left + hover * slot} to={pad.left + (hover + 1) * slot} width={width}>
          <TipRow label={active.label} value={cellText(active.value)} />
        </ChartTip>
      )}
    </div>
  );
}

function Bars({ bars }: { bars: Bar[] }) {
  const values = bars.map((bar) => bar.value ?? 0);
  const plain = bars.some((bar) => bar.color) ? "var(--muted)" : FILL;
  const low = Math.min(0, ...values);
  const span = Math.max(0, ...values) - low || 1;
  return (
    <dl className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 text-body max-md:grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto]">
      {bars.map((bar) => {
        const value = bar.value ?? 0;
        return (
          <div key={bar.id} className="group/bar contents">
            <dt className="truncate" title={bar.label}>
              {bar.label}
            </dt>
            <dd aria-hidden className="relative h-5">
              <span
                className={cx("absolute inset-y-0 min-w-0.5 opacity-90 group-hover/bar:opacity-100", value < 0 ? "rounded-l" : "rounded-r")}
                style={{ left: `${((Math.min(0, value) - low) / span) * 100}%`, width: `${(Math.abs(value) / span) * 100}%`, background: bar.color ?? plain }}
              />
            </dd>
            <dd className="tabular text-right">{cellText(bar.value)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

const RADIUS = 60;
const AROUND = 2 * Math.PI * RADIUS;

function Ring({ bars, label }: { bars: Bar[]; label: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const parts = partsOf(bars);
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const active = parts.find((part) => part.id === hover);
  let start = 0;
  return (
    <div className="flex flex-wrap items-center gap-x-10 gap-y-5">
      <svg viewBox="0 0 160 160" className="size-44 shrink-0" role="img" aria-label={label}>
        <g transform="rotate(-90 80 80)">
          {parts.map((part) => {
            const length = (part.value / total) * AROUND;
            const from = start;
            start += length;
            return (
              <circle
                key={part.id}
                cx={80}
                cy={80}
                r={RADIUS}
                fill="none"
                stroke={part.color}
                strokeWidth={22}
                strokeDasharray={`${Math.max(0.5, length - (parts.length > 1 ? 2 : 0))} ${AROUND}`}
                strokeDashoffset={-from}
                opacity={hover && hover !== part.id ? 0.4 : 1}
                onPointerEnter={() => setHover(part.id)}
                onPointerLeave={() => setHover(null)}
              />
            );
          })}
        </g>
        <text x={80} y={80} textAnchor="middle" dominantBaseline="central" fontSize={20} fill="var(--fg)" className="tabular">
          {cellText(active?.value ?? total)}
        </text>
      </svg>
      <ul className="flex min-w-56 flex-1 flex-col text-body">
        {parts.map((part) => (
          <li key={part.id} onPointerEnter={() => setHover(part.id)} onPointerLeave={() => setHover(null)} className={cx("flex items-center gap-2 rounded-md px-2 py-1", hover === part.id && "bg-hover")}>
            <span aria-hidden className="size-2.5 shrink-0 rounded-sm" style={{ background: part.color }} />
            <span className="min-w-0 flex-1 truncate">{part.label}</span>
            <span className="tabular">{cellText(part.value)}</span>
            <span className="tabular w-11 text-right text-muted">{Math.round((part.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ChartView({ type, view, rows, pages }: ViewProps) {
  const { bars, time, error } = useMemo(() => barsOf(type.properties, view, rows, pages), [type, view, rows, pages]);
  const fields = [TITLE, ...type.properties];
  const { measure, chart } = view.config;
  const own = fields.find((field) => measure.endsWith(`([${field.id}])`));
  const preset = own && presetOf(measure, own.kind === "date" ? "date" : "number", own.id);
  const label = !measure ? t("Entries") : preset ? `${preset.label}: ${own.name}` : toNames(measure, fields);
  if (error) return <Empty title={error} />;
  if (!bars.some((bar) => bar.value !== null) || (chart === "donut" && !partsOf(bars).length)) return <Empty title={t("Nothing to show yet")} />;
  return (
    <div className="pane rounded-lg border border-line">
      <figure className="flex flex-col gap-3 p-4">
        <figcaption className="truncate text-xs text-muted">{label}</figcaption>
        {chart === "donut" ? <Ring bars={bars} label={label} /> : chart === "line" || time ? <TimeChart bars={bars} line={chart === "line"} label={label} /> : <Bars bars={bars} />}
      </figure>
    </div>
  );
}
