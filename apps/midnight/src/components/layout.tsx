import type { ReactNode } from "react";
import { Card, Fact, FIGURE_LG, cx, locale } from "@mid/ui";

type Tone = "pos" | "neg" | "warn";

const TONE_TEXT: Record<Tone, string> = { pos: "text-pos", neg: "text-neg", warn: "text-warn" };

export interface FocusFact {
  label: ReactNode;
  value: ReactNode;
  tone?: Tone;
}

export function Focus({
  label,
  value,
  tone,
  note,
  facts = [],
  children,
  footer,
  className,
}: {
  label?: ReactNode;
  value?: ReactNode;
  tone?: Tone;
  note?: ReactNode;
  facts?: (FocusFact | false | null | undefined)[];
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const shown = facts.filter((f): f is FocusFact => Boolean(f));
  return (
    <Card className={className}>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-4 p-4">
        {children ?? (
          <div className="mr-auto min-w-0">
            <div className="text-xs text-muted">{label}</div>
            <div className={cx(FIGURE_LG, "whitespace-nowrap", tone && TONE_TEXT[tone])}>{value}</div>
            {note && <div className="mt-1 text-xs text-muted">{note}</div>}
          </div>
        )}
        {shown.length > 0 && (
          <dl className="flex flex-wrap gap-x-6 gap-y-3">
            {shown.map((f, i) => (
              <Fact key={i} className="border-l border-line pl-6" label={f.label} value={<span className={cx(f.tone && TONE_TEXT[f.tone])}>{f.value}</span>} />
            ))}
          </dl>
        )}
      </div>
      {footer && <div className="border-t border-line px-4 py-3">{footer}</div>}
    </Card>
  );
}

export function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return [...map.entries()];
}

export function monthLabel(iso: string): string {
  return new Date(`${iso.slice(0, 7)}-01T12:00:00`).toLocaleDateString(locale(), { month: "long", year: "numeric" });
}
