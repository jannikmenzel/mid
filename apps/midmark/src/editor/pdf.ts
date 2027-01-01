import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";

type Library = typeof import("pdfjs-dist");

let loading: Promise<Library> | null = null;

const load = () =>
  (loading ??= Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as Promise<Library>, import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]).then(
    ([pdf, worker]) => {
      pdf.GlobalWorkerOptions.workerSrc = worker.default;
      return pdf;
    },
    (e) => {
      loading = null;
      throw e;
    },
  ));

const PARTS = import.meta.glob<string>(
  ["/../../node_modules/pdfjs-dist/cmaps/*.bcmap", "/../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}", "/../../node_modules/pdfjs-dist/wasm/*.wasm", "!**/quickjs-eval.wasm"],
  { query: "?url", import: "default" },
);
const parts = new Map(Object.entries(PARTS).map(([path, load]) => [path.slice(path.lastIndexOf("/") + 1), load]));

class LocalFiles {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const find = parts.get(filename);
    if (!find) throw new Error(`No ${filename}`);
    return new Uint8Array(await (await fetch(await find())).arrayBuffer());
  }
}

const MAX_PIXELS = 12_000_000;

export function drawPdf(host: HTMLElement, read: () => Promise<ArrayBuffer>, page = 1, failed: (e: unknown) => void = () => undefined): () => void {
  let gone = false;
  let task: PDFDocumentLoadingTask | null = null;
  const stops: (() => void)[] = [];

  const show = async (pdf: Library, file: PDFDocumentProxy) => {
    const first = (await file.getPage(1)).getViewport({ scale: 1 });
    if (gone) return;
    const slots = Array.from({ length: file.numPages }, (_, i) => {
      const slot = document.createElement("div");
      slot.className = "pdf-page";
      slot.dataset.page = String(i + 1);
      slot.style.aspectRatio = `${first.width} / ${first.height}`;
      return slot;
    });
    host.replaceChildren(...slots);
    const shown = slots[Math.min(Math.max(page, 1), slots.length) - 1];
    const drawn = new Map<Element, () => void>();
    const draw = async (slot: HTMLElement) => {
      let live = true;
      let stop = () => void (live = false);
      drawn.set(slot, () => stop());
      const sheet = await file.getPage(Number(slot.dataset.page));
      const size = sheet.getViewport({ scale: 1 });
      if (!live || gone) return;
      slot.style.aspectRatio = `${size.width} / ${size.height}`;
      const width = slot.clientWidth || size.width;
      const scale = width / size.width;
      const sharp = Math.min((window.devicePixelRatio || 1) * scale, Math.sqrt(MAX_PIXELS / (size.width * size.height)));
      const view = sheet.getViewport({ scale: sharp });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(view.width);
      canvas.height = Math.floor(view.height);
      const words = document.createElement("div");
      words.className = "pdf-words";
      const run = sheet.render({ canvas, viewport: view });
      const layer = new pdf.TextLayer({ textContentSource: sheet.streamTextContent(), container: words, viewport: sheet.getViewport({ scale }) });
      stop = () => {
        live = false;
        run.cancel();
        layer.cancel();
        slot.replaceChildren();
      };
      slot.style.setProperty("--total-scale-factor", String(scale));
      slot.replaceChildren(canvas, words);
      await Promise.all([run.promise, layer.render()]);
    };
    const watch = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const slot = entry.target as HTMLElement;
          if (entry.isIntersecting && !drawn.has(slot)) draw(slot).catch(() => undefined);
          else if (!entry.isIntersecting && drawn.has(slot)) {
            drawn.get(slot)!();
            drawn.delete(slot);
          }
        }
      },
      { root: host, rootMargin: "800px 0px" },
    );
    let width = host.clientWidth;
    let timer = 0;
    const resize = new ResizeObserver(() => {
      if (Math.abs(host.clientWidth - width) < 2) return;
      width = host.clientWidth;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        for (const [slot, stop] of [...drawn]) {
          stop();
          drawn.delete(slot);
          watch.unobserve(slot);
          watch.observe(slot);
        }
      }, 200);
    });
    slots.forEach((slot) => watch.observe(slot));
    resize.observe(host);
    let height = 0;
    const fit = new ResizeObserver(() => {
      const next = shown.getBoundingClientRect().height;
      if (!next || next === height) return;
      const at = height ? host.scrollTop / height : slots.indexOf(shown);
      height = next;
      host.style.height = `${next + host.offsetHeight - host.clientHeight}px`;
      host.scrollTop = at * next;
    });
    fit.observe(shown);
    stops.push(() => {
      clearTimeout(timer);
      watch.disconnect();
      resize.disconnect();
      fit.disconnect();
      drawn.forEach((stop) => stop());
    });
  };

  Promise.all([load(), read()])
    .then(async ([pdf, data]) => {
      if (gone) return;
      task = pdf.getDocument({ data: new Uint8Array(data), BinaryDataFactory: LocalFiles, useWorkerFetch: false, useSystemFonts: false });
      await show(pdf, await task.promise);
    })
    .catch((e) => !gone && failed(e));

  return () => {
    gone = true;
    stops.forEach((stop) => stop());
    void task?.destroy();
  };
}
