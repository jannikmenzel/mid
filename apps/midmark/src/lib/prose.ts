const SHORTEST = 240;
const GERMAN = new Set(["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "mit", "von", "zu", "für", "auf", "den", "dem", "des", "im", "sich", "auch", "werden", "wird", "sind", "als", "oder"]);
const ENGLISH = new Set(["the", "and", "is", "of", "to", "a", "that", "for", "with", "are", "this", "be", "or", "as", "it", "by", "from", "on", "not", "which", "can"]);

export function proseOf(line: string): { lang: string | null } | null {
  if (line.includes("$$")) return null;
  const text = line
    .replace(/`[^`]*`|\$[^$]*\$|https?:\/\/\S+/g, " ")
    .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]|\[([^\]]*)\]\([^)]*\)/g, "$1$2")
    .trim();
  if (text.length < SHORTEST) return null;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.join(" ").length < text.length * 0.8) return null;
  const count = (known: Set<string>) => words.filter((word) => known.has(word)).length;
  const [german, english] = [count(GERMAN), count(ENGLISH)];
  return { lang: german === english ? null : german > english ? "de" : "en" };
}
