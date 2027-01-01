import { Extension, type Editor, type NodeViewRenderer } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { t } from "../lib/text";
import { drawMermaid } from "@mid/ui/mermaid";

export const LANGUAGES: { value: string; label: string }[] = [
  { value: "", label: t("Plain text") },
  { value: "mermaid", label: t("Mermaid diagram") },
  ...Object.entries({ bash: "Bash", c: "C", cpp: "C++", csharp: "C#", css: "CSS", diff: "Diff", dockerfile: "Dockerfile", go: "Go", graphql: "GraphQL", haskell: "Haskell", html: "HTML", java: "Java", javascript: "JavaScript", json: "JSON", kotlin: "Kotlin", latex: "LaTeX", lua: "Lua", makefile: "Makefile", markdown: "Markdown", matlab: "MATLAB", php: "PHP", python: "Python", r: "R", ruby: "Ruby", rust: "Rust", scala: "Scala", scss: "SCSS", sql: "SQL", swift: "Swift", toml: "TOML", typescript: "TypeScript", x86asm: "Assembler (x86)", xml: "XML", yaml: "YAML" }).map(([value, label]) => ({ value, label })),
];
const ALIASES = new Map(Object.entries({ js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", py: "python", rs: "rust", rb: "ruby", sh: "bash", zsh: "bash", shell: "bash", "c++": "cpp", "c#": "csharp", cs: "csharp", hs: "haskell", kt: "kotlin", md: "markdown", tex: "latex", yml: "yaml", htm: "html", golang: "go", docker: "dockerfile", asm: "x86asm" }));

const partsOf = (node: Node) => String(node.attrs.language ?? "").trim().split(/\s+/);
export const languageOf = (node: Node): string => {
  const name = partsOf(node)[0].toLowerCase();
  return ALIASES.get(name) ?? name;
};

export const nameOf = (language: string) => LANGUAGES.find(({ value }) => value === language)?.label ?? language;

export function setLanguage(editor: Editor, pos: number, language: string) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== "codeBlock") return;
  const meta = language ? partsOf(node).slice(1) : [];
  editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "language", [language, ...meta].join(" ") || null));
}

type Highlight = typeof import("./highlight");
let highlight: Highlight | null = null;
export const loadColors = () => import("./highlight").then((module) => void (highlight = module));
const LONGEST = 50_000;
const Key = new PluginKey<DecorationSet>("code");

function colorsOf(node: Node, pos: number): Decoration[] {
  const language = languageOf(node);
  if (!highlight || !language || language === "mermaid" || node.content.size > LONGEST) return [];
  return highlight.piecesOf(language, node.textContent).map(({ from, to, name }) => Decoration.inline(pos + 1 + from, pos + 1 + to, { class: name }));
}

function decorate(doc: Node): DecorationSet {
  return DecorationSet.create(doc, [...codesOf(doc)].flatMap(([pos, node]) => colorsOf(node, pos)));
}

function codesOf(doc: Node): Map<number, Node> {
  const codes = new Map<number, Node>();
  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") codes.set(pos, node);
    return !node.isTextblock;
  });
  return codes;
}

function recolor(tr: Transaction, before: Node, colors: DecorationSet): DecorationSet {
  const now = codesOf(tr.doc);
  const kept = new Set<number>();
  let set = colors.map(tr.mapping, tr.doc);
  codesOf(before).forEach((node, pos) => {
    const start = tr.mapping.mapResult(pos);
    if (!start.deleted && now.get(start.pos) === node) return void kept.add(start.pos);
    const end = tr.mapping.map(pos + node.nodeSize, -1);
    if (end > start.pos) set = set.remove(set.find(start.pos, end));
  });
  now.forEach((node, pos) => {
    if (kept.has(pos)) return;
    set = set.remove(set.find(pos, pos + node.nodeSize)).add(tr.doc, colorsOf(node, pos));
  });
  return set;
}

const hasCode = (doc: Node) => {
  let found = false;
  doc.descendants((node) => {
    found ||= node.type.name === "codeBlock" && !["", "mermaid"].includes(languageOf(node));
    return !found && !node.isTextblock;
  });
  return found;
};

export const CodeColors = Extension.create({
  name: "codeColors",
  addProseMirrorPlugins() {
    const load = (view: EditorView) => {
      if (highlight || !hasCode(view.state.doc)) return;
      loadColors()
        .then(() => !view.isDestroyed && view.dispatch(view.state.tr.setMeta(Key, true)))
        .catch(() => {});
    };
    return [
      new Plugin<DecorationSet>({
        key: Key,
        state: {
          init: (_, state) => decorate(state.doc),
          apply: (tr, set, before) => (tr.getMeta(Key) ? decorate(tr.doc) : tr.docChanged ? recolor(tr, before.doc, set) : set),
        },
        props: {
          decorations: (state) => Key.getState(state),
        },
        view: (view) => {
          load(view);
          return { update: (now, before) => void (now.state.doc !== before.doc && load(now)) };
        },
      }),
      new Plugin({
        props: {
          decorations: ({ doc, selection: { $from } }) => {
            const { parent, depth } = $from;
            return parent.type.name === "codeBlock" ? DecorationSet.create(doc, [Decoration.node($from.before(depth), $from.after(depth), { class: "is-inside" })]) : null;
          },
        },
      }),
    ];
  },
});

const DELAY = 350;

export const codeView: NodeViewRenderer = ({ node: start, editor, getPos }) => {
  let node = start;
  let shown = "";
  let timer = 0;
  let gone = false;
  const dom = document.createElement("pre");
  const code = document.createElement("code");
  const figure = document.createElement("figure");
  const note = document.createElement("figcaption");
  const picker = document.createElement("button");
  picker.type = "button";
  picker.className = "code-language";
  figure.contentEditable = picker.contentEditable = "false";
  dom.append(figure, code, picker);
  const dark = () => document.documentElement.classList.contains("dark");
  const draw = async () => {
    const source = node.textContent;
    const key = `${dark()}:${source}`;
    if (gone || key === shown) return;
    shown = key;
    if (!source.trim()) return void (figure.replaceChildren(), dom.classList.remove("is-drawn"));
    try {
      const picture = await drawMermaid(source, dark());
      if (gone || shown !== key) return;
      const image = new Image(picture.width, picture.height);
      image.src = picture.url;
      image.alt = t("Mermaid diagram");
      image.draggable = false;
      figure.replaceChildren(image);
      dom.classList.add("is-drawn");
    } catch (e) {
      if (gone || shown !== key) return;
      note.textContent = String(e instanceof Error ? e.message : e).split("\n")[0].slice(0, 200);
      figure.replaceChildren(note);
      dom.classList.remove("is-drawn");
    }
  };
  const later = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void draw(), DELAY);
  };
  const theme = new MutationObserver(() => void draw());
  const dress = () => {
    const mermaid = languageOf(node) === "mermaid";
    if (node.attrs.language) dom.dataset.language = node.attrs.language;
    else delete dom.dataset.language;
    picker.textContent = nameOf(languageOf(node));
    picker.title = t("Language");
    dom.classList.toggle("diagram", mermaid);
    figure.hidden = !mermaid;
    theme.disconnect();
    if (!mermaid) return void ((shown = ""), figure.replaceChildren(), dom.classList.remove("is-drawn"));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    if (shown) later();
    else void draw();
  };
  figure.addEventListener("click", () => {
    const pos = getPos();
    if (pos === undefined || !editor.isEditable) return;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos + 1)));
    editor.view.focus();
  });
  dress();
  return {
    dom,
    contentDOM: code,
    update: (next) => {
      if (next.type !== node.type) return false;
      const changed = next.attrs.language !== node.attrs.language || next.textContent !== node.textContent;
      node = next;
      if (changed) dress();
      return true;
    },
    stopEvent: (event) => event.target === picker || figure.contains(event.target as HTMLElement),
    ignoreMutation: (mutation) => mutation.type !== "selection" && (mutation.target === dom || !code.contains(mutation.target)),
    destroy: () => {
      gone = true;
      clearTimeout(timer);
      theme.disconnect();
    },
  };
};
