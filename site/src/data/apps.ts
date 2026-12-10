import type { ImageMetadata } from "astro";
import {
  ArrowLeftRight,
  Calculator,
  ChartColumn,
  FileText,
  FileUp,
  FolderLock,
  Landmark,
  LayoutDashboard,
  Repeat,
  Tags,
  Timer,
  TrendingUp,
  Users,
} from "@lucide/astro";
import type { Os, Variant } from "../lib/downloads";
export { REPO } from "../lib/downloads";
import midasIcon from "../../../apps/midas/src-tauri/icons/128x128@2x.png";
import midasSkyDark from "../../../apps/midas/public/sky-dark.webp";
import midasSkyLight from "../../../apps/midas/public/sky-light.webp";
import midnightIcon from "../../../apps/midnight/src-tauri/icons/128x128@2x.png";
import midnightSkyDark from "../../../apps/midnight/public/sky-dark.webp";
import midnightSkyLight from "../../../apps/midnight/public/sky-light.webp";

export type Slug = "midas" | "midnight";

type Icon = typeof LayoutDashboard;

export type Shot = { dark: ImageMetadata; light: ImageMetadata | null };

export type App = {
  slug: Slug;
  name: string;
  category: string;
  icon: ImageMetadata;
  sky: { light: ImageMetadata; dark: ImageMetadata };
  overview: Shot;
  highlights: { id: string; image: Shot }[];
  areas: { id: string; icon: Icon }[];
  faq: string[];
  downloads: [Os, Variant[]][];
};

const screenshots = import.meta.glob<ImageMetadata>("../../../apps/*/docs/screenshots/*.webp", {
  eager: true,
  import: "default",
});

function screenshot(slug: Slug, name: string): Shot {
  const dir = `../../../apps/${slug}/docs/screenshots`;
  const dark = screenshots[`${dir}/${name}.webp`];
  if (!dark) throw new Error(`Missing screenshot ${slug}/${name}`);
  return { dark, light: screenshots[`${dir}/${name}-light.webp`] ?? null };
}

function highlights(slug: Slug, ids: string[]) {
  return ids.map((id) => ({ id, image: screenshot(slug, id) }));
}

export const apps: Record<Slug, App> = {
  midas: {
    slug: "midas",
    name: "Midas",
    category: "FinanceApplication",
    icon: midasIcon,
    sky: { light: midasSkyLight, dark: midasSkyDark },
    overview: screenshot("midas", "overview"),
    highlights: highlights("midas", ["transactions", "import", "contracts", "wealth"]),
    areas: [
      { id: "overview", icon: LayoutDashboard },
      { id: "statistics", icon: ChartColumn },
      { id: "transactions", icon: ArrowLeftRight },
      { id: "sync", icon: Landmark },
      { id: "import", icon: FileUp },
      { id: "sorting", icon: Tags },
      { id: "contracts", icon: Repeat },
      { id: "wealth", icon: TrendingUp },
    ],
    faq: ["free", "data", "banks", "depot", "phone"],
    downloads: [
      ["macos", ["apple", "intel"]],
      ["windows", ["setup", "msi"]],
      ["linux", ["appimage", "deb", "rpm"]],
      ["android", ["apk"]],
    ],
  },
  midnight: {
    slug: "midnight",
    name: "Midnight",
    category: "BusinessApplication",
    icon: midnightIcon,
    sky: { light: midnightSkyLight, dark: midnightSkyDark },
    overview: screenshot("midnight", "overview"),
    highlights: highlights("midnight", ["invoices", "invoice-editor", "time-tracking", "tax-forecast"]),
    areas: [
      { id: "overview", icon: LayoutDashboard },
      { id: "income", icon: ArrowLeftRight },
      { id: "invoices", icon: FileText },
      { id: "customers", icon: Users },
      { id: "time", icon: Timer },
      { id: "vault", icon: FolderLock },
      { id: "reports", icon: ChartColumn },
      { id: "tax", icon: Calculator },
    ],
    faq: ["free", "data", "einvoice", "smallBusiness", "tax"],
    downloads: [
      ["macos", ["apple", "intel"]],
      ["windows", ["setup"]],
      ["linux", ["appimage", "deb"]],
    ],
  },
};

export const slugs = Object.keys(apps) as Slug[];

export function skyStyle(app: App): string {
  return `--sky-light: url("${app.sky.light.src}"); --sky-dark: url("${app.sky.dark.src}")`;
}
