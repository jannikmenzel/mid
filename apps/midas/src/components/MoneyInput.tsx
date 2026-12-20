import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { cx, lang, Input } from "@mid/ui";

const separators = () => (lang() === "de" ? { group: ".", decimal: "," } : { group: ",", decimal: "." });

export function formatAmount(raw: string, decimals = 2): string {
  const { group, decimal } = separators();
  const negative = raw.trim().startsWith("-");
  const body = raw.split(group).join("");
  const at = body.indexOf(decimal);
  const whole = (at >= 0 ? body.slice(0, at) : body).replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  const fraction = at >= 0 && decimals > 0 ? body.slice(at + 1).replace(/\D/g, "").slice(0, decimals) : null;
  if (!whole && fraction === null) return negative ? "-" : "";
  const grouped = (whole || "0").replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return `${negative ? "-" : ""}${grouped}${fraction === null ? "" : decimal + fraction}`;
}

export function ungroup(text: string): string {
  return text.split(separators().group).join("");
}

function typedDecimal(previous: string, next: string, caret: number): string {
  const { group, decimal } = separators();
  if (group !== "." || next.length !== previous.length + 1 || next[caret - 1] !== "." || next.includes(decimal)) return next;
  return next.slice(0, caret - 1) + decimal + next.slice(caret);
}

export function pastedAmount(text: string): string {
  const { decimal } = separators();
  const plain = text.replace(/[^\d.,-]/g, "");
  const foreign = decimal === "," ? /^-?[\d,]*\.\d{1,2}$/ : /^-?[\d.]*,\d{1,2}$/;
  if (!foreign.test(plain)) return text;
  const other = decimal === "," ? "." : ",";
  const at = plain.lastIndexOf(other);
  return plain.slice(0, at).split(decimal).join("") + decimal + plain.slice(at + 1);
}

const kept = (c: string) => /[\d-]/.test(c) || c === separators().decimal;
const significant = (text: string, end: number) => [...text.slice(0, end)].filter(kept).length;

function caretAfter(text: string, count: number): number {
  let seen = 0;
  for (let i = 0; i < text.length && seen < count; i++) {
    if (kept(text[i])) seen++;
    if (seen === count) return i + 1;
  }
  return count === 0 ? 0 : text.length;
}

export function MoneyInput({
  value,
  onChange,
  decimals = 2,
  className,
  ...rest
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "inputMode"> & { value: string; onChange: (value: string) => void; decimals?: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const shown = formatAmount(value, decimals);

  useLayoutEffect(() => {
    if (caret.current === null || !ref.current || document.activeElement !== ref.current) return;
    ref.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  return (
    <Input
      {...rest}
      ref={ref}
      inputMode="decimal"
      value={shown}
      className={cx("tabular", className)}
      onChange={(e) => {
        const input = e.target;
        const pasted = (e.nativeEvent as InputEvent).inputType === "insertFromPaste";
        const at = pasted ? input.value.length : (input.selectionStart ?? input.value.length);
        const raw = pasted ? pastedAmount(input.value) : typedDecimal(shown, input.value, at);
        const next = formatAmount(raw, decimals);
        const position = pasted ? next.length : caretAfter(next, significant(raw, at));
        if (next === shown) {
          caret.current = null;
          queueMicrotask(() => input.setSelectionRange(position, position));
          return;
        }
        caret.current = position;
        onChange(next);
      }}
    />
  );
}
