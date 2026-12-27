import { useState } from "react";
import { Pencil, Pin, Plus, SlidersHorizontal, Table2, Trash2 } from "lucide-react";
import { Button, Card, Empty, ErrorNote, ListRow, PageHeader, Skeleton, t, useDataChanged } from "@mid/ui";
import { useContextMenu } from "../components/ContextMenu";
import { PageIcon } from "../components/PageIcon";
import { PropertiesSheet, TypeSheet } from "../components/TypeSheet";
import { api, type PageType } from "../lib/api";
import { useApp, useTypes } from "../lib/app";
import { useAttempt } from "../lib/attempt";

export default function TypesPage() {
  const { go } = useApp();
  const { types: data, error, reload } = useTypes();
  const [creating, setCreating] = useState(false);
  const [properties, setProperties] = useState(false);
  const [editing, setEditing] = useState<PageType | null>(null);
  const menu = useContextMenu();
  const attempt = useAttempt();
  const itemsOf = (type: PageType) => [
    { id: "open", label: t("Open"), icon: <Table2 className="size-3.5" />, run: () => go("type", { id: type.id }) },
    { id: "edit", label: t("Edit type"), icon: <Pencil className="size-3.5" />, run: () => setEditing(type) },
    { id: "pin", label: t("Add to navigation"), icon: <Pin className="size-3.5" />, run: () => void attempt(() => api.saveNav({ id: null, space_id: type.space_id, parent: null, kind: "type", target: type.id, name: null })) },
    { id: "delete", label: t("Delete"), icon: <Trash2 className="size-3.5" />, danger: true, confirm: true, run: () => void attempt(() => api.deleteType(type.id)) },
  ];
  useDataChanged(reload);
  return (
    <>
      <PageHeader
        title={t("Types")}
        subtitle={t("{n} types", { n: data?.length ?? 0 })}
        actions={
          <>
            <Button icon={<SlidersHorizontal className="size-3.5" />} collapse onClick={() => setProperties(true)}>
              {t("Properties")}
            </Button>
            <Button className="md:hidden" icon={<Plus className="size-3.5" />} collapse onClick={() => setCreating(true)}>
              {t("New type")}
            </Button>
          </>
        }
        primary={{ label: t("New type"), icon: <Plus className="size-3.5" />, onClick: () => setCreating(true) }}
      />
      {error ? (
        <ErrorNote message={error} />
      ) : (
        <Card>
          {data && !data.length ? (
            <Empty title={t("No types yet")} action={<Button variant="primary" onClick={() => setCreating(true)}>{t("New type")}</Button>} />
          ) : data ? (
            <ul>
              {data.map((type) => (
                <ListRow
                  key={type.id}
                  lead={<PageIcon icon={type.icon} />}
                  title={type.name}
                  meta={[type.properties.map((p) => p.name).join(", ")].filter(Boolean)}
                  value={<span className="text-muted">{type.pages}</span>}
                  onClick={() => go("type", { id: type.id })}
                  onContextMenu={(e) => menu(e, type.name, itemsOf(type))}
                />
              ))}
            </ul>
          ) : (
            <Skeleton />
          )}
        </Card>
      )}
      <TypeSheet open={creating} type={null} onClose={() => setCreating(false)} onSaved={(id) => go("type", { id })} onDeleted={() => {}} />
      <TypeSheet open={editing !== null} type={editing} onClose={() => setEditing(null)} onSaved={() => {}} onDeleted={() => {}} />
      <PropertiesSheet open={properties} onClose={() => setProperties(false)} />
    </>
  );
}
