import type { ChainedCommands } from "@tiptap/core";
import { AtSign, ChevronRight, Code, Columns2, Columns3, Database, Heading1, Heading2, Heading3, Info, List, ListChecks, ListOrdered, Minus, Paperclip, Pilcrow, Radical, Sigma, Table, TableOfContents, TextQuote, Workflow, type LucideIcon } from "lucide-react";
import { t } from "@mid/ui";
import { insertColumns } from "./columns";
import { pickers } from "./files";
import { editNext } from "./tex";

export interface Block {
  id: string;
  label: string;
  words: string;
  icon: LucideIcon;
  insert: (chain: ChainedCommands) => ChainedCommands;
}

const paragraph = { type: "paragraph" };

export const BLOCKS: Block[] = [
  { id: "text", label: t("Text"), words: "paragraph absatz", icon: Pilcrow, insert: (c) => c.setParagraph() },
  { id: "h1", label: t("Heading 1"), words: "h1 title titel", icon: Heading1, insert: (c) => c.setHeading({ level: 1 }) },
  { id: "h2", label: t("Heading 2"), words: "h2", icon: Heading2, insert: (c) => c.setHeading({ level: 2 }) },
  { id: "h3", label: t("Heading 3"), words: "h3", icon: Heading3, insert: (c) => c.setHeading({ level: 3 }) },
  { id: "tasks", label: t("Checklist"), words: "todo task aufgabe", icon: ListChecks, insert: (c) => c.toggleTaskList() },
  { id: "bullets", label: t("Bulleted list"), words: "bullet punkte", icon: List, insert: (c) => c.toggleBulletList() },
  { id: "numbers", label: t("Numbered list"), words: "ordered nummern", icon: ListOrdered, insert: (c) => c.toggleOrderedList() },
  { id: "toggle", label: t("Toggle"), words: "details fold aufklappen", icon: ChevronRight, insert: (c) => c.setDetails() },
  { id: "callout", label: t("Callout"), words: "note info notiz", icon: Info, insert: (c) => c.wrapIn("callout") },
  { id: "quote", label: t("Quote"), words: "blockquote zitat", icon: TextQuote, insert: (c) => c.setBlockquote() },
  { id: "code", label: t("Code"), words: "snippet", icon: Code, insert: (c) => c.setCodeBlock() },
  { id: "formula", label: t("Formula"), words: "math latex tex katex equation mathe gleichung", icon: Sigma, insert: (c) => c.command(({ editor, dispatch }) => (dispatch && editNext(editor), true)).insertContent([{ type: "texBlock", attrs: { source: "" } }, paragraph]) },
  { id: "inline-formula", label: t("Formula in the text"), words: "math latex tex katex inline mathe", icon: Radical, insert: (c) => c.command(({ editor, dispatch }) => (dispatch && editNext(editor), true)).insertContent({ type: "tex", attrs: { source: "" } }) },
  { id: "mermaid", label: t("Mermaid diagram"), words: "flowchart chart graph ablauf diagramm", icon: Workflow, insert: (c) => c.setCodeBlock({ language: "mermaid" }) },
  { id: "columns-2", label: t("2 columns"), words: "columns beside spalten nebeneinander", icon: Columns2, insert: (c) => c.command(insertColumns(2)) },
  { id: "columns-3", label: t("3 columns"), words: "columns beside spalten nebeneinander", icon: Columns3, insert: (c) => c.command(insertColumns(3)) },
  { id: "database", label: t("Database"), words: "table board list calendar gallery timeline chart tabelle datenbank board liste kalender galerie", icon: Database, insert: (c) => c.insertContent([{ type: "database", attrs: { block: crypto.randomUUID(), name: "" } }, paragraph]) },
  { id: "contents", label: t("Contents"), words: "toc table of contents headings inhaltsverzeichnis gliederung", icon: TableOfContents, insert: (c) => c.insertContent([{ type: "contents" }, paragraph]) },
  { id: "table", label: t("Simple table"), words: "grid einfache tabelle", icon: Table, insert: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { id: "page", label: t("Link a page"), words: "seite link mention", icon: AtSign, insert: (c) => c.insertContent("@") },
  {
    id: "file",
    label: t("Image or file"),
    words: "picture photo attachment bild foto anhang datei",
    icon: Paperclip,
    insert: (c) =>
      c.command(({ editor, dispatch }) => {
        if (dispatch) pickers.get(editor)?.();
        return true;
      }),
  },
  { id: "divider", label: t("Divider"), words: "line rule hr linie", icon: Minus, insert: (c) => c.insertContent([{ type: "horizontalRule" }, paragraph]) },
];

export function findBlocks(query: string): Block[] {
  const words = query.trim().toLowerCase();
  return BLOCKS.filter((block) => `${block.label} ${block.words}`.toLowerCase().includes(words));
}
