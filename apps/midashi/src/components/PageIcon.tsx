import { useContext } from "react";
import { FileText, type LucideIcon } from "lucide-react";
import { cx } from "@mid/ui";
import type { PageSummary } from "../lib/api";
import { AppContext } from "../lib/app";
import { splitIcon, useIcon } from "../lib/icons";
import { colorOf } from "../lib/labels";

export function PageIcon({ icon, fallback, plain: Plain = FileText, className }: { icon: string | null | undefined; fallback?: string | null; plain?: LucideIcon; className?: string }) {
  const { name, tone } = splitIcon(icon || fallback);
  const Icon = useIcon(name) ?? Plain;
  const color = colorOf(tone);
  return <Icon aria-hidden style={color ? { color } : undefined} className={cx("size-4 shrink-0", !color && "text-muted", className)} />;
}

export function IconOf({ page, className }: { page: Pick<PageSummary, "icon" | "type_id">; className?: string }) {
  const icons = useContext(AppContext)?.icons;
  return <PageIcon icon={page.icon} fallback={page.type_id ? icons?.get(page.type_id) : null} className={className} />;
}
