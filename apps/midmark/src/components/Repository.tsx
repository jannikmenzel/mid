import { type ReactNode, useState } from "react";
import { Check, ChevronRight, CircleArrowUp, CircleMinus, CirclePlus, Download, FileText, Minus, Plus, RefreshCw, Undo2, Upload } from "lucide-react";
import { afterBack, Button, cx, dataChanged, ErrorNote, errorMessage, IconButton, IS_MAC, Meta, relativeTime, saveAll, Sheet, Skeleton, t, Textarea, useDataChanged, useQuery, useRemembered } from "@mid/ui";
import { api, type Change, type Git } from "../lib/api";
import { useApp } from "../lib/app";
import { readDiff } from "../lib/diff";
import { commitMessage } from "../lib/message";
import { isNote, nameOf, titleOf } from "../lib/places";
import { queries } from "../lib/queries";

const LETTERS: Record<Change["kind"], { letter: string; label: string; tone: string }> = {
  added: { letter: "A", label: t("New"), tone: "text-pos" },
  untracked: { letter: "U", label: t("New"), tone: "text-pos" },
  changed: { letter: "M", label: t("Changed"), tone: "text-warn" },
  deleted: { letter: "D", label: t("Deleted"), tone: "text-neg" },
  conflict: { letter: "!", label: t("Conflict"), tone: "text-neg" },
};
const LINES = { added: "bg-pos/12", removed: "bg-neg/12", same: "text-fg/70", place: "pt-3 text-muted" };

interface Picked {
  path: string;
  staged: boolean;
}

function Diff({ path, staged }: Picked) {
  const { data, error } = useQuery(queries.diff(path, staged));
  if (error) return <ErrorNote message={error} />;
  if (data === null) return <Skeleton />;
  const lines = readDiff(data);
  if (!lines.length) return <p className="text-body text-muted">{t("No text to compare")}</p>;
  return (
    <div data-selectable className="font-mono text-xs leading-relaxed">
      {lines.map(({ kind, text }, i) => (
        <div key={i} className={cx("flex gap-2 px-2 whitespace-pre-wrap wrap-anywhere", LINES[kind])}>
          <span aria-hidden={kind === "same"} className="w-2 shrink-0 text-muted select-none">
            {kind === "added" ? "+" : kind === "removed" ? "-" : ""}
          </span>
          <span className="min-w-0 flex-1">{kind === "place" ? t("Line {n}", { n: text }) : text || " "}</span>
        </div>
      ))}
    </div>
  );
}

function Section({ id, title, count, children }: { id: string; title: string; count?: number; children: ReactNode }) {
  const [shown, setShown] = useRemembered<"open" | "closed">(`midmark:git-${id}`, "open", [{ value: "open" }, { value: "closed" }]);
  const open = shown === "open";
  return (
    <section className="flex flex-col">
      <button type="button" aria-expanded={open} onClick={() => setShown(open ? "closed" : "open")} className="-mr-1 -ml-1.5 flex min-h-8 items-center gap-1.5 rounded-md pr-1 pl-1.5 text-left text-body font-medium hover:bg-hover touch:min-h-11">
        <ChevronRight className={cx("size-3.5 shrink-0 text-muted transition-transform", open && "rotate-90")} />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {count !== undefined && <span className="tabular text-xs font-normal text-muted">{count}</span>}
      </button>
      {open && children}
    </section>
  );
}

function Discard({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <IconButton size="sm" label={armed ? t("Sure?") : t("Discard changes")} className={armed ? "bg-neg/16! text-neg!" : undefined} onBlur={() => setArmed(false)} onMouseLeave={() => setArmed(false)} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      <Undo2 className="size-3.5" />
    </IconButton>
  );
}

export function Repository({ git, error, reload }: { git: Git | null; error: string | null; reload: () => Promise<unknown> }) {
  const { vault, openPath } = useApp();
  const template = useQuery(queries.commitMessage());
  useDataChanged(template.reload);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [comparing, setComparing] = useState(false);
  if (!git) return error ? <ErrorNote message={error} /> : <Skeleton />;

  const run = async (id: string, action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(id);
    setFailed(null);
    try {
      await saveAll();
      await action();
    } catch (e) {
      setFailed(errorMessage(e));
    }
    setBusy(null);
    dataChanged();
  };
  const usual = commitMessage(template.data ?? "", vault!.name);
  const text = message.trim() || usual;
  const commit = () => run("commit", () => api.gitCommit(text).then(() => setMessage("")));
  const { staged, changes, upstream, ahead, behind } = git;
  const dirty = staged.length + changes.length > 0;
  const files = new Set([...vault!.notes, ...vault!.files]);
  const actions = [
    { id: "sync", label: t("Commit, pull and push"), icon: CircleArrowUp, off: !upstream, run: () => run("sync", () => api.gitSync(text).then(() => setMessage(""))) },
    { id: "commit", label: t("Commit"), icon: Check, off: !dirty, run: commit },
    { id: "stage", label: t("Stage all"), icon: CirclePlus, off: !changes.length, run: () => run("stage", () => api.gitStage([])) },
    { id: "unstage", label: t("Unstage all"), icon: CircleMinus, off: !staged.length, run: () => run("unstage", () => api.gitUnstage([])) },
    { id: "push", label: t("Push"), icon: Upload, off: !upstream, run: () => run("push", api.gitPush) },
    { id: "pull", label: t("Pull"), icon: Download, off: !upstream, run: () => run("pull", api.gitPull) },
    { id: "refresh", label: t("Refresh"), icon: RefreshCw, off: false, run: () => run("refresh", reload) },
  ];

  const row = ({ path, kind }: Change, inStage: boolean) => {
    const { letter, label, tone } = LETTERS[kind];
    const name = isNote(path) ? titleOf(path) : nameOf(path);
    const show = () => {
      if (kind === "untracked" || kind === "conflict") return openPath(path);
      setPicked({ path, staged: inStage });
      setComparing(true);
    };
    return (
      <li key={path} className="group/file -mr-1 -ml-1.5 flex min-h-8 items-center gap-1 rounded-md pr-1 hover:bg-hover touch:min-h-11">
        <button type="button" title={path} onClick={show} className="min-w-0 flex-1 truncate py-1 pl-6.5 text-left text-xs">
          {name}
        </button>
        <span className="hidden shrink-0 items-center group-focus-within/file:flex group-hover/file:flex touch:flex">
          {files.has(path) && (
            <IconButton size="sm" label={t("Open")} onClick={() => openPath(path)}>
              <FileText className="size-3.5" />
            </IconButton>
          )}
          {!inStage && kind !== "conflict" && <Discard onConfirm={() => void run("discard", () => api.gitDiscard(path))} />}
          {inStage ? (
            <IconButton size="sm" label={t("Unstage")} onClick={() => void run("unstage", () => api.gitUnstage([path]))}>
              <Minus className="size-3.5" />
            </IconButton>
          ) : (
            kind !== "conflict" && (
              <IconButton size="sm" label={t("Stage")} onClick={() => void run("stage", () => api.gitStage([path]))}>
                <Plus className="size-3.5" />
              </IconButton>
            )
          )}
        </span>
        <span role="img" aria-label={label} title={label} className={cx("w-4 shrink-0 text-center font-mono text-xs font-medium", tone)}>
          {letter}
        </span>
      </li>
    );
  };

  return (
    <>
      <Textarea
        rows={2}
        className="shrink-0 border-fg/20! bg-fg/6! shadow-none! focus:border-fg/40!"
        value={message}
        aria-label={t("Commit message")}
        placeholder={usual}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(IS_MAC ? e.metaKey : e.ctrlKey)) return;
          e.preventDefault();
          if (dirty) void commit();
        }}
      />
      <div role="toolbar" aria-label={t("Version control")} className="-mx-1 flex flex-wrap justify-between gap-y-0.5">
        {actions.map(({ id, label, icon: Icon, off, run: start }) => (
          <IconButton key={id} label={label} disabled={off || busy !== null} className="disabled:opacity-40" onClick={() => void start()}>
            <Icon className={cx("size-4 touch:size-5", busy === id && "animate-pulse")} />
          </IconButton>
        ))}
      </div>
      {ahead + behind > 0 && <Meta className="text-xs text-muted" parts={[ahead > 0 && `${ahead} ↑`, behind > 0 && `${behind} ↓`]} />}
      {(failed ?? error) && <ErrorNote message={(failed ?? error)!} />}
      <div className="flex flex-col gap-1">
        <Section id="staged" title={t("Staged changes")} count={staged.length}>
          <ul>{staged.map((change) => row(change, true))}</ul>
        </Section>
        <Section id="changes" title={t("Changes")} count={changes.length}>
          <ul>{changes.map((change) => row(change, false))}</ul>
        </Section>
        {git.commits.length > 0 && (
          <Section id="commits" title={t("Last commits")}>
            <ol className="pt-1.5 pl-0.5 text-xs">
              {git.commits.map((made, i) => (
                <li key={made.id} className="relative pb-4 pl-4.5 last:pb-1">
                  {i < git.commits.length - 1 && <span aria-hidden className="absolute top-4 -bottom-0.5 left-[3px] w-px bg-line" />}
                  <span aria-hidden className={cx("absolute top-[5px] left-0 size-[7px] rounded-full", i < ahead ? "border border-fg" : "bg-muted")} />
                  <p title={made.message} className="truncate leading-snug text-fg">
                    {made.message}
                  </p>
                  <Meta className="mt-1 text-muted" parts={[relativeTime(made.written_at), i < ahead && t("Not pushed yet")]} />
                </li>
              ))}
            </ol>
          </Section>
        )}
      </div>
      <Sheet
        wide
        open={comparing}
        onClose={() => setComparing(false)}
        title={picked ? nameOf(picked.path) : ""}
        footer={
          picked && files.has(picked.path) ? (
            <Button
              icon={<FileText className="size-3.5" />}
              onClick={() => {
                setComparing(false);
                afterBack(() => openPath(picked.path));
              }}
            >
              {t("Open")}
            </Button>
          ) : undefined
        }
      >
        {picked && <Diff key={`${picked.path}:${picked.staged}`} {...picked} />}
      </Sheet>
    </>
  );
}
