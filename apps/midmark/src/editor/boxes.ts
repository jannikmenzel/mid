import { syntaxTree } from "@codemirror/language";
import type { ChangeSpec, EditorState } from "@codemirror/state";

export interface Box {
  from: number;
  to: number;
  checked: boolean;
  radio: boolean;
  label: string;
}

export interface BoxLine {
  boxes: Box[];
  bars: { from: number; to: number; last: boolean }[];
}

export function boxesAt(state: EditorState, pos: number): BoxLine {
  const line = state.doc.lineAt(pos);
  const found: { from: number; to: number }[] = [];
  syntaxTree(state).iterate({
    from: line.from,
    to: line.to,
    enter: ({ name, from, to }) => void ((name === "Box" || name === "TaskMarker") && from >= line.from && to <= line.to && found.push({ from, to })),
  });
  const bars: BoxLine["bars"] = [];
  const boxes = found.map(({ from, to }, at): Box => {
    const text = state.sliceDoc(to, found[at + 1]?.from ?? line.to);
    return { from, to, checked: /x/i.test(state.sliceDoc(from, to)), radio: false, label: text.replace(/\s*\|\s*$/, "").trim() };
  });
  boxes.forEach((box, at) => {
    const next = boxes[at + 1];
    const gap = /\s*\|\s*$/.exec(state.sliceDoc(box.to, next?.from ?? line.to));
    if (!gap || !(next || box.radio)) return;
    const from = box.to + gap.index;
    bars.push({ from, to: from + gap[0].length, last: !next });
    box.radio = true;
    if (next) next.radio = true;
  });
  return { boxes, bars };
}

export function press(state: EditorState, pos: number): ChangeSpec[] {
  const { boxes, bars } = boxesAt(state, pos);
  const at = boxes.findIndex(({ from }) => from === pos);
  if (at < 0) return [];
  const write = ({ from, to }: Box, checked: boolean) => ({ from, to, insert: checked ? "[x]" : "[ ]" });
  const pressed = boxes[at];
  const joined = (left: number) => bars.some(({ from, last }) => !last && from >= boxes[left].to && from < boxes[left + 1].from);
  let first = at;
  let last = at;
  while (first > 0 && joined(first - 1)) first--;
  while (last < boxes.length - 1 && joined(last)) last++;
  const others = boxes.slice(first, last + 1).filter((box) => box !== pressed && box.checked && !pressed.checked);
  return [write(pressed, !pressed.checked), ...others.map((box) => write(box, false))];
}
