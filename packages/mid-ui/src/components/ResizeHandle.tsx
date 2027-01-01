import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useRemembered } from "../lib/hooks";
import { cx } from "./ui-base";

const MAX = 480;
const SHARE = 0.34;
const STEP = 16;

export function useSideWidth(key: string, min: number) {
  const [stored, setStored] = useRemembered<string>(key, String(min));
  const [dragged, setDragged] = useState<number | null>(null);
  const limit = (width: number) => Math.round(Math.max(min, Math.min(width, MAX, window.innerWidth * SHARE)));
  const width = limit(dragged ?? (Number(stored) || min));
  const save = (next: number) => {
    setDragged(null);
    setStored(String(limit(next)));
  };
  return { width, style: { width, maxWidth: `max(${min}px, ${SHARE * 100}vw)` }, min, max: MAX, drag: (next: number) => setDragged(limit(next)), save };
}

export function ResizeHandle({ label, side, size, className }: { label: string; side: "left" | "right"; size: ReturnType<typeof useSideWidth>; className?: string }) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const grow = side === "left" ? 1 : -1;
  const at = (e: PointerEvent) => start.current!.width + (e.clientX - start.current!.x) * grow;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    size.save(size.width + (e.key === "ArrowRight" ? STEP : -STEP) * grow);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={size.width}
      aria-valuemin={size.min}
      aria-valuemax={size.max}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        start.current = { x: e.clientX, width: size.width };
      }}
      onPointerMove={(e) => start.current && size.drag(at(e))}
      onPointerUp={(e) => {
        if (!start.current) return;
        if (e.clientX !== start.current.x) size.save(at(e));
        start.current = null;
      }}
      onPointerCancel={() => {
        if (start.current) size.save(start.current.width);
        start.current = null;
      }}
      onDoubleClick={() => size.save(size.min)}
      onKeyDown={onKeyDown}
      className={cx("group/resize relative z-10 -mx-1 mb-2 w-2 shrink-0 cursor-col-resize touch-none outline-none", className)}
    >
      <span aria-hidden className="absolute inset-y-3 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-fg/25 opacity-0 transition-opacity group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100 group-active/resize:opacity-100" />
    </div>
  );
}
