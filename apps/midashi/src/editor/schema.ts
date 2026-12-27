import { mergeAttributes, Node, type Attributes, type Extensions } from "@tiptap/core";
import Code from "@tiptap/extension-code";
import CodeBlock from "@tiptap/extension-code-block";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import HardBreak from "@tiptap/extension-hard-break";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow, TableView } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";

export const CALLOUTS = ["note", "tip", "important", "warning", "caution"] as const;
export type CalloutKind = (typeof CALLOUTS)[number];
export const calloutKind = (value: unknown): CalloutKind => CALLOUTS.find((kind) => kind === value) ?? "note";

export const PAGE_LINK = "midashi://page/";
export const FILE_LINK = "midashi://file/";
export const DATABASE_LINK = "midashi://database/";

const LinkedCode = Code.extend({ excludes: "" });

const Break = HardBreak.extend({
  addAttributes() {
    return { soft: { default: false, parseHTML: (element: HTMLElement) => element.hasAttribute("data-soft"), renderHTML: ({ soft }: { soft?: boolean }) => (soft ? { "data-soft": "" } : {}) } };
  },
});

const Snippet = CodeBlock.extend({
  addAttributes() {
    const { language } = (this.parent?.() ?? {}) as Attributes;
    return {
      language: {
        ...language,
        rendered: true,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-language") ?? language?.parseHTML?.(element) ?? null,
        renderHTML: ({ language: value }: { language?: string | null }) => (value ? { "data-language": value } : {}),
      },
    };
  },
});

const PlainLink = Link.extend({
  addAttributes() {
    const { href, title } = (this.parent?.() ?? {}) as Attributes;
    return { href, title };
  },
});

const Picture = Image.extend({
  addAttributes() {
    return { src: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-src") ?? element.getAttribute("src") }, alt: { default: null }, title: { default: null } };
  },
  parseHTML() {
    return [{ tag: "span.picture[data-src]" }, ...(this.parent?.() ?? [])];
  },
  renderHTML({ HTMLAttributes }) {
    const { src, ...rest } = HTMLAttributes;
    return ["span", { ...rest, class: "picture", "data-src": src }, rest.alt || src || ""];
  },
});

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return {
      kind: {
        default: "note",
        parseHTML: (element) => calloutKind(element.getAttribute("data-callout")),
        renderHTML: ({ kind }) => ({ "data-callout": kind }),
      },
    };
  },
  parseHTML: () => [{ tag: "div[data-callout]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes, 0],
});

export const Raw = Node.create({
  name: "raw",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  isolating: true,
  parseHTML: () => [{ tag: "pre[data-raw]", preserveWhitespace: "full", priority: 60 }],
  renderHTML: ({ HTMLAttributes }) => ["pre", mergeAttributes(HTMLAttributes, { "data-raw": "" }), 0],
});

export const Database = Node.create({
  name: "database",
  group: "block",
  atom: true,
  isolating: true,
  addAttributes() {
    return {
      block: { default: "", parseHTML: (element) => element.getAttribute("data-database"), renderHTML: ({ block }) => ({ "data-database": block }) },
      name: { default: "", parseHTML: (element) => element.getAttribute("data-name") ?? "", renderHTML: ({ name }) => ({ "data-name": name }) },
    };
  },
  parseHTML: () => [{ tag: "div[data-database]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
});

const alignment = {
  align: {
    default: null,
    parseHTML: (element: HTMLElement) => element.style.textAlign || null,
    renderHTML: ({ align }: { align?: string | null }) => (align ? { style: `text-align: ${align}` } : {}),
  },
};
const Cell = TableCell.extend({ content: "paragraph", addAttributes() { return { ...this.parent?.(), ...alignment }; } });
const HeadCell = TableHeader.extend({ content: "paragraph", addAttributes() { return { ...this.parent?.(), ...alignment }; } });

class FreshTableView extends TableView {
  constructor(...args: ConstructorParameters<typeof TableView>) {
    super(...args);
    this.dom.toggleAttribute("data-full", Boolean(args[0].attrs.full));
  }
  update(node: Parameters<TableView["update"]>[0]) {
    if (node.type === this.node.type) for (const col of Array.from(this.colgroup.children) as HTMLElement[]) col.style.width = "";
    return super.update(node);
  }
}

const WideTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      full: { default: false, parseHTML: (element: HTMLElement) => element.hasAttribute("data-full"), renderHTML: ({ full }: { full?: boolean }) => (full ? { "data-full": "" } : {}) },
    };
  },
});

export const schemaExtensions: Extensions = [
  StarterKit.configure({
    dropcursor: { color: false, width: 2, class: "drop-line" },
    code: false,
    codeBlock: false,
    hardBreak: false,
    underline: false,
    link: false,
  }),
  LinkedCode,
  Snippet,
  PlainLink.configure({ openOnClick: false, protocols: ["midashi"], HTMLAttributes: { class: null, target: null, rel: "noopener noreferrer" } }),
  Break,
  Picture.configure({ inline: true }),
  TaskList,
  TaskItem.configure({ nested: true }),
  WideTable.configure({ renderWrapper: true, resizable: true, View: FreshTableView, cellMinWidth: 60 }),
  TableRow,
  HeadCell,
  Cell,
  Details.configure({ persist: true }),
  DetailsSummary,
  DetailsContent,
  Callout,
  Raw,
  Database,
];
