import { cx, money, FIGURE } from "@mid/ui";

const SHADES = [100, 52, 27, 14, 8];

function shade(i: number): string {
  return `color-mix(in srgb, var(--fg) ${SHADES[Math.min(i, SHADES.length - 1)]}%, transparent)`;
}

export function StackBar({ parts }: { parts: { key: string; label: string; value: number }[] }) {
  const positive = parts.filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
  const negative = parts.filter((p) => p.value < 0);
  const total = positive.reduce((s, p) => s + p.value, 0);
  if (total <= 0) return null;
  const rows = [
    ...positive.map((p, i) => ({ ...p, color: shade(i), share: Math.round((p.value / total) * 100) })),
    ...negative.map((p) => ({ ...p, color: "var(--neg)", share: null })),
  ];
  return (
    <div className="flex flex-col gap-5">
      <div className="flex h-2 gap-[3px]" aria-hidden>
        {positive.map((p, i) => (
          <span key={p.key} className="min-w-1 rounded-full" style={{ flexGrow: p.value, flexBasis: 0, background: shade(i) }} />
        ))}
      </div>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(5rem,1fr))] gap-x-4 gap-y-4 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] sm:gap-x-6">
        {rows.map((p) => (
          <div key={p.key} className="min-w-0">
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
