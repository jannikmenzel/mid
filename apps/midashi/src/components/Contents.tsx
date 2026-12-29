import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { List } from "lucide-react";
import { IconButton, t, useFloatingPanel } from "@mid/ui";
import { headingsOf, jumpTo, type Heading } from "../editor/contents";
import { PopList } from "./PopList";

const same = (a: Heading[], b: Heading[]) => a.length === b.length && a.every((heading, i) => heading.pos === b[i].pos && heading.level === b[i].level && heading.text === b[i].text);

export function useHeadings(editor: Editor): Heading[] {
  const [headings, setHeadings] = useState(() => headingsOf(editor.state.doc));
  useEffect(() => {
    let timer = 0;
    const read = () => {
      const next = headingsOf(editor.state.doc);
      setHeadings((before) => (same(before, next) ? before : next));
    };
    const later = () => {
      clearTimeout(timer);
      timer = window.setTimeout(read, 300);
    };
    read();
    editor.on("update", later);
    return () => {
      clearTimeout(timer);
      editor.off("update", later);
    };
  }, [editor]);
  return headings;
}

export function Contents({ editor }: { editor: Editor }) {
  const headings = useHeadings(editor);
  const popover = useFloatingPanel(330, 260, t("Contents"));
  if (headings.length < 2) return null;
  return (
    <div ref={popover.anchor}>
      <IconButton label={t("Contents")} aria-haspopup="menu" aria-expanded={popover.open} active={popover.open} onClick={() => (popover.open ? popover.hide() : popover.show())}>
        <List className="size-4 touch:size-5" />
      </IconButton>
      {popover.panel(
        <PopList
          search={false}
          items={headings.slice(0, 400).map(({ pos, level, text }) => ({
            id: String(pos),
            label: text,
            content: <span style={{ paddingLeft: Math.min(level, 4) * 14 }}>{text}</span>,
            run: () => {
              popover.hide();
              jumpTo(editor, pos);
            },
          }))}
        />,
      )}
    </div>
  );
}
