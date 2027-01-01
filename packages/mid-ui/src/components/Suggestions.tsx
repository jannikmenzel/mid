import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { t } from "../lib/i18n";
import { cx, FIELD, fieldWidth } from "./ui-base";
import { useFloatingPanel } from "./ui-fields";

const LIMIT = 50;

export interface Suggestion<T> {
  key: string;
  label: ReactNode;
  sub?: string;
  hint?: string;
  data: T;
}

const plain = (texts: string[]): Suggestion<string>[] => texts.slice(0, LIMIT).map((text) => ({ key: text, label: text, data: text }));

export function useSuggestions<T>(items: Suggestion<T>[], onPick: (item: T) => void, { first = -1, width = 200 }: { first?: number; width?: number } = {}) {
  const popover = useFloatingPanel(240, width);
  const id = useId();
  const [active, setActive] = useState(first);
  const open = popover.open && items.length > 0;
  const at = Math.min(active, items.length - 1);
  const show = () => {
    setActive(first);
    popover.show();
  };
  const pick = (item: Suggestion<T>) => {
    popover.hide();
    onPick(item.data);
  };
  useEffect(() => {
    if (popover.open && !items.length) popover.hide();
  }, [popover.open, items.length]);
  useEffect(() => {
    if (open && popover.compact) document.getElementById(id)?.scrollIntoView?.({ block: "nearest" });
  }, [open, popover.compact]);
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const next = Math.max(0, Math.min(items.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
      setActive(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView?.({ block: "nearest" });
    } else if (e.key === "Enter" && !e.shiftKey && items[at]) pick(items[at]);
    else return false;
    e.preventDefault();
    return true;
  };
  const list = (
    <ul id={id} role="listbox" aria-label={t("Suggestions")} onMouseDown={(e) => e.preventDefault()} className="max-h-60 min-h-0 flex-1 overflow-y-auto p-1">
      {items.map((item, index) => (
        <li
          key={item.key}
          id={`${id}-${index}`}
          role="option"
          aria-selected={index === at}
          onMouseEnter={() => setActive(index)}
          onClick={(e) => {
            e.preventDefault();
            pick(item);
          }}
          className={cx("flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-left text-body touch:min-h-12", index === at && "bg-subtle")}
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{item.label}</span>
            {item.sub && <span className="truncate text-xs text-muted">{item.sub}</span>}
          </span>
          {item.hint && <span className="shrink-0 text-xs text-muted">{item.hint}</span>}
        </li>
      ))}
    </ul>
  );
  return {
    open,
    show,
    hide: popover.hide,
    anchor: popover.anchor,
    onKeyDown,
    current: items[at],
    pick,
    list: open && (popover.compact ? list : popover.panel(list)),
    field: {
      role: "combobox",
      autoComplete: "off",
      "aria-autocomplete": "list" as const,
      "aria-expanded": open,
      "aria-controls": open ? id : undefined,
      "aria-activedescendant": open && at >= 0 ? `${id}-${at}` : undefined,
    },
  };
}

export function AutocompleteInput<T>({
  value,
  onChange,
  suggest,
  onPick,
  className,
  inputClassName,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (text: string) => void;
  suggest: (query: string) => Promise<Suggestion<T>[]>;
  onPick: (item: T) => void;
  className?: string;
  inputClassName?: string;
  "aria-label"?: string;
}) {
  const [items, setItems] = useState<Suggestion<T>[]>([]);
  const [typed, setTyped] = useState(false);
  const run = useRef(0);
  const list = useSuggestions(
    items,
    (item) => {
      onPick(item);
      setTyped(false);
    },
    { first: 0, width: 300 },
  );

  useEffect(() => {
    if (!typed) return;
    const id = ++run.current;
    const timer = setTimeout(() => {
      suggest(value)
        .then((found) => {
          if (id !== run.current) return;
          setItems(found);
          if (found.length) list.show();
          else list.hide();
        })
        .catch(() => list.hide());
    }, 120);
    return () => clearTimeout(timer);
  }, [value, typed]);

  return (
    <div ref={list.anchor} className={cx("relative", fieldWidth(className), className)}>
      <input
        {...list.field}
        className={cx(FIELD, "h-8 w-full touch:h-11", inputClassName)}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => {
          setTyped(true);
          onChange(e.target.value);
        }}
        onBlur={list.hide}
        onKeyDown={list.onKeyDown}
      />
      {list.list}
    </div>
  );
}

export function SuggestInput({ value, onChange, options, "aria-label": ariaLabel }: { value: string; onChange: (text: string) => void; options: string[]; "aria-label"?: string }) {
  const [typed, setTyped] = useState(false);
  const words = typed ? value.trim().toLowerCase() : "";
  const list = useSuggestions(plain(options.filter((option) => option !== value && option.toLowerCase().includes(words))), onChange);
  return (
    <div ref={list.anchor}>
      <input
        {...list.field}
        className={cx(FIELD, "h-8 w-full touch:h-11")}
        value={value}
        aria-label={ariaLabel}
        onClick={() => {
          setTyped(false);
          list.show();
        }}
        onChange={(e) => {
          setTyped(true);
          onChange(e.target.value);
          list.show();
        }}
        onBlur={list.hide}
        onKeyDown={(e) => {
          if (!list.onKeyDown(e) && !list.open && e.key === "ArrowDown") {
            e.preventDefault();
            list.show();
          }
        }}
      />
      {list.list}
    </div>
  );
}

export function TagInput({ value, onChange, suggestions = [], placeholder = t("Add tag…") }: { value: string[]; onChange: (v: string[]) => void; suggestions?: string[]; placeholder?: string }) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const tag = raw.trim().replace(/,$/, "");
    if (tag && !value.some((v) => v.toLowerCase() === tag.toLowerCase())) onChange([...value, tag]);
    setDraft("");
  };
  const words = draft.trim().replace(/^#/, "").toLowerCase();
  const list = useSuggestions(plain(suggestions.filter((tag) => tag.toLowerCase().includes(words) && !value.some((own) => own.toLowerCase() === tag.toLowerCase()))), add);
  return (
    <div>
      <div ref={list.anchor} className="field flex min-h-8 flex-wrap items-center gap-1 rounded-md border border-line px-1.5 py-1">
        {value.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded bg-subtle px-1.5 py-0.5 text-xs">
            {tag}
            <button type="button" aria-label={t("Remove {tag}", { tag })} onClick={() => onChange(value.filter((v) => v !== tag))} className="text-muted hover:text-fg">
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          {...list.field}
          aria-label={placeholder}
          value={draft}
          placeholder={value.length ? "" : placeholder}
          onClick={list.show}
          onChange={(e) => {
            if (e.target.value.endsWith(",")) return add(e.target.value);
            setDraft(e.target.value);
            list.show();
          }}
          onKeyDown={(e) => {
            if (list.onKeyDown(e) || e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "Enter") {
              e.preventDefault();
              if (e.key === "ArrowDown") return list.show();
              add(draft);
              list.hide();
            } else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => {
            if (draft) add(draft);
            list.hide();
          }}
          className="min-w-[90px] flex-1 bg-transparent px-1 text-body outline-none placeholder:text-muted"
        />
      </div>
      {list.list}
    </div>
  );
}
