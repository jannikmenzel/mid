import { useState } from "react";
import { Button, ErrorNote, isoDate, locale, t, useDataChanged, useQuery } from "@mid/ui";
import { queries } from "../lib/queries";

const SHOWN = 8;

function dayOf(at: Date): string {
  const now = new Date();
  if (isoDate(at) === isoDate(now)) return t("Today");
  if (isoDate(at) === isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return t("Yesterday");
  return at.toLocaleDateString(locale(), { day: "numeric", month: "long", year: at.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

export function Versions({ path, onRestore }: { path: string; onRestore: (text: string) => Promise<unknown> }) {
  const { data, error, reload } = useQuery(queries.versions(path));
  useDataChanged(reload);
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const restore = async (text: string) => {
    setBusy(true);
    await onRestore(text);
    setBusy(false);
  };
  const shown = all ? data : data?.slice(0, SHOWN);
  return (
    <section aria-label={t("History")} className="flex flex-col gap-1.5">
      {error && <ErrorNote message={error} />}
      {data?.length === 0 && <p className="text-xs text-muted">{t("No earlier versions yet")}</p>}
      <ol className="-mx-1.5 flex flex-col gap-0.5">
        {shown?.map((version) => {
          const active = open === version.id;
          const at = new Date(version.written_at);
          return (
            <li key={version.id}>
              <button
                type="button"
                aria-expanded={active}
                onClick={() => setOpen(active ? null : version.id)}
                className="flex min-h-8 w-full items-center justify-between gap-3 rounded-md px-1.5 text-left text-body hover:bg-hover aria-expanded:bg-hover touch:min-h-11"
              >
                <span className="truncate">{dayOf(at)}</span>
                <span className="tabular shrink-0 text-xs text-muted">{at.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</span>
              </button>
              {active && (
                <div className="flex flex-col items-start gap-2 px-1.5 pt-2 pb-3">
                  <div data-selectable className="max-h-64 w-full overflow-auto font-mono text-xs whitespace-pre-wrap text-fg/70">
                    {version.text}
                  </div>
                  <Button size="sm" loading={busy} onClick={() => restore(version.text)}>
                    {t("Restore")}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {data && !all && data.length > SHOWN && (
        <Button size="sm" variant="ghost" className="-ml-2.5 self-start text-muted" onClick={() => setAll(true)}>
          {t("{n} more", { n: data.length - SHOWN })}
        </Button>
      )}
    </section>
  );
}
