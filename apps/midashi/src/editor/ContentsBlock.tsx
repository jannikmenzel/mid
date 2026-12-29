import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { t } from "@mid/ui";
import { useHeadings } from "../components/Contents";
import { jumpTo } from "./contents";

function ContentsBlock({ editor }: NodeViewProps) {
  const headings = useHeadings(editor);
  return (
    <NodeViewWrapper as="nav" contentEditable={false} aria-label={t("Contents")} className="flex flex-col items-start">
      {headings.length === 0 && <span className="text-muted">{t("No headings yet")}</span>}
      {headings.map(({ pos, level, text }) => (
        <button key={pos} type="button" onClick={() => jumpTo(editor, pos)} style={{ marginLeft: Math.min(level, 4) * 14 }} className="rounded-md px-1.5 py-0.5 text-left text-muted hover:bg-hover hover:text-fg touch:py-2">
          {text}
        </button>
      ))}
    </NodeViewWrapper>
  );
}

export const contentsView = ReactNodeViewRenderer(ContentsBlock, {
  stopEvent: ({ event }) => event.target instanceof Element && event.target.closest("button") !== null,
  ignoreMutation: () => true,
});
