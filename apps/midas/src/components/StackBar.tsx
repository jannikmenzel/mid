import { useLayoutEffect, useRef, useState } from "react";
import { cx, money, FIGURE } from "@mid/ui";

const SHADES = [100, 52, 27, 14, 8];

function shade(i: number): string {
  return `color-mix(in srgb, var(--fg) ${SHADES[Math.min(i, SHADES.length - 1)]}%, transparent)`;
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

function useColumns(count: number, shown: boolean) {
  const ref = useRef<HTMLDListElement>(null);
  const [columns, setColumns] = useState(count);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      const min = matchMedia("(min-width: 40rem)").matches ? 144 : 80;
      setColumns(balancedColumns(count, Math.floor((el.clientWidth + gap) / (min + gap))));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [count, shown]);
  return { ref, columns };
}

export function StackBar({ parts }: { parts: { key: string; label: string; value: number }[] }) {
  const positive = parts.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  const negative = parts.filter((p) => p.value < 0);
  const total = positive.reduce((s, p) => s + p.value, 0);
  const { ref, columns } = useColumns(positive.length + negative.length, total > 0);
  if (total <= 0) return null;
  const shares = percentages(positive.map((p) => p.value));
  const rows = [
    ...positive.map((p, i) => ({ ...p, color: shade(i), share: shares[i] })),
    ...negative.map((p) => ({ ...p, color: "var(--neg)", share: null })),
  ];
  return (
    <div className="flex flex-col gap-5">
      <div className="flex h-2 gap-[3px]" aria-hidden>
        {positive.map((p, i) => (
          <span key={p.key} className="min-w-1 rounded-full" style={{ flexGrow: p.value, flexBasis: 0, background: shade(i) }} />
        ))}
      </div>
      <dl ref={ref} className="flex flex-wrap gap-x-(--gap) gap-y-4 [--gap:1rem] sm:[--gap:1.5rem]">
        {rows.map((p) => (
          <div key={p.key} className="min-w-0" style={{ width: `calc((100% - ${columns - 1} * var(--gap)) / ${columns})` }}>
            <dt className="flex items-center gap-1.5 text-xs text-muted">
              <span className="size-2 shrink-0 rounded-[3px]" style={{ background: p.color }} />
              <span className="truncate">{p.label}</span>
            </dt>
            <dd className={cx(FIGURE, "mt-1")}>{p.share === null ? money(p.value) : `${p.share} %`}</dd>
            {p.share !== null && <dd className="tabular text-xs text-muted">{money(p.value)}</dd>}
          </div>
        ))}
      </dl>
    </div>
  );
}
