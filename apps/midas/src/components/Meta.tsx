import { Fragment, type ReactNode } from "react";
import { cx } from "@mid/ui";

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
