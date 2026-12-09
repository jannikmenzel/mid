import { Fragment, type ReactNode } from "react";
import { pctChange } from "../lib/format";
import { t } from "../lib/i18n";
import { cx } from "./ui-base";

type MeterTone = "fg" | "pos" | "neg" | "warn" | "info";

const FILLS: Record<MeterTone, string> = { fg: "bg-fg", pos: "bg-pos", neg: "bg-neg", warn: "bg-warn", info: "bg-info" };

export function Meter({
  value,
  max = 100,
  ahead,
  tone = "fg",
  color,
  label,
  className,
}: {
  value: number;
  max?: number;
  ahead?: number;
  tone?: MeterTone;
  color?: string;
  label: string;
  className?: string;
}) {
  const width = (v: number) => `${Math.max(0, Math.min(100, (v / (max || 1)) * 100))}%`;
  const fill = color ? undefined : FILLS[tone];
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      className={cx("track relative h-1.5 w-full overflow-hidden rounded-full bg-line", className)}
    >
      {ahead !== undefined && ahead > value && (
        <div className={cx("grain-fill absolute inset-y-0 left-0 rounded-full opacity-30", fill)} style={{ width: width(ahead), backgroundColor: color }} />
      )}
      {value > 0 && (
        <div
          className={cx("grain-fill absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]", fill)}
          style={{ width: width(value), minWidth: 6, backgroundColor: color }}
        />
      )}
    </div>
  );
}

export function Trend({
  current,
  previous,
  invert = false,
  bare = false,
  text = (pct) => t("{pct} % vs. previous period", { pct }),
  className,
}: {
  current: number;
  previous: number;
  invert?: boolean;
  bare?: boolean;
  text?: (pct: string) => string;
  className?: string;
}) {
  const p = pctChange(current, previous);
  if (p === null) {
    if (bare && current === 0) return null;
    return <span className={cx("text-muted", className)}>{bare ? t("new") : t("no comparison")}</span>;
  }
  const rounded = Math.round(p);
  const good = invert ? rounded <= 0 : rounded >= 0;
  const pct = `${rounded > 0 ? "+" : ""}${rounded}`;
  return <span className={cx(bare && "tabular", rounded === 0 ? "text-muted" : good ? "text-pos" : "text-neg", className)}>{bare ? `${pct} %` : text(pct)}</span>;
}

export function Facts({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cx("flex flex-wrap gap-x-8 gap-y-3", className)}>{children}</dl>;
}

export function Fact({ label, value, className }: { label: ReactNode; value: ReactNode; className?: string }) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-0.5", className)}>
      <dt className="truncate text-xs text-muted">{label}</dt>
      <dd className="tabular text-title font-medium">{value}</dd>
    </div>
  );
}

export function Sep({ className }: { className?: string }) {
  return <span aria-hidden className={cx("mx-2 inline-block h-[0.85em] w-px shrink-0 bg-current align-[-0.1em] opacity-30", className)} />;
}

export function Meta({ parts, className }: { parts: ReactNode[]; className?: string }) {
  const shown = parts.filter((p) => p !== null && p !== undefined && p !== false && p !== "");
  return (
    <span className={cx("flex min-w-0 items-center", className)}>
      {shown.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && <Sep />}
          <span className="min-w-0 truncate">{p}</span>
        </Fragment>
      ))}
    </span>
  );
}
