import { api } from "./api";
import { applyTo, formatNote } from "./format";

export interface Result {
  changed: number;
  failed: string[];
}

export function formatText(text: string): string {
  const windows = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
  const inner = windows ? text.replace(/\r\n/g, "\n") : text;
  const changes = formatNote(inner);
  if (changes.empty) return text;
  const next = applyTo(inner, changes);
  return windows ? next.replace(/\n/g, "\r\n") : next;
}

export async function formatAll(paths: string[], onStep: (done: number) => void): Promise<Result> {
  const result: Result = { changed: 0, failed: [] };
  for (const [at, path] of paths.entries()) {
    try {
      const { text, version } = await api.readNote(path);
      const next = formatText(text);
      if (next !== text) {
        await api.keepVersion(path, text);
        if ((await api.saveNote(path, next, version)).saved) result.changed++;
        else result.failed.push(path);
      }
    } catch {
      result.failed.push(path);
    }
    onStep(at + 1);
  }
  return result;
}
