import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const site = fileURLToPath(new URL("..", import.meta.url));
const config = JSON.parse(readFileSync(`${site}/sky.json`, "utf8"));
const WIDTH = 1600;
const HEIGHT = 900;

const mix = (a, b, t) => a + (b - a) * t;

function fold(x, y) {
  const bend = 0.3 * Math.sin(1.7 * x + 0.6) + 0.1 * Math.sin(3.1 * x - 1.4 * y + 2.1);
  const across = y * 1.1 - x * 0.62 + bend;
  const wide = Math.sin(6.4 * across + 0.8 * Math.sin(1.3 * x + 0.4));
  const fine = Math.sin(13.5 * across + 1.8 * x + 1.2);
  const reach = 0.5 + 0.5 * Math.sin(1.5 * x - 2.1 * y - 0.9);
  return 0.5 + 0.5 * (0.72 * wide + 0.28 * fine) * (0.45 + 0.55 * reach);
}

function render({ from, to, curve }) {
  const data = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let py = 0; py < HEIGHT; py++) {
    for (let px = 0; px < WIDTH; px++) {
      const color = mix(from, to, fold(px / HEIGHT, py / HEIGHT) ** curve) + Math.random() - 0.5;
      const at = (py * WIDTH + px) * 3;
      data.fill(Math.round(Math.min(255, Math.max(0, color))), at, at + 3);
    }
  }
  return Buffer.concat([Buffer.from(`P6\n${WIDTH} ${HEIGHT}\n255\n`), data]);
}

for (const name of ["dark", "light"]) {
  execFileSync("cwebp", ["-quiet", "-q", "88", "-m", "6", "-o", `${site}/src/assets/sky-${name}.webp`, "--", "-"], {
    input: render(config[name]),
  });
}
