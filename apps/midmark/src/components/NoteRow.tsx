import { FileText } from "lucide-react";
import { ListRow } from "@mid/ui";
import { useApp } from "../lib/app";
import { folderOf, titleOf } from "../lib/places";
import { useFileMenu } from "./FileTree";

export function NoteRow({ path, meta = [folderOf(path)] }: { path: string; meta?: (string | null)[] }) {
  const { openPath } = useApp();
  const menu = useFileMenu();
  return <ListRow marker={<FileText className="size-3.5 text-muted" />} title={titleOf(path)} meta={meta.filter(Boolean)} onClick={() => openPath(path)} onContextMenu={(e) => menu(e, path)} />;
}
