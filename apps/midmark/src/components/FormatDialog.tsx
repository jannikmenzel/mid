import { useState } from "react";
import { Button, dataChanged, Dialog, saveAll, t, useToast } from "@mid/ui";
import { titleOf } from "../lib/places";

export interface FormatScope {
  folder: string;
  paths: string[];
}

export function FormatDialog({ scope, open, onClose, formatOpen }: { scope: FormatScope; open: boolean; onClose: () => void; formatOpen: () => Promise<{ path: string; changed: boolean } | null> }) {
  const toast = useToast();
  const [done, setDone] = useState<number | null>(null);
  const { folder, paths } = scope;
  const start = async () => {
    setDone(0);
    try {
      const { formatAll } = await import("../lib/formatAll");
      await saveAll();
      const shown = await formatOpen();
      const { changed, failed } = await formatAll(paths.filter((path) => path !== shown?.path), setDone);
      const count = changed + (shown?.changed && paths.includes(shown.path) ? 1 : 0);
      if (failed.length) toast.error(t("Not formatted: {names}", { names: failed.map(titleOf).join(", ") }));
      if (count || !failed.length) toast.success(count ? t("Formatted notes: {n}", { n: count }) : t("Already formatted"));
      dataChanged();
    } finally {
      setDone(null);
      onClose();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={() => done === null && onClose()}
      title={folder ? t("Format all notes in this folder") : t("Format all notes")}
      footer={
        <>
          <Button disabled={done !== null} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button variant="primary" disabled={done !== null} onClick={() => void start()}>
            {done === null ? t("Format") : t("{done} of {n}", { done, n: paths.length })}
          </Button>
        </>
      }
    >
      <p className="text-body">
        {folder ? t("Notes in {folder} and below: {n}", { n: paths.length, folder }) : t("Notes: {n}", { n: paths.length })}. {t("The text before stays in the history.")}
      </p>
    </Dialog>
  );
}
