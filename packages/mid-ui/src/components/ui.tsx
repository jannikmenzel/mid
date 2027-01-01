import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  useMemo,
} from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Check, CheckCircle2, ChevronLeft, ChevronRight, Eye, EyeOff, Info, MoreHorizontal, X } from "lucide-react";
import { errorMessage } from "../lib/api";
import { money } from "../lib/format";
import { t } from "../lib/i18n";
import { isRevealed, whenRevealed } from "../lib/splash";
import { COMPACT_QUERY, IS_MAC, isTouch, keys, useCompact } from "../lib/platform";
import { usePrivacy } from "../lib/privacy";

import { BottomSheet, useBackClose, useEscape, useFocusTrap, useFrozen, usePresence } from "./overlay";
import { Button, cx, FIGURE, IconButton, Input, PAGE_TITLE, ToolButton } from "./ui-base";
import { useFloatingPanel } from "./ui-fields";

export { Button, CategoryDot, cx, IconButton, Input, ToolButton } from "./ui-base";
export { AutocompleteInput, SuggestInput, TagInput, useSuggestions, type Suggestion } from "./Suggestions";
export { CardSearch, CurrencySelect, DateInput, DateTimeInput, PickSelect, Select, Textarea, TimeInput, useFloatingPanel, type PickOption } from "./ui-fields";
export { usePresence, type PresenceState } from "./overlay";

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx("flex flex-col gap-1", className)}>
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function PercentInput({ value, onChange }: { value: string | number; onChange: (value: string) => void }) {
  return (
    <div className="relative">
      <Input type="number" min={0} max={100} value={value} className="w-full pr-7 tabular-nums text-right" onChange={(e) => onChange(e.target.value)} />
      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted">%</span>
    </div>
  );
}

export function Section({ title, children, framed }: { title: string; children: ReactNode; framed?: boolean }) {
  return (
    <section className={cx("flex flex-col gap-3", framed && "rounded-lg border border-line p-3")}>
      <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cx("flex items-start justify-between gap-4", disabled ? "cursor-default" : "cursor-pointer")}>
      <span className="flex flex-col">
        <span className="text-body">{label}</span>
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full shadow-[inset_0_1px_2px_rgb(0_0_0/0.18)] transition-colors touch:h-7 touch:w-12 disabled:opacity-50", checked ? "bg-accent" : "bg-line")}
      >
        <span
          className={cx(
            "absolute top-0.5 size-4 rounded-full shadow-[var(--raised-shadow)] transition-all touch:size-6",
            checked ? "raised left-[18px] bg-panel touch:left-[22px]" : "left-0.5 bg-thumb-off",
          )}
        />
      </button>
    </label>
  );
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <span className="relative inline-flex size-3.5 shrink-0 touch:size-5">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        onClick={(e) => e.stopPropagation()}
        className="peer size-full cursor-pointer appearance-none rounded-[4px] border border-fg/30 bg-panel transition-colors checked:border-accent checked:bg-accent focus-visible:ring-3 focus-visible:ring-fg/10 touch:rounded-md"
      />
      <Check aria-hidden strokeWidth={3} className="pointer-events-none absolute inset-0 m-auto size-2.5 text-accent-fg opacity-0 transition-opacity peer-checked:opacity-100 touch:size-3.5" />
    </span>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

type MenuItem = { label: string; icon?: ReactNode; onClick: () => void; danger?: boolean };

export function ActionMenu({
  items,
  label = t("More"),
  size = "sm",
}: {
  items: (MenuItem | false | null | undefined)[];
  label?: string;
  size?: "sm" | "md";
}) {
  const { open, setOpen, ref } = usePopover();
  const visible = items.filter((i): i is MenuItem => Boolean(i));
  if (!visible.length) return null;
  return (
    <div ref={ref} className="relative flex">
      <Button size={size} icon={<MoreHorizontal className="size-3.5" />} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </Button>
      {open && (
        <div role="menu" className="floating anim-pop absolute top-full right-0 z-30 mt-1 min-w-52 overflow-hidden rounded-lg border border-line bg-panel py-1">
          {visible.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              className={cx("flex w-full items-center gap-2 px-3 py-1.5 text-left text-body hover:bg-subtle", item.danger ? "text-neg" : "text-fg")}
            >
              <span className={cx("inline-flex size-3.5 shrink-0 items-center justify-center", !item.danger && "text-muted")}>{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function InfoDialog({ title, children, label = t("Info") }: { title: string; children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton label={label} onClick={() => setOpen(true)}>
        <Info className="size-3.5" />
      </IconButton>
      <Dialog open={open} onClose={() => setOpen(false)} title={title} wide>
        <div className="flex flex-col gap-3 text-body leading-relaxed text-muted">{children}</div>
      </Dialog>
    </>
  );
}

export function MultiSelect({
  options,
  value,
  onChange,
  label,
  icon,
}: {
  options: { value: string; label: string; count?: number }[];
  value: string[];
  onChange: (v: string[]) => void;
  label: string;
  icon: ReactNode;
}) {
  const popover = useFloatingPanel(Math.min(360, options.length * 36 + 80), 288, label);
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);

  return (
    <div ref={popover.anchor} className="relative">
      <IconButton
        size="lg"
        active={value.length > 0 || popover.open}
        aria-haspopup="listbox"
        aria-expanded={popover.open}
        label={label}
        title={value.length ? `${label} (${value.length})` : label}
        onClick={() => (popover.open ? popover.hide() : popover.show())}
        className="relative"
      >
        {icon}
        {value.length > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-fg touch:top-2 touch:right-2" />}
      </IconButton>
      {popover.panel(
        <>
          {!popover.compact && <div className="px-3 pt-2 pb-1 text-2xs font-medium tracking-wide text-muted uppercase">{label}</div>}
          <ul role="listbox" aria-label={label} aria-multiselectable className="min-h-0 flex-1 overflow-y-auto py-1 md:max-h-72">
            {options.length === 0 && <li className="px-3 py-2 text-body text-muted">{t("No results")}</li>}
            {options.map((o) => (
              <li key={o.value}>
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-body hover:bg-subtle touch:gap-3.5 touch:px-4 touch:py-3">
                  <Checkbox checked={value.includes(o.value)} onChange={() => toggle(o.value)} />
                  <span className="min-w-0 flex-1 truncate" title={o.label}>
                    {o.label}
                  </span>
                  {o.count !== undefined && <span className="tabular text-2xs text-muted">{o.count}</span>}
                </label>
              </li>
            ))}
          </ul>
          {value.length > 0 && (
            <div className="border-t border-line px-3 py-1.5 touch:px-4 touch:py-2">
              <button type="button" onClick={() => onChange([])} className="text-xs text-muted hover:text-fg touch:py-2">
                {t("Clear selection")}
              </button>
            </div>
          )}
        </>,
      )}
    </div>
  );
}

type Tone = "neutral" | "pos" | "neg" | "warn" | "info";

const TONES: Record<Tone, string> = {
  neutral: "bg-subtle text-muted",
  pos: "bg-pos/12 text-pos",
  neg: "bg-neg/12 text-neg",
  warn: "bg-warn/14 text-warn",
  info: "bg-info/12 text-info",
};

export function Badge({ tone = "neutral", children, className, style }: { tone?: Tone; children: ReactNode; className?: string; style?: CSSProperties }) {
  return <span className={cx("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium whitespace-nowrap", TONES[tone], className)} style={style}>{children}</span>;
}

export function CategoryBadge({ color, children, className }: { color: string | null | undefined; children: ReactNode; className?: string }) {
  return (
    <Badge className={cx("max-w-full", className)} style={color ? { background: `color-mix(in srgb, ${color} 12%, transparent)`, color: `color-mix(in srgb, ${color} 55%, var(--fg))` } : undefined}>
      <span className="truncate">{children}</span>
    </Badge>
  );
}

export function Amount({ cents, currency = "EUR", className, signed = true }: { cents: number; currency?: string; className?: string; signed?: boolean }) {
  return (
    <span className={cx("tabular whitespace-nowrap", signed && cents > 0 && "text-pos", className)}>{money(cents, currency, { sign: signed })}</span>
  );
}

export const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function AnimatedMoney({ cents, currency = "EUR", duration = 600, className }: { cents: number; currency?: string; duration?: number; className?: string }) {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? cents : 0));
  const current = useRef(value);
  useEffect(() => {
    if (prefersReducedMotion()) {
      current.current = cents;
      setValue(cents);
      return;
    }
    const from = current.current;
    if (from === cents) return;
    let frame = 0;
    let live = true;
    const run = () => {
      const start = performance.now();
      frame = requestAnimationFrame(function tick(now) {
        const progress = Math.min(1, Math.max(0, (now - start) / duration));
        current.current = progress === 1 ? cents : from + (cents - from) * (1 - Math.pow(1 - progress, 4));
        setValue(current.current);
        if (progress < 1) frame = requestAnimationFrame(tick);
      });
    };
    if (isRevealed()) run();
    else whenRevealed().then(() => live && run());
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
  }, [cents, duration]);
  return (
    <span className={cx("inline-grid justify-items-end", className)}>
      <span data-final aria-hidden="true" className="invisible col-start-1 row-start-1">{money(cents, currency)}</span>
      <span data-count aria-hidden="true" className="col-start-1 row-start-1">{money(Math.round(value), currency)}</span>
      <span className="sr-only">{money(cents, currency)}</span>
    </span>
  );
}

export function Card({ children, className, title, meta, actions, glass = false }: { children: ReactNode; className?: string; title?: string; meta?: ReactNode; actions?: ReactNode; glass?: boolean }) {
  return (
    <section className={cx("rounded-[10px] border", glass ? "glass" : "surface border-line bg-panel", className)}>
      {(title || actions) && (
        <header className={cx("flex h-11 items-center justify-between gap-2 border-b px-4", glass ? "border-(--glass-line)" : "border-line")}>
          {title && (
            <div className="flex min-w-0 items-baseline gap-2">
              <h2 className="text-body font-medium">{title}</h2>
              {meta}
            </div>
          )}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function CardBody({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("flex flex-col gap-4 p-4", className)}>
      {title && <h3 className="text-body font-medium">{title}</h3>}
      {children}
    </div>
  );
}

export function Kpi({
  label,
  value,
  sub,
  tone,
  onClick,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "pos" | "neg" | "warn";
  onClick?: () => void;
  className?: string;
}) {
  const body = (
    <>
      <span className="text-xs text-muted">{label}</span>
      <span className="mt-auto flex flex-col gap-1">
        <span className={cx(FIGURE, "whitespace-nowrap max-md:text-lg", tone === "pos" && "text-pos", tone === "neg" && "text-neg", tone === "warn" && "text-warn")}>
          {value}
        </span>
        {sub && <span className="text-xs text-muted">{sub}</span>}
      </span>
    </>
  );
  const classes = cx(
    "surface flex min-w-0 flex-col gap-1 rounded-[10px] border border-line bg-panel p-4 text-left touch:rounded-xl",
    onClick && "hover:bg-subtle hover:bg-none touch:active:bg-subtle touch:active:bg-none",
    className,
  );
  return onClick ? (
    <button type="button" onClick={onClick} className={classes}>
      {body}
    </button>
  ) : (
    <div className={classes}>{body}</div>
  );
}

export function PrivacyToggle({ className }: { className?: string }) {
  const [masked, setMasked] = usePrivacy();
  const label = masked ? t("Show amounts") : t("Hide amounts");
  return (
    <ToolButton
      onClick={() => setMasked(!masked)}
      aria-label={label}
      title={isTouch() ? label : `${label} (${keys("⇧⌘H", "Ctrl+Shift+H")})`}
      aria-pressed={masked}
      className={className}
    >
      {masked ? <EyeOff className="size-4 touch:size-5" /> : <Eye className="size-4 touch:size-5" />}
    </ToolButton>
  );
}

export interface PrimaryAction {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

export function PageHeader({ title, subtitle, actions, primary }: { title: string; subtitle: ReactNode; actions?: ReactNode; primary?: PrimaryAction }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 pb-4 md:flex md:flex-wrap md:items-end md:justify-between md:gap-3">
      <div className="contents md:block">
        <h1 className={PAGE_TITLE}>{title}</h1>
        <p className="col-span-2 row-start-2 mt-0.5 text-body text-fg/70">{subtitle}</p>
      </div>
      {(actions || primary) && (
        <div className="flex items-center gap-2 md:flex-wrap">
          {actions}
          {primary && (
            <Button variant="primary" icon={primary.icon} onClick={primary.onClick} disabled={primary.disabled} className="max-md:hidden">
              {primary.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      {icon && <div className="mb-1 text-muted">{icon}</div>}
      <p className="text-body font-medium">{title}</p>
      {text && <p className="max-w-sm text-body text-muted">{text}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-neg/30 bg-neg/8 px-3 py-2 text-body text-neg">
      <AlertCircle className="size-4 shrink-0" />
      <span data-selectable className="min-w-0 wrap-anywhere">{message}</span>
    </div>
  );
}

export function WarnNote({ message, children, className }: { message: string; children?: ReactNode; className?: string }) {
  return (
    <div role="alert" className={cx("flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/8 px-3 py-2 text-body", className)}>
      <span className="min-w-0 flex-1">{message}</span>
      {children}
    </div>
  );
}

export function ColorPicker({ colors, value, onChange }: { colors: readonly string[]; value: string | null; onChange: (color: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5 touch:gap-2.5">
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          aria-label={t("Colour {color}", { color })}
          aria-pressed={value === color}
          onClick={() => onChange(color)}
          className={cx("size-6 rounded-full border-2 touch:size-9", value === color ? "border-fg" : "border-transparent")}
          style={{ background: color }}
        />
      ))}
    </div>
  );
}

export function MonthSteps({ onStep, onToday }: { onStep: (by: number) => void; onToday: () => void }) {
  return (
    <>
      <IconButton label={t("Previous month")} onClick={() => onStep(-1)}>
        <ChevronLeft className="size-3.5" />
      </IconButton>
      <Button size="sm" variant="ghost" onClick={onToday}>
        {t("Today")}
      </Button>
      <IconButton label={t("Next month")} onClick={() => onStep(1)}>
        <ChevronRight className="size-3.5" />
      </IconButton>
    </>
  );
}

export function Placeholder({ className }: { className?: string }) {
  return <span aria-hidden className={cx("inline-block h-[0.8em] animate-pulse rounded bg-subtle align-middle", className)} />;
}

const WIDTHS = [52, 38, 64, 45, 58, 34, 49];

export function Skeleton({ rows = 5, height }: { rows?: number; height?: number }) {
  if (height) return <div aria-hidden className="skeleton-in animate-pulse rounded-md bg-subtle" style={{ height }} />;
  return (
    <div aria-hidden className="skeleton-in">
      <div className="animate-pulse">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-0 touch:py-3.5">
            <span className="size-2 shrink-0 rounded-full bg-subtle" />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="h-3.5 rounded bg-subtle" style={{ width: `${WIDTHS[i % WIDTHS.length]}%` }} />
              <span className="h-3 w-20 rounded bg-subtle" />
            </span>
            <span className="h-3.5 w-16 shrink-0 rounded bg-subtle" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  onClose,
  lead,
  actions,
}: {
  items: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  onClose?: (v: T) => void;
  lead?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="no-scrollbar overflow-x-auto">
    <div className="flex min-h-9 w-max min-w-full items-end gap-1 border-b border-line">
      {lead && <div className="flex shrink-0 items-center pr-1 pb-1">{lead}</div>}
      {items.map((it) => (
        <div key={it.value} className={cx("-mb-px flex shrink-0 items-center border-b-2", value === it.value ? "border-fg font-medium text-fg" : "border-transparent text-fg/70 hover:text-fg")}>
          <button type="button" onClick={() => onChange(it.value)} className={cx("flex items-center gap-1.5 py-2 pl-2.5 text-body touch:py-3 touch:pl-3.5", onClose ? "pr-1" : "pr-2.5 touch:pr-3.5")}>
            {it.label}
            {it.count !== undefined && it.count > 0 && <span className="rounded bg-subtle px-1 text-2xs text-muted">{it.count}</span>}
          </button>
          {onClose && (
            <IconButton size="sm" label={t("Close {name}", { name: it.label })} className="mr-1" onClick={() => onClose(it.value)}>
              <X className="size-3.5" />
            </IconButton>
          )}
        </div>
      ))}
      {actions && <div className="ml-auto flex items-center gap-2 pb-1">{actions}</div>}
    </div>
    </div>
  );
}

export function Segmented<T extends string>({ items, value, onChange }: { items: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex rounded-md border border-line bg-subtle p-0.5 text-xs shadow-[var(--field-shadow)]">
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          onClick={() => onChange(it.value)}
          className={cx("grow rounded px-2 py-0.5 touch:px-3 touch:py-1.5", value === it.value ? "raised bg-panel font-medium text-fg" : "text-muted hover:text-fg")}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  pinned,
  footer,
  wide,
  extraWide,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  pinned?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  extraWide?: boolean;
}) {
  const compact = useCompact();
  const panel = useRef<HTMLElement>(null);
  useEscape(open && !compact, onClose);
  useBackClose(open && !compact, onClose);
  useFocusTrap(open && !compact, panel);
  const { visible, state } = usePresence(open);
  const content = useFrozen({ title, children, pinned, footer }, open);
  if (compact)
    return (
      <BottomSheet open={open} onClose={onClose} title={title} footer={footer}>
        {children}
        {pinned}
      </BottomSheet>
    );
  if (!visible) return null;
  return createPortal(
    <div className="fixed inset-0 z-40 flex justify-end" data-state={state}>
      <div className="anim-overlay absolute inset-0 bg-overlay" onClick={onClose} />
      <aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={typeof content.title === "string" ? content.title : undefined}
        className={cx("floating anim-sheet relative flex h-full w-full flex-col border-l border-line bg-panel", extraWide ? "max-w-[980px]" : wide ? "max-w-[820px]" : "max-w-[528px]")}
      >
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="truncate text-title font-semibold">{content.title}</h2>
          <IconButton label={t("Close")} onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </header>
        <div className="flex-1 overflow-y-scroll p-4 pr-1.5 touch:pr-4">{content.children}</div>
        {content.pinned && <div className="px-4 pb-3">{content.pinned}</div>}
        {content.footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3">{content.footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const compact = useCompact();
  const panel = useRef<HTMLDivElement>(null);
  useEscape(open && !compact, onClose);
  useBackClose(open && !compact, onClose);
  useFocusTrap(open && !compact, panel);
  const { visible, state } = usePresence(open);
  const content = useFrozen({ title, children, footer }, open);
  if (compact)
    return (
      <BottomSheet open={open} onClose={onClose} title={title} footer={footer} layer="z-50">
        <div className="flex flex-col gap-4">{children}</div>
      </BottomSheet>
    );
  if (!visible) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" data-state={state}>
      <div className="anim-overlay absolute inset-0 bg-overlay backdrop-blur-sm" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={typeof content.title === "string" ? content.title : undefined}
        className={cx("floating anim-dialog relative w-full rounded-xl border border-line bg-panel", wide ? "max-w-2xl" : "max-w-md")}>
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-title font-semibold">{content.title}</h2>
          <IconButton label={t("Close")} onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </header>
        <div className="flex flex-col gap-4 p-4">{content.children}</div>
        {content.footer && <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">{content.footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

interface ToastItem {
  id: number;
  kind: "success" | "warn" | "error";
  text: string;
}

const ToastContext = createContext<{ success: (t: string) => void; warn: (t: string) => void; error: (t: string) => void }>({
  success: () => {},
  warn: () => {},
  error: () => {},
});

export const NOTICE = "notice floating anim-toast flex items-center gap-2 rounded-lg border border-line bg-panel px-4 py-3 text-body touch:gap-3 touch:rounded-xl";

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((kind: ToastItem["kind"], text: string) => {
    const id = Date.now() + Math.random();
    const single = Boolean(window.matchMedia?.(COMPACT_QUERY)?.matches);
    setItems((xs) => (single ? [{ id, kind, text }] : [...xs, { id, kind, text }]));
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === "success" ? 3500 : 7000);
  }, []);
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => push("error", errorMessage(e.reason));
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, [push]);
  const value = useMemo(() => ({ success: (t: string) => push("success", t), warn: (t: string) => push("warn", t), error: (t: string) => push("error", t) }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className={cx(
          "pointer-events-none fixed inset-x-3 top-[calc(var(--safe-top)+0.5rem)] z-[60] flex flex-col gap-2 md:inset-x-auto md:top-auto md:right-4 md:bottom-4 md:w-[340px]",
          IS_MAC && "max-md:left-24",
        )}
        aria-live="polite"
      >
        {items.map((t) => (
          <div key={t.id} onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))} className={cx(NOTICE, "pointer-events-auto")}>
            {t.kind === "success" ? <CheckCircle2 className="size-4 shrink-0 text-pos" /> : <AlertCircle className={cx("size-4 shrink-0", t.kind === "warn" ? "text-warn" : "text-neg")} />}
            <span data-selectable className="min-w-0 wrap-anywhere">{t.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
