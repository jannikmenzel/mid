import { useState } from "react";
import { Sigma, Trash2 } from "lucide-react";
import { Button, cx, Sheet, t } from "@mid/ui";
import { functionAt, toIds, toNames } from "../lib/formula";
import { outcome, presetsFor, type Outcome, type Sort } from "../lib/totals";
import type { Columns } from "../lib/formula";
import { FormulaField } from "./FormulaField";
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

export const failing = (text: string, { sort, own, fields, columns, rows }: TotalInput) => (text ? outcome(toIds(text, fields), sort, own.id, columns, rows, true).error : undefined);

export function FormulaInput({ input, value, onChange, onEnter, preview = true }: { input: TotalInput; value: string; onChange: (text: string) => void; onEnter?: () => void; preview?: boolean }) {
  const { sort, own, fields, columns, rows } = input;
  const [caret, setCaret] = useState(value.length);
  const result = value.trim() ? outcome(toIds(value.trim(), fields), sort, own.id, columns, rows, !preview) : null;
  const inside = functionAt(value, caret);
  return (
    <div className="flex flex-col gap-1.5">
      <FormulaField value={value} fields={fields} label={t("Formula")} placeholder={t("Type a column or function")} onChange={onChange} onEnter={onEnter} onCaret={setCaret} />
      <div className="flex min-h-5 items-baseline justify-between gap-3 text-xs">
        <span className="min-w-0 truncate font-mono text-muted">{inside && `${inside.name}(${inside.values})`}</span>
        <span role="status" className={cx("tabular shrink-0", result?.error ? "text-neg" : "font-medium")}>
          {result && (result.error ?? (preview ? `= ${result.text}` : null))}
        </span>
      </div>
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
