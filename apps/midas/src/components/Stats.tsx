import type { ReactNode } from "react";
import { cx, FIGURE, Meter } from "@mid/ui";

export function Stat({ label, value, sub, meter, max, negative }: { label: string; value: ReactNode; sub?: ReactNode; meter?: number | null; max?: number; negative?: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 p-4 max-sm:px-3">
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
