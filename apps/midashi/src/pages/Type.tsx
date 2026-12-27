import { useEffect, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { afterBack, Button, Card, ErrorNote, PageHeader, Skeleton, t, useDataChanged, useQuery } from "@mid/ui";
import { DataView } from "../components/DataView";
import { TypeSheet } from "../components/TypeSheet";
import { useApp } from "../lib/app";
import { queries } from "../lib/queries";

export default function TypePage() {
  const { params, newPage, followSpace } = useApp();
  const types = useQuery(queries.types());
  const [editing, setEditing] = useState(false);
  useDataChanged(types.reload);
  const type = types.data?.find((kind) => kind.id === params.id);
  const gone = Boolean(types.data && !types.loading && !type);
  useEffect(() => {
    if (gone) afterBack(() => window.history.back());
  }, [gone]);
  const home = type?.space_id;
  useEffect(() => {
    if (home) followSpace(home);
  }, [home]);
  if (types.error) return <ErrorNote message={types.error} />;
  if (!type) return <Skeleton />;
  return (
    <>
      <PageHeader
        title={type.name}
        subtitle={t("{n} pages", { n: type.pages })}
        actions={
          <Button icon={<Pencil className="size-3.5" />} collapse onClick={() => setEditing(true)}>
            {t("Edit type")}
          </Button>
        }
        primary={{ label: t("New page"), icon: <Plus className="size-3.5" />, onClick: () => void newPage({ type_id: type.id, space_id: type.space_id }) }}
      />
      <Card className="p-3">
        <DataView typeId={type.id} first={params.view} />
      </Card>
      <TypeSheet open={editing} type={type} onClose={() => setEditing(false)} onSaved={() => {}} onDeleted={() => {}} />
    </>
  );
}
