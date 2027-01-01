import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Plus } from "lucide-react";
import { t } from "../lib/i18n";
import { isTouch } from "../lib/platform";
import { cx, Input } from "./ui-base";

export interface PopItem {
  id: string;
  label: string;
  icon?: ReactNode;
  group?: string;
  hint?: string;
  checked?: boolean;
  danger?: boolean;
  content?: ReactNode;
  run: () => void;
}

const LIMIT = 60;

export function PopList({ items, search = items.length > 8, create }: { items: PopItem[]; search?: boolean; create?: { label: (query: string) => string; run: (query: string) => void } }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const [opener] = useState(() => document.activeElement);
  const typed = search || Boolean(create);
  useEffect(() => {
    if (!typed && !isTouch()) (list.current?.closest(".floating") ?? list.current)?.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  const walk = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons = [...(list.current?.querySelectorAll("button") ?? [])];
    const next = buttons.indexOf(e.target as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
    buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
  };
  const words = query.trim().toLowerCase();
  const found = (words ? items.filter((item) => item.label.toLowerCase().includes(words)) : items).slice(0, LIMIT);
  const fresh = create && words && !items.some((item) => item.label.toLowerCase() === words) ? query.trim() : null;
  const shown: PopItem[] = fresh && create ? [...found, { id: "create", label: create.label(fresh), icon: <Plus className="size-4 text-muted" />, run: () => (setQuery(""), create.run(fresh)) }] : found;
  const at = Math.min(active, shown.length - 1);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive(Math.max(0, Math.min(shown.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter" && shown[at]) {
      e.preventDefault();
      shown[at].run();
    }
  };
  return (
    <>
      {typed && (
        <div className="border-b border-line p-2">
          <Input
            autoFocus
            value={query}
            placeholder={t("Search…")}
            aria-label={t("Search…")}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
        </div>
      )}
      <ul ref={list} onKeyDown={walk} className="min-h-0 flex-1 overflow-y-auto p-1 md:max-h-80">
        {!shown.length && <li className="px-2.5 py-2 text-body text-muted">{t("No results")}</li>}
        {shown.map((item, index) => (
          <li key={item.id}>
            {item.group && item.group !== shown[index - 1]?.group && <div className="px-2.5 pt-2 pb-1 text-2xs font-medium text-muted">{item.group}</div>}
            <button
              type="button"
              role={item.checked === undefined ? undefined : "option"}
              aria-selected={item.checked}
              onMouseEnter={() => setActive(index)}
              onClick={item.run}
              className={cx("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-body touch:min-h-12", typed && index === at ? "bg-subtle" : "hover:bg-subtle", item.danger && "text-neg")}
            >
              {item.icon && <span className={cx("inline-flex size-4 shrink-0 items-center justify-center", !item.danger && "text-muted")}>{item.icon}</span>}
              <span className="min-w-0 flex-1 truncate">{item.content ?? item.label}</span>
              {item.hint && <span className="shrink-0 truncate text-xs text-muted">{item.hint}</span>}
              {item.checked && <Check className="size-3.5 shrink-0" />}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
