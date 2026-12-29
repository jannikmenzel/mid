import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Eye, EyeOff, Search } from "lucide-react";
import { useDebounced } from "../lib/hooks";
import { t } from "../lib/i18n";
import { IS_MAC, isTouch, keys } from "../lib/platform";
import { usePrivacy } from "../lib/privacy";
import { useBackClose, useEscape, useFocusTrap } from "./overlay";
import { cx, usePresence } from "./ui";

export interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string | null;
  meta?: string;
  note?: string;
  icon: ReactNode;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  items: fixed,
  search,
  onSubmit,
  placeholder = t("Search or run an action…"),
  mask: maskOption = {},
}: {
  open: boolean;
  onClose: () => void;
  items: PaletteItem[];
  search?: (query: string) => Promise<PaletteItem[]>;
  onSubmit?: (query: string) => void;
  placeholder?: string;
  mask?: { hide?: string; show?: string; before?: string } | false;
}) {
  const maskable = maskOption !== false;
  const maskLabels = maskOption || {};
  const [masked, setMasked] = usePrivacy();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<PaletteItem[]>([]);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState(false);
  const debounced = useDebounced(query, 180);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setFound([]);
    setActive(0);
    setPicked(false);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  useEffect(() => {
    if (!open || !search || debounced.trim().length < 2) {
      setFound([]);
      return;
    }
    let live = true;
    search(debounced.trim())
      .then((hits) => live && setFound(hits))
      .catch(() => live && setFound([]));
    return () => {
      live = false;
    };
  }, [debounced, open, search]);

  const items: PaletteItem[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const mask: PaletteItem = {
      id: "a-mask",
      group: t("Actions"),
      title: masked ? (maskLabels.show ?? t("Show amounts")) : (maskLabels.hide ?? t("Hide amounts")),
      meta: isTouch() ? undefined : keys("⇧⌘H", "Ctrl+Shift+H"),
      icon: masked ? <Eye className="size-4" /> : <EyeOff className="size-4" />,
      run: () => {
        setMasked(!masked);
        onClose();
      },
    };
    const before = fixed.findIndex((it) => it.id === maskLabels.before);
    const cut = before >= 0 ? before : fixed.reduce((at, it, i) => (it.group === mask.group ? i + 1 : at), 0);
    const own = [...fixed.slice(0, cut), ...(maskable ? [mask] : []), ...fixed.slice(cut)].map((it) => ({
      ...it,
      run: () => {
        it.run();
        if (it.id !== "a-mask") onClose();
      },
    }));
    const keep = (list: PaletteItem[]) => (q ? list.filter((i) => i.title.toLowerCase().includes(q)) : list);
    const hits = q.length < 2 ? [] : found.map((it) => ({ ...it, run: () => (it.run(), onClose()) }));
    return [...hits, ...keep(own)];
  }, [fixed, found, query, masked, onClose, setMasked, maskable, maskLabels.hide, maskLabels.show, maskLabels.before]);

  useEffect(() => setActive(0), [items.length]);

  const { visible, state } = usePresence(open);
  const panel = useRef<HTMLDivElement>(null);
  useEscape(open, onClose);
  useBackClose(open, onClose);
  useFocusTrap(open, panel);
  if (!visible) return null;

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, items.length - 1));
      setPicked(true);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
      setPicked(true);
    } else if (e.key === "Enter") {
      if (e.nativeEvent.isComposing) return;
      const q = query.trim();
      if (onSubmit && q && !picked) {
        e.preventDefault();
        onSubmit(q);
        onClose();
      } else items[active]?.run();
    }
  };

  const highlight = picked || !onSubmit;
  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh] max-md:p-0" data-state={state}>
      <div className="anim-overlay absolute inset-0 bg-overlay" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={t("Search")}
        className="floating anim-dialog relative w-full max-w-xl overflow-hidden rounded-xl border border-line bg-panel max-md:flex max-md:h-full max-md:max-w-none max-md:flex-col max-md:rounded-none max-md:border-0 max-md:pt-[var(--safe-top)] max-md:pb-[var(--kb,0px)]"
      >
        <div className={cx("flex items-center gap-2 border-b border-line px-4 max-md:gap-3 max-md:pr-2", IS_MAC && "max-md:pl-24")}>
          <Search className="size-4 shrink-0 text-muted" />
          <input
            ref={inputRef}
            enterKeyHint={onSubmit ? "search" : "go"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(false);
            }}
            onKeyDown={onKey}
            placeholder={placeholder}
            className="h-12 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted max-md:h-14 touch:text-base [&::-webkit-search-cancel-button]:hidden"
          />
          <button type="button" onClick={onClose} className="shrink-0 rounded-md px-2 py-2 text-body font-medium text-fg/70 active:bg-hover md:hidden">
            {t("Cancel")}
          </button>
        </div>
        <ul className="max-h-[52vh] overflow-y-auto overscroll-contain py-1 max-md:max-h-none max-md:flex-1 max-md:pb-[var(--safe-bottom)]" role="listbox">
          {items.length === 0 && <li className="px-4 py-6 text-center text-body text-muted">{t("No results")}</li>}
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <li key={it.id}>
                {header && <div className="px-4 pt-2 pb-1 text-2xs font-medium tracking-wide text-muted uppercase touch:pt-4">{header}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={highlight && i === active}
                  onMouseEnter={() => {
                    setActive(i);
                    setPicked(true);
                  }}
                  onClick={it.run}
                  className={cx("flex w-full items-center gap-3 px-4 py-2.5 text-left touch:min-h-14 touch:gap-4 touch:active:bg-subtle", highlight && i === active && "bg-subtle touch:bg-transparent")}
                >
                  <span className="text-muted">{it.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body">{it.title}</span>
                    {it.subtitle && <span className="block truncate text-xs text-muted">{it.subtitle}</span>}
                  </span>
                  {it.meta && (
                    <span className="flex shrink-0 flex-col items-end text-xs text-muted tabular-nums">
                      <span>{it.meta}</span>
                      {it.note && <span>{it.note}</span>}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
