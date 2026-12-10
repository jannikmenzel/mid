import type { APIRoute } from "astro";
import { slugs } from "../data/apps";
import { SITE, sitemap } from "../lib/seo";

export const GET: APIRoute = ({ site }) =>
  new Response(sitemap(site ?? SITE, ["/", ...slugs.map((slug) => `/${slug}/`)]), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
