import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseMoney } from "@mid/ui";
import { formatAmount, MoneyInput, pastedAmount, ungroup } from "./MoneyInput";

const { language } = vi.hoisted(() => ({ language: { current: "de" as "de" | "en" } }));

vi.mock("@mid/ui", async (original) => {
  const mod = await original<typeof import("@mid/ui")>();
  return { ...mod, lang: () => language.current };
});

beforeEach(() => {
  language.current = "de";
});

function Field({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <MoneyInput aria-label="Betrag" value={value} onChange={setValue} />;
}

const type = (input: HTMLInputElement, value: string, caret = value.length) => {
  input.setSelectionRange = () => {};
  Object.defineProperty(input, "selectionStart", { configurable: true, get: () => caret });
  fireEvent.change(input, { target: { value } });
};

describe("formatAmount", () => {
  it("groups thousands with dots in German", () => {
    expect(formatAmount("100000")).toBe("100.000");
    expect(formatAmount("1234567,891")).toBe("1.234.567,89");
    expect(formatAmount("1.2.3.4")).toBe("1.234");
    expect(formatAmount("0012,5")).toBe("12,5");
    expect(formatAmount(",5")).toBe("0,5");
    expect(formatAmount("-1500")).toBe("-1.500");
    expect(formatAmount("")).toBe("");
    expect(formatAmount("12,3456", 4)).toBe("12,3456");
    expect(formatAmount("12,5", 0)).toBe("12");
  });

  it("uses commas for thousands in English", () => {
    language.current = "en";
    expect(formatAmount("1234567.5")).toBe("1,234,567.5");
    expect(ungroup("1,234.5")).toBe("1234.5");
  });

  it("stays readable for parseMoney", () => {
    language.current = "en";
    expect(parseMoney(formatAmount("1234"))).toBe(123_400);
    expect(parseMoney(formatAmount("1234567.89"))).toBe(123_456_789);
  });
});

describe("pastedAmount", () => {
  it("reads English amounts pasted into a German field", () => {
    expect(pastedAmount("12.50")).toBe("12,50");
    expect(pastedAmount("1,234.5 €")).toBe("1234,5");
    expect(pastedAmount("1.234")).toBe("1.234");
    expect(pastedAmount("1.234,56")).toBe("1.234,56");
  });

  it("reads German amounts pasted into an English field", () => {
    language.current = "en";
    expect(pastedAmount("12,50")).toBe("12.50");
    expect(pastedAmount("1.234,5")).toBe("1234.5");
    expect(pastedAmount("1,234")).toBe("1,234");
  });
});

describe("MoneyInput", () => {
  it("groups while typing and formats a stored value", () => {
    render(<Field initial="2500,5" />);
    const input = screen.getByLabelText("Betrag") as HTMLInputElement;
    expect(input.value).toBe("2.500,5");
    type(input, "2.500,50");
    expect(input.value).toBe("2.500,50");
  });

  it("takes a typed dot as the decimal point in German", () => {
    render(<Field initial="12" />);
    const input = screen.getByLabelText("Betrag") as HTMLInputElement;
    type(input, "12.");
    expect(input.value).toBe("12,");
    type(input, "12,5");
    expect(input.value).toBe("12,5");
  });

  it("keeps the cents of a pasted English amount", () => {
    render(<Field />);
    const input = screen.getByLabelText("Betrag") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "12.50" }, inputType: "insertFromPaste" });
    expect(input.value).toBe("12,50");
  });

  it("keeps the caret in place when a typed character is rejected", async () => {
    render(<Field initial="1234" />);
    const input = screen.getByLabelText("Betrag") as HTMLInputElement;
    const moved: number[] = [];
    input.setSelectionRange = (start) => void moved.push(start ?? -1);
    Object.defineProperty(input, "selectionStart", { configurable: true, get: () => 3 });
    fireEvent.change(input, { target: { value: "1.x234" } });
    await Promise.resolve();
    expect(input.value).toBe("1.234");
    expect(moved).toEqual([1]);
  });

  it("drops a deleted digit without turning a group dot into a decimal", () => {
    render(<Field initial="1234" />);
    const input = screen.getByLabelText("Betrag") as HTMLInputElement;
    expect(input.value).toBe("1.234");
    type(input, "1.23");
    expect(input.value).toBe("123");
  });
});
