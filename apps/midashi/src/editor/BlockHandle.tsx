import { useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { ArrowDown, ArrowUp, GripVertical, Trash2, WandSparkles } from "lucide-react";
import { cx, IconButton, isTouch, t, useEscape } from "@mid/ui";
import { visibleArea } from "../lib/viewport";
import { hasWidths, moveBlock, removeBlock, tidyTable } from "./move";
import { kindOf, turnInto, turnsAt } from "./turn";

const HEIGHT = 460;

interface Spot {
  pos: number;
  top: number;
  right: number | null;
}

function blockAt(editor: Editor, y: number): { pos: number; element: HTMLElement } | null {
  let pos = 0;
  for (const element of Array.from(editor.view.dom.children) as HTMLElement[]) {
    const node = editor.state.doc.nodeAt(pos);
    if (!node) return null;
    if (editor.view.nodeDOM(pos) !== element) continue;
    const box = element.getBoundingClientRect();
    if (y >= box.top - 4 && y <= box.bottom + 4) return { pos, element };
    pos += node.nodeSize;
  }
  return null;
}

export function BlockHandle({ editor, area }: { editor: Editor; area: RefObject<HTMLDivElement | null> }) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [open, setOpen] = useState(false);
  const opened = useRef(false);
  opened.current = open;
  const root = useRef<HTMLDivElement>(null);
  useEscape(open, () => setOpen(false));

  useEffect(() => {
    const box = area.current;
    if (!box || isTouch()) return;
    const onMove = (e: MouseEvent) => {
      if (opened.current) return;
      const found = blockAt(editor, e.clientY);
      if (!found) return;
      const frame = box.getBoundingClientRect();
      const block = found.element.getBoundingClientRect();
      setSpot({ pos: found.pos, top: block.top - frame.top, right: found.element.matches(".tableWrapper") ? Math.min(block.right - frame.left + 4, frame.width - 28) : null });
    };
    const onLeave = () => !opened.current && setSpot(null);
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onEdit = () => {
      setOpen(false);
      setSpot(null);
    };
    box.addEventListener("mousemove", onMove);
    box.addEventListener("mouseleave", onLeave);
    document.addEventListener("mousedown", onDown);
    editor.on("update", onEdit);
    return () => {
      box.removeEventListener("mousemove", onMove);
      box.removeEventListener("mouseleave", onLeave);
      document.removeEventListener("mousedown", onDown);
      editor.off("update", onEdit);
    };
  }, [editor, area]);

  if (!spot) return null;

  const onDragStart = (e: DragEvent) => {
    const { view } = editor;
    const selection = NodeSelection.create(view.state.doc, spot.pos);
    view.dispatch(view.state.tr.setSelection(selection));
    const slice = selection.content();
    const { dom, text } = view.serializeForClipboard(slice);
    e.dataTransfer.clearData();
    e.dataTransfer.setData("text/html", dom.innerHTML);
    e.dataTransfer.setData("text/plain", text);
    e.dataTransfer.effectAllowed = "copyMove";
    const element = view.nodeDOM(spot.pos);
    if (element instanceof HTMLElement) e.dataTransfer.setDragImage(element, 0, 0);
    view.dragging = { slice, move: true };
  };
  const node = open ? editor.state.doc.nodeAt(spot.pos)?.toJSON() : null;
  const kind = node && kindOf(node);
  const turns = open ? turnsAt(editor, spot.pos).map((block) => ({ label: block.label, icon: block.icon, on: block.id === kind, run: () => turnInto(editor, spot.pos, block.id), danger: false })) : [];
  const box = open ? root.current?.getBoundingClientRect() : undefined;
  const visible = visibleArea();
  const below = visible.bottom - (box?.bottom ?? 0) - 12;
  const above = (box?.top ?? 0) - visible.top - 12;
  const up = below < HEIGHT && above > below;
  const items = [
    ...(open && hasWidths(editor, spot.pos) ? [{ label: t("Tidy up"), icon: WandSparkles, run: () => tidyTable(editor, spot.pos) }] : []),
    { label: t("Move up"), icon: ArrowUp, run: () => moveBlock(editor, spot.pos, -1) },
    { label: t("Move down"), icon: ArrowDown, run: () => moveBlock(editor, spot.pos, 1) },
    { label: t("Delete"), icon: Trash2, run: () => removeBlock(editor, spot.pos), danger: true },
  ].map((item) => ({ danger: false, ...item, on: false }));
  const tidy = spot.right !== null && !hasWidths(editor, spot.pos);
  return (
    <>
      {spot.right !== null && (
        <IconButton label={t("Tidy up")} disabled={tidy} onClick={() => tidyTable(editor, spot.pos)} className="absolute! z-20 disabled:opacity-40" style={{ top: spot.top + 3, left: spot.right }}>
          <WandSparkles className="size-3.5" />
        </IconButton>
      )}
      <div ref={root} className="absolute left-0 z-20" style={{ top: spot.top }}>
        <IconButton
          size="sm"
          draggable
          label={t("Move block")}
          aria-haspopup="menu"
          aria-expanded={open}
          onDragStart={onDragStart}
          onDragEnd={() => (editor.view.dragging = null)}
          onClick={() => setOpen(!open)}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
          className="w-5! cursor-grab"
        >
          <GripVertical className="size-3.5" />
        </IconButton>
        {open && (
          <div role="menu" style={{ maxHeight: Math.min(HEIGHT, up ? above : below) }} className={cx("floating anim-pop absolute left-0 min-w-52 overflow-auto rounded-lg border border-line bg-panel py-1", up ? "bottom-full mb-1" : "top-full mt-1")}>
            {[...turns, ...items].map((item, at) => (
              <button
                key={item.label}
                type="button"
                role={at < turns.length ? "menuitemradio" : "menuitem"}
                aria-checked={at < turns.length ? item.on : undefined}
                onClick={() => {
                  setOpen(false);
                  item.run();
                }}
                className={cx("flex w-full items-center gap-2 px-3 py-1.5 text-left text-body hover:bg-subtle", item.on && "bg-hover", at > 0 && at === turns.length && "mt-1 border-t border-line pt-2", item.danger ? "text-neg" : "text-fg")}
              >
                <item.icon className={cx("size-3.5 shrink-0", !item.danger && "text-muted")} />
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
