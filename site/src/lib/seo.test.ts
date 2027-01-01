import { describe, expect, it } from "vitest";
import { t } from "../i18n/ui";
import { type AppSeo, SITE, appData, homeData, llmsTxt, sitemap } from "./seo";

const midas: AppSeo = {
  slug: "midas",
  name: "Midas",
  category: "FinanceApplication",
  released: true,
  areas: [{ id: "overview" }, { id: "sync" }],
  faq: ["free", "banks"],
};
const midnight: AppSeo = {
  slug: "midnight",
  name: "Midnight",
  category: "BusinessApplication",
  released: true,
  areas: [{ id: "invoices" }],
  faq: ["einvoice"],
};
const midori: AppSeo = {
  slug: "midori",
  name: "Midori",
  category: "HealthApplication",
  released: false,
  areas: [{ id: "diary" }],
  faq: ["medical"],
};

type Node = Record<string, unknown>;

function node(data: { "@graph": Node[] }, type: string): Node {
  const found = data["@graph"].find((n) => n["@type"] === type);
  if (!found) throw new Error(`No ${type}`);
  return found;
}

describe("sitemap", () => {
  const xml = sitemap(SITE, ["/", "/midas/"]);

  it("lists every page in both languages", () => {
    const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([
      "https://mid.jannikmenzel.me/",
      "https://mid.jannikmenzel.me/en/",
      "https://mid.jannikmenzel.me/midas/",
      "https://mid.jannikmenzel.me/en/midas/",
    ]);
  });

  it("links the language versions", () => {
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="en" href="https://mid.jannikmenzel.me/en/midas/"/>');
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="x-default" href="https://mid.jannikmenzel.me/midas/"/>');
    expect(xml.match(/hreflang="de"/g)).toHaveLength(4);
  });

  it("is a valid urlset", () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(xml.trimEnd().endsWith("</urlset>")).toBe(true);
  });
});

describe("app structured data", () => {
  const data = appData(midas, "de", SITE, "https://mid.jannikmenzel.me/_astro/overview.webp");
  const app = node(data, "SoftwareApplication");

  it("describes the app", () => {
    expect(app.name).toBe("Midas");
    expect(app.url).toBe("https://mid.jannikmenzel.me/midas/");
    expect(app.applicationCategory).toBe("FinanceApplication");
    expect(app.description).toBe(t("de", "apps.midas.description"));
    expect(app.operatingSystem).toBe(t("de", "apps.midas.platforms"));
    expect(app.inLanguage).toEqual(["de", "en"]);
    expect(app.isAccessibleForFree).toBe(true);
    expect(app.screenshot).toBe("https://mid.jannikmenzel.me/_astro/overview.webp");
    expect(app.downloadUrl).toBe("https://github.com/jannikmenzel/mid/releases?q=midas&expanded=true");
    expect(app.featureList).toEqual([t("de", "apps.midas.areas.overview.title"), t("de", "apps.midas.areas.sync.title")]);
    expect(app.author).toMatchObject({ "@type": "Person", name: "Jannik Menzel" });
  });

  it("uses the English page for English", () => {
    const en = node(appData(midas, "en", SITE, "x"), "SoftwareApplication");
    expect(en.url).toBe("https://mid.jannikmenzel.me/en/midas/");
    expect(en.description).toBe(t("en", "apps.midas.description"));
  });

  it("offers no download before the first release", () => {
    expect(app.offers).toBeDefined();
    const unreleased = node(appData(midori, "de", SITE, "x"), "SoftwareApplication");
    expect(unreleased).not.toHaveProperty("offers");
    expect(unreleased).not.toHaveProperty("downloadUrl");
  });

  it("has a breadcrumb from the start page", () => {
    const items = node(data, "BreadcrumbList").itemListElement as Node[];
    expect(items.map((i) => [i.position, i.item])).toEqual([
      [1, "https://mid.jannikmenzel.me/"],
      [2, "https://mid.jannikmenzel.me/midas/"],
    ]);
  });

  it("answers the questions shown on the page", () => {
    const questions = node(data, "FAQPage").mainEntity as Node[];
    expect(questions).toHaveLength(2);
    expect(questions[0]).toEqual({
      "@type": "Question",
      name: t("de", "apps.midas.faq.free.q"),
      acceptedAnswer: { "@type": "Answer", text: t("de", "apps.midas.faq.free.a") },
    });
  });
});

describe("home structured data", () => {
  const data = homeData("en", SITE, [midas, midnight, midori]);

  it("describes the site", () => {
    const site = node(data, "WebSite");
    expect(site.url).toBe("https://mid.jannikmenzel.me/en/");
    expect(site.inLanguage).toBe("en");
    expect(site.description).toBe(t("en", "meta.description"));
  });

  it("lists every app", () => {
    const items = node(data, "ItemList").itemListElement as Node[];
    expect(items.map((i) => i.url)).toEqual(["https://mid.jannikmenzel.me/en/midas/", "https://mid.jannikmenzel.me/en/midnight/", "https://mid.jannikmenzel.me/en/midori/"]);
    expect(items.map((i) => i.position)).toEqual([1, 2, 3]);
  });
});

describe("llms.txt", () => {
  const text = llmsTxt(SITE, [midas, midnight, midori]);

  it("starts with a title and a summary", () => {
    expect(text.startsWith("# Midas, Midnight, Midori, Midashi and Midmark\n\n> ")).toBe(true);
  });

  it("has a section per app with its pages and source", () => {
    expect(text).toContain("## Midas");
    expect(text).toContain("## Midnight");
    expect(text).toContain("(https://mid.jannikmenzel.me/en/midas/)");
    expect(text).toContain("(https://mid.jannikmenzel.me/midas/)");
    expect(text).toContain("(https://github.com/jannikmenzel/mid/tree/main/apps/midnight)");
  });

  it("links no releases for an app in development", () => {
    const section = text.slice(text.indexOf("## Midori"));
    expect(section).toContain("in development");
    expect(section).not.toContain("[Releases]");
  });

  it("includes features and answers in English", () => {
    expect(text).toContain(`- ${t("en", "apps.midas.areas.sync.title")}: ${t("en", "apps.midas.areas.sync.text")}`);
    expect(text).toContain(`### ${t("en", "apps.midnight.faq.einvoice.q")}\n\n${t("en", "apps.midnight.faq.einvoice.a")}`);
  });
});
