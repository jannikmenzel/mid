import type { ReactNode } from "react";
import { Meter } from "./display";
import { cx, FIGURE } from "./ui-base";

export function Stat({ label, value, sub, meter, max, negative }: { label: string; value: ReactNode; sub?: ReactNode; meter?: number | null; max?: number; negative?: boolean }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-1 flex-col gap-1 p-4 max-sm:px-3">
      <span className="truncate text-xs text-muted">{label}</span>
      <span className={cx(FIGURE, "truncate whitespace-nowrap max-md:text-lg max-sm:text-base", negative && "text-neg")}>{value}</span>
      {meter !== undefined && <Meter value={meter ?? 0} max={max} label={label} className="my-1" />}
      {sub && <span className="truncate text-xs text-muted">{sub}</span>}
    </div>
  );
}

export function StatRow({ children, className, "aria-hidden": hidden }: { children: ReactNode; className?: string; "aria-hidden"?: boolean }) {
  return (
    <div aria-hidden={hidden} className={cx("flex divide-x divide-line", className)}>
      {children}
    </div>
  );
}

export function RangeBar<T extends string>({ items, value, onChange, extra }: { items: { value: T; label: string }[]; value: T; onChange: (value: T) => void; extra?: ReactNode }) {
  return (
    <div className="flex items-center justify-center gap-3 overflow-x-auto border-t border-line px-2 py-2 @min-[40rem]:justify-between @min-[40rem]:px-3">
      <div className="flex gap-1">
        {items.map((r) => (
          <button
            key={r.value}
            type="button"
            onClick={() => onChange(r.value)}
            className={cx("rounded-md px-2.5 py-1 text-xs touch:px-3 touch:py-2", value === r.value ? "raised bg-panel font-medium text-fg" : "text-muted hover:text-fg")}
          >
            {r.label}
          </button>
        ))}
      </div>
      {extra && <div className="hidden shrink-0 @min-[40rem]:block">{extra}</div>}
    </div>
  );
}
