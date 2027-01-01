import { FolderOpen } from "lucide-react";
import { Button, Card, CardBody, Field, PickSelect, t, useAttempt, useDataChanged, useQuery } from "@mid/ui";
import { api, type Folders } from "../lib/api";
import { useApp } from "../lib/app";
import { queries } from "../lib/queries";

const PLACES: { key: keyof Folders; label: string }[] = [
  { key: "notes", label: t("New notes") },
  { key: "media", label: t("Pictures and files") },
  { key: "templates", label: t("Templates") },
];

export function FoldersCard() {
  const { vault, openVault } = useApp();
  const attempt = useAttempt();
  const { data, reload } = useQuery(queries.folders());
  useDataChanged(reload);
  return (
    <Card
      title={t("Folder")}
      actions={
        <Button size="sm" icon={<FolderOpen className="size-3.5" />} onClick={() => void openVault()}>
          {vault ? t("Open another folder") : t("Open folder")}
        </Button>
      }
    >
      <CardBody>
        {vault ? (
          <>
            <p data-selectable className="text-body wrap-anywhere text-muted">
              {vault.path}
            </p>
            {data && (
              <div className="grid gap-4 sm:grid-cols-3">
                {PLACES.map(({ key, label }) => (
                  <Field key={key} label={label}>
                    <PickSelect
                      aria-label={label}
                      value={data[key]}
                      options={[{ value: "", label: key === "templates" ? t("None") : t("Top folder") }, ...vault.folders.map((folder) => ({ value: folder, label: folder }))]}
                      onChange={(folder) => void attempt(() => api.saveFolders({ ...data, [key]: folder }))}
                    />
                  </Field>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="text-body text-muted">{t("No folder open")}</p>
        )}
      </CardBody>
    </Card>
  );
}
