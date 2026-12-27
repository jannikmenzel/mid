import { useState } from "react";
import { FileText, Plus, Trash2 } from "lucide-react";
import { Button, Card, CardSearch, dataChanged, DeleteButton, Empty, errorMessage, ErrorNote, PageHeader, Skeleton, t, Tabs, useDataChanged, useQuery, useToast } from "@mid/ui";
import { PageItem } from "../components/PageList";
import { TypeSheet } from "../components/TypeSheet";
import { api } from "../lib/api";
import { useApp, usePages, useTypes } from "../lib/app";
import { titleOf } from "../lib/labels";
import { queries } from "../lib/queries";

type Tab = "all" | "hidden" | "trash";

export default function PagesPage() {
  const { newPage, space, go } = useApp();
  const [creating, setCreating] = useState(false);
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const pages = usePages();
  const trash = useQuery(queries.trash(space.id));
  const { types } = useTypes();
  useDataChanged(() => {
    void pages.reload();
    void trash.reload();
  });
  const listed = pages.pages?.filter((page) => !page.unlisted);
  const hidden = pages.pages?.filter((page) => page.unlisted);
  const list = { all: listed, hidden, trash: trash.data }[tab];
  const failed = tab === "trash" ? trash.error : pages.error;
  const words = query.trim().toLowerCase();
  const shown = list?.filter((page) => titleOf(page).toLowerCase().includes(words));
  const empty = {
    all: <Empty icon={<FileText className="size-5" />} title={t("No pages yet")} action={<div className="flex flex-wrap justify-center gap-2"><Button variant="primary" onClick={() => void newPage()}>{t("New page")}</Button><Button onClick={() => setCreating(true)}>{t("New database")}</Button></div>} />,
    hidden: <Empty title={t("No results")} />,
    trash: <Empty icon={<Trash2 className="size-5" />} title={t("The trash is empty")} />,
  }[tab];
  const clear = async () => {
    try {
      await api.emptyTrash(space.id);
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <>
      <PageHeader
        title={t("All pages")}
        subtitle={t("{n} pages", { n: listed?.length ?? 0 })}
        actions={tab === "trash" && Boolean(trash.data?.length) && <DeleteButton label={t("Empty trash")} onConfirm={clear} />}
        primary={tab === "trash" ? undefined : { label: t("New page"), icon: <Plus className="size-3.5" />, onClick: () => void newPage() }}
      />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { value: "all", label: t("All") },
          ...(hidden?.length || tab === "hidden" ? [{ value: "hidden" as const, label: t("Hidden"), count: hidden?.length }] : []),
          { value: "trash", label: t("Trash"), count: trash.data?.length },
        ]}
      />
      <Card className="mt-4 overflow-hidden">
        <CardSearch value={query} onChange={setQuery} placeholder={t("Filter by title")} />
        {failed ? (
          <div className="p-4">
            <ErrorNote message={failed} />
          </div>
        ) : !shown ? (
          <Skeleton />
        ) : shown.length ? (
          <ul>
            {shown.map((page) => (
              <PageItem key={page.id} page={page} types={types} />
            ))}
          </ul>
        ) : words ? (
          <Empty title={t("No results")} />
        ) : (
          empty
        )}
      </Card>
      <TypeSheet open={creating} type={null} onClose={() => setCreating(false)} onSaved={(id) => go("type", { id })} onDeleted={() => {}} />
    </>
  );
}
