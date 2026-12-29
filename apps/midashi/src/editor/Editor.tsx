import { useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { Extension, type Editor as TiptapEditor, type Node, type NodeViewRenderer } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { cx, dataChanged, errorMessage, t, useDataChanged, useToast } from "@mid/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { BlockHandle } from "./BlockHandle";
import { CodeColors, codeView } from "./code";
import { CodeLanguage } from "./CodeLanguage";
import { contentsView } from "./ContentsBlock";
import { ColumnKeys, columnView } from "./columns";
import { databaseView, PageContext } from "./DatabaseBlock";
import { addFiles, filesChanged, pickers, pictureView, targetOf } from "./files";
import { Find } from "./find";
import { FormatBar } from "./FormatBar";
import { fromMd, toMd } from "./markdown";
import { Mention, type PageChoice } from "./mention";
import { FILE_LINK, PAGE_LINK, schemaExtensions } from "./schema";
import { Slash, type SlashState } from "./slash";
import { ACTIVE_ITEM, SlashMenu } from "./SlashMenu";
import { currentBlock, moveBlock } from "./move";
import type { MenuState } from "./suggest";
import { TableTotals } from "./TableTotals";
import { TexKeys, texView } from "./tex";
import "./editor.css";

interface EditorProps {
  initial: string;
  onChange: (markdown: string) => void;
  pageId?: string;
  compact?: boolean;
  autoFocus?: boolean;
  onReady?: (editor: TiptapEditor) => void;
}

const Move = Extension.create({
  name: "move",
  addKeyboardShortcuts() {
    const move = (step: -1 | 1) => () => {
      const pos = currentBlock(this.editor);
      return pos !== null && moveBlock(this.editor, pos, step);
    };
    return { "Mod-Shift-ArrowUp": move(-1), "Mod-Shift-ArrowDown": move(1) };
  },
});

const VIEWS: Record<string, () => NodeViewRenderer> = { image: () => pictureView, database: () => databaseView, contents: () => contentsView, tex: () => texView, texBlock: () => texView, codeBlock: () => codeView, column: () => columnView };
const shown = schemaExtensions.map((extension) => (extension.name in VIEWS ? (extension as Node).extend({ addNodeView: VIEWS[extension.name] }) : extension));

export function Editor({ initial, onChange, pageId, compact = false, autoFocus = false, onReady }: EditorProps) {
  const { openPage, space } = useApp();
  const toast = useToast();
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [mention, setMention] = useState<MenuState<PageChoice> | null>(null);
  const [content] = useState(() => {
    const doc = fromMd(initial);
    const blocks = doc.content ?? [];
    return blocks[blocks.length - 1]?.type === "paragraph" ? doc : { ...doc, content: [...blocks, { type: "paragraph" }] };
  });
  const menu = useRef(false);
  menu.current = Boolean(slash?.items.length || mention?.items.length);
  const area = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef({ onChange, openPage, toast, space });
  latest.current = { onChange, openPage, toast, space };
  const failed = (e: unknown) => latest.current.toast.error(errorMessage(e));

  const follow = (href: string) => {
    const page = targetOf(href, PAGE_LINK);
    if (page) return latest.current.openPage(page);
    const file = targetOf(href, FILE_LINK);
    if (file) return void api.downloadFile(file).catch(failed);
    if (/^(https?:\/\/|mailto:)/i.test(href)) void api.openLink(href).catch(failed);
  };

  const extensions = useMemo(
    () => [
      ...shown,
      Move,
      ColumnKeys,
      TexKeys,
      CodeColors,
      Find,
      Placeholder.configure({ placeholder: t("Write or press / for blocks") }),
      Slash.configure({ onChange: setSlash }),
      Mention.configure({
        pages: async () => (await api.listPages(false, latest.current.space.id)).filter((page) => page.id !== pageId && !page.unlisted),
        create: async (title) => {
          const id = await api.createPage({ title, space_id: latest.current.space.id });
          dataChanged();
          return id;
        },
        onChange: setMention,
        onError: failed,
      }),
    ],
    [],
  );
  const editor = useEditor({
    extensions,
    injectCSS: false,
    content,
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: { class: cx("page", compact && "page-small"), "aria-label": t("Page content") },
      scrollMargin: 24,
      scrollThreshold: 24,
      handleDOMEvents: {
        keydown: (_view, event) => {
          if (event.key === "Escape" && menu.current) event.stopPropagation();
          return false;
        },
        click: (view, event) => {
          const link = event.target instanceof Element && view.state.selection.empty ? event.target.closest("a[href]") : null;
          if (!link) return false;
          event.preventDefault();
          follow(link.getAttribute("href") ?? "");
          return true;
        },
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (!files.length || event.clipboardData?.getData("text/plain")) return false;
        attach(files);
        return true;
      },
      handleDrop: (view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (!files.length) return false;
        event.preventDefault();
        attach(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => latest.current.onChange(toMd(e.getJSON())),
  });
  const attach = (files: File[], at?: number) => {
    if (!editor) return;
    addFiles(editor, files, at)
      .then(dataChanged)
      .catch(failed);
  };

  useDataChanged(filesChanged);
  const menuOpen = menu.current;
  useEffect(() => {
    const dom = editor?.view.dom;
    if (menuOpen) dom?.setAttribute("aria-activedescendant", ACTIVE_ITEM);
    else dom?.removeAttribute("aria-activedescendant");
  }, [editor, menuOpen]);
  useEffect(() => {
    if (!editor) return;
    pickers.set(editor, () => input.current?.click());
    onReady?.(editor);
  }, [editor]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!editor || !viewport) return;
    const reveal = () => requestAnimationFrame(() => editor.isFocused && editor.commands.scrollIntoView());
    viewport.addEventListener("resize", reveal);
    return () => viewport.removeEventListener("resize", reveal);
  }, [editor]);
  return (
    <div ref={area} className={cx("relative md:pl-6", !compact && "-ml-4 pl-4 md:-ml-6")}>
      {editor && <BlockHandle editor={editor} area={area} />}
      <PageContext.Provider value={pageId ?? null}>
        <EditorContent editor={editor} />
      </PageContext.Provider>
      {editor && <TableTotals editor={editor} />}
      {editor && <CodeLanguage editor={editor} />}
      {editor && <FormatBar editor={editor} />}
      <SlashMenu state={slash} />
      <SlashMenu state={mention} label={t("Link a page")} />
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        aria-label={t("Image or file")}
        onChange={(e) => {
          attach(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </div>
  );
}
