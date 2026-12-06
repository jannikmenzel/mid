import de from "./de.json";
import en from "./en.json";

export const languages = { de: "Deutsch", en: "English" } as const;

export type Lang = keyof typeof languages;

export const defaultLang: Lang = "de";

const ui: Record<Lang, unknown> = { de, en };

export function langFromUrl(url: URL): Lang {
  return url.pathname.split("/")[1] === "en" ? "en" : defaultLang;
}

export function getLocalizedPath(lang: Lang, path = "/"): string {
  const [base, hash] = path.split("#");
  const suffix = hash ? `#${hash}` : "";
  const plain = base.replace(/^\/en(\/|$)/, "/") || "/";
  return `${lang === defaultLang ? plain : `/en${plain}`}${suffix}`;
}

function lookup(lang: Lang, key: string): unknown {
  return key.split(".").reduce<unknown>((value, k) => (value as Record<string, unknown> | undefined)?.[k], ui[lang]);
}

export function t(lang: Lang, key: string): string {
  const value = lookup(lang, key);
  if (typeof value !== "string") throw new Error(`Missing translation "${key}" for "${lang}"`);
  return value;
}
