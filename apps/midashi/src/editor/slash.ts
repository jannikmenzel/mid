import { Extension, type Editor } from "@tiptap/core";
import type { ResolvedPos } from "@tiptap/pm/model";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { findBlocks, type Block } from "./blocks";
import { menuRenderer, type MenuState } from "./suggest";

export type SlashState = MenuState<Block>;

export interface SlashOptions {
  onChange: (state: SlashState | null) => void;
}

export function canInsert($pos: ResolvedPos): boolean {
  if ($pos.parent.type.name !== "paragraph") return false;
  for (let depth = $pos.depth; depth > 0; depth--) if ($pos.node(depth).type.name === "table") return false;
  return true;
}

export const insertable = (editor: Editor, query: string) => findBlocks(query).filter((block) => block.id === "text" || block.insert(editor.can().chain()).run());

export const SlashMenuKey = new PluginKey("slash");

export const Slash = Extension.create<SlashOptions>({
  name: "slash",
  addOptions: () => ({ onChange: () => {} }),
  addProseMirrorPlugins() {
    return [
      Suggestion<Block, Block>({
        editor: this.editor,
        pluginKey: SlashMenuKey,
        char: "/",
        allow: ({ state: { doc }, range }) => canInsert(doc.resolve(range.from)),
        items: ({ editor, query }) => insertable(editor, query),
        command: ({ editor, range, props }) => {
          props.insert(editor.chain().focus().deleteRange(range)).run();
        },
        render: menuRenderer(this.options.onChange),
      }),
    ];
  },
});
