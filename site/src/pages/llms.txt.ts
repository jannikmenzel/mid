import type { APIRoute } from "astro";
import { apps, slugs } from "../data/apps";
import { SITE, llmsTxt } from "../lib/seo";

export const GET: APIRoute = ({ site }) =>
  new Response(llmsTxt(site ?? SITE, slugs.map((slug) => apps[slug])), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
