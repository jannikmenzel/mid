import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { cx, t } from "@mid/ui";
import { headingsOf, jumpTo, type Heading } from "../editor/contents";

const same = (a: Heading[], b: Heading[]) => a.length === b.length && a.every((heading, i) => heading.pos === b[i].pos && heading.level === b[i].level && heading.text === b[i].text);

export function useHeadings(editor: Editor | null): Heading[] {
  const [headings, setHeadings] = useState<Heading[]>([]);
  useEffect(() => {
    if (!editor) return setHeadings([]);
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

export function Contents({ editor, headings }: { editor: Editor; headings: Heading[] }) {
  return (
    <nav aria-label={t("Contents")} className="flex flex-col border-y border-fg/12 py-2">
      {headings.map(({ pos, level, text }) => (
        <button key={pos} type="button" onClick={() => jumpTo(editor, pos)} className={cx("-mx-2 flex items-stretch rounded-md px-2 text-left text-body hover:bg-hover hover:text-fg", level ? "text-muted" : "font-medium")}>
          {Array.from({ length: Math.min(level, 4) }, (_, step) => (
            <span key={step} aria-hidden className="ml-1 w-4 shrink-0 border-l border-fg/12" />
          ))}
          <span className="min-w-0 flex-1 py-1 wrap-anywhere touch:py-2">{text}</span>
        </button>
      ))}
    </nav>
  );
}
