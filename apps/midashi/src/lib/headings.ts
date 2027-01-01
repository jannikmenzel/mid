import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { sameHeadings, type Heading } from "@mid/ui";
import { headingsOf } from "../editor/contents";

export function useHeadings(editor: Editor | null): Heading[] {
  const [headings, setHeadings] = useState<Heading[]>([]);
  useEffect(() => {
    if (!editor) return setHeadings([]);
    let timer = 0;
    const read = () => {
      const next = headingsOf(editor.state.doc);
      setHeadings((before) => (sameHeadings(before, next) ? before : next));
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
