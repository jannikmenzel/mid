export type Os = "macos" | "windows" | "linux" | "android";

export type Variant = "apple" | "intel" | "setup" | "msi" | "appimage" | "deb" | "rpm" | "apk";

export type Download = { os: Os; variant: Variant; file: string; url: string };

export type Release = { version: string; date: string | null; downloads: Download[] };

export const REPO = "https://github.com/jannikmenzel/mid";
export const SUPPORT = "https://buymeacoffee.com/jannikmenzel";
const DOWNLOADS = `${REPO}/releases/download/`;
const ASSET = /^[\w.+-]+\/[\w.+@-]+$/;

const FROM_PLATFORM: [Os, Variant, string][] = [
  ["windows", "setup", "windows-x86_64-nsis"],
  ["windows", "msi", "windows-x86_64-msi"],
  ["linux", "appimage", "linux-x86_64-appimage"],
  ["linux", "deb", "linux-x86_64-deb"],
  ["linux", "rpm", "linux-x86_64-rpm"],
  ["android", "apk", "android-aarch64"],
];

const DMG: [Variant, string, string][] = [
  ["apple", "darwin-aarch64", "aarch64"],
  ["intel", "darwin-x86_64", "x64"],
];

export function releasesUrl(slug: string): string {
  return `${REPO}/releases?q=${slug}&expanded=true`;
}

function urlOf(platforms: Record<string, unknown>, key: string): string | null {
  const entry = platforms[key];
  if (typeof entry !== "object" || entry === null) return null;
  const url = (entry as { url?: unknown }).url;
  if (typeof url !== "string" || !url.startsWith(DOWNLOADS) || url.includes("..")) return null;
  return ASSET.test(url.slice(DOWNLOADS.length)) ? url : null;
}

function download(os: Os, variant: Variant, url: string): Download {
  return { os, variant, url, file: url.slice(url.lastIndexOf("/") + 1) };
}

export function parseRelease(name: string, data: unknown): Release | null {
  if (typeof data !== "object" || data === null) return null;
  const { version, pub_date, platforms } = data as Record<string, unknown>;
  if (typeof version !== "string" || !/^[\w.+-]+$/.test(version)) return null;
  if (typeof platforms !== "object" || platforms === null) return null;
  const table = platforms as Record<string, unknown>;

  const downloads: Download[] = [];
  for (const [variant, key, arch] of DMG) {
    const url = urlOf(table, key);
    if (url) downloads.push(download("macos", variant, `${url.slice(0, url.lastIndexOf("/"))}/${name}_${version}_${arch}.dmg`));
  }
  for (const [os, variant, key] of FROM_PLATFORM) {
    const url = urlOf(table, key);
    if (url) downloads.push(download(os, variant, url));
  }
  if (downloads.length === 0) return null;

  const date = typeof pub_date === "string" && /^\d{4}-\d{2}-\d{2}/.test(pub_date) ? pub_date.slice(0, 10) : null;
  return { version, date, downloads };
}
