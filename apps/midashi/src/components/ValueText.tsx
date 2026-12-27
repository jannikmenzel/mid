import { Paperclip } from "lucide-react";
import { Badge, CategoryBadge, useQuery } from "@mid/ui";
import type { PageSummary, Property, Value } from "../lib/api";
import { colorOf, numberText, titleOf } from "../lib/labels";
import { queries } from "../lib/queries";
import { formatMoment, t } from "../lib/text";
import { IconOf } from "./PageIcon";

export type PageMap = Map<string, PageSummary>;

export const listOf = (value: Value | undefined): string[] => (Array.isArray(value) ? value : typeof value === "string" && value ? [value] : []);

export function ChoiceBadge({ property, id }: { property: Property; id: string }) {
  const option = property.options.find((o) => o.id === id);
  if (!option) return null;
  const color = colorOf(option.color);
  if (color) return <CategoryBadge color={color}>{option.name}</CategoryBadge>;
  return (
    <Badge className="max-w-full">
      <span className="truncate">{option.name}</span>
    </Badge>
  );
}

export function FileName({ id }: { id: string }) {
  const { data } = useQuery(queries.file(id));
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      <Paperclip aria-hidden className="size-3 shrink-0 text-muted" />
      <span className="truncate">{data?.name ?? t("File")}</span>
    </span>
  );
}

export function ValueText({ property, value, pages }: { property: Property; value: Value | undefined; pages: PageMap }) {
  if (value === null || value === undefined || value === "") return null;
  switch (property.kind) {
    case "select":
    case "multi_select":
      return (
        <span className="flex min-w-0 max-w-full gap-1 overflow-hidden">
          {listOf(value).map((id) => (
            <ChoiceBadge key={id} property={property} id={id} />
          ))}
        </span>
      );
    case "relation":
      return (
        <span className="flex min-w-0 max-w-full gap-x-2.5 overflow-hidden">
          {listOf(value)
            .map((id) => pages.get(id))
            .filter((page) => page !== undefined)
            .map((page) => (
              <span key={page.id} className="inline-flex min-w-0 items-center gap-1">
                <IconOf page={page} className="size-3.5" />
                <span className="truncate">{titleOf(page)}</span>
              </span>
            ))}
        </span>
      );
    case "files":
      return (
        <span className="flex min-w-0 max-w-full gap-2.5 overflow-hidden">
          {listOf(value).map((id) => (
            <FileName key={id} id={id} />
          ))}
        </span>
      );
    case "date":
      return <span className="tabular whitespace-nowrap">{formatMoment(String(value))}</span>;
    case "number":
      return <span className="tabular">{typeof value === "number" ? numberText(value) : String(value)}</span>;
    case "checkbox":
      return <span>{value === true ? t("Yes") : t("No")}</span>;
    default:
      return <span className="truncate">{String(value)}</span>;
  }
}
