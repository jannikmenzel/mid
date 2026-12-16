import type { ReactNode } from "react";
import { money, t } from "@mid/ui";
import type { Invoice } from "../lib/api";

export function MidasMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="12" cy="12" r="8" fill="#a3842c" />
    </svg>
  );
}

export function MidasPayment({ invoice }: { invoice: Invoice }) {
  const received = invoice.midas_received_cents;
  if (received <= 0) return null;
  return (
    <MidasNote>
      {invoice.status === "paid"
        ? t("Payment received in Midas.")
        : t("{amount} of {total} received in Midas.", { amount: money(received, invoice.currency), total: money(invoice.amount_cents, invoice.currency) })}
    </MidasNote>
  );
}

export function MidasNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-md bg-[color-mix(in_srgb,var(--midas)_30%,transparent)] px-3 py-2 text-xs">
      <MidasMark className="size-3.5 shrink-0" />
      <span className="flex-1">{children}</span>
    </div>
  );
}
