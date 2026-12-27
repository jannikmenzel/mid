import { useEffect, useReducer, useRef } from "react";
import { createPortal } from "react-dom";
import { cx, t } from "@mid/ui";
import { visibleArea } from "../lib/viewport";
import type { MenuItem, MenuState } from "./suggest";

export const ACTIVE_ITEM = "editor-menu-active";
const WIDTH = 240;
const HEIGHT = 300;
const GAP = 6;

export function SlashMenu<T extends MenuItem>({ state, label = t("Insert") }: { state: MenuState<T> | null; label?: string }) {
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView?.({ block: "nearest" });
  }, [state?.active]);
  const open = Boolean(state?.items.length);
  const [, place] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!open) return;
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [open]);
  const rect = open && state?.rect();
  if (!state || !rect) return null;
  const { items, pick } = state;
  const visible = visibleArea();
  const below = visible.bottom - rect.bottom - GAP * 2;
  const above = rect.top - visible.top - GAP * 2;
  const up = below < HEIGHT && above > below;
  const style = {
    left: Math.max(8, Math.min(rect.left, window.innerWidth - WIDTH - 8)),
    width: WIDTH,
    maxHeight: Math.min(HEIGHT, up ? above : below),
    ...(up ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
  };
  return createPortal(
    <div role="listbox" aria-label={label} style={style} className="floating anim-pop fixed z-[100] overflow-auto rounded-lg border border-line bg-panel py-1">
      {items.map((block, index) => (
        <button
          key={block.id}
          id={index === state.active ? ACTIVE_ITEM : undefined}
          ref={index === state.active ? active : undefined}
          type="button"
          role="option"
          aria-selected={index === state.active}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => pick(block)}
          className={cx("flex w-full items-center gap-2 px-3 py-1.5 text-left text-body hover:bg-subtle touch:py-2.5", index === state.active && "bg-subtle")}
        >
          <block.icon className="size-3.5 shrink-0 text-muted" />
          <span className="min-w-0 truncate">{block.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
