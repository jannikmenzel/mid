import type { SyntaxNode } from "@lezer/common";
import { addressOf, decodeTarget, headingOf, isAddress, readTarget, titleOf, nameOf } from "../lib/places";
import type { NoteContext } from "./context";
import { drawTex } from "./tex";

const WRAPS: Record<string, string> = { StrongEmphasis: "strong", Emphasis: "em", Strikethrough: "s", Highlight: "mark" };
const MARKS = new Set(["EmphasisMark", "StrikethroughMark", "HighlightMark", "CodeMark", "LinkMark", "LinkTitle", "Aside", "QuoteMark"]);
export const SAFE = new Set(["b", "strong", "i", "em", "u", "s", "sub", "sup", "kbd", "small", "mark"]);

export const decodeEntity = (source: string) => new DOMParser().parseFromString(source, "text/html").body.textContent || source;

export function linkElement(label: string, open: () => void, missing = false): HTMLElement {
  const link = document.createElement("a");
  link.textContent = label;
  link.className = missing ? "note-link is-missing" : "note-link";
  link.tabIndex = 0;
  link.setAttribute("role", "link");
  const follow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    open();
  };
  link.addEventListener("click", follow);
  link.addEventListener("keydown", (e) => e.key === "Enter" && follow(e));
  return link;
}

export function addressIn(link: SyntaxNode): SyntaxNode | null {
  const end = link.getChildren("LinkMark")[1]?.to ?? link.to;
  return link.getChildren("URL").find((url) => url.from >= end) ?? null;
}

function openAddress(address: string, context: NoteContext) {
  if (isAddress(address)) return { open: () => context.openLink(address), missing: false };
  const name = decodeTarget(address);
  return { open: () => context.openNote(name, headingOf(address)), missing: name !== "" && !context.places.resolve(context.path, name) };
}

export function renderInline(target: HTMLElement, text: string, parent: SyntaxNode, from: number, to: number, base: number, context: NoteContext) {
  const read = (a: number, b: number) => text.slice(a - base, b - base);
  const open: HTMLElement[] = [];
  let host = target;
  let at = from;
  const plain = (end: number) => {
    if (end > at) host.append(read(at, end).replace(/\\([!-/:-@[-`{-~])/g, "$1"));
    at = Math.max(at, end);
  };
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (node.to <= from || node.from >= to || node.from < at) continue;
    if (node.name === "Escape") continue;
    plain(node.from);
    const source = read(node.from, node.to);
    if (MARKS.has(node.name)) {
      at = node.to;
    } else if (WRAPS[node.name]) {
      const wrap = document.createElement(WRAPS[node.name]);
      renderInline(wrap, text, node, node.from, node.to, base, context);
      host.append(wrap);
    } else if (node.name === "InlineCode") {
      const code = document.createElement("code");
      code.textContent = source.replace(/^`+|`+$/g, "").replace(/\\\|/g, "|");
      host.append(code);
    } else if (node.name === "InlineMath" || node.name === "BlockMath") {
      const size = node.name === "BlockMath" ? 2 : 1;
      const math = document.createElement("span");
      drawTex(source.slice(size, -size).replace(/\\\|/g, "|"), math, false);
      host.append(math);
    } else if (node.name === "WikiLink" || node.name === "Embed") {
      const link = readTarget(source.replace(/^!?\[\[|\]\]$/g, ""));
      const label = link.label ?? (link.name ? link.name + (link.heading ? ` › ${link.heading}` : "") : (link.heading ?? ""));
      const path = link.name ? context.places.resolve(context.path, link.name) : context.path;
      host.append(linkElement(label, () => context.openNote(link.name, link.heading), !path));
    } else if (node.name === "Link" || node.name === "Image") {
      const url = addressIn(node);
      const address = url ? read(url.from, url.to).replace(/^<|>$/g, "") : "";
      const { open: follow, missing } = openAddress(address, context);
      const link = linkElement("", follow, missing);
      const marks = node.getChildren("LinkMark");
      if (marks.length > 1) renderInline(link, text, node, marks[0].to, marks[1].from, base, context);
      if (!link.textContent) link.textContent = address || titleOf(nameOf(source));
      host.append(link);
    } else if (node.name === "Autolink") {
      renderInline(host, text, node, node.from, node.to, base, context);
    } else if (node.name === "URL" && parent.name !== "Link" && parent.name !== "Image") {
      host.append(linkElement(source, () => context.openLink(addressOf(source))));
    } else if (node.name === "Tag") {
      const tag = linkElement(source, () => context.openTag(source.slice(1)));
      tag.className = "note-tag";
      host.append(tag);
    } else if (node.name === "Entity") {
      host.append(decodeEntity(source));
    } else if (node.name === "HTMLTag") {
      const [, closing, name] = /^<(\/?)([a-z]+)/i.exec(source) ?? [];
      const tag = name?.toLowerCase();
      if (tag === "br") host.append(document.createElement("br"));
      else if (tag && SAFE.has(tag) && !closing) {
        const wrap = document.createElement(tag);
        host.append(wrap);
        open.push(host);
        host = wrap;
      } else if (tag && closing && open.length) host = open.pop()!;
      else host.append(source);
    } else {
      host.append(source);
    }
    at = node.to;
  }
  plain(to);
}
