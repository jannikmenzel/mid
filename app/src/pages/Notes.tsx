import { useEffect, useState } from "react";
import { NotebookPen, Plus } from "lucide-react";
import { Button, Card, DeleteButton, Dialog, Empty, ErrorNote, Field, Input, PageHeader, Skeleton, Textarea, errorMessage, relativeTime, t, useAsync, useDataChanged, useDebounced, useMoment, useToast } from "@mid/ui";
import { notes, type Note, type NoteInput } from "../lib/api";
import { useApp } from "../lib/app";

function NoteDialog({ target, onClose, onSaved }: { target: NoteInput | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const moment = useMoment();
  const [draft, setDraft] = useState<NoteInput>({ id: null, title: "", body: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (target) setDraft(target);
  }, [target]);

  const save = async () => {
    setBusy(true);
    try {
      await notes.save({ ...draft, title: draft.title.trim() });
      onClose();
      onSaved();
      if (!draft.id) void moment.show({ title: t("Note saved") });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!draft.id) return;
    try {
      await notes.remove(draft.id);
      onClose();
      onSaved();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      title={draft.id ? t("Edit note") : t("New note")}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {draft.id ? <DeleteButton onConfirm={remove} /> : <span />}
          <Button variant="primary" loading={busy} disabled={!draft.title.trim()} onClick={save}>
            {t("Save")}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("Title")}>
          <Input autoFocus value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </Field>
        <Field label={t("Text")}>
          <Textarea rows={6} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

export default function NotesPage() {
  const { params } = useApp();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<NoteInput | null>(null);
  const query = useDebounced(search.trim(), 180);
  const list = useAsync(() => notes.list(query || null), [query]);
  useDataChanged(list.reload);

  useEffect(() => {
    if (params.new) setEditing({ id: null, title: "", body: "" });
  }, [params]);

  useEffect(() => {
    const id = Number(params.open);
    const note = list.data?.find((n) => n.id === id);
    if (note) setEditing({ id: note.id, title: note.title, body: note.body });
  }, [params, list.data]);

  const open = (note: Note) => setEditing({ id: note.id, title: note.title, body: note.body });
  const items = list.data ?? [];

  return (
    <>
      <PageHeader
        title={t("Notes")}
        subtitle={t("An example module. Copy it when you add your own.")}
        primary={{ label: t("New note"), icon: <Plus className="size-3.5" />, onClick: () => setEditing({ id: null, title: "", body: "" }) }}
      />
      <div className="flex flex-col gap-4">
        <Input type="search" placeholder={t("Search notes")} value={search} onChange={(e) => setSearch(e.target.value)} />
        {list.error && <ErrorNote message={list.error} />}
        {list.loading && !list.data ? (
          <Skeleton rows={4} />
        ) : items.length === 0 ? (
          <Card>
            <Empty
              icon={<NotebookPen className="size-5" />}
              title={query ? t("No results") : t("No notes yet")}
              action={!query && <Button onClick={() => setEditing({ id: null, title: "", body: "" })}>{t("New note")}</Button>}
            />
          </Card>
        ) : (
          <Card>
            <ul className="divide-y divide-line">
              {items.map((note) => (
                <li key={note.id}>
                  <button type="button" onClick={() => open(note)} className="flex w-full items-baseline gap-3 px-4 py-3 text-left hover:bg-hover touch:min-h-14">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body">{note.title}</span>
                      {note.body && <span className="block truncate text-xs text-muted">{note.body}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-muted">{relativeTime(note.updated_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <NoteDialog target={editing} onClose={() => setEditing(null)} onSaved={list.reload} />
    </>
  );
}
