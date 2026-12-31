import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type SyntheticEvent } from "react";
import { cx, Input, t, Textarea } from "@mid/ui";
import { completionsAt, type Completion } from "../lib/formula";
import type { TotalField } from "./Totals";

type Box = HTMLTextAreaElement | HTMLInputElement;

export function FormulaField({ value, fields, label, placeholder, line = false, onChange, onEnter, onCaret }: { value: string; fields: TotalField[]; label: string; placeholder: string; line?: boolean; onChange: (text: string) => void; onEnter?: () => void; onCaret?: (caret: number) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Completion[]>([]);
  const [active, setActive] = useState(0);
  const id = useId();
  const hide = () => setItems([]);
  const open = items.length > 0;
  useEffect(() => {
    if (open) root.current?.querySelector("[role=listbox]")?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  const move = (to: number) => {
    setActive(to);
    root.current?.querySelectorAll("[role=option]")[to]?.scrollIntoView?.({ block: "nearest" });
  };
  const pick = (item: Completion) => {
    onChange(value.slice(0, item.from) + item.text + value.slice(item.to));
    onCaret?.(item.caret);
    hide();
    requestAnimationFrame(() => {
      const box = root.current?.querySelector<Box>("textarea, input");
      box?.focus();
      box?.setSelectionRange(item.caret, item.caret);
    });
  };
  const props = {
    value,
    placeholder,
    spellCheck: false,
    autoComplete: "off",
    "aria-label": label,
    "aria-autocomplete": "list" as const,
    "aria-controls": items.length ? id : undefined,
    "aria-activedescendant": items.length ? `${id}-${active}` : undefined,
    onChange: (e: ChangeEvent<Box>) => {
      const caret = e.target.selectionStart ?? e.target.value.length;
      onChange(e.target.value);
      onCaret?.(caret);
      setItems(completionsAt(e.target.value, caret, fields, line));
      setActive(0);
    },
    onSelect: (e: SyntheticEvent<Box>) => onCaret?.(e.currentTarget.selectionStart ?? 0),
    onBlur: hide,
    onKeyDown: (e: KeyboardEvent<Box>) => {
      if (e.nativeEvent.isComposing) return;
      if (items.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          return move(Math.max(0, Math.min(items.length - 1, active + (e.key === "ArrowDown" ? 1 : -1))));
        }
        if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) {
          e.preventDefault();
          return pick(items[active]);
        }
        if (e.key === "Escape") {
          e.stopPropagation();
          return hide();
        }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") hide();
      }
      if (e.key !== "Enter" || e.shiftKey || line) return;
      e.preventDefault();
      onEnter?.();
    },
  };
  return (
    <div ref={root} className="relative">
      {line ? <Input {...props} /> : <Textarea {...props} rows={3} autoFocus className="font-mono text-body" />}
      {open && (
        <ul id={id} role="listbox" aria-label={t("Suggestions")} onMouseDown={(e) => e.preventDefault()} className="floating anim-pop absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-line bg-panel p-1">
          {items.map((item, at) => (
            <li
              key={item.id}
              id={`${id}-${at}`}
              role="option"
              aria-selected={at === active}
              onMouseEnter={() => setActive(at)}
              onClick={(e) => {
                e.preventDefault();
                pick(item);
              }}
              className={cx("flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-body touch:min-h-11", at === active && "bg-subtle")}
            >
              <span className={cx("min-w-0 flex-1 truncate", item.values !== null && "font-mono")}>
                {item.label}
                {item.values !== null && <span className="text-muted">({item.values})</span>}
              </span>
              {item.values === null && <span className="shrink-0 text-xs text-muted">{t("Column")}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
