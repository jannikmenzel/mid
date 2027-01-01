import type { MouseEvent } from "react";
import { Copy, FileText, Pin, PinOff, Trash2, Undo2 } from "lucide-react";
import { saveAll, t, useAttempt, useContextMenu, useDataChanged, useQuery, useToast, type MenuItem } from "@mid/ui";
import { api, type PageSummary } from "../lib/api";
import { useApp } from "../lib/app";
import { titleOf } from "../lib/labels";
import { queries } from "../lib/queries";

export function usePageMenu() {
  const { openPage, space } = useApp();
  const attempt = useAttempt();
  const toast = useToast();
  const menu = useContextMenu();
  const nav = useQuery(queries.nav(space.id));
  useDataChanged(nav.reload);
  return (event: MouseEvent, page: PageSummary, extra: MenuItem[] = []) => {
    const pinned = nav.data?.find((entry) => entry.kind === "page" && entry.target === page.id);
    const open: MenuItem = { id: "open", label: t("Open"), icon: <FileText className="size-3.5" />, run: () => openPage(page.id) };
    menu(
      event,
      titleOf(page),
      page.trashed_at
        ? [
            open,
            { id: "restore", label: t("Restore"), icon: <Undo2 className="size-3.5" />, run: () => void attempt(() => api.restorePage(page.id)) },
            { id: "delete", label: t("Delete for good"), icon: <Trash2 className="size-3.5" />, danger: true, confirm: true, run: () => void attempt(() => api.deletePage(page.id)) },
          ]
        : [
            open,
            ...extra,
            pinned
              ? { id: "unpin", label: t("Remove from navigation"), icon: <PinOff className="size-3.5" />, run: () => void attempt(() => api.deleteNav(pinned.id)) }
              : { id: "pin", label: t("Add to navigation"), icon: <Pin className="size-3.5" />, run: () => void attempt(() => api.saveNav({ id: null, space_id: page.space_id, parent: null, kind: "page", target: page.id, name: null })) },
            { id: "duplicate", label: t("Duplicate"), icon: <Copy className="size-3.5" />, run: () => void saveAll().then(() => attempt(() => api.duplicatePage(page.id))).then((id) => id && openPage(id)) },
            { id: "trash", label: t("Move to trash"), icon: <Trash2 className="size-3.5" />, danger: true, run: () => void attempt(() => api.trashPage(page.id).then(() => toast.success(t("Moved to the trash")))) },
          ],
    );
  };
}
