export const CHART_TONES = ["ember", "teal", "warn", "violet", "pos", "info"];

let loading: Promise<typeof import("mermaid").default> | null = null;
let count = 0;
let queue: Promise<unknown> = Promise.resolve();
const drawn = new Map<string, Picture>();

const read = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
const long = (color: string) => (color.length === 4 ? color.replace(/[^#]/g, "$&$&") : color);
const channels = (color: string) => [1, 3, 5].map((at) => parseInt(long(color).slice(at, at + 2), 16));

export function blend(color: string, ground: string, share: number): string {
  const below = channels(ground);
  return `#${channels(color).map((value, i) => Math.round(value * share + below[i] * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

export function themeOf(dark: boolean, token = read): Record<string, unknown> {
  const [ground, text, muted, subtle, line] = ["panel", "fg", "muted", "subtle", "line"].map(token);
  const tones = CHART_TONES.map(token);
  const soft = (color: string) => blend(color, ground, dark ? 0.24 : 0.14);
  const edge = (color: string) => blend(color, ground, 0.7);
  const [ember, teal, warn] = tones;
  const each = (count: number, name: (i: number) => string, color: (tone: string) => string) => Object.fromEntries(Array.from({ length: count }, (_, i) => [name(i), color(tones[i % tones.length])]));
  return {
    darkMode: dark,
    background: ground,
    textColor: text,
    lineColor: muted,
    primaryColor: soft(ember),
    primaryBorderColor: edge(ember),
    primaryTextColor: text,
    secondaryColor: soft(teal),
    secondaryBorderColor: edge(teal),
    secondaryTextColor: text,
    tertiaryColor: subtle,
    tertiaryBorderColor: line,
    tertiaryTextColor: text,
    noteBkgColor: soft(warn),
    noteBorderColor: edge(warn),
    noteTextColor: text,
    edgeLabelBackground: ground,
    ...each(12, (i) => `pie${i + 1}`, String),
    pieStrokeColor: ground,
    pieOuterStrokeColor: ground,
    pieOpacity: "1",
    pieSectionTextColor: ground,
    pieTitleTextColor: text,
    pieLegendTextColor: text,
    ...each(8, (i) => `git${i}`, String),
    ...each(8, (i) => `gitBranchLabel${i}`, () => ground),
    ...each(12, (i) => `cScale${i}`, soft),
    ...each(12, (i) => `cScalePeer${i}`, edge),
    ...each(12, (i) => `cScaleInv${i}`, edge),
    ...each(12, (i) => `cScaleLabel${i}`, () => text),
    taskBkgColor: soft(ember),
    taskBorderColor: edge(ember),
    taskTextColor: text,
    taskTextDarkColor: text,
    taskTextLightColor: text,
    taskTextOutsideColor: text,
    activeTaskBkgColor: soft(teal),
    activeTaskBorderColor: edge(teal),
    doneTaskBkgColor: subtle,
    doneTaskBorderColor: line,
    critBkgColor: edge(ember),
    critBorderColor: ember,
    gridColor: line,
    todayLineColor: ember,
    sectionBkgColor: subtle,
    altSectionBkgColor: ground,
    sectionBkgColor2: subtle,
    xyChart: { backgroundColor: ground, titleColor: text, plotColorPalette: tones.join(","), ...Object.fromEntries(["x", "y"].flatMap((axis) => [[`${axis}AxisLabelColor`, muted], [`${axis}AxisTitleColor`, text], [`${axis}AxisTickColor`, line], [`${axis}AxisLineColor`, line]])) },
  };
}

export interface Picture {
  url: string;
  width: number;
  height: number;
}

const load = () => (loading ??= import("mermaid").then(({ default: mermaid }) => mermaid, (e) => {
  loading = null;
  throw e;
}));

function sizeOf(svg: string): { width: number; height: number } {
  const [, , width, height] = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "").split(/[\s,]+/).map(Number);
  return width > 0 && height > 0 ? { width: Math.ceil(width), height: Math.ceil(height) } : { width: 600, height: 300 };
}

async function draw(source: string, dark: boolean): Promise<Picture> {
  const mermaid = await load();
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", themeVariables: themeOf(dark), fontFamily: "system-ui, sans-serif", suppressErrorRendering: true });
  const { svg } = await mermaid.render(`diagram-${++count}`, source);
  const size = sizeOf(svg);
  const sized = svg.replace(/^<svg\b[^>]*>/, (tag) => tag.replace(/ (?:width|height)="[^"]*"/g, "").replace("<svg", `<svg width="${size.width}" height="${size.height}"`));
  return { ...size, url: URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" })) };
}

export function drawMermaid(source: string, dark: boolean): Promise<Picture> {
  const key = `${dark}:${source}`;
  const known = drawn.get(key);
  if (known) return Promise.resolve(known);
  const next = queue.then(() => draw(source, dark));
  queue = next.catch(() => {});
  return next.then((picture) => {
    drawn.set(key, picture);
    if (drawn.size > 40) {
      const [oldest] = drawn;
      URL.revokeObjectURL(oldest[1].url);
      drawn.delete(oldest[0]);
    }
    return picture;
  });
}
