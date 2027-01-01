import { useEffect, useState } from "react";
import { Button, Dialog, saveAll, t, TagInput, useAttempt, useQuery, useToast } from "@mid/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { folderOf, nameOf } from "../lib/places";
import { queries } from "../lib/queries";

const clean = (tag: string) => tag.trim().replace(/^[#/]+|\/+$/g, "").replace(/\s+/g, "-");

export function FolderTagDialog({ folder, onClose }: { folder: string; onClose: () => void }) {
  const { tags, rename } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const attempt = useAttempt();
  const { data } = useQuery(queries.folderTags());
  const [own, setOwn] = useState<string[]>([]);
  useEffect(() => {
    if (data) setOwn(data.filter((rule) => rule.folder === folder).map((rule) => rule.tag));
  }, [data, folder]);
  const save = async () => {
    const taken = new Set(own.map((tag) => tag.toLowerCase()));
    const others = data!.filter((rule) => rule.folder !== folder && !taken.has(rule.tag.toLowerCase()));
    setBusy(true);
    const strays = await attempt(async () => {
      await api.saveFolderTags([...others, ...own.map((tag) => ({ tag, folder }))]);
      await saveAll();
      return (await api.strayNotes()).filter(({ to }) => folderOf(to) === folder);
    });
    let moved = 0;
    for (const { from, to } of strays ?? []) if (await rename(from, to)) moved++;
    setBusy(false);
    if (moved) toast.success(t("Moved notes: {n}", { n: moved }));
    if (strays) onClose();
  };
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={t("Folder tag for {name}", { name: nameOf(folder) })}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" loading={busy} disabled={!data} onClick={() => void save()}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <TagInput value={own} onChange={(next) => setOwn([...new Set(next.map(clean).filter(Boolean))])} suggestions={[...tags]} />
    </Dialog>
  );
}
