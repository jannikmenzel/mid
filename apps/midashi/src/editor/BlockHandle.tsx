import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import { ArrowDown, ArrowUp, BetweenVerticalStart, GripVertical, MoveHorizontal, Rows2, Sigma, Trash2, WandSparkles } from "lucide-react";
import { cx, IconButton, isTouch, t, useEscape } from "@mid/ui";
import { visibleArea } from "../lib/viewport";
import { addColumn, canAddColumn, columnsAt, dissolveColumns } from "./columns";
import { dragBlock } from "./drag";
import { hasFoot, hasWidths, isFull, moveBlock, removeBlock, tidyTable, toggleFoot, toggleFull } from "./move";
import { kindOf, turnInto, turnsAt } from "./turn";

const HEIGHT = 460;
const ROOM = 24;

interface Spot {
  pos: number;
  top: number;
  left: number;
  right: number | null;
  gap: number;
}

interface Found {
  pos: number;
  element: HTMLElement;
  column?: HTMLElement;
}

function blockAt(editor: Editor, x: number, y: number, body: HTMLElement = editor.view.dom, start = 0): Found | null {
  let pos = start;
  for (const element of Array.from(body.children) as HTMLElement[]) {
    const node = editor.state.doc.nodeAt(pos);
    if (!node) return null;
    if (editor.view.nodeDOM(pos) !== element) continue;
    const box = element.getBoundingClientRect();
    if (y >= box.top - 4 && y <= box.bottom + 4) return node.type.name === "columns" ? inColumn(editor, x, y, pos, node.childCount) : { pos, element };
    pos += node.nodeSize;
  }
  return null;
}

function inColumn(editor: Editor, x: number, y: number, start: number, count: number): Found | null {
  let pos = start + 1;
  for (let i = 0; i < count; i++) {
    const column = editor.view.nodeDOM(pos) as HTMLElement;
    const box = column.getBoundingClientRect();
    if (y >= box.top - 4 && y <= box.bottom + 4 && x >= box.left - ROOM && x <= box.right) {
      const found = blockAt(editor, x, y, column.querySelector<HTMLElement>(".column-body")!, pos + 1);
      return found && { ...found, column };
    }
    pos += editor.state.doc.nodeAt(pos)!.nodeSize;
  }
  return null;
}

export function BlockHandle({ editor, area }: { editor: Editor; area: RefObject<HTMLDivElement | null> }) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [open, setOpen] = useState(false);
  const opened = useRef(false);
  opened.current = open;
  const moving = useRef(false);
  const dragged = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  useEscape(open, () => setOpen(false));

  useEffect(() => {
    const box = area.current;
    if (!box || isTouch()) return;
    const onMove = (e: MouseEvent) => {
      if (opened.current || moving.current || tools.current?.contains(e.target as Node)) return;
      const found = blockAt(editor, e.clientX, e.clientY);
      if (!found) return;
      const frame = box.getBoundingClientRect();
      const block = found.element.getBoundingClientRect();
      const main = box.closest("main");
      const room = (main ? main.getBoundingClientRect().left + main.clientWidth : window.innerWidth) - block.right;
      setSpot({ pos: found.pos, top: block.top - frame.top, left: found.column ? found.column.getBoundingClientRect().left - frame.left - ROOM : 0, right: found.element.matches(".tableWrapper") ? Math.min(block.right - frame.left, frame.width) : null, gap: Math.max(4, Math.min(12, room - 20)) });
    };
    const onLeave = () => !opened.current && !moving.current && setSpot(null);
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

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    dragged.current = false;
    dragBlock(
      editor,
      spot.pos,
      e,
      () => {
        dragged.current = moving.current = true;
        setOpen(false);
      },
      () => {
        moving.current = false;
        setSpot(null);
      },
    );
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
    ...(open && spot.right !== null ? [{ label: t("Full width"), icon: MoveHorizontal, run: () => toggleFull(editor, spot.pos), on: isFull(editor, spot.pos) }] : []),
    ...(open && spot.right !== null ? [{ label: t("Calculations"), icon: Sigma, run: () => toggleFoot(editor, spot.pos), on: hasFoot(editor, spot.pos) }] : []),
    ...(open && canAddColumn(editor, spot.pos) ? [{ label: t("Add column"), icon: BetweenVerticalStart, run: () => addColumn(editor, spot.pos) }] : []),
    ...(open && columnsAt(editor, spot.pos) ? [{ label: t("Undo columns"), icon: Rows2, run: () => dissolveColumns(editor, spot.pos) }] : []),
    { label: t("Move up"), icon: ArrowUp, run: () => moveBlock(editor, spot.pos, -1) },
    { label: t("Move down"), icon: ArrowDown, run: () => moveBlock(editor, spot.pos, 1) },
    { label: t("Delete"), icon: Trash2, run: () => removeBlock(editor, spot.pos), danger: true },
  ].map((item) => ({ danger: false, on: undefined, ...item }));
  const tidy = spot.right !== null && !hasWidths(editor, spot.pos);
  const foot = spot.right !== null && hasFoot(editor, spot.pos);
  const full = spot.right !== null && isFull(editor, spot.pos);
  return (
    <>
      {spot.right !== null && (
        <div ref={tools} className="absolute z-20 flex flex-col" style={{ top: spot.top + 3, left: spot.right, paddingLeft: spot.gap }}>
          <IconButton size="sm" label={t("Tidy up")} disabled={tidy} onClick={() => tidyTable(editor, spot.pos)} className="w-5! disabled:opacity-40">
            <WandSparkles className="size-3.5" />
          </IconButton>
          <IconButton size="sm" label={t("Full width")} active={full} className="w-5!" aria-pressed={full} onClick={() => toggleFull(editor, spot.pos)}>
            <MoveHorizontal className="size-3.5" />
          </IconButton>
          <IconButton size="sm" label={t("Calculations")} active={foot} className="w-5!" aria-pressed={foot} onClick={() => toggleFoot(editor, spot.pos)}>
            <Sigma className="size-3.5" />
          </IconButton>
        </div>
      )}
      <div ref={root} className="absolute z-20" style={{ top: spot.top, left: spot.left }}>
        <IconButton
          size="sm"
          label={t("Move block")}
          aria-haspopup="menu"
          aria-expanded={open}
          onPointerDown={onPointerDown}
          onClick={() => !dragged.current && setOpen(!open)}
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
                role={at < turns.length ? "menuitemradio" : item.on === undefined ? "menuitem" : "menuitemcheckbox"}
                aria-checked={item.on}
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
