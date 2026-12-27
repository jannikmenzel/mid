import type { ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { ArrowDown, ArrowUp, Bold, Code, IndentDecrease, IndentIncrease, Italic, Plus, Strikethrough, Undo2 } from "lucide-react";
import { IconButton, isTouch, keys, t } from "@mid/ui";
import { currentBlock, moveBlock } from "./move";
import { canInsert } from "./slash";

function Tool({ label, active, disabled, onPress, children }: { label: string; active?: boolean; disabled?: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <IconButton label={label} active={active} aria-pressed={active} disabled={disabled} onPointerDown={(e) => e.preventDefault()} onClick={onPress} className="disabled:opacity-40">
      {children}
    </IconButton>
  );
}

const ICON = "size-3.5 touch:size-5";

export function FormatBar({ editor }: { editor: Editor }) {
  const touch = isTouch();
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      item: e.isActive("taskItem") ? "taskItem" : e.isActive("listItem") ? "listItem" : null,
      insert: canInsert(e.state.selection.$to),
      focused: e.isFocused,
      undo: e.can().undo(),
    }),
  });
  const marks = (
    <>
      <Tool label={t("Bold")} active={on.bold} onPress={() => editor.chain().focus().toggleBold().run()}>
        <Bold className={ICON} />
      </Tool>
      <Tool label={t("Italic")} active={on.italic} onPress={() => editor.chain().focus().toggleItalic().run()}>
        <Italic className={ICON} />
      </Tool>
      <Tool label={t("Strikethrough")} active={on.strike} onPress={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough className={ICON} />
      </Tool>
      <Tool label={t("Code")} active={on.code} onPress={() => editor.chain().focus().toggleCode().run()}>
        <Code className={ICON} />
      </Tool>
    </>
  );
  if (!touch)
    return (
      <BubbleMenu editor={editor} shouldShow={({ editor: e, from, to }) => !(e.state.selection instanceof NodeSelection) && e.state.doc.textBetween(from, to).trim() !== "" && !e.isActive("codeBlock") && !e.isActive("raw")} className="floating flex gap-0.5 rounded-lg border border-line bg-panel p-1">
        {marks}
      </BubbleMenu>
    );
  if (!on.focused) return null;
  const move = (step: -1 | 1) => {
    const pos = currentBlock(editor);
    if (pos !== null) moveBlock(editor, pos, step);
  };
  const openMenu = () =>
    editor
      .chain()
      .focus()
      .command(({ tr }) => {
        const { $to } = tr.selection;
        const space = $to.parentOffset && !/\s$/.test($to.parent.textBetween(0, $to.parentOffset, undefined, " "));
        tr.setSelection(Selection.near($to)).insertText(space ? " /" : "/");
        return true;
      })
      .run();
  const { item } = on;
  return (
    <div role="toolbar" aria-label={t("Format")} className="page-bar floating fixed inset-x-0 bottom-[var(--kb,0px)] z-40 flex overflow-x-auto border-t border-line bg-panel px-1 py-0.5">
      <Tool label={t("Insert")} disabled={!on.insert} onPress={openMenu}>
        <Plus className={ICON} />
      </Tool>
      {marks}
      {item && (
        <>
          <Tool label={t("Indent")} disabled={!editor.can().sinkListItem(item)} onPress={() => editor.chain().focus().sinkListItem(item).run()}>
            <IndentIncrease className={ICON} />
          </Tool>
          <Tool label={t("Outdent")} onPress={() => editor.chain().focus().liftListItem(item).run()}>
            <IndentDecrease className={ICON} />
          </Tool>
        </>
      )}
      <Tool label={t("Move up")} onPress={() => move(-1)}>
        <ArrowUp className={ICON} />
      </Tool>
      <Tool label={t("Move down")} onPress={() => move(1)}>
        <ArrowDown className={ICON} />
      </Tool>
      <Tool label={`${t("Undo")} ${keys("⌘Z", "Ctrl+Z")}`} disabled={!on.undo} onPress={() => editor.chain().focus().undo().run()}>
        <Undo2 className={ICON} />
      </Tool>
    </div>
  );
}
