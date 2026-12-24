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
  even = false,
  hover,
  onHover,
  children,
}: {
  label: string;
  days: LinePoint[];
  least: number;
  even?: boolean;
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
  const at = (i: number) => {
    if (!length) return width / 2;
    return (even ? i / (days.length - 1) : (day(days[i].date) - first) / length) * width;
  };
  const y = (v: number) => TOP + (1 - (v - min) / span) * (HEIGHT - TOP - BOTTOM);
  const line = smoothPath(values, at, y);
  const index = days.findIndex((d) => d.date === hover);
  const active = index < 0 ? null : days[index];
  const dot = active ? index : days.length === 1 ? 0 : null;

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
            const pointer = e.clientX - e.currentTarget.getBoundingClientRect().left;
            const nearest = days.reduce((best, _, i) => (Math.abs(at(i) - pointer) < Math.abs(at(best) - pointer) ? i : best), 0);
            onHover(days[nearest].date);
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
          {active && <line x1={at(index)} x2={at(index)} y1={0} y2={HEIGHT} stroke="var(--line)" />}
          {dot !== null && <circle cx={at(dot)} cy={y(values[dot])} r={3.5} fill={COLOR} stroke="var(--panel)" strokeWidth={1.5} />}
        </svg>
      )}
      {active && children && (
        <div
          ref={tip}
          className="floating pointer-events-none absolute top-0 w-max rounded-md border border-line bg-panel px-2 py-1 text-xs whitespace-nowrap"
          style={{ left: Math.min(Math.max(at(index) - tipWidth / 2, 0), Math.max(0, width - tipWidth)) }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
