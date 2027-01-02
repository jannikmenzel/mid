export const fold = (path: string) => path.normalize("NFC").toLowerCase();
export const isNote = (path: string) => /\.md$/i.test(path);
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const titleOf = (path: string) => nameOf(path).replace(/\.md$/i, "");
export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

const bare = (path: string) => fold(path.replace(/^\/+/, "")).replace(/\.md$/, "");
const depth = (path: string) => path.split("/").length;

function relative(source: string, name: string): string {
  const parts = folderOf(source).split("/").filter(Boolean);
  for (const part of name.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

function way(source: string, path: string): string {
  const own = folderOf(source).split("/").filter(Boolean);
  const other = path.split("/");
  let shared = 0;
  while (shared < own.length && shared < other.length - 1 && own[shared] === other[shared]) shared++;
  return "../".repeat(own.length - shared) + other.slice(shared).join("/");
}

export interface Target {
  name: string;
  heading: string | null;
  label: string | null;
}

export function readTarget(inner: string): Target {
  const bar = inner.search(/\\?\|/);
  const place = bar < 0 ? inner : inner.slice(0, bar);
  const label = bar < 0 ? null : inner.slice(bar).replace(/^\\?\|/, "").trim() || null;
  const hash = place.indexOf("#");
  return { name: (hash < 0 ? place : place.slice(0, hash)).trim(), heading: hash < 0 ? null : place.slice(hash + 1).trim() || null, label };
}

export class Places {
  private readonly names = new Map<string, string[]>();

  constructor(paths: readonly string[] = []) {
    for (const path of paths) {
      const key = fold(titleOf(path));
      const known = this.names.get(key);
      if (known) known.push(path);
      else this.names.set(key, [path]);
    }
    for (const places of this.names.values())
      places.sort((a, b) => Number(!isNote(a)) - Number(!isNote(b)) || depth(a) - depth(b) || (fold(a) < fold(b) ? -1 : 1));
  }

  resolve(source: string, name: string): string | null {
    const places = this.names.get(fold(titleOf(name.replace(/\/+$/, ""))));
    if (!places) return null;
    const wanted = bare(name);
    const near = bare(relative(source, name));
    return places.find((path) => bare(path) === near) ?? places.find((path) => bare(path) === wanted) ?? places.find((path) => bare(path).endsWith(`/${wanted}`)) ?? null;
  }

  shortest(source: string, path: string): string {
    const whole = path.replace(/\.md$/i, "");
    return [nameOf(whole), whole].find((name) => this.resolve(source, name) === path) ?? way(source, whole);
  }
}

export const isAddress = (text: string) => /^[a-z][\w+.-]*:/i.test(text);
export const addressOf = (text: string) => (isAddress(text) ? text : (/^[^/\s]+@[^/\s]+$/.test(text) ? "mailto:" : "https://") + text);
export const headingOf = (url: string) => /#(.*)$/.exec(url)?.[1] || null;

export function decodeTarget(url: string): string {
  const plain = url.replace(/^<|>$/g, "").replace(/[#?].*$/, "");
  try {
    return decodeURIComponent(plain);
  } catch {
    return plain;
  }
}
