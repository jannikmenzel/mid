import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { Meta } from "./display";
import { cx } from "./ui-base";

export function ListGroup({ title, aside, children }: { title?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-line [&+&]:border-t">
      {title && (
        <header className="flex items-center justify-between gap-2 border-b border-line bg-subtle px-4 py-1.5 text-xs text-muted">
          <span className="min-w-0 truncate">{title}</span>
          {aside !== undefined && aside !== null && aside !== false && <span className="tabular shrink-0">{aside}</span>}
        </header>
      )}
      <ul>{children}</ul>
    </section>
  );
}

export function ListRow({
  lead,
  marker,
  title,
  badge,
  meta,
  value,
  tint,
  onClick,
  onContextMenu,
  children,
}: {
  lead?: ReactNode;
  marker?: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  meta?: ReactNode[];
  value?: ReactNode;
  tint?: string | null;
  onClick?: () => void;
  onContextMenu?: (event: MouseEvent) => void;
  children?: ReactNode;
}) {
  return (
    <li
      onContextMenu={onContextMenu}
      style={tint ? ({ "--tint": tint } as CSSProperties) : undefined}
      className={cx(
        "relative flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0 touch:py-3.5",
        tint
          ? "bg-[color-mix(in_srgb,var(--tint)_7%,transparent)] hover:bg-[color-mix(in_srgb,var(--tint)_13%,transparent)] active:bg-[color-mix(in_srgb,var(--tint)_13%,transparent)]"
          : onClick && "hover:bg-subtle active:bg-subtle",
      )}
    >
      {lead !== undefined && <span className="shrink-0">{lead}</span>}
      {marker !== undefined && <span className="flex size-3.5 shrink-0 items-center justify-center touch:size-5">{marker}</span>}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          {onClick ? (
            <button
              type="button"
              onClick={onClick}
              className="min-w-0 truncate text-left text-body after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-fg/20"
            >
              {title}
            </button>
          ) : (
            <span className="min-w-0 truncate text-body">{title}</span>
          )}
          {badge}
        </span>
        {meta && meta.length > 0 && <Meta className="mt-0.5 text-xs text-muted" parts={meta} />}
        {children}
      </span>
      {value !== undefined && <span className="tabular shrink-0 text-right text-body">{value}</span>}
    </li>
  );
}
