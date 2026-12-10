import { useCallback, useEffect, useState } from "react";
import { Bell, ChevronRight, Download } from "lucide-react";
import { relativeTime, maskText, Button, cx, Empty, Sheet, t, ToolButton, type UpdateState } from "@mid/ui";
import { api, type Activity } from "../lib/api";

export function useNotifications() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Activity[]>([]);
  const unread = items.filter((i) => !i.read).length;

  const load = useCallback(() => api.listActivities().then(setItems).catch(() => {}), []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  useEffect(() => {
    if (open && unread > 0) api.markActivitiesRead().then(load).catch(() => {});
  }, [open, unread, load]);

  const clear = () => api.clearActivities().then(() => setItems([])).catch(() => {});

  return { open, setOpen, items, unread, clear };
}

type NotificationsState = ReturnType<typeof useNotifications>;

export function NotificationsButton({ state, update }: { state: NotificationsState; update: UpdateState }) {
  const { open, setOpen, unread } = state;
  return (
    <ToolButton
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      aria-label={unread ? t("Notifications ({n} new)", { n: unread }) : update.available ? t("Notifications (update available)") : t("Notifications")}
      title={t("Notifications")}
      className={cx("relative", open && "bg-hover text-fg")}
    >
      <Bell className="size-4" />
      {(unread > 0 || update.available) && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-neg" />}
    </ToolButton>
  );
}

export function NotificationsPanel({ state, update, onUpdate }: { state: NotificationsState; update: UpdateState; onUpdate: () => void }) {
  const { open, setOpen, items, clear } = state;
  return (
    <Sheet
      open={open}
      onClose={() => setOpen(false)}
      title={t("Activity")}
      footer={
        items.length > 0 && (
          <Button size="sm" onClick={clear}>
            {t("Clear all")}
          </Button>
        )
      }
    >
      {items.length === 0 && !update.available ? (
        <div className="overflow-hidden rounded-lg border border-line">
          <Empty icon={<Bell className="size-6" />} title={t("Nothing has happened yet")} text={t("New invoices, expenses, time entries and reminders show up here.")} />
        </div>
      ) : (
        <ul className="-my-4 -ml-4 -mr-1.5 touch:-mr-4">
          <UpdateItem update={update} onOpen={onUpdate} />
          {items.map((a) => (
            <li key={a.id} className={cx("flex gap-3 border-b border-line px-4 py-2.5", !a.read && "bg-subtle")}>
              <span className={cx("mt-1.5 size-1.5 shrink-0 rounded-full", a.read ? "bg-line" : "bg-info")} />
              <span className="min-w-0 flex-1">
                <span className="block text-body break-words" data-selectable>
                  {maskText(a.message)}
                </span>
                <span className="text-2xs text-muted">{relativeTime(a.created_at)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function UpdateItem({ update, onOpen }: { update: UpdateState; onOpen: () => void }) {
  const release = update.available;
  if (!release) return null;
  return (
    <li className="border-b border-line">
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 bg-subtle px-4 py-3 text-left hover:bg-hover">
        <Download className="size-4 shrink-0 text-info" />
        <span className="min-w-0 flex-1">
          <span className="block text-body">{t("Update available")}</span>
          <span className="block text-xs text-muted">{t("Version {current}", { current: release.version })}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted" />
      </button>
    </li>
  );
}
