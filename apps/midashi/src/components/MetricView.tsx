import { useMemo } from "react";
import { cx, Meter } from "@mid/ui";
import { metricOf } from "../lib/metric";
import type { ViewProps } from "./Views";

export function MetricView({ type, view, rows, pages, onOpen }: ViewProps) {
  const { value, share, note, error } = useMemo(() => metricOf(type.properties, view, rows, pages), [type, view, rows, pages]);
  const Tile = onOpen ? "button" : "div";
  return (
    <Tile {...(onOpen && { type: "button", onClick: onOpen })} data-metric title={error ?? undefined} className="flex w-full min-w-0 flex-col text-left not-first:mt-2.5">
      <span className="max-w-full text-body font-medium pr-6 wrap-anywhere touch:pr-8">{view.name}</span>
      <span className="mt-1 flex w-full items-center gap-4">
        <span className={cx("min-w-0 font-serif text-[34px] leading-tight tracking-tight wrap-anywhere", error && "text-neg")}>{value}</span>
        {share !== null && (
          <span aria-hidden className="min-w-0 flex-1">
            <Meter value={share} max={1} label={view.name} />
          </span>
        )}
      </span>
      {(error ?? note) && <span className={cx("mt-1 max-w-full text-xs wrap-anywhere", error ? "text-neg" : "text-muted")}>{error ?? note}</span>}
    </Tile>
  );
}
