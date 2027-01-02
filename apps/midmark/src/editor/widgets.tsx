import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { type EditorView, WidgetType } from "@codemirror/view";
import { t } from "@mid/ui";
import { drawMermaid } from "@mid/ui/mermaid";
import { FileView, kindOf } from "../components/FileView";
import { titleOf } from "../lib/places";
import { press } from "./boxes";
import { isFrozen, noteContext } from "./context";
import { drawTex } from "./tex";
import { drawTikz } from "./tikz";

const isDark = () => document.documentElement.classList.contains("dark");

export class TexWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly block: boolean,
  ) {
    super();
  }
  eq(other: TexWidget) {
    return other.source === this.source && other.block === this.block;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement(this.block ? "div" : "span");
    dom.className = this.block ? "tex-block" : "tex";
    drawTex(this.source, dom, this.block, () => view.requestMeasure());
    return dom;
  }
  ignoreEvent() {
    return false;
  }
}

export class TextWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly className: string,
  ) {
    super();
  }
  eq(other: TextWidget) {
    return other.text === this.text && other.className === this.className;
  }
  toDOM() {
    const dom = document.createElement("span");
    dom.className = this.className;
    dom.textContent = this.text;
    return dom;
  }
  ignoreEvent() {
    return false;
  }
}

export class CheckWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly radio: boolean,
    readonly label: string,
  ) {
    super();
  }
  eq(other: CheckWidget) {
    return other.checked === this.checked && other.radio === this.radio && other.label === this.label;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = this.radio ? "radio" : "checkbox";
    box.checked = this.checked;
    box.disabled = view.state.facet(noteContext).depth > 0;
    box.setAttribute("aria-label", this.label || t("Done"));
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      if (!view.state.facet(isFrozen)) view.dispatch({ changes: press(view.state, view.posAtDOM(box)), userEvent: "input" });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

abstract class ReactWidget extends WidgetType {
  abstract render(view: EditorView): ReactNode;
  className = "note-block";
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = this.className;
    dom.contentEditable = "false";
    const root = createRoot(dom);
    root.render(this.render(view));
    (dom as HTMLElement & { leave?: () => void }).leave = () => setTimeout(() => root.unmount());
    return dom;
  }
  destroy(dom: HTMLElement) {
    (dom as HTMLElement & { leave?: () => void }).leave?.();
  }
  ignoreEvent() {
    return true;
  }
}

export class FileWidget extends ReactWidget {
  constructor(
    readonly path: string,
    readonly page: number,
    readonly width: number | null,
  ) {
    super();
    if (kindOf(path) === "image") this.className = "note-block note-image";
  }
  eq(other: FileWidget) {
    return other.path === this.path && other.page === this.page && other.width === this.width;
  }
  ignoreEvent(event?: Event) {
    return event?.type !== "mousedown" || kindOf(this.path) !== "image";
  }
  get estimatedHeight() {
    return /\.pdf$/i.test(this.path) ? 640 : 240;
  }
  render(view: EditorView) {
    const { readFile, openPath } = view.state.facet(noteContext);
    return <FileView path={this.path} page={this.page} width={this.width} read={readFile} onOpen={() => openPath(this.path)} framed />;
  }
}

export class MissingWidget extends WidgetType {
  constructor(readonly name: string) {
    super();
  }
  eq(other: MissingWidget) {
    return other.name === this.name;
  }
  toDOM() {
    const dom = document.createElement("span");
    dom.className = "note-missing";
    dom.textContent = t("{name} was not found", { name: this.name });
    return dom;
  }
  ignoreEvent() {
    return false;
  }
}

export class NoteWidget extends WidgetType {
  constructor(
    readonly path: string,
    readonly heading: string | null,
  ) {
    super();
  }
  eq(other: NoteWidget) {
    return other.path === this.path && other.heading === this.heading;
  }
  toDOM(view: EditorView) {
    const context = view.state.facet(noteContext);
    const dom = document.createElement("div");
    dom.className = "note-block";
    const card = document.createElement("div");
    card.className = "note-embed";
    dom.append(card);
    const title = document.createElement("a");
    title.className = "note-link";
    title.textContent = this.heading ? `${titleOf(this.path)} › ${this.heading}` : titleOf(this.path);
    title.addEventListener("click", () => context.openNote(this.path, this.heading));
    card.append(title);
    if (context.depth < 2)
      Promise.all([context.readNote(this.path), import("./create")])
        .then(([text, { createReader, sectionOf }]) => {
          if (!dom.isConnected) return;
          const inner = createReader(sectionOf(text, this.heading), { ...context, path: this.path, depth: context.depth + 1 });
          card.append(inner.dom);
          (dom as HTMLElement & { leave?: () => void }).leave = () => inner.destroy();
          view.requestMeasure();
        })
        .catch(() => undefined);
    return dom;
  }
  destroy(dom: HTMLElement) {
    (dom as HTMLElement & { leave?: () => void }).leave?.();
  }
  ignoreEvent() {
    return true;
  }
}

type Diagram = { url: string; width: number; height: number; error?: string };

const PAUSE = 400;
const wanted = new WeakMap<HTMLElement, DiagramWidget>();

export class DiagramWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly language: string,
    readonly dark = isDark(),
  ) {
    super();
  }
  eq(other: DiagramWidget) {
    return other.source === this.source && other.language === this.language && other.dark === this.dark;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "note-block note-diagram";
    this.drawInto(dom, view);
    return dom;
  }
  updateDOM(dom: HTMLElement, view: EditorView) {
    if (this.language === "tikz") setTimeout(() => wanted.get(dom) === this && this.drawInto(dom, view), PAUSE);
    else this.drawInto(dom, view);
    wanted.set(dom, this);
    return true;
  }
  private drawInto(dom: HTMLElement, view: EditorView) {
    wanted.set(dom, this);
    const show = (parts: HTMLElement[], error?: string | true) => {
      if (wanted.get(dom) !== this) return;
      if (error) {
        const note = document.createElement("div");
        note.className = "note-diagram-error";
        note.textContent = error === true ? t("This diagram has an error") : `${t("This diagram has an error")}: ${error}`;
        parts.push(note);
      }
      dom.replaceChildren(...parts);
      view.requestMeasure();
    };
    const drawing: Promise<Diagram> = this.language === "tikz" ? drawTikz(this.source, this.dark) : drawMermaid(this.source, this.dark);
    drawing.then(
      ({ url, width, height, error }) => {
        const image = document.createElement("img");
        image.src = url;
        image.width = width;
        image.height = height;
        image.alt = t("Diagram");
        show([image], error);
      },
      (e) => show([], this.language === "tikz" && e instanceof Error ? e.message : true),
    );
  }
  ignoreEvent() {
    return false;
  }
}
