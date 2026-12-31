import { useEffect, useRef, useState } from "react";
import { Copy, List, PanelRight, Pin, PinOff, Trash2, Undo2 } from "lucide-react";
import { Button, dataChanged, DeleteButton, errorMessage, ErrorNote, IconButton, Sheet, Skeleton, t, Textarea, useDataChanged, useQuery, useRemembered, useToast } from "@mid/ui";
import type { Editor as LiveEditor } from "@tiptap/core";
import { Editor } from "../editor/Editor";
import { api, type Page, type PageChange, type Value } from "../lib/api";
import { useApp } from "../lib/app";
import { useDocument } from "../lib/document";
import { useBeforeLeave } from "../lib/leave";
import { queries } from "../lib/queries";
import { Contents, useHeadings } from "./Contents";
import { IconPicker } from "./IconPicker";
import { PagePanel } from "./PagePanel";
import { Versions } from "./Versions";

const LONG = 400_000;
const TITLE_DELAY = 600;

const plainTitle = (title: string) => title.trim().replace(/\s+/g, " ");

function Title({ page, onSave, onEnter, focus }: { page: Page; onSave: (title: string) => unknown; onEnter: () => void; focus: boolean }) {
  const [draft, setDraft] = useState(page.title);
  const saved = useRef(page.title);
  const latest = useRef({ draft, onSave });
  latest.current = { draft, onSave };
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const { draft: title } = latest.current;
    if (title === saved.current && plainTitle(title) !== page.title) setDraft(page.title);
    saved.current = page.title;
  }, [page.title]);
  const commit = () => {
    const { draft: title, onSave: save } = latest.current;
    if (plainTitle(title) === plainTitle(saved.current)) return;
    saved.current = title;
    return save(title);
  };
  useEffect(() => {
    const timer = setTimeout(commit, TITLE_DELAY);
    return () => clearTimeout(timer);
  }, [draft]);
  useEffect(() => {
    if (focus) area.current?.querySelector("textarea")?.focus();
    return () => void commit();
  }, []);
  useBeforeLeave(commit);
  return (
    <div ref={area} className="min-w-0 flex-1 max-md:order-last max-md:basis-full max-md:pl-1.5">
      <Textarea
        rows={1}
        value={draft}
        aria-label={t("Title")}
        placeholder={t("Untitled")}
        onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void commit();
          onEnter();
        }}
        className="border-transparent! bg-transparent! px-0! py-0! font-serif text-[28px] leading-tight! tracking-tight shadow-none! max-md:text-[32px]"
      />
    </div>
  );
}

export function PageView({ id, focusTitle = false }: { id: string; focusTitle?: boolean }) {
  const { go, openPage, space, followSpace, showEditor } = useApp();
  const toast = useToast();
  const { page, error, conflict, resolve, edit, flush, initial, editorKey } = useDocument(id);
  const { data: types } = useQuery(queries.types());
  const nav = useQuery(queries.nav(space.id));
  useDataChanged(nav.reload);
  const [details, setDetails] = useState(false);
  const [plain, setPlain] = useState<{ key: string; text: string } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<LiveEditor | null>(null);
  const long = initial.length > LONG;
  const live = !long && editor && !editor.isDestroyed ? editor : null;
  useEffect(() => {
    showEditor(live && { page: id, editor: live });
    return () => showEditor(null);
  }, [id, live]);

  const headings = useHeadings(live);
  const [listed, setListed] = useRemembered<"" | "open">(`midashi:contents:${id}`, "");

  const home = page?.space_id;
  useEffect(() => {
    if (home) followSpace(home);
  }, [home]);

  if (error && !page) return <ErrorNote message={error} />;
  if (!page) return <Skeleton />;

  const trashed = page.trashed_at !== null;
  const run = async (action: () => Promise<unknown>, then?: () => void) => {
    try {
      await flush();
      await action();
      dataChanged();
      then?.();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const change = (patch: Omit<PageChange, "id">) => run(() => api.updatePage({ id, ...patch }));
  const setValue = (property: string, value: Value) => run(() => api.setValue(id, property, value));
  const focusText = () => body.current?.querySelector<HTMLElement>(".ProseMirror")?.focus();
  const pinned = nav.data?.find((entry) => entry.kind === "page" && entry.target === id);
  const pin = () => run(() => (pinned ? api.deleteNav(pinned.id) : api.saveNav({ id: null, space_id: page.space_id, parent: null, kind: "page", target: id, name: null })));
  const openDetails = () => {
    setDetails(true);
    void flush();
  };
  const restore = (version: number) =>
    run(
      () => api.restoreVersion(version),
      () => {
        setDetails(false);
        toast.success(t("Version restored"));
      },
    );
  const leaveFor = (action: () => void) => () => {
    setDetails(false);
    action();
  };

  return (
    <div data-narrow={page.narrow || undefined} className="flex min-w-0 flex-col gap-4">
      {trashed && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-subtle px-3 py-2 text-body">
          <span className="min-w-0 flex-1">{t("This page is in the trash.")}</span>
          <Button size="sm" icon={<Undo2 className="size-3.5" />} onClick={() => run(() => api.restorePage(id))}>
            {t("Restore")}
          </Button>
          <DeleteButton size="sm" label={t("Delete for good")} onConfirm={() => run(() => api.deletePage(id), () => go("pages"))} />
        </div>
      )}
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/8 px-3 py-2 text-body">
          <span className="min-w-0 flex-1">{t("This page was changed somewhere else. The other text goes to the history.")}</span>
          <Button size="sm" onClick={() => resolve("theirs")}>
            {t("Load the change")}
          </Button>
          <Button size="sm" onClick={() => resolve("mine")}>
            {t("Keep my text")}
          </Button>
        </div>
      )}
      <div className="-ml-1.5 flex items-start gap-1 max-md:flex-wrap max-md:items-center">
        <IconPicker size="lg" icon={page.icon} fallback={types?.find((type) => type.id === page.type_id)?.icon} onChange={(icon) => change({ icon })} />
        <Title page={page} focus={focusTitle} onSave={(title) => change({ title })} onEnter={focusText} />
        <div className="ml-auto flex items-center gap-1">
          {headings.length > 1 && (
            <IconButton label={t("Contents")} aria-expanded={listed === "open"} active={listed === "open"} onClick={() => setListed(listed ? "" : "open")}>
              <List className="size-4 touch:size-5" />
            </IconButton>
          )}
          <IconButton label={t("Properties")} onClick={openDetails}>
            <PanelRight className="size-4 touch:size-5" />
          </IconButton>
        </div>
      </div>
      {live && listed && headings.length > 1 && <Contents editor={live} headings={headings} />}
      <div ref={body}>
        {long ? (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-muted">{t("This page is very long and is shown as Markdown.")}</p>
            <Textarea
              className="font-mono text-xs"
              aria-label={t("Page content")}
              value={plain?.key === editorKey ? plain.text : initial}
              onChange={(e) => {
                setPlain({ key: editorKey, text: e.target.value });
                edit(e.target.value);
              }}
            />
          </div>
        ) : (
          <Editor key={editorKey} initial={initial} onChange={edit} pageId={id} onReady={setEditor} />
        )}
      </div>
      <Sheet
        open={details}
        onClose={() => setDetails(false)}
        title={t("Properties")}
        footer={
          <>
            {!trashed && (
              <Button collapse title={t("Move to trash")} className="mr-auto text-neg!" icon={<Trash2 className="size-3.5" />} onClick={leaveFor(() => void run(() => api.trashPage(id), () => toast.success(t("Moved to the trash"))))}>
                {t("Move to trash")}
              </Button>
            )}
            {!trashed && (
              <Button icon={<Copy className="size-3.5" />} onClick={leaveFor(() => void run(async () => openPage(await api.duplicatePage(id))))}>
                {t("Duplicate")}
              </Button>
            )}
            {!trashed && (
              <Button icon={pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />} aria-label={pinned ? t("Remove from navigation") : t("Add to navigation")} title={pinned ? t("Remove from navigation") : t("Add to navigation")} onClick={() => void pin()}>
                {pinned ? t("Unpin") : t("Pin")}
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <PagePanel page={page} onChange={change} onValue={setValue} />
          <Versions id={id} onRestore={restore} />
        </div>
      </Sheet>
    </div>
  );
}
