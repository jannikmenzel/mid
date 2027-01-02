import core from "node-tikzjax/tex/core.dump.gz?inline";
import files from "node-tikzjax/tex/tex_files.tar.gz?inline";
import program from "node-tikzjax/tex/tex.wasm.gz?inline";
import { beforeAll, expect, it } from "vitest";
import { frameOf, onDark, recolor } from "./tikz";
import { documentOf, renderTikz, startEngine, type Engine } from "./tikzEngine";

let engine: Engine;

beforeAll(async () => {
  engine = await startEngine({ core, program, files });
});

const svgOf = (html: string) => new DOMParser().parseFromString(html, "text/html").querySelector("svg")!;

it("draws an automaton with libraries", async () => {
  const { html, error } = await renderTikz(
    engine,
    "\\usetikzlibrary{automata, positioning}\n\\begin{document}\n\\begin{tikzpicture}\n\\node[state, initial] (a) {$q_0$};\n\n\\node[state, accepting] (b) [right=of a] {Tür};\n\\path[->] (a) edge node[above] {$1$} (b);\n\\end{tikzpicture}\n\\end{document}\n",
  );
  expect(error).toBeUndefined();
  const svg = svgOf(html);
  expect(svg.querySelectorAll("path").length).toBeGreaterThan(4);
  expect(svg.textContent).toContain("q");
  expect(svg.querySelector('[font-family="cmmi10"]')).not.toBeNull();
});

it("loads packages and adds the document around a bare picture", async () => {
  const circuit = await renderTikz(engine, "\\usepackage{circuitikz}\n\\begin{document}\n\\begin{circuitikz}\\draw (0,0) to[R] (2,0);\\end{circuitikz}\n\\end{document}");
  expect(circuit.error).toBeUndefined();
  expect(documentOf("\\documentclass{standalone}\n\n\\begin{tikzpicture}")).toBe("\\begin{document}\n\\begin{tikzpicture}\n\\end{document}");
});

it("names the error and works again after it", async () => {
  await expect(renderTikz(engine, "\\begin{document}\n\\usepackage{nothing}\n\\end{document}")).rejects.toThrow(/.+/);
  const { error, html } = await renderTikz(engine, "\\begin{tikzpicture}\\draw (0,0) -- (1,1); \\nope\\end{tikzpicture}");
  expect(error).toBe("Undefined control sequence.");
  expect(html).toContain("<svg");
  expect((await renderTikz(engine, "\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}")).error).toBeUndefined();
});

it("keeps signs in formulas", async () => {
  const { html } = await renderTikz(engine, "\\begin{tikzpicture}\\node {$x_{i<n}$};\\end{tikzpicture}");
  expect([...svgOf(html).querySelectorAll("text")].map((text) => text.textContent)).toEqual(["x", "i<n"]);
});

it("takes black and white from the theme and darkens light areas", () => {
  const svg = svgOf('<svg><path stroke="#000" fill="#fff"/><path fill="#f00"/><path fill="#b3b3ff"/></svg>');
  recolor(svg, "#eee", "#111", true);
  expect(svg.getAttribute("fill")).toBe("#eee");
  const [first, second, third] = svg.querySelectorAll("path");
  expect([first.getAttribute("stroke"), first.getAttribute("fill"), second.getAttribute("fill"), third.getAttribute("fill")]).toEqual(["#eee", "#111", onDark("#ff0000"), onDark("#b3b3ff")]);
});

it("keeps colors readable on a dark page", () => {
  const light = (color: string) =>
    [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255).reduce((sum, value, i) => sum + [0.2126, 0.7152, 0.0722][i] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4), 0);
  const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const strong of ["#ff0000", "#0000ff", "#00ff00", "#ff8000", "#ffff00", "#bf0040", "#008080"]) expect(contrast(onDark(strong), "#0d0d0d"), strong).toBeGreaterThan(5);
  for (const tint of ["#ffd9d9", "#ffe6cc", "#d9d9ff", "#d9ffd9", "#ffffe6", "#e6ffff", "#e6e6e6"]) {
    expect(contrast(onDark(tint), "#0d0d0d"), tint).toBeGreaterThan(1.35);
    expect(contrast(onDark(tint), "#eeeeee"), tint).toBeGreaterThan(4.5);
  }
});

it("keeps the color of text that is mixed from print colors", async () => {
  const { html, error } = await renderTikz(engine, "\\begin{tikzpicture}\\node[cyan] {a};\\node[yellow!50] at (1,0) {b};\\node[red] at (2,0) {c};\\end{tikzpicture}");
  expect(error).toBeUndefined();
  expect([...svgOf(html).querySelectorAll("text")].map((text) => text.getAttribute("fill"))).toEqual(["#00ffff", "#ffff80", "#ff0000"]);
});

it("leaves room for the lines at the edge", async () => {
  for (const line of [0.4, 4]) {
    const { html } = await renderTikz(engine, `\\begin{tikzpicture}\\draw[line width=${line}pt] (0,0) rectangle (2,1);\\end{tikzpicture}`);
    const svg = svgOf(html);
    const [x, y, width, height] = frameOf(svg)!;
    const [left, bottom] = /translate\(([^)]+)\)/.exec(svg.querySelector("g")!.getAttribute("transform")!)![1].split(",").map(Number);
    const points = [...svg.querySelector("path")!.getAttribute("d")!.matchAll(/([\d.]+) ([\d.]+)/g)].map(([, a, b]) => [left + Number(a), bottom - Number(b)]);
    const [across, down] = [0, 1].map((at) => points.map((point) => point[at]));
    for (const [start, size, values] of [[x, width, across], [y, height, down]] as const) {
      expect(Math.min(...values) - line / 2 - start).toBeCloseTo(1, 1);
      expect(start + size - Math.max(...values) - line / 2).toBeCloseTo(1, 1);
    }
  }
});
