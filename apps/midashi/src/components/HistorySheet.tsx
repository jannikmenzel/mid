import { useState } from "react";
import { Button, dataChanged, Empty, errorMessage, ErrorNote, ListRow, relativeTime, Sheet, Skeleton, t, useQuery, useToast } from "@mid/ui";
import { api } from "../lib/api";
import { ORIGINS } from "../lib/labels";
import { queries } from "../lib/queries";

function Versions({ id, onRestored }: { id: string; onRestored: () => void }) {
  const { data, error } = useQuery(queries.versions(id));
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Skeleton />;
  if (!data.length) return <Empty title={t("No earlier versions yet")} />;
  const restore = async (version: number) => {
    setBusy(true);
    try {
      await api.restoreVersion(version);
      dataChanged();
      toast.success(t("Version restored"));
      onRestored();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ul className="surface rounded-[10px] border border-line bg-panel">
      {data.map((version) => (
        <ListRow key={version.id} title={relativeTime(version.written_at)} meta={[ORIGINS[version.origin]]} onClick={open === version.id ? undefined : () => setOpen(version.id)}>
          {open === version.id && (
            <span className="mt-2 flex flex-col items-start gap-3">
              <span data-selectable className="max-h-80 w-full overflow-auto rounded-md bg-subtle p-3 font-mono text-xs whitespace-pre-wrap">
                {version.markdown}
              </span>
              <Button size="sm" loading={busy} onClick={() => restore(version.id)}>
                {t("Restore")}
              </Button>
            </span>
          )}
        </ListRow>
      ))}
    </ul>
  );
}

export function HistorySheet({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={t("History")}>
      {open && <Versions id={id} onRestored={onClose} />}
    </Sheet>
  );
}
