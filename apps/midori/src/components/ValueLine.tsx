import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { smoothPath, useWidth } from "@mid/ui";

const HEIGHT = 204;
const TOP = 52;
const BOTTOM = 8;
const COLOR = "var(--pos)";

export interface LinePoint {
  date: string;
  value: number;
}

const day = (iso: string) => Date.parse(iso) / 86_400_000;

export function ValueLine({
  label,
  days,
  least,
  hover,
  onHover,
  children,
}: {
  label: string;
  days: LinePoint[];
  least: number;
  hover: string | null;
  onHover: (date: string | null) => void;
  children?: ReactNode;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const gradient = useId();
  const tip = useRef<HTMLDivElement>(null);
  const [tipWidth, setTipWidth] = useState(0);
  const values = days.map((d) => d.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = Math.max(least, high - low);
  const min = (low + high - span) / 2;
  const first = day(days[0].date);
  const length = day(days[days.length - 1].date) - first;
  const x = (iso: string) => (length ? ((day(iso) - first) / length) * width : width / 2);
  const y = (v: number) => TOP + (1 - (v - min) / span) * (HEIGHT - TOP - BOTTOM);
  const line = smoothPath(values, (i) => x(days[i].date), y);
  const active = days.find((d) => d.date === hover);
  const dot = active ?? (days.length === 1 ? days[0] : null);

  useLayoutEffect(() => {
    if (tip.current) setTipWidth(tip.current.offsetWidth);
  }, [hover]);

  return (
    <div ref={ref} className="relative select-none" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={label}
          className="block touch-pan-y overflow-visible"
          onPointerDown={(e) => e.currentTarget.releasePointerCapture?.(e.pointerId)}
          onPointerMove={(e) => {
            const at = e.clientX - e.currentTarget.getBoundingClientRect().left;
            onHover(days.reduce((best, d) => (Math.abs(x(d.date) - at) < Math.abs(x(best.date) - at) ? d : best)).date);
          }}
          onPointerLeave={() => onHover(null)}
        >
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={COLOR} stopOpacity="0.22" />
              <stop offset="1" stopColor={COLOR} stopOpacity="0" />
            </linearGradient>
          </defs>
          {days.length > 1 && (
            <>
              <path d={`${line} L${width},${HEIGHT} L0,${HEIGHT} Z`} fill={`url(#${gradient})`} />
              <path d={line} fill="none" stroke={COLOR} strokeWidth={1.75} strokeLinejoin="round" />
            </>
          )}
          {active && <line x1={x(active.date)} x2={x(active.date)} y1={0} y2={HEIGHT} stroke="var(--line)" />}
          {dot && <circle cx={x(dot.date)} cy={y(dot.value)} r={3.5} fill={COLOR} stroke="var(--panel)" strokeWidth={1.5} />}
        </svg>
      )}
      {active && children && (
        <div
          ref={tip}
          className="floating pointer-events-none absolute top-0 w-max rounded-md border border-line bg-panel px-2 py-1 text-xs whitespace-nowrap"
          style={{ left: Math.min(Math.max(x(active.date) - tipWidth / 2, 0), Math.max(0, width - tipWidth)) }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
