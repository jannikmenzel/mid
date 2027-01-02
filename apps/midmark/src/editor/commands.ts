import { EditorSelection, type ChangeSpec, type EditorState, type StateCommand } from "@codemirror/state";
import type { KeyBinding } from "@codemirror/view";

function leading(text: string, char: string): number {
  let count = 0;
  while (text[count] === char) count++;
  return count;
}

const trailing = (text: string, char: string) => leading([...text].reverse().join(""), char);
const isMarked = (mark: string, size: number) => (mark === "*" ? size % 2 === 1 : size >= mark.length);

export const wrapIn =
  (mark: string): StateCommand =>
  ({ state, dispatch }) => {
    const size = mark.length;
    const change = state.changeByRange((range) => {
      const word = range.empty ? state.wordAt(range.head) : null;
      const { from, to } = word ?? range;
      const text = state.sliceDoc(from, to);
      const [char] = mark;
      const inside = isMarked(mark, Math.min(leading(text, char), trailing(text, char), Math.floor(text.length / 2)));
      const outside = isMarked(mark, Math.min(trailing(state.sliceDoc(Math.max(0, from - 3), from), char), leading(state.sliceDoc(to, to + 3), char)));
      if (inside)
        return {
          changes: [{ from, to: from + size }, { from: to - size, to }],
          range: EditorSelection.range(from, to - 2 * size),
        };
      if (outside)
        return {
          changes: [{ from: from - size, to: from }, { from: to, to: to + size }],
          range: range.empty ? EditorSelection.cursor(range.head - size) : EditorSelection.range(from - size, to - size),
        };
      return {
        changes: [{ from, insert: mark }, { from: to, insert: mark }],
        range: range.empty ? EditorSelection.cursor(range.head + size) : EditorSelection.range(from + size, to + size),
      };
    });
    dispatch(state.update(change, { userEvent: "input", scrollIntoView: true }));
    return true;
  };

const link: StateCommand = ({ state, dispatch }) => {
  dispatch(
    state.update(
      state.changeByRange((range) => ({
        changes: [{ from: range.from, insert: "[" }, { from: range.to, insert: "]()" }],
        range: range.empty ? EditorSelection.cursor(range.from + 1) : EditorSelection.cursor(range.to + 3),
      })),
      { userEvent: "input" },
    ),
  );
  return true;
};

const behind = (state: EditorState, changes: ChangeSpec) => ({ changes, selection: state.selection.map(state.changes(changes), 1), userEvent: "input" });

const task: StateCommand = ({ state, dispatch }) => {
  const changes: ChangeSpec[] = [];
  const seen = new Set<number>();
  for (const range of state.selection.ranges)
    for (let at = range.from; at <= range.to; ) {
      const line = state.doc.lineAt(at);
      at = line.to + 1;
      if (seen.has(line.number)) continue;
      seen.add(line.number);
      const found = /^(\s*(?:>\s*)*)(?:([-*+]|\d+[.)])\s+)?(?:\[([ xX])\](?:\s|$))?/.exec(line.text)!;
      const [all, lead, mark = "-", check] = found;
      changes.push({ from: line.from + lead.length, to: line.from + all.length, insert: check === undefined ? `${mark} [ ] ` : `${mark} [${check === " " ? "x" : " "}] ` });
    }
  dispatch(state.update(behind(state, changes)));
  return true;
};

const heading =
  (level: number): StateCommand =>
  ({ state, dispatch }) => {
    const line = state.doc.lineAt(state.selection.main.head);
    const old = /^#{1,6}\s+/.exec(line.text)?.[0] ?? "";
    const mark = level ? `${"#".repeat(level)} ` : "";
    dispatch(state.update(behind(state, { from: line.from, to: line.from + old.length, insert: old === mark ? "" : mark })));
    return true;
  };

export const noteKeys: KeyBinding[] = [
  { key: "Mod-b", run: wrapIn("**") },
  { key: "Mod-i", run: wrapIn("*") },
  { key: "Mod-e", run: wrapIn("`") },
  { key: "Mod-Shift-x", run: wrapIn("~~") },
  { key: "Mod-Shift-m", run: wrapIn("==") },
  { key: "Mod-l", run: link },
  { key: "Mod-Enter", run: task },
  ...[0, 1, 2, 3, 4, 5, 6].map((level) => ({ key: `Mod-Alt-${level}`, run: heading(level) })),
];
