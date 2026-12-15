import type { ReactNode } from "react";
import { Badge, t } from "@mid/ui";
import { retentionEnded, STATUS_LABELS } from "../lib/format";

type Tone = "neutral" | "pos" | "neg" | "warn" | "info";

const STATUS_TONES: Record<string, Tone> = {
  draft: "neutral",
  unpaid: "info",
  overdue: "neg",
  paid: "pos",
  canceled: "neutral",
  scheduled: "warn",
  refunded: "warn",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONES[status] ?? "neutral"}>{STATUS_LABELS[status] ?? status}</Badge>;
}

export function retentionTint(until: string | null | undefined): string | undefined {
  return retentionEnded(until) ? "var(--neg)" : undefined;
}

export function RetentionValue({ until, children }: { until: string | null | undefined; children?: ReactNode }) {
  if (!retentionEnded(until)) return <>{children}</>;
  return (
    <span className="flex items-center justify-end gap-3">
      <span className="text-xs whitespace-nowrap text-neg">{t("Retention ended")}</span>
      {children}
    </span>
  );
}
