import { type ReactNode } from "react";
import { TrendLine } from "@mid/ui";

const HEIGHT = 204;
const TOP = 52;
const BOTTOM = 8;

export interface LinePoint {
  date: string;
  value: number;
}

const day = (iso: string) => Date.parse(iso) / 86_400_000;

export function ValueLine({
  label,
  days,
  least,
  even = false,
  hover,
  onHover,
  children,
}: {
  label: string;
  days: LinePoint[];
  least: number;
  even?: boolean;
  hover: string | null;
  onHover: (date: string | null) => void;
  children?: ReactNode;
}) {
  const values = days.map((d) => d.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = Math.max(least, high - low);
  const min = (low + high - span) / 2;
  const first = day(days[0].date);
  const length = day(days[days.length - 1].date) - first;
  const index = days.findIndex((d) => d.date === hover);

  return (
    <TrendLine
      label={label}
      values={values}
      height={HEIGHT}
      x={(i, width) => (length ? (even ? i / (days.length - 1) : (day(days[i].date) - first) / length) * width : width / 2)}
      y={(v) => TOP + (1 - (v - min) / span) * (HEIGHT - TOP - BOTTOM)}
      color="var(--pos)"
      hover={index < 0 ? null : index}
      onHover={(i) => onHover(i === null ? null : days[i].date)}
      tip={children}
    />
  );
}
