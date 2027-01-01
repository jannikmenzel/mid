import type { EditorView } from "@codemirror/view";
import { cx, t } from "@mid/ui";
import { jumpTo } from "../editor/create";
import type { Heading } from "../editor/outline";

export function Contents({ view, headings }: { view: EditorView; headings: Heading[] }) {
  return (
    <nav aria-label={t("Contents")} className="flex flex-col border-y border-fg/12 py-2">
      {headings.map(({ pos, level, text }) => (
        <button key={pos} type="button" onClick={() => jumpTo(view, pos)} className={cx("-mx-2 flex items-stretch rounded-md px-2 text-left text-body hover:bg-hover hover:text-fg", level ? "text-muted" : "font-medium")}>
          {Array.from({ length: Math.min(level, 4) }, (_, step) => (
            <span key={step} aria-hidden className="ml-1 w-4 shrink-0 border-l border-fg/12" />
          ))}
          <span className="min-w-0 flex-1 py-1 wrap-anywhere touch:py-2">{text}</span>
        </button>
      ))}
    </nav>
  );
}
