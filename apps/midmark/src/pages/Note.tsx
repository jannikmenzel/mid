import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorView } from "@codemirror/view";
import { BookOpen, Code, Ellipsis, List, PenLine } from "lucide-react";
import { Button, ErrorNote, IconButton, Skeleton, t, Textarea, useAttempt, useBeforeLeave, useContextMenu, useRemembered, useToast } from "@mid/ui";
import { Backlinks } from "../components/Backlinks";
import { Contents } from "../components/Contents";
import { Editor } from "../components/Editor";
import { useFileMenu } from "../components/FileTree";
import { Versions } from "../components/Versions";
import type { Mode, NoteContext } from "../editor/context";
import { jumpTo } from "../editor/create";
import { findHeading, headingsOf, type Heading } from "../editor/outline";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { useDocument } from "../lib/document";
import { folderOf, join, titleOf } from "../lib/places";

const same = (a: Heading[], b: Heading[]) => a.length === b.length && a.every((heading, i) => heading.pos === b[i].pos && heading.level === b[i].level && heading.text === b[i].text);

const MODES = [
  { mode: "live", label: () => t("Edit"), Icon: PenLine },
  { mode: "read", label: () => t("Read"), Icon: BookOpen },
  { mode: "source", label: () => t("Markdown"), Icon: Code },
] as const;

const readNote = async (path: string) => (await api.readNote(path)).text;

function Title({ path, focus, onEnter }: { path: string; focus: boolean; onEnter: () => void }) {
  const { rename } = useApp();
  const title = titleOf(path);
  const [draft, setDraft] = useState(title);
  const latest = useRef(draft);
  latest.current = draft;
  const busy = useRef(false);
  const area = useRef<HTMLDivElement>(null);
  const commit = async () => {
    const next = latest.current.trim().replace(/\s+/g, " ");
    if (busy.current || next === title) return;
    if (!next) return setDraft(title);
    busy.current = true;
    const moved = await rename(path, join(folderOf(path), `${next}.md`));
    busy.current = false;
    if (!moved) setDraft(title);
  };
  useEffect(() => {
    if (!focus) return;
    const field = area.current?.querySelector("textarea");
    field?.focus();
    field?.select();
  }, []);
  useBeforeLeave(commit);
  return (
    <div ref={area} className="min-w-0 flex-1 max-md:order-last max-md:basis-full">
      <Textarea
        rows={1}
        value={draft}
        aria-label={t("Title")}
        onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            latest.current = title;
            setDraft(title);
            e.currentTarget.blur();
          }
          if (e.key !== "Enter") return;
          e.preventDefault();
          void commit().then(onEnter);
        }}
        className="border-transparent! bg-transparent! px-0! py-0! font-serif text-[28px] leading-tight! tracking-tight shadow-none! max-md:text-[32px]"
      />
    </div>
  );
}

export default function NotePage({ path, heading, fresh }: { path: string; heading?: string; fresh: boolean }) {
  const { vault, places, tags, openPath, go, showEditor, side } = useApp();
  const { ready, error, conflict, resolve, edit, replace, recreate, attach, initial } = useDocument(path);
  const attempt = useAttempt();
  const toast = useToast();
  const [mode, setMode] = useRemembered<Mode>("midmark:mode", "live", [{ value: "live" }, { value: "read" }, { value: "source" }]);
  const [listed, setListed] = useRemembered<"" | "open">("midmark:contents", "");
  const menu = useFileMenu();
  const openMenu = useContextMenu();
  const [view, setView] = useState<EditorView | null>(null);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const notice = useRef(toast);
  const timer = useRef(0);

  const readHeadings = useCallback((from: EditorView) => {
    const next = headingsOf(from.state);
    setHeadings((before) => (same(before, next) ? before : next));
  }, []);
  const opened = useCallback(
    (next: EditorView | null) => {
      attach(next);
      setView(next);
    },
    [attach],
  );
  useEffect(() => {
    showEditor(view && { path, view });
    if (view) readHeadings(view);
    return () => {
      clearTimeout(timer.current);
      showEditor(null);
    };
  }, [view, path, showEditor, readHeadings]);

  const show = useCallback(
    (name: string) => {
      const at = view ? findHeading(view.state, name) : null;
      if (at !== null && view) jumpTo(view, at, at, false);
    },
    [view],
  );
  useEffect(() => {
    if (heading && view) requestAnimationFrame(() => view.dom.isConnected && show(heading));
  }, [view, heading, show]);

  const context = useMemo<NoteContext>(
    () => ({
      path,
      places,
      depth: 0,
      openNote: (name, section) => {
        const target = name ? places.resolve(path, name) : path;
        if (target === path) return section ? show(section) : undefined;
        if (target) return openPath(target, { heading: section });
        void attempt(() => api.createNote(titleOf(name), folderOf(name) || null)).then((made) => made && openPath(made));
      },
      openPath: (target) => openPath(target),
      openTag: (tag) => go("tags", { tag }),
      openLink: (url) => void api.openLink(url).catch((e) => notice.current.error(String(e))),
      readFile: api.readFile,
      readNote,
    }),
    [path, places, openPath, go, show, attempt],
  );
  const names = useMemo(() => ({ notes: vault!.notes.filter((other) => other !== path), files: vault!.files, tags }), [vault, tags, path]);

  if (error && !ready) return <ErrorNote message={error} />;
  if (!ready) return <Skeleton />;

  const change = (text: string) => {
    edit(text);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => view?.dom.isConnected && readHeadings(view), 300);
  };
  const restore = async (text: string) => {
    if (await replace(text)) toast.success(t("Version restored"));
  };
  const ModeIcon = MODES.find((one) => one.mode === mode)!.Icon;

  return (
    <div data-narrow className="flex min-w-0 flex-col gap-4">
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/8 px-3 py-2 text-body">
          <span className="min-w-0 flex-1">{vault!.notes.includes(path) ? error : t("This note is no longer in the folder.")}</span>
          {!vault!.notes.includes(path) && (
            <Button size="sm" onClick={() => void recreate()}>
              {t("Create it again")}
            </Button>
          )}
        </div>
      )}
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/8 px-3 py-2 text-body">
          <span className="min-w-0 flex-1">{t("This note was changed somewhere else. The other text goes to the history.")}</span>
          <Button size="sm" onClick={() => resolve("theirs")}>
            {t("Load the change")}
          </Button>
          <Button size="sm" onClick={() => resolve("mine")}>
            {t("Keep my text")}
          </Button>
        </div>
      )}
      <div className="flex items-start gap-1 md:gap-5 max-md:flex-wrap max-md:items-center">
        <Title path={path} focus={fresh} onEnter={() => document.querySelector<HTMLElement>(".note > .cm-editor .cm-content")?.focus()} />
        <div className="ml-auto flex items-center gap-1">
          {headings.length > 1 && (
            <IconButton label={t("Contents")} aria-expanded={listed === "open"} active={listed === "open"} onClick={() => setListed(listed ? "" : "open")}>
              <List className="size-4 touch:size-5" />
            </IconButton>
          )}
          <IconButton
            label={t("View")}
            aria-haspopup="menu"
            active={mode !== "live"}
            onClick={(e) =>
              openMenu(
                e,
                t("View"),
                MODES.map(({ mode: id, label, Icon }) => ({ id, label: label(), icon: <Icon className="size-4" />, checked: mode === id, run: () => setMode(id) })),
              )
            }
          >
            <ModeIcon className="size-4 touch:size-5" />
          </IconButton>
          <IconButton label={t("More")} aria-haspopup="menu" onClick={(e) => menu(e, path)}>
            <Ellipsis className="size-4 touch:size-5" />
          </IconButton>
        </div>
      </div>
      {view && listed && headings.length > 1 && <Contents view={view} headings={headings} />}
      <Editor initial={initial} mode={mode} context={context} names={names} onChange={change} onReady={opened} />
      <Backlinks path={path} />
      {side && createPortal(<Versions path={path} onRestore={restore} />, side)}
    </div>
  );
}
