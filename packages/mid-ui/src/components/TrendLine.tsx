import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { smoothPath, useWidth } from "./chart";
import { cx } from "./ui-base";

export function TrendArea({ line, from, to, floor, color, round = false, children }: { line: string; from: number; to: number; floor: number; color: string; round?: boolean; children?: ReactNode }) {
  const gradient = useId();
  return (
    <>
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.22" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${to},${floor} L${from},${floor} Z`} fill={`url(#${gradient})`} />
      {children}
      <path d={line} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap={round ? "round" : undefined} />
    </>
  );
}

type Place = (i: number) => number;

export function TrendLine({
  label,
  values,
  height,
  x,
  y,
  color,
  floor = height,
  hover,
  onHover,
  back,
  front,
  tip,
  tipClassName = "w-max whitespace-nowrap",
}: {
  label?: string;
  values: number[];
  height: number;
  x: (i: number, width: number) => number;
  y: (value: number) => number;
  color: string;
  floor?: number;
  hover: number | null;
  onHover: (index: number | null) => void;
  back?: (at: Place, width: number) => ReactNode;
  front?: (at: Place) => ReactNode;
  tip?: ReactNode;
  tipClassName?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const box = useRef<HTMLDivElement>(null);
  const [tipWidth, setTipWidth] = useState(0);
  const at = (i: number) => x(i, width);
  const count = values.length;
  const active = hover !== null && hover < count ? hover : null;
  const dot = active ?? (count === 1 ? 0 : null);

  useLayoutEffect(() => {
    if (box.current) setTipWidth(box.current.offsetWidth);
  }, [active]);

  return (
    <div ref={ref} className="relative select-none" style={{ height }}>
      {width > 0 && count > 0 && (
        <svg
          width={width}
          height={height}
          role={label ? "img" : undefined}
          aria-label={label}
          className="block touch-pan-y overflow-visible"
          onPointerDown={(e) => e.currentTarget.releasePointerCapture?.(e.pointerId)}
          onPointerMove={(e) => {
            const pointer = e.clientX - e.currentTarget.getBoundingClientRect().left;
            onHover(values.reduce((best, _, i) => (Math.abs(at(i) - pointer) < Math.abs(at(best) - pointer) ? i : best), 0));
          }}
          onPointerLeave={() => onHover(null)}
        >
          {count > 1 && (
            <TrendArea line={smoothPath(values, at, y)} from={at(0)} to={at(count - 1)} floor={floor} color={color}>
              {back?.(at, width)}
            </TrendArea>
          )}
          {active !== null && <line x1={at(active)} x2={at(active)} y1={0} y2={height} stroke="var(--line)" />}
          {front?.(at)}
          {dot !== null && <circle cx={at(dot)} cy={y(values[dot])} r={3.5} fill={color} stroke="var(--panel)" strokeWidth={1.5} />}
        </svg>
      )}
      {active !== null && tip && (
        <div
          ref={box}
          className={cx("floating pointer-events-none absolute top-0 rounded-md border border-line bg-panel px-2 py-1 text-xs", tipClassName)}
          style={{ left: Math.min(Math.max(at(active) - tipWidth / 2, 0), Math.max(0, width - tipWidth)) }}
        >
          {tip}
        </div>
      )}
    </div>
  );
}
