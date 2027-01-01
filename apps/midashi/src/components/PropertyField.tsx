import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Download, ExternalLink, Plus, X } from "lucide-react";
import { Checkbox, cx, DateInput, FIELD, IconButton, Input, PickSelect, t, TimeInput, useFloatingPanel } from "@mid/ui";
import { api, type Property, type Value } from "../lib/api";
import { useApp, usePages } from "../lib/app";
import { useAttempt } from "../lib/attempt";
import { editNumber, parseNumber, titleOf, TONES } from "../lib/labels";
import { useBeforeLeave } from "../lib/leave";
import { IconOf } from "./PageIcon";
import { PopList, type PopItem } from "./PopList";
import { ChoiceBadge, FileName, listOf, ValueText } from "./ValueText";

export const THIS = "this";

export interface FieldProps {
  property: Property;
  value: Value;
  onChange: (value: Value) => unknown;
  self?: string;
  mode?: "field" | "cell" | "filter";
  onDone?: () => void;
}

const webAddress = (value: string) => (/^[a-z]+:/i.test(value) ? value : `https://${value}`);

function Picker({ label, mode = "field", onDone, shown, children }: { label: string; mode?: FieldProps["mode"]; onDone?: () => void; shown: ReactNode; children: (hide: () => void) => ReactNode }) {
  const popover = useFloatingPanel(320, 260, label);
  const was = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (mode === "cell") popover.show();
  }, []);
  useEffect(() => {
    if (was.current && !popover.open) done.current?.();
    was.current = popover.open;
  }, [popover.open]);
  return (
    <div ref={popover.anchor} className="min-w-0">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={popover.open}
        onClick={() => (popover.open ? popover.hide() : popover.show())}
        className={cx("flex w-full min-w-0 items-center text-left text-body", mode === "cell" ? "h-full" : cx(FIELD, "min-h-8 py-1 touch:min-h-11"))}
      >
        {shown}
      </button>
      {popover.panel(children(popover.hide))}
    </div>
  );
}

function usePicked(value: Value, onChange: FieldProps["onChange"]) {
  const seen = useRef(value);
  const picked = useRef(listOf(value));
  const running = useRef(0);
  const [, redraw] = useState(0);
  if (seen.current !== value && !running.current) {
    seen.current = value;
    picked.current = listOf(value);
  }
  const pick = async (ids: string[], next: Value) => {
    picked.current = ids;
    running.current += 1;
    redraw((n) => n + 1);
    try {
      await onChange(next);
    } finally {
      running.current -= 1;
      redraw((n) => n + 1);
    }
  };
  return { picked, pick };
}

function ChoiceValue({ property, value, onChange, mode, onDone }: FieldProps) {
  const attempt = useAttempt();
  const many = property.kind === "multi_select" || mode === "filter";
  const { picked, pick } = usePicked(value, onChange);
  const chosen = picked.current;
  const set = (ids: string[]) => void pick(ids, many ? (ids.length ? ids : null) : (ids[ids.length - 1] ?? null));
  const create = async (name: string) => {
    const option = { id: crypto.randomUUID(), name, color: TONES[property.options.length % TONES.length].value };
    const saved = await attempt(() => api.saveProperty(null, { id: property.id, name: property.name, kind: property.kind, target: property.target, options: [...property.options, option] }));
    if (saved) set(many ? [...picked.current, option.id] : [option.id]);
  };
  return (
    <Picker label={property.name} mode={mode} onDone={onDone} shown={chosen.length ? <span className={cx("flex min-w-0 gap-1", mode === "cell" ? "overflow-hidden" : "flex-wrap")}>{chosen.map((id) => <ChoiceBadge key={id} property={property} id={id} />)}</span> : null}>
      {(hide) => (
        <PopList
          search
          items={property.options.map((option) => ({
            id: option.id,
            label: option.name,
            content: <ChoiceBadge property={property} id={option.id} />,
            checked: chosen.includes(option.id),
            run: () => {
              if (picked.current.includes(option.id)) set(picked.current.filter((id) => id !== option.id));
              else set(many ? [...picked.current, option.id] : [option.id]);
              if (!many) hide();
            },
          }))}
          create={
            mode === "filter"
              ? undefined
              : {
                  label: (name) => t('Create "{name}"', { name }),
                  run: (name) => {
                    void create(name);
                    if (!many) hide();
                  },
                }
          }
        />
      )}
    </Picker>
  );
}

function RelationValue({ property, value, onChange, self, mode, onDone }: FieldProps) {
  const { openPage, space } = useApp();
  const { pages } = usePages();
  const attempt = useAttempt();
  const { picked, pick } = usePicked(value, onChange);
  const chosen = picked.current;
  const byId = useMemo(() => new Map((pages ?? []).map((page) => [page.id, page])), [pages]);
  const set = (ids: string[]) => void pick(ids, ids.length ? ids : null);
  const toggle = (id: string) => set(picked.current.includes(id) ? picked.current.filter((other) => other !== id) : [...picked.current.filter((other) => other !== THIS), id]);
  const fits = (pages ?? []).filter((page) => chosen.includes(page.id) || (page.id !== self && page.title && !page.unlisted && (!property.target || page.type_id === property.target)));
  const items: PopItem[] = [
    ...(mode === "filter" ? [{ id: THIS, label: t("This page"), icon: <ArrowUpRight className="size-3.5" />, checked: chosen.includes(THIS), run: () => set(chosen.includes(THIS) ? [] : [THIS]) }] : []),
    ...[...fits.filter((page) => chosen.includes(page.id)), ...fits.filter((page) => !chosen.includes(page.id))].map((page) => ({
      id: page.id,
      label: titleOf(page),
      icon: <IconOf page={page} />,
      checked: chosen.includes(page.id),
      run: () => toggle(page.id),
    })),
  ];
  const create = async (title: string) => {
    const id = await attempt(() => api.createPage({ title, type_id: property.target, space_id: space.id }));
    if (id) set([...picked.current, id]);
  };
  const names = chosen.includes(THIS) ? t("This page") : <ValueText property={property} value={chosen.length ? chosen : null} pages={byId} />;
  return (
    <div className="flex min-w-0 items-center gap-1">
      <div className="min-w-0 flex-1">
        <Picker label={property.name} mode={mode} onDone={onDone} shown={names}>
          {() => <PopList search items={items} create={mode === "filter" ? undefined : { label: (title) => t('New page "{title}"', { title }), run: (title) => void create(title) }} />}
        </Picker>
      </div>
      {mode !== "cell" && mode !== "filter" && chosen.length === 1 && byId.has(chosen[0]) && (
        <IconButton label={t("Open")} onClick={() => openPage(chosen[0])}>
          <ArrowUpRight className="size-3.5" />
        </IconButton>
      )}
    </div>
  );
}

function FilesValue({ property, value, onChange, mode, onDone }: FieldProps) {
  const attempt = useAttempt();
  const input = useRef<HTMLInputElement>(null);
  const chosen = listOf(value);
  const latest = useRef(chosen);
  latest.current = chosen;
  const add = (files: File[]) =>
    attempt(async () => {
      const ids: string[] = [];
      for (const file of files) ids.push((await api.addFile(file)).id);
      if (ids.length) await onChange([...latest.current, ...ids]);
    });
  const list = (
    <ul className="flex flex-col">
      {chosen.map((id) => (
        <li key={id} className="flex items-center gap-1 text-body">
          <span className="flex min-w-0 flex-1">
            <FileName id={id} />
          </span>
          <IconButton label={t("Save file")} onClick={() => void attempt(() => api.downloadFile(id))}>
            <Download className="size-3.5" />
          </IconButton>
          <IconButton label={t("Remove")} onClick={() => onChange(chosen.length > 1 ? chosen.filter((other) => other !== id) : null)}>
            <X className="size-3.5" />
          </IconButton>
        </li>
      ))}
      <li>
        <button type="button" onClick={() => input.current?.click()} className="flex h-8 items-center gap-1.5 text-body text-muted hover:text-fg touch:h-11">
          <Plus className="size-3.5" />
          {t("Add file")}
        </button>
        <input
          ref={input}
          type="file"
          multiple
          className="hidden"
          aria-label={property.name}
          onChange={(e) => {
            void add(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </li>
    </ul>
  );
  if (mode !== "cell") return list;
  return (
    <Picker label={property.name} mode={mode} onDone={onDone} shown={<ValueText property={property} value={value} pages={new Map()} />}>
      {() => <div className="p-2 pl-3">{list}</div>}
    </Picker>
  );
}

function TextValue({ property, value, onChange, mode, onDone }: FieldProps) {
  const shown = typeof value === "number" ? editNumber(value) : String(value ?? "");
  const [draft, setDraft] = useState(shown);
  const dropped = useRef(false);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    if (draft === shown || dropped.current) return;
    if (property.kind !== "number") return onChange(draft.trim() || null);
    const number = parseNumber(draft);
    if (draft.trim() && number === null) return setDraft(shown);
    return onChange(number);
  };
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => void latest.current(), []);
  useBeforeLeave(commit);
  const cell = mode === "cell";
  const input = (
    <Input
      value={draft}
      autoFocus={cell}
      aria-label={property.name}
      inputMode={property.kind === "number" ? "decimal" : property.kind === "url" ? "url" : undefined}
      autoCapitalize={property.kind === "url" ? "none" : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        void commit();
        dropped.current = cell;
        onDone?.();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape" && cell) {
          e.stopPropagation();
          dropped.current = true;
          onDone?.();
        }
      }}
    />
  );
  if (property.kind !== "url" || cell || mode === "filter") return input;
  return (
    <div className="flex items-center gap-1">
      {input}
      {typeof value === "string" && value && (
        <IconButton label={t("Open")} onClick={() => void api.openLink(webAddress(value))}>
          <ExternalLink className="size-3.5" />
        </IconButton>
      )}
    </div>
  );
}

const RELATIVE = [
  { value: "today", label: t("Today") },
  { value: "today+7", label: t("In 7 days") },
  { value: "today+30", label: t("In 30 days") },
  { value: "today-7", label: t("7 days ago") },
  { value: "today-30", label: t("30 days ago") },
];

function DateFilter({ property, value, onChange }: FieldProps) {
  const relative = typeof value === "string" && value.startsWith("today");
  return (
    <div className="flex gap-2">
      <PickSelect className="min-w-0 flex-1" aria-label={property.name} value={relative ? String(value) : ""} options={[{ value: "", label: t("Fixed date") }, ...RELATIVE]} onChange={(next) => onChange(next || null)} />
      {!relative && <DateInput className="min-w-0 flex-1" aria-label={t("Date")} value={typeof value === "string" ? value.slice(0, 10) : ""} onChange={(date) => onChange(date || null)} />}
    </div>
  );
}

function DateValue({ property, value, onChange, mode, onDone }: FieldProps) {
  const root = useRef<HTMLDivElement>(null);
  const text = typeof value === "string" ? value : "";
  const time = text.slice(11, 16);
  const cell = mode === "cell";
  useEffect(() => {
    if (!cell) return;
    root.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    root.current?.querySelector("input")?.focus({ preventScroll: true });
  }, []);
  const leave = () => {
    root.current?.querySelector("input")?.blur();
    setTimeout(() => onDone?.());
  };
  const pick = (date: string) => {
    void onChange(date ? (time ? `${date}T${time}` : date) : null);
    if (cell) onDone?.();
  };
  return (
    <div ref={root} className="flex items-center gap-1.5" onKeyDown={cell ? (e) => e.key === "Tab" && leave() : undefined}>
      <DateInput onClose={cell ? leave : undefined} className="min-w-0 flex-1" aria-label={property.name} value={text.slice(0, 10)} onChange={pick} />
      {!cell && text && (
        <>
          <TimeInput className="w-24" aria-label={t("Time")} value={time} onChange={(next) => onChange(`${text.slice(0, 10)}T${next}`)} />
          {time && (
            <IconButton label={t("Remove time")} onClick={() => onChange(text.slice(0, 10))}>
              <X className="size-3.5" />
            </IconButton>
          )}
        </>
      )}
    </div>
  );
}

export function PropertyField(props: FieldProps) {
  const { property, value, onChange, mode } = props;
  switch (property.kind) {
    case "checkbox":
      return (
        <span className="flex h-8 items-center touch:h-11">
          <Checkbox label={property.name} checked={value === true} onChange={(on) => onChange(on || null)} />
        </span>
      );
    case "date":
      return mode === "filter" ? <DateFilter {...props} /> : <DateValue {...props} />;
    case "select":
    case "multi_select":
      return <ChoiceValue {...props} />;
    case "relation":
      return <RelationValue {...props} />;
    case "files":
      return <FilesValue {...props} />;
    default:
      return <TextValue {...props} />;
  }
}
