import { ExternalLink, FolderOpen, Trash2 } from "lucide-react";
import { cx, IconButton, PAGE_TITLE, t, useAttempt } from "@mid/ui";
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
      <div className="pb-4">
        <div className="flex items-start gap-3 md:gap-5">
          <h1 className={cx("min-w-0 flex-1 wrap-anywhere", PAGE_TITLE)}>{nameOf(path)}</h1>
          <div className="flex h-[35px] shrink-0 items-center gap-1 max-md:h-10">
            {kindOf(path) !== "other" && (
              <IconButton label={t("Open")} onClick={open}>
                <ExternalLink className="size-4 touch:size-5" />
              </IconButton>
            )}
            <IconButton label={t("Show in folder")} onClick={() => void attempt(() => api.revealFile(path))}>
              <FolderOpen className="size-4 touch:size-5" />
            </IconButton>
            <IconButton label={t("Move to trash")} onClick={() => void trash(path)}>
              <Trash2 className="size-4 touch:size-5" />
            </IconButton>
          </div>
        </div>
        <p className="mt-0.5 text-body text-fg/70">{folderOf(path) || t("Top folder")}</p>
      </div>
      <FileView path={path} read={api.readFile} onOpen={open} />
    </>
  );
}
