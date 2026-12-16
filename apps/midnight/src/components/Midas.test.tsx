import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Invoice } from "../lib/api";
import { MidasPayment } from "./Midas";

const invoice = (patch: Partial<Invoice>) => ({ currency: "EUR", amount_cents: 100_000, status: "paid", paid_at: "2026-03-10", midas_received_cents: 100_000, ...patch }) as Invoice;

describe("payment from Midas", () => {
  it("shows the payment of a paid invoice", () => {
    render(<MidasPayment invoice={invoice({})} />);
    expect(screen.getByText("Payment received in Midas.")).toBeTruthy();
  });

  it("shows how much of an open invoice came in", () => {
    render(<MidasPayment invoice={invoice({ status: "unpaid", paid_at: null, midas_received_cents: 40_000 })} />);
    expect(screen.getByText(/400\.00.*1,000\.00.*received in Midas/)).toBeTruthy();
  });

  it("stays hidden without a payment from Midas", () => {
    const { container } = render(<MidasPayment invoice={invoice({ midas_received_cents: 0 })} />);
    expect(container.innerHTML).toBe("");
  });
});
