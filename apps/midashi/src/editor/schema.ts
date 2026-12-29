import { InputRule, mergeAttributes, Node, type Attributes, type Extensions } from "@tiptap/core";
import Code from "@tiptap/extension-code";
import CodeBlock from "@tiptap/extension-code-block";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import HardBreak from "@tiptap/extension-hard-break";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow, TableView } from "@tiptap/extension-table";
import type { Node as ProseNode } from "@tiptap/pm/model";
import type { ViewMutationRecord } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { fillFoot } from "./totals";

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

export const MIN_PICTURE = 40;
export const widthOf = (value: unknown): number | null => {
  const width = Math.round(Number(value));
  return width >= MIN_PICTURE && width <= 9999 ? width : null;
};

const Picture = Image.extend({
  addAttributes() {
    return { src: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("data-src") ?? element.getAttribute("src") }, alt: { default: null }, title: { default: null }, width: { default: null, parseHTML: (element: HTMLElement) => widthOf(element.getAttribute("data-width")), renderHTML: ({ width }: { width?: number | null }) => (width ? { "data-width": width } : {}) } };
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

export const ContentsList = Node.create({
  name: "contents",
  group: "block",
  atom: true,
  parseHTML: () => [{ tag: "div[data-contents]" }],
  renderHTML: () => ["div", { "data-contents": "" }],
});

const alignment = {
  align: {
    default: null,
    parseHTML: (element: HTMLElement) => element.style.textAlign || null,
    renderHTML: ({ align }: { align?: string | null }) => (align ? { style: `text-align: ${align}` } : {}),
  },
};
const Cell = TableCell.extend({ content: "paragraph", addAttributes() { return { ...this.parent?.(), ...alignment }; } });
const flag = (name: string, attribute: string) => ({
  [name]: { default: false, parseHTML: (element: HTMLElement) => element.hasAttribute(attribute), renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { [attribute]: "" } : {}) },
});
const value = (name: string, attribute: string) => ({
  [name]: { default: "", parseHTML: (element: HTMLElement) => element.getAttribute(attribute) ?? "", renderHTML: (attrs: Record<string, unknown>) => (attrs[name] ? { [attribute]: attrs[name] } : {}) },
});
const HeadCell = TableHeader.extend({ content: "paragraph", addAttributes() { return { ...this.parent?.(), ...alignment, ...value("total", "data-total") }; } });

class FreshTableView extends TableView {
  private foot = document.createElement("tfoot");
  constructor(...args: ConstructorParameters<typeof TableView>) {
    super(...args);
    this.foot.contentEditable = "false";
    this.table.append(this.foot);
    this.dress(args[0]);
  }
  private dress(node: ProseNode) {
    this.dom.toggleAttribute("data-full", Boolean(node.attrs.full));
    fillFoot(this.foot, node);
  }
  update(node: ProseNode) {
    if (node.type === this.node.type) for (const col of Array.from(this.colgroup.children) as HTMLElement[]) col.style.width = "";
    if (!super.update(node)) return false;
    this.dress(node);
    return true;
  }
  stopEvent(event: Event) {
    return this.foot.contains(event.target as HTMLElement);
  }
  ignoreMutation(mutation: ViewMutationRecord) {
    return this.foot.contains(mutation.target) || super.ignoreMutation(mutation);
  }
}

const WideTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...flag("full", "data-full"),
      ...flag("foot", "data-foot"),
    };
  },
});

const Doc = Node.create({ name: "doc", topNode: true, content: "(block | columns)+" });

export const MAX_COLUMNS = 4;
export const MIN_SHARE = 15;

export const Columns = Node.create({
  name: "columns",
  content: `column{2,${MAX_COLUMNS}}`,
  isolating: true,
  parseHTML: () => [{ tag: "div[data-columns]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-columns": "" }), 0],
});

export const Column = Node.create({
  name: "column",
  content: "block+",
  isolating: true,
  addAttributes() {
    return { share: { default: null, parseHTML: (element) => Number(element.getAttribute("data-share")) || null, renderHTML: ({ share }) => (share ? { "data-share": share } : {}) } };
  },
  parseHTML: () => [{ tag: "div[data-column]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-column": "" }), 0],
});

export const Tex = Node.create({
  name: "tex",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => value("source", "data-tex"),
  parseHTML: () => [{ tag: "span[data-tex]" }],
  renderHTML: ({ HTMLAttributes, node }) => ["span", HTMLAttributes, `$${node.attrs.source}$`],
  renderText: ({ node }) => `$${node.attrs.source}$`,
  addInputRules() {
    return [
      new InputRule({
        find: /(?<![\\$\p{L}\d])\$([^\s$](?:[^$]*[^\s$\\])?)\$$/u,
        handler: ({ state, range, match }) => {
          const { $from } = state.selection;
          if ($from.parent.type.spec.code || $from.marks().some((mark) => mark.type.name === "code")) return null;
          state.tr.replaceWith(range.from, range.to, this.type.create({ source: match[1] }));
        },
      }),
    ];
  },
});

export const TexBlock = Node.create({
  name: "texBlock",
  group: "block",
  atom: true,
  addAttributes: () => value("source", "data-tex"),
  parseHTML: () => [{ tag: "div[data-tex]" }],
  renderHTML: ({ HTMLAttributes, node }) => ["div", mergeAttributes(HTMLAttributes, { "data-tex": node.attrs.source }), node.attrs.source],
});

export const schemaExtensions: Extensions = [
  Doc,
  StarterKit.configure({
    document: false,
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
  ContentsList,
  Columns,
  Column,
  Tex,
  TexBlock,
];
