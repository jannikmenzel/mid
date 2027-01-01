import core from "node-tikzjax/tex/core.dump.gz?inline";
import files from "node-tikzjax/tex/tex_files.tar.gz?inline";
import program from "node-tikzjax/tex/tex.wasm.gz?inline";
import { beforeAll, expect, it } from "vitest";
import { recolor } from "./tikz";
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
  expect([first.getAttribute("stroke"), first.getAttribute("fill"), second.getAttribute("fill"), third.getAttribute("fill")]).toEqual(["#eee", "#111", "#ff0000", "#00004c"]);
});
