import coreUrl from "node-tikzjax/tex/core.dump.gz?url";
import filesUrl from "node-tikzjax/tex/tex_files.tar.gz?url";
import programUrl from "node-tikzjax/tex/tex.wasm.gz?url";

const PATIENCE = 20_000;
const REST = 60_000;
const KEPT = 60;
const POINT = 4 / 3;
const SHIFT = 0.27;
const EDGE = 1;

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

const DARKEST = 0.16;
const LIGHTEST = 0.93;
const VIVID = 0.72;
const TINTED = 0.33;

function oklab(color: string) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function channels(light: number, a: number, b: number) {
  const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

export function onDark(color: string): string {
  const [light, a, b] = oklab(color);
  const chroma = Math.hypot(a, b);
  const vivid = Math.min(1, Math.max(0, (chroma - 0.08) / 0.1));
  const turned = Math.max(DARKEST + (LIGHTEST - DARKEST) * Math.max(0, 1 - light) ** 0.55, TINTED * Math.min(1, chroma / 0.03));
  const next = Math.max(turned, turned + (VIVID - turned) * vivid);
  let scale = chroma < 0.001 ? 0 : Math.min(1.7, 0.17 / chroma);
  let rgb = channels(next, a * scale, b * scale);
  while (scale > 0.01 && rgb.some((value) => value < -0.001 || value > 1.001)) {
    scale *= 0.95;
    rgb = channels(next, a * scale, b * scale);
  }
  const hex = (value: number) => {
    const part = Math.min(1, Math.max(0, value));
    return Math.round(255 * (part <= 0.0031308 ? part * 12.92 : 1.055 * part ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0");
  };
  return `#${rgb.map(hex).join("")}`;
}

export function recolor(svg: Element, ink: string, ground: string, dark: boolean) {
  for (const element of [svg, ...svg.querySelectorAll("*")])
    for (const name of ["fill", "stroke", "stop-color"]) {
      const given = element.getAttribute(name)?.trim().toLowerCase() ?? "";
      const color = NAMES[given] ?? given.replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
      if (!/^#[\da-f]{6}$/.test(color)) continue;
      element.setAttribute(name, color === NAMES.black ? ink : color === NAMES.white ? ground : dark ? onDark(color) : color);
    }
  if (!svg.hasAttribute("fill")) svg.setAttribute("fill", ink);
}

export function frameOf(svg: Element): [number, number, number, number] | null {
  const [x, y, width, height] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  return width > 0 && height > 0 ? [x - SHIFT - EDGE, y - SHIFT - EDGE, width + 2 * EDGE, height + 2 * EDGE] : null;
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
  const frame = frameOf(svg);
  if (!frame) throw new Error("No picture");
  const [width, height] = [frame[2] * POINT, frame[3] * POINT];
  svg.setAttribute("viewBox", frame.join(" "));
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
