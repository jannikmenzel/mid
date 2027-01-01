import { ExternalLink, FolderOpen, Trash2 } from "lucide-react";
import { Button, PageHeader, t, useAttempt } from "@mid/ui";
import { FileView, kindOf } from "../components/FileView";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { folderOf, nameOf } from "../lib/places";

export default function FilePage({ path }: { path: string }) {
  const { trash } = useApp();
  const attempt = useAttempt();
  const open = () => void attempt(() => api.openFile(path));
  return (
    <>
      <PageHeader
        title={nameOf(path)}
        subtitle={folderOf(path) || t("Top folder")}
        actions={
          <>
            {kindOf(path) !== "other" && (
              <Button collapse title={t("Open")} icon={<ExternalLink className="size-3.5" />} onClick={open}>
                {t("Open")}
              </Button>
            )}
            <Button collapse title={t("Show in folder")} icon={<FolderOpen className="size-3.5" />} onClick={() => void attempt(() => api.revealFile(path))}>
              {t("Show in folder")}
            </Button>
            <Button collapse title={t("Move to trash")} className="text-neg!" icon={<Trash2 className="size-3.5" />} onClick={() => void trash(path)}>
              {t("Move to trash")}
            </Button>
          </>
        }
      />
      <FileView path={path} read={api.readFile} onOpen={open} />
    </>
  );
}
