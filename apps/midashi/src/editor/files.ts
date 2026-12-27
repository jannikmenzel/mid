import type { Editor, NodeViewRenderer } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { fileSize, t } from "@mid/ui";
import { api } from "../lib/api";
import { FILE_LINK } from "./schema";

const FILES_CHANGED = "midashi:files";

export const filesChanged = () => window.dispatchEvent(new Event(FILES_CHANGED));

export const pickers = new WeakMap<Editor, () => void>();

const ID = /^[A-Za-z0-9:_-]{1,64}$/;

export function targetOf(href: string, prefix: string): string | null {
  const id = href.startsWith(prefix) ? href.slice(prefix.length) : "";
  return ID.test(id) ? id : null;
}

export function follow(editor: Editor, ...start: number[]) {
  const at = [...start];
  const map = ({ transaction }: { transaction: Transaction }) => at.forEach((pos, i) => (at[i] = transaction.mapping.map(pos)));
  editor.on("transaction", map);
  return { at, stop: () => void editor.off("transaction", map) };
}

export async function addFiles(editor: Editor, files: File[], at?: number) {
  const spot = follow(editor, at ?? editor.state.selection.to);
  try {
    for (const file of files) {
      const stored = await api.addFile(file);
      if (editor.isDestroyed) return;
      const src = `${FILE_LINK}${stored.id}`;
      const content = stored.mime.startsWith("image/")
        ? { type: "image", attrs: { src, alt: stored.name } }
        : { type: "text", text: `${stored.name} (${fileSize(stored.size)})`, marks: [{ type: "link", attrs: { href: src } }] };
      editor.chain().focus().insertContentAt(spot.at[0], [content, { type: "text", text: " " }]).run();
    }
  } finally {
    spot.stop();
  }
}

const sizes = new Map<string, [width: number, height: number]>();

async function readPicture(id: string) {
  const [file, bytes] = await Promise.all([api.getFile(id), api.readFile(id)]);
  if (!file.mime.startsWith("image/")) return { name: file.name, url: null };
  return { name: file.name, url: URL.createObjectURL(new Blob([bytes], { type: file.mime })) };
}

function pictureOf(id: string, url: string) {
  const image = document.createElement("img");
  image.onload = () => {
    if (image.naturalWidth && image.naturalHeight) sizes.set(id, [image.naturalWidth, image.naturalHeight]);
  };
  image.src = url;
  return image;
}

export async function measure(id: string) {
  if (sizes.has(id)) return;
  const { url } = await readPicture(id).catch(() => ({ url: null }));
  if (!url) return;
  const image = pictureOf(id, url);
  await new Promise((done) => {
    image.addEventListener("load", done);
    image.addEventListener("error", done);
  });
  URL.revokeObjectURL(url);
}

export const pictureView: NodeViewRenderer = ({ node }) => {
  const { src, alt, title } = node.attrs as { src: string | null; alt: string | null; title: string | null };
  const dom = document.createElement("span");
  const id = targetOf(src ?? "", FILE_LINK);
  let url: string | null = null;
  let gone = false;
  const placeholder = (text: string) => {
    dom.className = "picture";
    dom.removeAttribute("style");
    dom.textContent = text;
  };
  const load = async () => {
    if (!id || url) return;
    try {
      const { name, url: read } = await readPicture(id);
      if (gone || url) return void (read && URL.revokeObjectURL(read));
      if (!read) return placeholder(alt || name);
      url = read;
      const image = pictureOf(id, url);
      image.alt = alt ?? name;
      if (title) image.title = title;
      image.draggable = false;
      image.onerror = () => placeholder(alt || name);
      dom.className = "picture-shown";
      dom.replaceChildren(image);
      window.removeEventListener(FILES_CHANGED, load);
    } catch {
      if (!gone) placeholder(t("{name} is not on this device yet", { name: alt || t("Image") }));
    }
  };
  const size = sizes.get(id ?? "");
  if (size) {
    const [width, height] = size;
    dom.className = "picture-shown";
    dom.style.width = `min(${width}px, ${(40 * width) / height}rem)`;
    dom.style.aspectRatio = `${width} / ${height}`;
  } else placeholder(alt || src || "");
  if (id) {
    window.addEventListener(FILES_CHANGED, load);
    void load();
  }
  return {
    dom,
    ignoreMutation: () => true,
    destroy: () => {
      gone = true;
      window.removeEventListener(FILES_CHANGED, load);
      if (url) URL.revokeObjectURL(url);
    },
  };
};
