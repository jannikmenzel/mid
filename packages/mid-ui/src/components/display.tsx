import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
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
  aheadTone = tone,
  color,
  label,
  className,
}: {
  value: number;
  max?: number;
  ahead?: number;
  tone?: MeterTone;
  aheadTone?: MeterTone;
  color?: string;
  label?: string;
  className?: string;
}) {
  const width = (v: number) => `${Math.max(0, Math.min(100, (v / (max || 1)) * 100))}%`;
  const fill = color ? undefined : FILLS[tone];
  return (
    <span
      {...(label === undefined ? { "aria-hidden": true } : { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": max, "aria-valuenow": Math.round(value) })}
      className={cx("track relative block h-1.5 w-full overflow-hidden rounded-full bg-line", className)}
    >
      {ahead !== undefined && ahead > value && (
        <span className={cx("grain-fill absolute inset-y-0 left-0 rounded-full opacity-30", color ? undefined : FILLS[aheadTone])} style={{ width: width(ahead), backgroundColor: color }} />
      )}
      {value > 0 && (
        <span
          className={cx("grain-fill absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]", fill)}
          style={{ width: width(value), minWidth: 6, backgroundColor: color }}
        />
      )}
    </span>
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

export function Disclosure({ title, parts, action, open, onToggle, row, children }: { title: string; parts: ReactNode[]; action?: ReactNode; open: boolean; onToggle: () => void; row?: boolean; children: ReactNode }) {
  return (
    <section className={cx(!row && "rounded-lg border border-line")}>
      <div className={cx("relative flex items-center gap-3 rounded-lg px-3.5 hover:bg-subtle", row ? "min-h-10 py-2 touch:min-h-11" : "py-3")}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className={cx(
            "flex min-w-0 flex-1 text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-fg/20",
            row ? "items-center justify-between gap-3" : "flex-col gap-0.5",
          )}
        >
          <span className={cx("text-body font-medium", row && "min-w-0 truncate")}>{title}</span>
          {!open && <Meta className={cx("overflow-hidden text-xs whitespace-nowrap text-muted", row && "shrink-0")} parts={parts} />}
        </button>
        {open && action && <span className="relative -my-1">{action}</span>}
        <ChevronDown className={cx("pointer-events-none size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </div>
      {open && <div className="flex flex-col gap-3 px-3.5 pt-1 pb-3.5">{children}</div>}
    </section>
  );
}

export function FoldRow({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-4 py-2 text-xs text-muted hover:text-fg">
        <ChevronDown className={cx("size-3.5 transition-transform", open && "rotate-180")} />
        {title}
      </button>
      {open && children}
    </div>
  );
}
