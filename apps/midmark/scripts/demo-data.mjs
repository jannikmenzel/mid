import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const out = process.argv[2];
if (!out) {
  console.error("usage: node scripts/demo-data.mjs <path/to/new/folder>");
  process.exit(1);
}
if (existsSync(out) && readdirSync(out).length) {
  console.error(`${out} is not empty`);
  process.exit(1);
}

const FENCE = "```";

function pdf(pages) {
  const objects = [];
  const add = (body) => objects.push(body);
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  pages.forEach(({ title, lines }, i) => {
    const text = [`0.16 0.13 0.3 rg 0 0 640 360 re f 0.7 0.64 0.97 rg 48 236 56 4 re f 1 1 1 rg BT /F1 34 Tf 48 258 Td (${title}) Tj ET`, ...lines.map((line, n) => `BT /F1 17 Tf 48 ${196 - n * 30} Td (${line}) Tj ET`)].join("\n");
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 360] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let file = "%PDF-1.4\n";
  const places = objects.map((body, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const start = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}

const files = {
  "Physics/Oscillations.md": `#physics/mechanics

A mass on a spring is the simplest thing that swings. Everything else in this course builds on it, from the [[Pendulum]] to [[Waves]].

## The equation

With the spring constant $k$ and the mass $m$, Newton gives

$$
m\\ddot{x} + kx = 0 \\quad\\Rightarrow\\quad x(t) = A\\cos(\\omega t + \\varphi), \\qquad \\omega = \\sqrt{\\frac{k}{m}}
$$

> [!tip] Good to know
> The period $T = 2\\pi\\sqrt{m/k}$ does not depend on the amplitude $A$.

## Three kinds of damping

| Damping | Condition | What you see |
| --- | :-: | --- |
| Weak | $\\delta < \\omega_0$ | swings, slowly fading |
| Critical | $\\delta = \\omega_0$ | back to rest the fastest |
| Strong | $\\delta > \\omega_0$ | creeps back |

## Before the exam

- [x] Derive the equation once by hand
- [x] Damping table
- [ ] Resonance curve
- [ ] Problem sheet 4
`,
  "Physics/Pendulum.md": `#physics/mechanics

For small angles $\\sin\\vartheta \\approx \\vartheta$, and the pendulum behaves like the spring in [[Oscillations]]:

$$
\\omega = \\sqrt{\\frac{g}{\\ell}}
$$

## Measured in the lab

| Length in m | Period in s | $g$ in m/s² |
| --: | --: | --: |
| 0.40 | 1.27 | 9.79 |
| 0.80 | 1.79 | 9.86 |
| 1.20 | 2.20 | 9.79 |
`,
  "Physics/Waves.md": `#physics/waves

Many coupled [[Oscillations]] make a wave. Slides of the lecture:

![[Waves.pdf]]
`,
  "Physics/Problem sheet 4.md": `#physics

## Driven oscillator

A motor pulls at the spring from [[Oscillations]]. After a while only its frequency is left:

$$
\\begin{aligned}
m\\ddot{x} + b\\dot{x} + kx &= F_0 \\cos(\\Omega t) \\\\
A(\\Omega) &= \\frac{F_0/m}{\\sqrt{(\\omega_0^2 - \\Omega^2)^2 + (2\\delta\\Omega)^2}}
\\end{aligned}
$$

## Coupled pendulums

Two equal pendulums joined by a spring swing in step or against each other:

$$
\\omega_1 = \\omega_0
$$

How was it? [ ] easy | [x] fine | [ ] hard
`,
  "Computing/Binary search.md": `#computing/algorithms

Halves a ==sorted== list with every step, so it needs $\\mathcal{O}(\\log n)$ steps.

${FENCE}rust
fn find(list: &[i32], wanted: i32) -> Option<usize> {
    let (mut low, mut high) = (0, list.len());
    while low < high {
        let middle = low + (high - low) / 2;
        match list[middle].cmp(&wanted) {
            Ordering::Equal => return Some(middle),
            Ordering::Less => low = middle + 1,
            Ordering::Greater => high = middle,
        }
    }
    None
}
${FENCE}

${FENCE}mermaid
graph LR
  A[Look at the middle] --> B{Found?}
  B -->|yes| C[Done]
  B -->|too small| D[Right half]
  B -->|too large| E[Left half]
  D --> A
  E --> A
${FENCE}

Compare with [[Sorting]].
`,
  "Computing/Sorting.md": "#computing/algorithms\n\n| Name | Average | Worst | Stable |\n| --- | --- | --- | :-: |\n| Merge sort | $n \\log n$ | $n \\log n$ | yes |\n| Quicksort | $n \\log n$ | $n^2$ | no |\n| Insertion sort | $n^2$ | $n^2$ | yes |\n",
  "Garden/Raised bed.md": "#garden\n\n1. Branches at the bottom\n2. Leaves and turf\n3. Compost\n4. Soil\n\nWhat goes in is in the [[Sowing plan]].\n",
  "Garden/Sowing plan.md": "#garden #2027\n\n| Month | Inside | Outside |\n| --- | --- | --- |\n| March | Tomatoes, peppers | Radishes |\n| April | Pumpkin | Carrots, peas |\n| May | - | Beans, [[Raised bed\\|everything else]] |\n",
  "Reading list.md": "#books\n\n- [x] The Left Hand of Darkness\n- [ ] Middlemarch\n- [ ] Gödel, Escher, Bach\n",
  "Templates/Lecture.md": "{{date:dddd, D MMMM YYYY}}\n\n# {{title}}\n\n## Questions\n\n- [ ] \n",
};

const names = Object.keys(files);
names.forEach((name, i) => {
  const path = join(out, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, files[name]);
  const at = new Date(Date.now() - i * i * 5_400_000);
  utimesSync(path, at, at);
});
mkdirSync(join(out, "Media"), { recursive: true });
writeFileSync(
  join(out, "Media/Waves.pdf"),
  pdf([
    { title: "Waves", lines: ["A disturbance that travels", "Transverse and longitudinal", "Energy moves, matter stays"] },
    { title: "The wave equation", lines: ["Speed = wavelength x frequency", "Sound in air: 343 m/s"] },
  ]),
);
console.log(`${names.length} notes in ${out}`);
