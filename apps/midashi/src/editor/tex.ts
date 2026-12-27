import { Extension, type Editor, type NodeViewRenderer } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { t } from "../lib/text";

type Render = (source: string, target: HTMLElement, block: boolean) => void;
let loading: Promise<Render> | null = null;
let ready: Render | null = null;

export const loadTex = () =>
  (loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([{ default: katex }]) => (ready = (source, target, block) => katex.render(source, target, { displayMode: block, throwOnError: false, output: "html", strict: "ignore", maxSize: 40, maxExpand: 500 })), (e) => {
    loading = null;
    throw e;
  }));

const fresh = new WeakSet<Editor>();
export const editNext = (editor: Editor) => void fresh.add(editor);

export const TexKeys = Extension.create({
  name: "texKeys",
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (!(selection instanceof NodeSelection) || !["tex", "texBlock"].includes(selection.node.type.name)) return false;
        (editor.view.nodeDOM(selection.from) as HTMLElement).querySelector<HTMLElement>(".tex-shown")?.click();
        return true;
      },
    };
  },
});

export const texView: NodeViewRenderer = ({ node: start, editor, getPos }) => {
  let node = start;
  const block = node.type.name === "texBlock";
  const dom = document.createElement(block ? "div" : "span");
  const shown = document.createElement("span");
  let input: HTMLTextAreaElement | null = null;
  let gone = false;
  dom.className = block ? "tex-block" : "tex";
  shown.className = "tex-shown";
  dom.append(shown);

  const draw = (source: string) => {
    shown.setAttribute("aria-label", source);
    shown.classList.toggle("is-empty", !source.trim());
    if (!source.trim()) return void (shown.textContent = t("Formula"));
    if (ready) {
      try {
        return ready(source, shown, block);
      } catch {
        return void (shown.textContent = source);
      }
    }
    shown.textContent = source;
    loadTex().then(() => !gone && draw(input?.value ?? node.attrs.source)).catch(() => {});
  };
  const place = () => {
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight + 2}px`;
  };
  const close = (leave: boolean) => {
    if (!input) return;
    const box = input;
    input = null;
    const source = block ? box.value.trim() : box.value.replace(/\s+/g, " ").trim();
    box.remove();
    dom.classList.remove("is-editing");
    const pos = getPos();
    if (pos === undefined || editor.isDestroyed) return;
    const { tr } = editor.state;
    if (!source && !block) tr.delete(pos, pos + node.nodeSize);
    else if (source !== node.attrs.source) tr.setNodeAttribute(pos, "source", source);
    if (leave) tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size, tr.mapping.map(pos + node.nodeSize)))));
    if (tr.docChanged || leave) editor.view.dispatch(tr);
    if (leave) editor.view.focus();
    else draw(node.attrs.source);
  };
  const edit = () => {
    if (input || !editor.isEditable) return;
    input = document.createElement("textarea");
    input.value = node.attrs.source;
    input.rows = 1;
    input.spellcheck = false;
    input.autocapitalize = "off";
    input.className = "tex-input";
    input.placeholder = "\\frac{a}{b}";
    input.setAttribute("aria-label", t("Formula"));
    input.addEventListener("input", () => {
      const at = getPos();
      const typed = input!.value;
      if (at !== undefined && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setNodeAttribute(at, "source", block ? typed : typed.replace(/\s+/g, " ")));
      draw(typed);
      place();
    });
    input.addEventListener("blur", () => close(false));
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" && (e.key !== "Enter" || e.isComposing || (block && !e.metaKey && !e.ctrlKey))) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    });
    dom.classList.add("is-editing");
    dom.append(input);
    place();
    input.focus();
  };
  shown.addEventListener("click", edit);
  draw(node.attrs.source);
  if (!node.attrs.source && fresh.delete(editor)) requestAnimationFrame(() => !gone && edit());
  return {
    dom,
    update: (next) => {
      if (next.type !== node.type) return false;
      node = next;
      if (!input) draw(node.attrs.source);
      return true;
    },
    stopEvent: (event) => event.target === input,
    ignoreMutation: () => true,
    destroy: () => void (gone = true),
  };
};
