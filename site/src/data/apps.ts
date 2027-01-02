import type { ImageMetadata } from "astro";
import {
  ArrowDownUp,
  ArrowLeftRight,
  BookOpen,
  Calculator,
  ChartColumn,
  Dumbbell,
  FileText,
  FileUp,
  FolderLock,
  FolderOpen,
  History,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  LayoutTemplate,
  Link,
  ListChecks,
  Moon,
  Repeat,
  Scale,
  ScanBarcode,
  Shapes,
  SquareKanban,
  Sun,
  Tags,
  Timer,
  TrendingUp,
  Users,
  Utensils,
  WandSparkles,
} from "@lucide/astro";
import type { Os, Variant } from "../lib/downloads";
export { REPO } from "../lib/downloads";
import skyDark from "../assets/sky-dark.webp";
import skyLight from "../assets/sky-light.webp";
import midasIcon from "../../../apps/midas/src-tauri/icons/128x128@2x.png";
import midasSkyDark from "../../../apps/midas/public/sky-dark.webp";
import midasSkyLight from "../../../apps/midas/public/sky-light.webp";
import midnightIcon from "../../../apps/midnight/src-tauri/icons/128x128@2x.png";
import midnightSkyDark from "../../../apps/midnight/public/sky-dark.webp";
import midnightSkyLight from "../../../apps/midnight/public/sky-light.webp";
import midashiIcon from "../../../apps/midashi/src-tauri/icons/128x128@2x.png";
import midashiSkyDark from "../../../apps/midashi/public/sky-dark.webp";
import midashiSkyLight from "../../../apps/midashi/public/sky-light.webp";
import midmarkIcon from "../../../apps/midmark/src-tauri/icons/128x128@2x.png";
import midmarkSkyDark from "../../../apps/midmark/public/sky-dark.webp";
import midmarkSkyLight from "../../../apps/midmark/public/sky-light.webp";
import midoriIcon from "../../../apps/midori/src-tauri/icons/128x128@2x.png";
import midoriSkyDark from "../../../apps/midori/public/sky-dark.webp";
import midoriSkyLight from "../../../apps/midori/public/sky-light.webp";

export type Slug = "midas" | "midnight" | "midori" | "midashi" | "midmark";

type Icon = typeof LayoutDashboard;

export type Shot = { dark: ImageMetadata; light: ImageMetadata | null };

type Sky = { light: ImageMetadata; dark: ImageMetadata };

export type App = {
  slug: Slug;
  name: string;
  category: string;
  released: boolean;
  icon: ImageMetadata;
  sky: Sky;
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
    released: true,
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
    released: true,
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
  midori: {
    slug: "midori",
    name: "Midori",
    category: "HealthApplication",
    released: true,
    icon: midoriIcon,
    sky: { light: midoriSkyLight, dark: midoriSkyDark },
    overview: screenshot("midori", "overview"),
    highlights: highlights("midori", ["diary", "nutrients", "fitness", "sleep"]),
    areas: [
      { id: "today", icon: Sun },
      { id: "diary", icon: Utensils },
      { id: "foods", icon: BookOpen },
      { id: "barcodes", icon: ScanBarcode },
      { id: "nutrients", icon: ListChecks },
      { id: "fitness", icon: Dumbbell },
      { id: "body", icon: Scale },
      { id: "sleep", icon: Moon },
    ],
    faq: ["free", "data", "foods", "watch", "medical"],
    downloads: [
      ["macos", ["apple", "intel"]],
      ["windows", ["setup", "msi"]],
      ["linux", ["appimage", "deb", "rpm"]],
      ["android", ["apk"]],
    ],
  },
  midashi: {
    slug: "midashi",
    name: "Midashi",
    category: "ProductivityApplication",
    released: true,
    icon: midashiIcon,
    sky: { light: midashiSkyLight, dark: midashiSkyDark },
    overview: screenshot("midashi", "overview"),
    highlights: highlights("midashi", ["page", "board", "table", "search"]),
    areas: [
      { id: "spaces", icon: LayoutGrid },
      { id: "editor", icon: FileText },
      { id: "links", icon: Link },
      { id: "types", icon: Shapes },
      { id: "views", icon: SquareKanban },
      { id: "history", icon: History },
      { id: "sync", icon: KeyRound },
      { id: "transfer", icon: ArrowDownUp },
    ],
    faq: ["free", "data", "passphrase", "import", "together"],
    downloads: [
      ["macos", ["apple", "intel"]],
      ["windows", ["setup", "msi"]],
      ["linux", ["appimage", "deb", "rpm"]],
      ["android", ["apk"]],
    ],
  },
  midmark: {
    slug: "midmark",
    name: "Midmark",
    category: "ProductivityApplication",
    released: false,
    icon: midmarkIcon,
    sky: { light: midmarkSkyLight, dark: midmarkSkyDark },
    overview: screenshot("midmark", "overview"),
    highlights: highlights("midmark", ["editor", "formulas", "slides", "search"]),
    areas: [
      { id: "files", icon: FolderOpen },
      { id: "editor", icon: FileText },
      { id: "links", icon: Link },
      { id: "tags", icon: Tags },
      { id: "templates", icon: LayoutTemplate },
      { id: "formatting", icon: WandSparkles },
      { id: "history", icon: History },
      { id: "sync", icon: KeyRound },
    ],
    faq: ["free", "obsidian", "data", "midashi"],
    downloads: [
      ["macos", ["apple", "intel"]],
      ["windows", ["setup", "msi"]],
      ["linux", ["appimage", "deb", "rpm"]],
    ],
  },
};

export const slugs = Object.keys(apps) as Slug[];

export const homeSky: Sky = { light: skyLight, dark: skyDark };

export function skyStyle({ sky }: { sky: Sky }): string {
  return `--sky-light: url("${sky.light.src}"); --sky-dark: url("${sky.dark.src}")`;
}
