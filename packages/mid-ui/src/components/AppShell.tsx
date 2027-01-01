import { useEffect, useRef, type ReactNode } from "react";
import { Search, type LucideIcon } from "lucide-react";
import { t } from "../lib/i18n";
import { IS_MAC, keys } from "../lib/platform";
import { useRubberBand } from "../lib/rubberBand";
import { ResizeHandle, useSideWidth } from "./ResizeHandle";
import { cx } from "./ui-base";

export interface NavItem {
  route: string;
  label: string;
  icon: LucideIcon;
}

function NavButton({ active, onClick, icon, label, tour }: { active: boolean; onClick: () => void; icon: ReactNode; label: string; tour: string }) {
  return (
    <button
      type="button"
      data-tour={tour}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex h-8 w-full items-center gap-2.5 rounded-md border px-2.5 text-body whitespace-nowrap transition-colors duration-150 touch:h-11",
        active ? "nav-active font-medium text-fg" : "border-transparent text-fg/70 hover:bg-hover hover:text-fg",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

const RAIL = 224;
const SIDE = 264;

export function AppShell({
  route,
  onNavigate,
  nav,
  rail,
  tabs = [],
  settings,
  tabFor = (r) => r,
  onSearch,
  searchLabel = t("Search or run an action…"),
  searchQuery,
  lead,
  trail,
  actions,
  railFooter,
  side,
  resizable = false,
  dot,
  pageKey,
  inert = false,
  children,
}: {
  route: string;
  onNavigate: (route: string) => void;
  nav?: ReactNode;
  rail: NavItem[];
  tabs?: NavItem[];
  settings?: NavItem;
  tabFor?: (route: string) => string;
  onSearch: () => void;
  searchLabel?: string;
  searchQuery?: string;
  lead?: ReactNode;
  trail?: ReactNode;
  actions?: ReactNode;
  railFooter?: ReactNode;
  side?: { label: string; content: ReactNode } | null;
  resizable?: boolean;
  dot?: string | null;
  pageKey?: string | number;
  inert?: boolean;
  children: ReactNode;
}) {
  const main = useRef<HTMLElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useRubberBand(main);
  const railWidth = useSideWidth("rail-width", RAIL);
  const sideWidth = useSideWidth("side-width", SIDE);
  const inRail = rail.some((n) => n.route === route);
  const railActive = (r: string) => (inRail ? route === r : tabFor(route) === r);

  useEffect(() => {
    root.current?.toggleAttribute("inert", inert);
  }, [inert]);

  useEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [pageKey]);

  return (
    <div ref={root} className="relative isolate flex h-full flex-col">
      <div className="sky" aria-hidden />
      <header
        className={cx(
          "grid h-12 shrink-0 items-center gap-2 pr-2 md:grid-cols-[1fr_minmax(0,28rem)_1fr] md:gap-4 md:pl-0 touch:h-16 max-md:touch:pr-3",
          lead ? "grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)_auto]",
          IS_MAC ? "pl-24" : "pl-2 max-md:touch:pl-4",
        )}
        data-tauri-drag-region="deep"
      >
        {lead && <div className="flex items-center justify-end gap-1 md:-mr-2">{lead}</div>}
        <button
          type="button"
          data-tour="search"
          onClick={onSearch}
          className="glass flex h-8 w-full min-w-0 items-center gap-2 rounded-md border px-2.5 text-body text-fg/70 transition-colors duration-150 hover:text-fg md:col-start-2 touch:h-11 touch:gap-2.5 touch:rounded-lg touch:px-3.5"
        >
          <Search className="size-3.5 shrink-0 touch:size-4" />
          {searchQuery ? (
            <span className="truncate text-fg">{searchQuery}</span>
          ) : (
            <>
              <span className="truncate max-md:hidden">{searchLabel}</span>
              <span className="truncate md:hidden">{t("Search")}</span>
              <kbd className="ml-auto hidden rounded border border-fg/15 px-1 text-2xs md:inline touch:hidden">{keys("⌘K", "Ctrl+K")}</kbd>
            </>
          )}
        </button>
        <div className="flex items-center gap-1 md:-ml-2 md:pr-2">
          {trail}
          <div className="ml-auto flex items-center gap-1">{actions}</div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside style={resizable ? railWidth.style : { width: RAIL }} className="rail mb-2 ml-2 hidden shrink-0 flex-col overflow-hidden rounded-[10px] border md:flex">
          <nav className={cx("flex flex-1 flex-col gap-0.5 px-2 pt-2", nav !== undefined && "min-h-0 pb-2")} aria-label={t("Main navigation")}>
            {nav}
            {rail.map((n) => (
              <NavButton key={n.route} tour={n.route} active={railActive(n.route)} onClick={() => onNavigate(n.route)} icon={<n.icon className="size-4" />} label={n.label} />
            ))}
          </nav>
          <div data-sync-slot className="flex flex-col gap-2 px-2 pb-2 empty:hidden" />
          {railFooter}
          {settings && (
            <div className="border-t border-line p-2">
              <NavButton tour={settings.route} active={route === settings.route} onClick={() => onNavigate(settings.route)} icon={<settings.icon className="size-4" />} label={settings.label} />
            </div>
          )}
        </aside>
        {resizable && <ResizeHandle label={t("Width of the navigation")} side="left" size={railWidth} className="hidden md:block" />}

        <main
          ref={main}
          onScroll={(e) => e.currentTarget.toggleAttribute("data-scrolled", e.currentTarget.scrollTop > 0)}
          className="content relative min-h-0 min-w-0 flex-1 overflow-y-scroll"
        >
          <div key={pageKey} className="anim-page mx-auto w-full max-w-[1240px] px-4 pt-2 pb-28 md:px-6 md:py-6">
            {children}
          </div>
        </main>
        {side && (
          <>
            {resizable && <ResizeHandle label={t("Width of the sidebar")} side="right" size={sideWidth} />}
            <aside aria-label={side.label} style={resizable ? sideWidth.style : { width: SIDE }} className="rail mr-2 mb-2 flex shrink-0 flex-col overflow-hidden rounded-[10px] border">
              {side.content}
            </aside>
          </>
        )}
      </div>

      {tabs.length > 0 && (
      <nav
        aria-label={t("Main navigation")}
        className="tabbar glass fixed inset-x-0 bottom-0 z-30 grid border-t px-1 pb-[var(--safe-bottom)] md:hidden"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map((n) => {
          const active = tabFor(route) === n.route;
          return (
            <button
              key={n.route}
              type="button"
              onClick={() => (route === n.route ? main.current?.scrollTo({ top: 0, behavior: "smooth" }) : onNavigate(n.route))}
              aria-current={active ? "page" : undefined}
              className={cx("group flex min-w-0 flex-col items-center gap-1 pt-2 pb-2 text-[11px] tracking-[-0.01em]", active ? "font-medium text-fg" : "text-fg/60")}
            >
              <span
                className={cx(
                  "relative flex h-8 w-14 items-center justify-center rounded-full border transition-[background-color,border-color] duration-200 group-active:scale-95",
                  active ? "nav-active" : "border-transparent",
                )}
              >
                <n.icon className="size-5" strokeWidth={active ? 2 : 1.75} />
                {dot === n.route && (
                  <span className="absolute top-1 right-3.5 size-2 rounded-full bg-info">
                    <span className="sr-only">{t("Update available")}</span>
                  </span>
                )}
              </span>
              <span className="max-w-full truncate px-0.5">{n.label}</span>
            </button>
          );
        })}
      </nav>
      )}
    </div>
  );
}
