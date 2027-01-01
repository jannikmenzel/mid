import type { EditorView } from "@codemirror/view";
import { cx, t } from "@mid/ui";
import { jumpTo } from "../editor/create";
import type { Heading } from "../editor/outline";

export function Contents({ view, headings }: { view: EditorView; headings: Heading[] }) {
  return (
    <nav aria-label={t("Contents")} className="flex flex-col border-y border-fg/12 py-2">
      {headings.map(({ pos, level, text }) => (
        <div key={pos} className={cx("-mr-2 flex items-stretch", !level && "-ml-2")}>
          {Array.from({ length: Math.min(level, 4) }, (_, step) => (
            <span key={step} aria-hidden className={cx("ml-1 shrink-0 border-l border-fg/12", step === Math.min(level, 4) - 1 ? "w-2" : "w-4")} />
          ))}
          <button type="button" onClick={() => jumpTo(view, pos)} className={cx("min-w-0 flex-1 rounded-md px-2 py-1 text-left text-body wrap-anywhere hover:bg-hover hover:text-fg touch:py-2", level ? "text-muted" : "font-medium")}>
            {text}
          </button>
        </div>
      ))}
    </nav>
  );
}
