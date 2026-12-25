import { type ReactNode } from "react";

const SIZE = 136;
const STROKE = 10;
const RADIUS = (SIZE - STROKE) / 2;
const LENGTH = 2 * Math.PI * RADIUS;

export function Ring({ value, max, label, children }: { value: number; max: number | null; label: string; children: ReactNode }) {
  const share = max ? Math.max(0, Math.min(1, value / max)) : 0;
  const circle = { cx: SIZE / 2, cy: SIZE / 2, r: RADIUS, fill: "none", strokeWidth: STROKE };
  return (
    <div className="relative aspect-square w-56 shrink-0 @min-[34rem]:w-48" {...(max !== null && { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": max, "aria-valuenow": Math.round(value) })}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden className="size-full -rotate-90">
        <circle {...circle} stroke="var(--line)" />
        {share > 0 && <circle {...circle} stroke="var(--pos)" strokeLinecap="round" strokeDasharray={`${share * LENGTH} ${LENGTH}`} className="transition-[stroke-dasharray] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]" />}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}
