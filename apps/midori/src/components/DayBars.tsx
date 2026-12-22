import { useState } from "react";
import { COMPACT_PAD, ChartTip, GrainBar, GrainPattern, TipRow, YGrid, barPath, niceStep, t, useWidth } from "@mid/ui";
import { type DayBar } from "../lib/bars";

const HEIGHT = 200;
const FILL = "var(--pos)";

export function DayBars({ bars, label, format, axis, least }: { bars: DayBar[]; label: string; format: (value: number) => string; axis: (value: number) => string; least: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const top = Math.max(least, ...bars.map((d) => d.value ?? 0));
  const step = Math.ceil(niceStep(top / 3));
  const max = Math.ceil(top / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);

  const pad = COMPACT_PAD;
  const plotW = Math.max(1, width - pad.left - pad.right);
  const groupW = plotW / Math.max(1, bars.length);
  const barW = Math.max(3, Math.min(20, groupW * 0.6));
  const y = (v: number) => pad.top + ((max - v) / max) * (HEIGHT - pad.top - pad.bottom);
  const every = Math.ceil(bars.length / Math.max(1, Math.floor(plotW / 48)));
  const active = hover === null ? null : bars[hover];

  return (
    <div className="p-4">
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
              const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - pad.left) / groupW);
              setHover(i >= 0 && i < bars.length ? i : null);
            }}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <GrainPattern />
            </defs>
            <YGrid ticks={ticks} y={y} width={width} pad={pad} format={axis} />
            {bars.map((d, i) => (
              <g key={d.key} opacity={hover === null || hover === i ? 1 : 0.55}>
                {d.value !== null && <GrainBar d={barPath(pad.left + i * groupW + (groupW - barW) / 2, barW, y(0), y(d.value))} fill={FILL} />}
                {(bars.length - 1 - i) % every === 0 && (
                  <text x={Math.min(pad.left + (i + 0.5) * groupW, width - 19)} y={HEIGHT - 5} textAnchor="middle" fontSize={11} fill="var(--muted)">
                    {d.label}
                  </text>
                )}
              </g>
            ))}
          </svg>
        )}
        {active && hover !== null && (
          <ChartTip from={pad.left + hover * groupW} to={pad.left + (hover + 1) * groupW} width={width}>
            <div className="mb-1 font-medium">{active.title}</div>
            <TipRow label={active.average ? t("Avg. per day") : label} value={active.value === null ? "-" : format(active.value)} />
          </ChartTip>
        )}
      </div>
    </div>
  );
}
