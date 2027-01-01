import coreUrl from "node-tikzjax/tex/core.dump.gz?url";
import filesUrl from "node-tikzjax/tex/tex_files.tar.gz?url";
import programUrl from "node-tikzjax/tex/tex.wasm.gz?url";

const PATIENCE = 20_000;
const REST = 60_000;
const KEPT = 60;
const POINT = 4 / 3;

export interface TikzPicture {
  url: string;
  width: number;
  height: number;
  error?: string;
}

const FONTS = import.meta.glob<string>("/../../node_modules/node-tikzjax/css/bakoma/ttf/*.ttf", { query: "?url", import: "default" });
const fonts = new Map<string, Promise<string>>();
const drawn = new Map<string, TikzPicture>();
const results = new Map<string, Promise<{ html: string; error?: string }>>();
let worker: Worker | null = null;
let count = 0;
let queue: Promise<unknown> = Promise.resolve();
let rest: ReturnType<typeof setTimeout> | undefined;

function stop() {
  worker?.terminate();
  worker = null;
}

function run(source: string): Promise<{ html: string; error?: string }> {
  clearTimeout(rest);
  const current = (worker ??= new Worker(new URL("./tikz.worker.ts", import.meta.url), { type: "module" }));
  const id = ++count;
  return new Promise<{ html: string; error?: string }>((resolve, reject) => {
    const fail = (message: string) => {
      stop();
      reject(new Error(message));
    };
    const limit = setTimeout(() => fail("Timeout"), PATIENCE);
    current.onerror = (e) => {
      clearTimeout(limit);
      fail(e.message);
    };
    current.onmessage = ({ data }) => {
      if (data.id !== id) return;
      clearTimeout(limit);
      if (data.failed) reject(new Error(data.failed));
      else resolve(data);
    };
    const absolute = (url: string) => new URL(url, location.href).href;
    current.postMessage({ id, source, urls: { core: absolute(coreUrl), program: absolute(programUrl), files: absolute(filesUrl) } });
  }).finally(() => {
    rest = setTimeout(stop, REST);
  });
}

function compile(source: string) {
  const known = results.get(source);
  if (known) return known;
  const next = queue.then(() => run(source));
  queue = next.catch(() => undefined);
  results.set(source, next);
  next.catch(() => results.delete(source));
  if (results.size > KEPT) results.delete(results.keys().next().value!);
  return next;
}

function fontData(name: string): Promise<string> {
  const known = fonts.get(name);
  if (known) return known;
  const find = Object.entries(FONTS).find(([path]) => path.endsWith(`/${name}.ttf`))?.[1];
  if (!find) return Promise.resolve("");
  const next = find()
    .then((url) => fetch(url))
    .then((response) => response.blob())
    .then(
      (blob) =>
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(`@font-face{font-family:${name};src:url(data:font/ttf;base64,${String(reader.result).split(",")[1]})}`);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        }),
    );
  fonts.set(name, next);
  next.catch(() => fonts.delete(name));
  return next;
}

const NAMES: Record<string, string> = { black: "#000000", white: "#ffffff" };

function mirrored(color: string): string {
  const channels = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  const shift = 255 - Math.max(...channels) - Math.min(...channels);
  return `#${channels.map((value) => (value + shift).toString(16).padStart(2, "0")).join("")}`;
}

export function recolor(svg: Element, ink: string, ground: string, dark: boolean) {
  for (const element of [svg, ...svg.querySelectorAll("*")])
    for (const name of ["fill", "stroke", "stop-color"]) {
      const given = element.getAttribute(name)?.trim().toLowerCase() ?? "";
      const color = NAMES[given] ?? given.replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
      if (!/^#[\da-f]{6}$/.test(color)) continue;
      element.setAttribute(name, color === NAMES.black ? ink : color === NAMES.white ? ground : dark ? mirrored(color) : color);
    }
  if (!svg.hasAttribute("fill")) svg.setAttribute("fill", ink);
}

async function draw(source: string, dark: boolean): Promise<TikzPicture> {
  const { html, error } = await compile(source);
  const svg = new DOMParser().parseFromString(html, "text/html").querySelector("svg");
  if (!svg) throw new Error("No picture");
  const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  recolor(svg, token("fg"), token("bg"), dark);
  const names = new Set([...svg.querySelectorAll("[font-family]")].map((element) => element.getAttribute("font-family")!));
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = (await Promise.all([...names].map(fontData))).join("");
  svg.prepend(style);
  const [, , width, height] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map((part) => Number(part) * POINT);
  if (!(width > 0 && height > 0)) throw new Error("No picture");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
  return { url, width: Math.ceil(width), height: Math.ceil(height), error };
}

export async function drawTikz(source: string, dark: boolean): Promise<TikzPicture> {
  const key = `${dark}:${source}`;
  const known = drawn.get(key);
  if (known) return known;
  const picture = await draw(source, dark);
  drawn.set(key, picture);
  if (drawn.size > KEPT) {
    const [[oldest, { url }]] = drawn;
    URL.revokeObjectURL(url);
    drawn.delete(oldest);
  }
  return picture;
}
