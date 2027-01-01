import { FileText, FolderOpen } from "lucide-react";
import { Button, Empty, t } from "@mid/ui";
import { useApp } from "../lib/app";

export default function StartPage() {
  const { vault, newNote, openVault } = useApp();
  return vault ? (
    <Empty
      icon={<FileText className="size-5" />}
      title={vault.notes.length ? t("No note open") : t("No notes yet")}
      action={
        <Button variant="primary" onClick={() => void newNote()}>
          {t("New note")}
        </Button>
      }
    />
  ) : (
    <Empty
      icon={<FolderOpen className="size-5" />}
      title={t("No folder open")}
      action={
        <Button variant="primary" onClick={() => void openVault()}>
          {t("Open folder")}
        </Button>
      }
    />
  );
}
