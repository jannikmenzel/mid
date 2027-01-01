import { useState } from "react";
import { Button, cx, ErrorNote, Meta, relativeTime, t, useDataChanged, useQuery } from "@mid/ui";
import { ORIGINS } from "../lib/labels";
import { queries } from "../lib/queries";

const SHOWN = 8;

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
      <ol>
        {shown?.map((version, i) => {
          const active = open === version.id;
          return (
            <li key={version.id} className="relative pb-1 pl-5">
              {i < shown.length - 1 && <span aria-hidden className="absolute top-4 -bottom-3 left-[3px] w-px bg-line touch:top-5.5 touch:-bottom-5.5" />}
              <span aria-hidden className={cx("absolute top-[11px] left-0 size-[7px] rounded-full touch:top-[19px]", active ? "bg-fg" : "bg-muted")} />
              <button
                type="button"
                aria-expanded={active}
                onClick={() => setOpen(active ? null : version.id)}
                className="-ml-1.5 flex min-h-7 max-w-full items-center rounded-md px-1.5 text-left text-xs text-muted hover:bg-hover hover:text-fg aria-expanded:text-fg touch:min-h-11"
              >
                <Meta parts={[relativeTime(version.written_at), version.origin !== "this_device" && ORIGINS[version.origin]]} />
              </button>
              {active && (
                <div className="flex flex-col items-start gap-2 pt-1 pb-3">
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
