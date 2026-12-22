#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";

const config = JSON.parse(readFileSync(resolve(process.argv[2] ?? "sky.json"), "utf8"));
const out = resolve(process.argv[3] ?? "public");
const THEMES = { dark: config.dark, light: config.light };
const SUN = config.sun ?? [0.76, 0.02];
const SHIFT = config.shift ?? [0, 0];
const WIDTH = 960;
const HEIGHT = 400;


const fract = (x) => x - Math.floor(x);
const hash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (x) => Math.min(1, Math.max(0, x));
const step = (a, b, x) => smooth(clamp((x - a) / (b - a)));
const mix = (a, b, t) => a + (b - a) * t;

function corner(xi, yi, x, y) {
  const angle = hash(xi, yi) * Math.PI * 2;
  return Math.cos(angle) * (x - xi) + Math.sin(angle) * (y - yi);
}

function noise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smooth(x - xi);
  const v = smooth(y - yi);
  const top = mix(corner(xi, yi, x, y), corner(xi + 1, yi, x, y), u);
  const bottom = mix(corner(xi, yi + 1, x, y), corner(xi + 1, yi + 1, x, y), u);
  return mix(top, bottom, v) * 0.72 + 0.5;
}

function fbm(x, y, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x, y);
    const nx = x * 1.62 - y * 1.18 + 7.3;
    y = x * 1.18 + y * 1.62 + 2.9;
    x = nx;
    amp *= 0.46;
  }
  return sum;
}

const LINEAR = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const LAB = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const FROM_LAB = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];
const FROM_LINEAR = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];
const apply = (matrix, v) => matrix.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
const toLab = (rgb) => apply(LAB, apply(LINEAR, rgb.map((c) => (c / 255) ** 2.2)).map(Math.cbrt));
const toRgb = (lab) => apply(FROM_LINEAR, apply(FROM_LAB, lab).map((c) => c ** 3)).map((c) => clamp(c) ** (1 / 2.2) * 255);

function band(colors, t) {
  const at = clamp(t) * (colors.length - 1);
  const i = Math.min(Math.floor(at), colors.length - 2);
  return colors[i].map((c, k) => mix(c, colors[i + 1][k], smooth(at - i)));
}

function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function png(width, height, channels, data) {
  const chunk = (type, body) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const tagged = Buffer.concat([Buffer.from(type), body]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(tagged));
    return Buffer.concat([head, tagged, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 4;
  const rows = Buffer.alloc((width * channels + 1) * height);
  for (let y = 0; y < height; y++) {
    data.copy(rows, y * (width * channels + 1) + 1, y * width * channels, (y + 1) * width * channels);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function renderSky(theme) {
  const data = Buffer.alloc(WIDTH * HEIGHT * 4);
  const bands = theme.bands?.map(toLab);
  for (let py = 0; py < HEIGHT; py++) {
    for (let px = 0; px < WIDTH; px++) {
      const u = px / (WIDTH - 1);
      const v = py / (HEIGHT - 1);
      const x = u * 2.2 + SHIFT[0];
      const y = v * 2.6 + SHIFT[1];
      const qx = fbm(x + 1.7, y + 9.2, 3);
      const qy = fbm(x + 8.3, y + 2.8, 3);
      const cloud = step(0.3, 0.68, fbm(x + 1.15 * qx, y + 1.15 * qy));
      const billow = step(0.32, 0.66, fbm(x * 0.8 + 0.9 * qy + 4.1, y * 0.8 + 0.9 * qx + 7.7, 3));

      const dx = (u - SUN[0]) / 0.46;
      const dy = (v - SUN[1]) / 0.5;
      const glow = Math.exp(-(dx * dx + dy * dy)) * (0.4 + 0.75 * cloud);
      const flush = Math.exp(-(dx * dx * 0.42 + dy * dy * 0.62)) * (0.45 + 0.55 * billow);

      const fade = 1 - step(0.16, 0.96, v + (0.5 - cloud) * 0.34);
      const body = 0.5 + 0.5 * cloud;
      const alpha = clamp(fade * body * theme.strength);

      const at = (py * WIDTH + px) * 4;
      if (bands) {
        const color = band(bands, u + (qx - 0.5) * 0.45 + (v - 0.2) * 0.12);
        toRgb(color.map((c) => c * mix(theme.depth, 1, cloud))).forEach((c, i) => (data[at + i] = Math.round(c)));
        data[at + 3] = Math.round(alpha * 255);
        continue;
      }

      const base = theme.cold.map((c, i) => mix(c, theme.mid[i], cloud * 0.9));
      const dusk = base.map((c, i) => mix(c, theme.rose[i], clamp(flush * 1.05)));
      const color = dusk.map((c, i) => mix(c, theme.warm[i], clamp(glow * theme.warmth)));

      data[at] = Math.round(color[0]);
      data[at + 1] = Math.round(color[1]);
      data[at + 2] = Math.round(color[2]);
      data[at + 3] = Math.round(alpha * 255);
    }
  }
  return png(WIDTH, HEIGHT, 4, data);
}


const tmp = mkdtempSync(join(tmpdir(), "mid-sky-"));
try {
  for (const [name, theme] of Object.entries(THEMES)) {
    const source = join(tmp, `${name}.png`);
    writeFileSync(source, renderSky(theme));
    execFileSync("cwebp", ["-quiet", "-q", "96", "-alpha_q", "100", "-m", "6", source, "-o", join(out, `sky-${name}.webp`)]);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
