import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { moveBeside } from "./columns";
import { moveTo } from "./move";
import { MAX_COLUMNS } from "./schema";

const START = 4;
const EDGE = 56;
const SPEED = 16;
const NESTS = ["details", "detailsContent", "callout", "blockquote"];

export interface Slot {
  pos: number;
  y: number;
  left: number;
  width: number;
  nested: boolean;
  reach?: [from: number, to: number];
  side?: { top: number; bottom: number };
}

const REACH = 28;
const SIDE = 56;

export function slotsFor(editor: Editor, from: number): Slot[] {
  const { state, view } = editor;
  const moved = state.doc.nodeAt(from);
  const slots: Slot[] = [];
  if (!moved) return slots;
  const visit = (parent: Node, start: number, reach?: Slot["reach"]) => {
    let last: DOMRect | null = null;
    const add = (index: number, pos: number, y: number, { left, width }: DOMRect) => parent.canReplaceWith(index, index, moved.type) && slots.push({ pos, y, left, width, nested: !["doc", "column"].includes(parent.type.name), ...(reach && { reach }) });
    parent.forEach((child, offset, index) => {
      const pos = start + offset;
      const element = view.nodeDOM(pos);
      const box = element instanceof HTMLElement ? element.getBoundingClientRect() : null;
      if (!box?.height) return;
      add(index, pos, last ? (last.bottom + box.top) / 2 : box.top - 3, box);
      last = box;
      if (parent === state.doc && pos !== from && (child.type.name !== "columns" || child.childCount < MAX_COLUMNS)) slots.push({ pos, y: box.top, left: box.right - 1, width: 2, nested: false, side: { top: box.top, bottom: box.bottom } });
      if (child.type.name === "columns")
        child.forEach((column, inside) => {
          const area = (view.nodeDOM(pos + 1 + inside) as HTMLElement).getBoundingClientRect();
          visit(column, pos + 2 + inside, [area.left - REACH, area.right]);
        });
      else if (pos !== from && NESTS.includes(child.type.name)) visit(child, pos + 1, reach);
    });
    if (last) add(parent.childCount, start + parent.content.size, (last as DOMRect).bottom + 3, last);
  };
  visit(state.doc, 0);
  return slots;
}

export function nearest(slots: Slot[], x: number, y: number): Slot | null {
  const beside = slots.find(({ side, left }) => side && y >= side.top && y <= side.bottom && x > left - SIDE);
  if (beside) return beside;
  let best: Slot | null = null;
  for (const slot of slots) {
    if (slot.side || (slot.reach && (x < slot.reach[0] || x > slot.reach[1]))) continue;
    if (slot.nested && x < slot.left) continue;
    if (!best || Math.abs(slot.y - y) < Math.abs(best.y - y)) best = slot;
  }
  return best;
}

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  return null;
}

function layer(name: string, size?: { width: number; height: number }) {
  const element = document.createElement("div");
  element.className = name;
  if (size) Object.assign(element.style, { width: `${size.width}px`, height: `${size.height}px` });
  document.body.append(element);
  return element;
}

export function dragBlock(editor: Editor, from: number, down: { clientX: number; clientY: number }, onMove: () => void, onEnd: () => void) {
  const { doc } = editor.state;
  const element = editor.view.nodeDOM(from);
  if (!(element instanceof HTMLElement)) return;
  let at = { x: down.clientX, y: down.clientY };
  let frame = 0;
  let begun: { slots: Slot[]; shield: HTMLElement; ghost: HTMLElement; line: HTMLElement; scroller: HTMLElement | null; top: number; bottom: number; scrolled: number } | null = null;
  let target: Slot | null = null;

  const begin = () => {
    const box = element.getBoundingClientRect();
    const scroller = scrollerOf(editor.view.dom);
    const area = scroller?.getBoundingClientRect();
    begun = {
      slots: slotsFor(editor, from),
      shield: layer("drag-shield"),
      ghost: layer("drag-ghost", { width: box.width, height: Math.min(box.height, window.innerHeight) }),
      line: layer("drag-line", { width: box.width, height: 2 }),
      scroller,
      top: area?.top ?? 0,
      bottom: area?.bottom ?? window.innerHeight,
      scrolled: scroller?.scrollTop ?? 0,
    };
    document.documentElement.toggleAttribute("data-moving", true);
    onMove();
  };
  const draw = () => {
    frame = 0;
    if (!begun) return;
    const { slots, ghost, line, scroller, top, bottom, scrolled } = begun;
    const pull = at.y < top + EDGE ? at.y - top - EDGE : at.y > bottom - EDGE ? at.y - bottom + EDGE : 0;
    let shift = 0;
    if (scroller) {
      const before = scroller.scrollTop;
      if (pull) scroller.scrollTop = before + Math.max(-1, Math.min(1, pull / EDGE)) * SPEED;
      const now = pull ? scroller.scrollTop : before;
      shift = now - scrolled;
      if (now !== before) frame = requestAnimationFrame(draw);
    }
    const next = nearest(slots, at.x, at.y + shift);
    if (next && next !== target) {
      line.style.width = `${next.width}px`;
      line.style.height = `${next.side ? next.side.bottom - next.side.top : 2}px`;
    }
    target = next;
    ghost.style.transform = `translate3d(${at.x}px, ${at.y - 12}px, 0)`;
    if (next) line.style.transform = `translate3d(${next.left}px, ${next.y - shift - 1}px, 0)`;
  };
  const move = (e: PointerEvent) => {
    at = { x: e.clientX, y: e.clientY };
    if (!begun && Math.hypot(at.x - down.clientX, at.y - down.clientY) < START) return;
    if (!begun) begin();
    frame ||= requestAnimationFrame(draw);
  };
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", drop);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("keydown", cancel, true);
    cancelAnimationFrame(frame);
    if (!begun) return;
    begun.shield.remove();
    begun.ghost.remove();
    begun.line.remove();
    begun = null;
    document.documentElement.removeAttribute("data-moving");
    onEnd();
  };
  const drop = () => {
    if (begun) {
      cancelAnimationFrame(frame);
      draw();
    }
    const to = begun && target;
    stop();
    if (!to || editor.isDestroyed || editor.state.doc !== doc) return;
    if (to.side) moveBeside(editor, from, to.pos);
    else moveTo(editor, from, to.pos);
  };
  const cancel = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !begun) return;
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", drop);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("keydown", cancel, true);
}
