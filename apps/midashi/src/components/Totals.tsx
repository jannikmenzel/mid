import { useRef, useState, type ReactNode } from "react";
import { Sigma, Trash2 } from "lucide-react";
import { Button, cx, Sheet, t, Textarea } from "@mid/ui";
import { functionAt, functions, toIds, toNames } from "../lib/formula";
import { outcome, presetsFor, type Outcome, type Sort } from "../lib/totals";
import type { Columns } from "../lib/formula";
import type { PopItem } from "./PopList";

export interface TotalField {
  id: string;
  name: string;
}

export interface TotalInput {
  formula: string;
  sort: Sort;
  own: TotalField;
  fields: TotalField[];
  columns: Columns;
  rows: number;
}

export function totalItems({ formula, sort, own }: Pick<TotalInput, "formula" | "sort" | "own">, onChange: (formula: string) => void, onEdit: () => void): PopItem[] {
  const presets = presetsFor(sort, own.id);
  const custom = Boolean(formula) && !presets.some((preset) => preset.formula === formula);
  return [
    ...presets.map((preset) => ({ id: preset.formula, label: preset.label, checked: preset.formula === formula, run: () => onChange(preset.formula) })),
    { id: "formula", label: t("Formula..."), icon: <Sigma className="size-3.5" />, checked: custom, run: onEdit },
    ...(formula ? [{ id: "none", label: t("Remove"), icon: <Trash2 className="size-3.5" />, danger: true, run: () => onChange("") }] : []),
  ];
}

export function TotalText({ result }: { result: Outcome | null }) {
  if (!result) return null;
  return (
    <span title={result.error} className="flex min-w-0 items-baseline gap-1.5">
      {result.label && <span className="shrink-0 text-2xs text-muted">{result.label}</span>}
      <span className={cx("tabular truncate", result.error ? "text-neg" : "font-medium")}>{result.text}</span>
    </span>
  );
}

const Chips = ({ label, children }: { label: string; children: ReactNode }) => (
  <section aria-label={label} className="flex flex-col gap-1.5">
    <span className="text-xs font-medium text-muted">{label}</span>
    <div className="flex flex-wrap gap-1.5">{children}</div>
  </section>
);

const CHIP = "max-w-full truncate rounded-md border border-line px-2 py-0.5 text-xs hover:bg-hover touch:min-h-9";

export const failing = (text: string, { sort, own, fields, columns, rows }: TotalInput) => (text ? outcome(toIds(text, fields), sort, own.id, columns, rows, true).error : undefined);

export function FormulaInput({ input, value, onChange, onEnter, preview = true }: { input: TotalInput; value: string; onChange: (text: string) => void; onEnter?: () => void; preview?: boolean }) {
  const { sort, own, fields, columns, rows } = input;
  const [caret, setCaret] = useState(value.length);
  const area = useRef<HTMLDivElement>(null);
  const result = value.trim() ? outcome(toIds(value.trim(), fields), sort, own.id, columns, rows, !preview) : null;
  const inside = functionAt(value, caret);
  const insert = (part: string, back = 0) => {
    const box = area.current?.querySelector("textarea");
    if (!box) return;
    const from = box.selectionStart;
    onChange(value.slice(0, from) + part + value.slice(box.selectionEnd));
    const to = from + part.length - back;
    setCaret(to);
    requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(to, to);
    });
  };
  return (
    <div className="flex flex-col gap-4">
      <div ref={area} className="flex flex-col gap-1.5">
        <Textarea
          rows={3}
          autoFocus
          spellCheck={false}
          value={value}
          aria-label={t("Formula")}
          className="font-mono text-body"
          onChange={(e) => {
            onChange(e.target.value);
            setCaret(e.target.selectionStart);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            onEnter?.();
          }}
        />
        <div className="flex min-h-5 items-baseline justify-between gap-3 text-xs">
          <span className="min-w-0 truncate font-mono text-muted">{inside && `${inside.name}(${inside.values})`}</span>
          <span role="status" className={cx("tabular shrink-0", result?.error ? "text-neg" : "font-medium")}>
            {result && (result.error ?? (preview ? `= ${result.text}` : null))}
          </span>
        </div>
      </div>
      <Chips label={t("Columns")}>
        {fields.map((field) => (
          <button key={field.id} type="button" onClick={() => insert(`[${field.name}]`)} className={CHIP}>
            {field.name}
          </button>
        ))}
      </Chips>
      <Chips label={t("Functions")}>
        {functions().map((entry) => (
          <button key={entry.name} type="button" title={`${entry.name}(${entry.values})`} onClick={() => insert(`${entry.name}()`, 1)} className={cx(CHIP, "font-mono")}>
            {entry.name}
          </button>
        ))}
      </Chips>
    </div>
  );
}

export function FormulaSheet({ input, title, onSave, onClose }: { input: TotalInput; title: string; onSave: (formula: string) => void; onClose: () => void }) {
  const [text, setText] = useState(() => toNames(input.formula, input.fields));
  const wrong = Boolean(failing(text.trim(), input));
  const save = () => {
    if (wrong) return;
    onSave(toIds(text.trim(), input.fields));
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" disabled={wrong} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <FormulaInput input={input} value={text} onChange={setText} onEnter={save} />
    </Sheet>
  );
}
