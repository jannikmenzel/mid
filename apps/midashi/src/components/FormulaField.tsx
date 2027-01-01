import { useState, type ChangeEvent, type KeyboardEvent, type SyntheticEvent } from "react";
import { Input, t, Textarea, useSuggestions } from "@mid/ui";
import { completionsAt, type Completion } from "../lib/formula";
import type { TotalField } from "./Totals";

type Box = HTMLTextAreaElement | HTMLInputElement;

export function FormulaField({ value, fields, label, placeholder, line = false, onChange, onEnter, onCaret }: { value: string; fields: TotalField[]; label: string; placeholder: string; line?: boolean; onChange: (text: string) => void; onEnter?: () => void; onCaret?: (caret: number) => void }) {
  const [items, setItems] = useState<Completion[]>([]);
  const hide = () => setItems([]);
  const list = useSuggestions(
    items.map((item) => ({
      key: item.id,
      label:
        item.values === null ? (
          item.label
        ) : (
          <span className="font-mono">
            {item.label}
            <span className="text-muted">({item.values})</span>
          </span>
        ),
      hint: item.values === null ? t("Column") : undefined,
      data: item,
    })),
    (item) => {
      onChange(value.slice(0, item.from) + item.text + value.slice(item.to));
      onCaret?.(item.caret);
      hide();
      requestAnimationFrame(() => {
        const box = list.anchor.current?.querySelector<Box>("textarea, input");
        box?.focus();
        box?.setSelectionRange(item.caret, item.caret);
      });
    },
    { first: 0 },
  );
  const props = {
    value,
    placeholder,
    spellCheck: false,
    ...list.field,
    "aria-label": label,
    onChange: (e: ChangeEvent<Box>) => {
      const caret = e.target.selectionStart ?? e.target.value.length;
      onChange(e.target.value);
      onCaret?.(caret);
      setItems(completionsAt(e.target.value, caret, fields, line));
      list.show();
    },
    onSelect: (e: SyntheticEvent<Box>) => onCaret?.(e.currentTarget.selectionStart ?? 0),
    onBlur: hide,
    onKeyDown: (e: KeyboardEvent<Box>) => {
      if (e.nativeEvent.isComposing) return;
      if (list.onKeyDown(e)) return;
      if (list.open && e.key === "Tab" && !e.shiftKey && list.current) {
        e.preventDefault();
        return list.pick(list.current);
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") hide();
      if (e.key !== "Enter" || e.shiftKey || line) return;
      e.preventDefault();
      onEnter?.();
    },
  };
  return (
    <div ref={list.anchor}>
      {line ? <Input {...props} /> : <Textarea {...props} rows={3} autoFocus className="font-mono text-body" />}
      {list.list}
    </div>
  );
}
