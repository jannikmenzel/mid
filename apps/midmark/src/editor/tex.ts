type Render = (source: string, target: HTMLElement, block: boolean) => void;

let loading: Promise<Render> | null = null;
let ready: Render | null = null;

const MACROS = {
  "\\array": "\\begin{matrix}#1\\end{matrix}",
  "\\ohm": "\\Omega",
  "\\micro": "\\mu",
  "\\textvisiblespace": "\\text{\\char\"2423}",
  "\\degree": "^\\circ",
  "\\celsius": "{}^\\circ\\mathrm{C}",
};

const repair = (source: string) =>
  source
    .replace(/([_^])\s*\\limits\s*(?=\{)/g, "\\limits$1")
    .replace(/([_^])\s*(\\(?:max|min|sup|inf|lim|log|ln|exp|sin|cos|tan|det|dim|ker|gcd|deg|arg))(?![a-zA-Z])/g, "$1{$2}")
    .replace(/\\begin\{array\}\s*(?![\s{[])\S/g, "\\begin{array}{cccccccccccc}");

const NUMBERED = /\\begin\{(align|gather|equation|alignat)(\*?)\}/;

export const loadTex = () =>
  (loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([{ default: katex }]) =>
      (ready = (source, target, block) =>
        katex.render(repair(source), target, { displayMode: block || NUMBERED.test(source), throwOnError: false, output: "html", strict: "ignore", maxSize: 40, maxExpand: 5000, macros: { ...MACROS } })),
    (e) => {
      loading = null;
      throw e;
    },
  ));

export function drawTex(source: string, target: HTMLElement, block: boolean, done?: () => void) {
  if (ready) {
    try {
      ready(source, target, block);
    } catch {
      target.textContent = source;
    }
    return;
  }
  target.textContent = source;
  loadTex().then(
    () => {
      drawTex(source, target, block);
      done?.();
    },
    () => undefined,
  );
}
