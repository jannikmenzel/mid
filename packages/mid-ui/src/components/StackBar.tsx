import { useLayoutEffect, useRef, useState } from "react";
import { money } from "../lib/format";
import { t } from "../lib/i18n";
import { FIGURE } from "./ui-base";

const SHADES = [100, 52, 27, 14, 8];

function shade(i: number, color: string): string {
  return `color-mix(in srgb, ${color} ${SHADES[Math.min(i, SHADES.length - 1)]}%, transparent)`;
}

export function percentages(values: number[]): number[] {
  const total = values.reduce((s, v) => s + v, 0);
  if (total <= 0) return values.map(() => 0);
  const exact = values.map((v) => (v / total) * 100);
  const out = exact.map(Math.floor);
  const order = exact.map((v, i) => ({ i, rest: v - out[i] })).sort((a, b) => b.rest - a.rest);
  const missing = 100 - out.reduce((s, v) => s + v, 0);
  for (let k = 0; k < missing; k++) out[order[k].i]++;
  return out;
}

export function balancedColumns(count: number, fit: number): number {
  const rows = Math.ceil(count / Math.max(1, fit));
  return Math.ceil(count / rows);
}

function useColumns(count: number, shown: boolean, width?: number) {
  const ref = useRef<HTMLDListElement>(null);
  const [columns, setColumns] = useState(count);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      const min = width ?? (matchMedia("(min-width: 40rem)").matches ? 144 : 80);
      setColumns(balancedColumns(count, Math.floor((el.clientWidth + gap) / (min + gap))));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [count, shown, width]);
  return { ref, columns };
}

export function StackBar({
  parts,
  color = "var(--fg)",
  format = (value) => money(value),
  ordered = false,
  minWidth,
}: {
  parts: { key: string; label: string; value: number; average?: number }[];
  color?: string;
  format?: (value: number) => string;
  ordered?: boolean;
  minWidth?: number;
}) {
  const positive = parts.filter((p) => p.value > 0);
  if (!ordered) positive.sort((a, b) => b.value - a.value);
  const total = positive.reduce((s, p) => s + p.value, 0);
  const { ref, columns } = useColumns(positive.length, total > 0, minWidth);
  if (total <= 0) return null;
  const shares = percentages(positive.map((p) => p.value));
  const averages = percentages(positive.map((p) => p.average ?? 0));
  const averaged = positive.some((p) => p.average);
  const rows = positive.map((p, i) => ({ ...p, color: shade(i, color), share: shares[i], average: averages[i] }));
  return (
    <div className="flex flex-col gap-5">
      <div className="flex h-2 gap-[3px]" aria-hidden>
        {positive.map((p, i) => (
          <span key={p.key} className="min-w-1 rounded-full" style={{ flexGrow: p.value, flexBasis: 0, background: shade(i, color) }} />
        ))}
      </div>
      <dl ref={ref} className="flex flex-wrap gap-x-(--gap) gap-y-4 [--gap:1rem] sm:[--gap:1.5rem]">
        {rows.map((p) => (
          <div key={p.key} className="min-w-0" style={{ width: `calc((100% - ${columns - 1} * var(--gap)) / ${columns})` }}>
            <dt className="flex items-center gap-1.5 text-xs text-muted">
              <span className="size-2 shrink-0 rounded-[3px]" style={{ background: p.color }} />
              <span className="truncate">{p.label}</span>
            </dt>
            <dd className="mt-1 flex items-baseline gap-1.5 whitespace-nowrap">
              <span className={FIGURE}>{`${p.share} %`}</span>
              {averaged && <span className="text-xs text-muted">{t("Avg. {value}", { value: `${p.average} %` })}</span>}
            </dd>
            <dd className="tabular text-xs text-muted">{format(p.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
