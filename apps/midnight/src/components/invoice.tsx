import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { addDays, cx, date, t } from "@mid/ui";
import { retentionEnded } from "../lib/format";
import type { Invoice } from "../lib/api";

export const INK = "-mx-[7px] w-[calc(100%+14px)]";

export function PaperColumn({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("min-w-0", className)}>
      <h3 className="border-b border-line pb-1.5 text-body font-semibold">{title}</h3>
      <div className="pt-2 leading-relaxed">{children}</div>
    </div>
  );
}

export function AsideCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="glass flex flex-col gap-3 rounded-xl border p-4">
      <div className="-my-1 flex min-h-7 items-center justify-between gap-2">
        <h3 className="text-body font-semibold">{title}</h3>
        {action && <span className="-mr-2">{action}</span>}
      </div>
      {children}
    </section>
  );
}

export function AsideRow({ label, value, className }: { label: string; value: ReactNode; className?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-body">
      <dt className="text-muted">{label}</dt>
      <dd className={cx("tabular font-medium whitespace-nowrap", className)}>{value}</dd>
    </div>
  );
}

export function Stamp({ invoice }: { invoice: Invoice }) {
  const paid = invoice.status === "paid";
  if (!paid && invoice.status !== "canceled") return null;
  return (
    <div
      aria-hidden
      className={cx(
        "pointer-events-none rounded-lg border-[2.5px] border-current px-4 pt-1.5 pb-1 text-center opacity-80 mix-blend-multiply select-none",
        paid ? "text-pos" : "text-neg",
      )}
    >
      <div className="text-xl leading-tight font-bold tracking-[0.14em] uppercase">{paid ? t("Paid") : t("Canceled")}</div>
      {paid && invoice.paid_at && <div className="text-2xs font-semibold">{date(invoice.paid_at)}</div>}
    </div>
  );
}

export function History({ invoice }: { invoice: Invoice | null }) {
  const status = invoice?.status ?? "draft";
  const steps: {
    label: string;
    value?: string;
    done: boolean;
    tone?: string;
  }[] = [
    {
      label: t("Created"),
      value: invoice ? date(invoice.created_at.slice(0, 10)) : undefined,
      done: invoice !== null,
    },
    { label: t("Sent"), done: status !== "draft" },
    status === "canceled"
      ? { label: t("Canceled"), done: true, tone: "text-neg" }
      : status === "paid" || status === "draft"
        ? { label: t("Paid"), value: invoice?.paid_at ? date(invoice.paid_at) : undefined, done: status === "paid" }
        : { label: status === "overdue" ? t("Overdue") : t("Due"), value: invoice ? date(invoice.due_date) : undefined, done: false, tone: status === "overdue" ? "text-neg" : undefined },
    ...(invoice?.retention_until ? [{ label: t("Deletion"), value: date(addDays(invoice.retention_until, 1)), done: retentionEnded(invoice.retention_until) }] : []),
  ];
  return (
    <ol className="flex flex-col">
      {steps.map((s, i) => (
        <li key={s.label} className="relative flex items-center gap-2.5 py-1.5 text-body">
          {i < steps.length - 1 && <span className={cx("absolute top-[19px] left-[3.5px] h-[calc(100%-12px)] w-px", s.done && steps[i + 1].done ? "bg-pos/60" : "bg-line")} />}
          <span className={cx("relative size-2 shrink-0 rounded-full", s.done ? "bg-pos" : "border border-muted/60")} />
          <span className={cx("flex-1", !s.done && "text-muted")}>{s.label}</span>
          {s.value && <span className={cx("tabular text-xs whitespace-nowrap", s.tone ?? "text-muted")}>{s.value}</span>}
        </li>
      ))}
    </ol>
  );
}

export function useReorder<T>(items: T[], onChange: (items: T[]) => void) {
  const body = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    next.splice(to, 0, next.splice(from, 1)[0]);
    onChange(next);
  };

  const handle = (i: number) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(i);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (dragging === null || !body.current) return;
      const rows = [...body.current.querySelectorAll<HTMLElement>("[data-row]")];
      const below = rows.findIndex((r) => {
        const box = r.getBoundingClientRect();
        return e.clientY < box.top + box.height / 2;
      });
      const to = below === -1 ? rows.length - 1 : below > dragging ? below - 1 : below;
      if (to !== dragging) {
        move(dragging, to);
        setDragging(to);
      }
    },
    onPointerUp: () => setDragging(null),
    onPointerCancel: () => setDragging(null),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      move(i, i + (e.key === "ArrowUp" ? -1 : 1));
    },
  });

  return { body, dragging, handle };
}
