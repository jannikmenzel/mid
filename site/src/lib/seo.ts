import { getLocalizedPath, type Lang, languages, t } from "../i18n/ui";
import { REPO, releasesUrl } from "./downloads";

export const SITE = new URL("https://mid.jannikmenzel.me");

export const SITE_NAME = "Midas | Midnight | Midori | Midashi | Midmark";

export type AppSeo = {
  slug: "midas" | "midnight" | "midori" | "midashi" | "midmark";
  name: string;
  category: string;
  released: boolean;
  areas: { id: string }[];
  faq: string[];
};

type Node = Record<string, unknown>;

type Graph = { "@context": string; "@graph": Node[] };

const langs = Object.keys(languages) as Lang[];

const AUTHOR = {
  "@type": "Person",
  name: "Jannik Menzel",
  url: "https://www.jannikmenzel.me",
  sameAs: ["https://github.com/jannikmenzel"],
};

const SUMMARY =
  "Five local-first, open source apps by Jannik Menzel. Midas is personal finance for phone and desktop, Midnight is bookkeeping for freelancers in Germany, Midori is a diary for nutrition, fitness and sleep, Midashi is for notes, tasks and projects as linked pages, Midmark is for Markdown notes in a folder.";

const PRIVACY =
  "None of the apps has an account, a server or tracking. The data stays on your own devices. They only go online for updates, an optional sync through a WebDAV folder you choose, bank sync, Wealthfolio, PayPal receipts from your mailbox, prices and inflation in Midas and the product database in Midori. All are licensed under AGPL-3.0.";

function url(site: URL, lang: Lang, path: string): string {
  return new URL(getLocalizedPath(lang, path), site).href;
}

export function sitemap(site: URL, paths: string[]): string {
  const entries = paths.flatMap((path) => {
    const links = [
      ...langs.map((lang) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${url(site, lang, path)}"/>`),
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${url(site, "de", path)}"/>`,
    ];
    return langs.map((lang) => ["  <url>", `    <loc>${url(site, lang, path)}</loc>`, ...links, "  </url>"].join("\n"));
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    "</urlset>",
    "",
  ].join("\n");
}

function application(app: AppSeo, lang: Lang, site: URL): Node {
  return {
    "@type": "SoftwareApplication",
    name: app.name,
    url: url(site, lang, `/${app.slug}/`),
    description: t(lang, `apps.${app.slug}.description`),
    applicationCategory: app.category,
    operatingSystem: t(lang, `apps.${app.slug}.platforms`),
  };
}

export function appData(app: AppSeo, lang: Lang, site: URL, screenshot: string): Graph {
  const key = (path: string) => t(lang, `apps.${app.slug}.${path}`);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        ...application(app, lang, site),
        inLanguage: langs,
        isAccessibleForFree: true,
        license: "https://www.gnu.org/licenses/agpl-3.0.html",
        screenshot,
        ...(app.released && {
          offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
          downloadUrl: releasesUrl(app.slug),
        }),
        featureList: app.areas.map(({ id }) => key(`areas.${id}.title`)),
        author: AUTHOR,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: url(site, lang, "/") },
          { "@type": "ListItem", position: 2, name: app.name, item: url(site, lang, `/${app.slug}/`) },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: app.faq.map((id) => ({
          "@type": "Question",
          name: key(`faq.${id}.q`),
          acceptedAnswer: { "@type": "Answer", text: key(`faq.${id}.a`) },
        })),
      },
    ],
  };
}

export function homeData(lang: Lang, site: URL, apps: AppSeo[]): Graph {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        name: SITE_NAME,
        url: url(site, lang, "/"),
        description: t(lang, "meta.description"),
        inLanguage: lang,
        author: AUTHOR,
      },
      {
        "@type": "ItemList",
        itemListElement: apps.map((app, index) => ({
          "@type": "ListItem",
          position: index + 1,
          url: url(site, lang, `/${app.slug}/`),
          item: application(app, lang, site),
        })),
      },
    ],
  };
}

export function llmsTxt(site: URL, apps: AppSeo[]): string {
  const sections = apps.map((app) => {
    const key = (path: string) => t("en", `apps.${app.slug}.${path}`);
    return [
      `## ${app.name}`,
      key("description"),
      `Platforms: ${key("platforms")}`,
      ...(app.released ? [] : ["Status: in development, there is no download yet."]),
      [
        `- [${app.name}](${url(site, "en", `/${app.slug}/`)}): ${app.released ? "features and download" : "features"}`,
        `- [${app.name} auf Deutsch](${url(site, "de", `/${app.slug}/`)})`,
        `- [Source code and README](${REPO}/tree/main/apps/${app.slug})`,
        ...(app.released ? [`- [Releases](${releasesUrl(app.slug)})`] : []),
      ].join("\n"),
      app.areas.map(({ id }) => `- ${key(`areas.${id}.title`)}: ${key(`areas.${id}.text`)}`).join("\n"),
      ...app.faq.map((id) => `### ${key(`faq.${id}.q`)}\n\n${key(`faq.${id}.a`)}`),
    ].join("\n\n");
  });
  return ["# Midas, Midnight, Midori, Midashi and Midmark", `> ${SUMMARY}`, PRIVACY, ...sections, ""].join("\n\n");
}
