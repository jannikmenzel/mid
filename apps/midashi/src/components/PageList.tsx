import { ListRow, relativeTime } from "@mid/ui";
import type { ReactNode } from "react";
import type { PageSummary, PageType } from "../lib/api";
import { useApp } from "../lib/app";
import { titleOf } from "../lib/labels";
import { usePageMenu } from "./ContextMenu";
import { PageIcon } from "./PageIcon";

export function PageItem({ page, types, value, meta }: { page: PageSummary; types: PageType[] | null; value?: ReactNode; meta?: ReactNode[] }) {
  const { openPage } = useApp();
  const menu = usePageMenu();
  const type = types?.find((kind) => kind.id === page.type_id);
  return (
    <ListRow
      lead={<PageIcon icon={page.icon} fallback={type?.icon} />}
      title={titleOf(page)}
      meta={meta ?? [type?.name, relativeTime(page.changed_at)].filter(Boolean)}
      value={value}
      onClick={() => openPage(page.id)}
      onContextMenu={(e) => menu(e, page)}
    />
  );
}
