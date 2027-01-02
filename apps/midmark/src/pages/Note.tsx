import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorView } from "@codemirror/view";
import { BookOpen, Code, Ellipsis, List, PenLine } from "lucide-react";
import { Button, Contents, ErrorNote, IconButton, sameHeadings, Skeleton, t, TitleInput, useAttempt, useBeforeLeave, useContextMenu, useDataChanged, useQuery, useRemembered, useToast, WarnNote, type Heading } from "@mid/ui";
import { Backlinks } from "../components/Backlinks";
import { Editor } from "../components/Editor";
import { useFileMenu } from "../components/FileTree";
import { TemplateTitle } from "../components/TemplateTitle";
import { NoteVersions } from "../components/NoteVersions";
import type { Mode, NoteContext } from "../editor/context";
import { jumpTo } from "../editor/create";
import { findHeading, headingsOf } from "../editor/outline";
import { USUAL_HELP } from "../editor/formulas";
import { readShortcuts } from "../editor/shortcuts";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { useDocument } from "../lib/document";
import { folderOf, join, titleOf } from "../lib/places";
import { queries } from "../lib/queries";
import { useFolderTags } from "../lib/folderTags";

const MODES = [
  { mode: "live", label: () => t("Edit"), Icon: PenLine },
  { mode: "read", label: () => t("Read"), Icon: BookOpen },
  { mode: "source", label: () => t("Markdown"), Icon: Code },
] as const;

const readNote = async (path: string) => (await api.readNote(path)).text;

function Title({ path, focus, onEnter }: { path: string; focus: boolean; onEnter: () => void }) {
  const { rename } = useApp();
  const toast = useToast();
  const title = titleOf(path);
  const [draft, setDraft] = useState(title);
  const latest = useRef(draft);
  latest.current = draft;
  const busy = useRef(false);
  const commit = async () => {
    const next = latest.current.trim().replace(/\s+/g, " ");
    if (busy.current || next === title) return;
    if (!next) return setDraft(title);
    if (next.includes("/")) {
      toast.error(t("A name cannot contain a slash"));
      return setDraft(title);
    }
    busy.current = true;
    const moved = await rename(path, join(folderOf(path), `${next}.md`));
    busy.current = false;
    if (!moved) setDraft(title);
  };
  useBeforeLeave(commit);
  return (
    <TitleInput
      value={draft}
      focus={focus ? "select" : undefined}
      onChange={setDraft}
      onCommit={commit}
      onEnter={onEnter}
      onCancel={() => {
        latest.current = title;
        setDraft(title);
      }}
    />
  );
}

export default function NotePage({ path, heading, fresh }: { path: string; heading?: string; fresh: boolean }) {
  const { vault, places, tags, openPath, openMade, go, showEditor, side, isTemplate } = useApp();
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
    setHeadings((before) => (sameHeadings(before, next) ? before : next));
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
        void attempt(() => api.createNote(titleOf(name), folderOf(name) || null)).then((made) => (made ? openMade(made) : undefined));
      },
      openPath: (target) => openPath(target),
      openTag: (tag) => go("tags", { tag }),
      openLink: (url) => void api.openLink(url).catch((e) => notice.current.error(String(e))),
      readFile: api.readFile,
      readNote,
    }),
    [path, places, openPath, openMade, go, show, attempt],
  );
  const names = useMemo(() => ({ notes: vault!.notes.filter((other) => other !== path), files: vault!.files, tags }), [vault, tags, path]);

  const typing = useQuery(queries.formulas());
  useDataChanged(typing.reload);
  const help = useMemo(() => (typing.data ? { on: typing.data.on, shortcuts: readShortcuts(typing.data.shortcuts) } : USUAL_HELP), [typing.data]);
  useFolderTags(path, view);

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
        <WarnNote message={vault!.notes.includes(path) ? error : t("This note is no longer in the vault.")}>
          {!vault!.notes.includes(path) && (
            <Button size="sm" onClick={() => void recreate()}>
              {t("Create it again")}
            </Button>
          )}
        </WarnNote>
      )}
      {conflict && (
        <WarnNote message={t("This note was changed somewhere else. The other text goes to the history.")}>
          <Button size="sm" onClick={() => resolve("theirs")}>
            {t("Load the change")}
          </Button>
          <Button size="sm" onClick={() => resolve("mine")}>
            {t("Keep my text")}
          </Button>
        </WarnNote>
      )}
      <div className="flex items-start gap-1 md:gap-5 max-md:flex-wrap max-md:items-center">
        <Title path={path} focus={fresh} onEnter={() => document.querySelector<HTMLElement>(".note > .cm-editor .cm-content")?.focus()} />
        <div className="ml-auto flex items-center gap-1 md:h-[37px]">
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
      {isTemplate(path) && <TemplateTitle key={path} template={path} />}
      {view && listed && headings.length > 1 && <Contents headings={headings} onJump={(pos) => jumpTo(view, pos)} />}
      <Editor initial={initial} mode={mode} context={context} names={names} help={help} onChange={change} onReady={opened} />
      <Backlinks path={path} />
      {side && createPortal(<NoteVersions path={path} onRestore={restore} />, side)}
    </div>
  );
}
