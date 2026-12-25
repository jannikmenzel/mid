import { type ReactNode } from "react";
import { type LucideIcon } from "lucide-react";
import { Card, date as dayText, t, todayIso } from "@mid/ui";

export const dayLabel = (date: string) => (date === todayIso() ? t("Today") : dayText(date));

export function FilledIcon({ icon: Icon, share }: { icon: LucideIcon; share: number }) {
  const empty = 8 + (1 - Math.min(1, share)) * 84;
  return (
    <span aria-hidden className="relative size-11 shrink-0 p-0.5">
      <Icon className="size-full fill-current stroke-none opacity-[0.16]" />
      {share > 0 && <Icon className="absolute inset-0.5 size-10 fill-current" strokeWidth={1} style={{ clipPath: `inset(${empty}% 0 0 0)` }} />}
    </span>
  );
}

export function DayBadge({ label, title, sub, color, icon, children }: { label: string; title: string; sub: string; color: number; icon: ReactNode; children?: ReactNode }) {
  const tone = `color-mix(in srgb, var(--pos) ${color}%, var(--muted))`;
  return (
    <Card className="overflow-hidden">
      <div
        role="group"
        aria-label={label}
        className="relative flex items-center gap-4 px-4 py-3"
        style={{
          color: tone,
          background: `radial-gradient(circle at 2.4rem 50%, color-mix(in srgb, ${tone} ${color * 0.3}%, transparent), transparent 9rem), linear-gradient(90deg, color-mix(in srgb, ${tone} ${color * 0.12}%, transparent), color-mix(in srgb, ${tone} ${color * 0.05}%, transparent))`,
        }}
      >
        <div aria-hidden className="pointer-events-none absolute inset-0">
          {children}
        </div>
        {icon}
        <div className="relative flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-base font-semibold tracking-tight text-fg">{title}</span>
          <span className="truncate text-xs text-muted">{sub}</span>
        </div>
      </div>
    </Card>
  );
}
