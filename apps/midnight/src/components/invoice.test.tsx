import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Invoice } from "../lib/api";
import { History } from "./invoice";

const invoice = { id: "i1", invoice_number: "RE-1", status: "paid", issue_date: "2026-11-01", due_date: "2026-11-15", created_at: "2026-11-01T09:00:00Z", paid_at: "2026-11-13", retention_until: "2036-12-31" } as Invoice;

describe("History", () => {
  it("ends with the day the invoice may be deleted", () => {
    render(<History invoice={invoice} />);
    const labels = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(labels[labels.length - 1]).toBe("Deletion01/01/2037");
  });

  it("leaves deletion out of drafts", () => {
    render(<History invoice={{ ...invoice, status: "draft", paid_at: null, retention_until: null }} />);
    expect(screen.queryByText("Deletion")).toBeNull();
  });
});
