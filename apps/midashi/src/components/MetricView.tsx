import { useMemo, type CSSProperties } from "react";
import { cx, FIGURE_LG } from "@mid/ui";
import { colorOf } from "../lib/labels";
import { metricOf } from "../lib/metric";
import type { ViewProps } from "./Views";

export function MetricView({ type, view, rows, pages, onOpen }: ViewProps) {
  const { value, note, error } = useMemo(() => metricOf(type.properties, view, rows, pages), [type, view, rows, pages]);
  const Tile = onOpen ? "button" : "div";
  return (
    <Tile
      {...(onOpen && { type: "button", onClick: onOpen })}
      data-metric
      title={error ?? undefined}
      style={{ "--tone": colorOf(view.config.color) ?? undefined } as CSSProperties}
      className="flex w-full min-w-0 flex-col gap-1 text-left not-first:mt-2.5"
    >
      <span className="max-w-full text-xs wrap-anywhere text-muted touch:pr-24">{view.name}</span>
      <span className={cx(FIGURE_LG, "max-w-full wrap-anywhere", error && "text-neg")}>{value}</span>
      {(error ?? note) && <span className={cx("max-w-full text-xs wrap-anywhere", error ? "text-neg" : "text-muted")}>{error ?? note}</span>}
    </Tile>
  );
}
