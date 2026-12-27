import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { Plus } from "lucide-react";
import { t } from "@mid/ui";
import { IconOf } from "../components/PageIcon";
import type { PageSummary } from "../lib/api";
import { titleOf } from "../lib/labels";
import { follow } from "./files";
import { PAGE_LINK } from "./schema";
import { menuRenderer, type MenuItem, type MenuState } from "./suggest";

export interface PageChoice extends MenuItem {
  title: string;
  create?: boolean;
}

export interface MentionOptions {
  pages: () => Promise<PageSummary[]>;
  create: (title: string) => Promise<string>;
  onChange: (state: MenuState<PageChoice> | null) => void;
  onError: (error: unknown) => void;
}

const LIMIT = 8;

export function choices(pages: PageSummary[], query: string): PageChoice[] {
  const words = query.trim().toLowerCase();
  const found = pages
    .map((page) => ({ page, title: titleOf(page) }))
    .filter(({ title }) => title.toLowerCase().includes(words))
    .sort((a, b) => Number(b.title.toLowerCase().startsWith(words)) - Number(a.title.toLowerCase().startsWith(words)))
    .slice(0, LIMIT)
    .map(({ page, title }) => ({ id: page.id, title, label: title, icon: ({ className }: { className?: string }) => <IconOf page={page} className={className} /> }));
  const exact = pages.some((page) => titleOf(page).toLowerCase() === words);
  if (!words || exact) return found;
  return [...found, { id: "new", title: query.trim(), label: t('New page "{title}"', { title: query.trim() }), icon: Plus, create: true }];
}

export function linkTo(editor: Editor, range: Range, id: string, title: string) {
  editor
    .chain()
    .focus()
    .insertContentAt(range, [
      { type: "text", text: title, marks: [{ type: "link", attrs: { href: `${PAGE_LINK}${id}` } }] },
      { type: "text", text: " " },
    ])
    .run();
}

const plain = (editor: Editor, from: number) => {
  const { parent } = editor.state.doc.resolve(from);
  return parent.inlineContent && !parent.type.spec.code;
};

export const Mention = Extension.create<MentionOptions>({
  name: "mention",
  addOptions: () => ({ pages: async () => [], create: async () => "", onChange: () => {}, onError: () => {} }),
  addProseMirrorPlugins() {
    const { pages, create, onChange, onError } = this.options;
    const { editor } = this;
    return ["@", "[["].map((char) =>
      Suggestion<PageChoice, PageChoice>({
        editor,
        pluginKey: new PluginKey(`mention${char}`),
        char,
        allowSpaces: true,
        allowedPrefixes: char === "@" ? [" "] : null,
        allow: ({ range }) => plain(editor, range.from),
        items: async ({ query }) => (/\s{2}|^\s/.test(query) ? [] : choices(await pages().catch(() => []), query)),
        command: ({ range, props }) => {
          if (!props.create) return linkTo(editor, range, props.id, props.title);
          const spot = follow(editor, range.from, range.to);
          create(props.title)
            .then((id) => !editor.isDestroyed && linkTo(editor, { from: spot.at[0], to: spot.at[1] }, id, props.title))
            .catch(onError)
            .finally(spot.stop);
        },
        render: menuRenderer(onChange),
      }),
    );
  },
});
