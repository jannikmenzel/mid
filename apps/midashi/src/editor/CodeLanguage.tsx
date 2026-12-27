import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { t, useFloatingPanel } from "@mid/ui";
import { PopList } from "../components/PopList";
import { LANGUAGES, languageOf, setLanguage } from "./code";

export function CodeLanguage({ editor }: { editor: Editor }) {
  const [pos, setPos] = useState<number | null>(null);
  const popover = useFloatingPanel(370, 220, t("Language"));
  const { show } = popover;
  useEffect(() => {
    const { dom } = editor.view;
    const onClick = (e: MouseEvent) => {
      const button = e.target instanceof Element ? e.target.closest<HTMLElement>(".code-language") : null;
      const code = button?.parentElement?.querySelector("code");
      if (!button || !code || !dom.contains(button)) return;
      e.preventDefault();
      const box = button.getBoundingClientRect();
      setPos(editor.view.posAtDOM(code, 0) - 1);
      show({ x: box.right - 220, y: box.bottom + 4 });
    };
    dom.addEventListener("click", onClick);
    return () => dom.removeEventListener("click", onClick);
  }, [editor]);
  const node = pos !== null && popover.open ? editor.state.doc.nodeAt(pos) : null;
  return popover.panel(
    node?.type.name === "codeBlock" && pos !== null ? (
      <PopList
        items={LANGUAGES.map(({ value, label }) => ({
          id: value || "none",
          label,
          checked: value === languageOf(node),
          run: () => {
            popover.hide();
            setLanguage(editor, pos, value);
          },
        }))}
      />
    ) : null,
  );
}
