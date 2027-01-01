import { useEffect, useRef, useState } from "react";
import { isoDate } from "../lib/format";
import { locale, t } from "../lib/i18n";
import { Button, ErrorNote } from "./ui";
import { cx, PAGE_TITLE } from "./ui-base";
import { Textarea } from "./ui-fields";

export interface Heading {
  pos: number;
  level: number;
  text: string;
}

export const sameHeadings = (a: Heading[], b: Heading[]) => a.length === b.length && a.every((heading, i) => heading.pos === b[i].pos && heading.level === b[i].level && heading.text === b[i].text);

export function Contents({ headings, onJump }: { headings: Heading[]; onJump: (pos: number) => void }) {
  return (
    <nav aria-label={t("Contents")} className="flex flex-col border-y border-fg/12 py-2">
      {headings.map(({ pos, level, text }) => (
        <div key={pos} className={cx("-mr-2 flex items-stretch", !level && "-ml-2")}>
          {Array.from({ length: Math.min(level, 4) }, (_, step) => (
            <span key={step} aria-hidden className={cx("ml-1 shrink-0 border-l border-fg/12", step === Math.min(level, 4) - 1 ? "w-2" : "w-4")} />
          ))}
          <button type="button" onClick={() => onJump(pos)} className={cx("min-w-0 flex-1 rounded-md px-2 py-1 text-left text-body wrap-anywhere hover:bg-hover hover:text-fg touch:py-2", level ? "text-muted" : "font-medium")}>
            {text}
          </button>
        </div>
      ))}
    </nav>
  );
}

const SHOWN = 8;

function dayOf(at: Date): string {
  const now = new Date();
  if (isoDate(at) === isoDate(now)) return t("Today");
  if (isoDate(at) === isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return t("Yesterday");
  return at.toLocaleDateString(locale(), { day: "numeric", month: "long", year: at.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

export interface EarlierVersion {
  id: number;
  text: string;
  written_at: string;
  note?: string;
}

export function Versions<T extends EarlierVersion>({ versions, error, onRestore }: { versions: T[] | null | undefined; error: string | null; onRestore: (version: T) => Promise<unknown> }) {
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const restore = async (version: T) => {
    setBusy(true);
    await onRestore(version);
    setBusy(false);
  };
  const shown = all ? versions : versions?.slice(0, SHOWN);
  return (
    <section aria-label={t("History")} className="flex flex-col gap-1.5">
      {error && <ErrorNote message={error} />}
      {versions?.length === 0 && <p className="text-xs text-muted">{t("No earlier versions yet")}</p>}
      <ol className="-mx-1.5 flex flex-col gap-0.5">
        {shown?.map((version) => {
          const active = open === version.id;
          const at = new Date(version.written_at);
          return (
            <li key={version.id}>
              <button
                type="button"
                aria-expanded={active}
                onClick={() => setOpen(active ? null : version.id)}
                className="flex min-h-8 w-full items-center gap-3 rounded-md px-1.5 text-left text-body hover:bg-hover aria-expanded:bg-hover touch:min-h-11"
              >
                <span className="min-w-0 flex-1 truncate">{dayOf(at)}</span>
                {version.note && <span className="shrink-0 text-xs text-muted">{version.note}</span>}
                <span className="tabular shrink-0 text-xs text-muted">{at.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</span>
              </button>
              {active && (
                <div className="flex flex-col items-start gap-2 px-1.5 pt-2 pb-3">
                  <div data-selectable className="max-h-64 w-full overflow-auto font-mono text-xs whitespace-pre-wrap text-fg/70">
                    {version.text}
                  </div>
                  <Button size="sm" loading={busy} onClick={() => restore(version)}>
                    {t("Restore")}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {versions && !all && versions.length > SHOWN && (
        <Button size="sm" variant="ghost" className="-ml-2.5 self-start text-muted" onClick={() => setAll(true)}>
          {t("{n} more", { n: versions.length - SHOWN })}
        </Button>
      )}
    </section>
  );
}

export function TitleInput({
  value,
  onChange,
  onCommit,
  onEnter,
  onCancel,
  focus,
  placeholder,
  className,
}: {
  value: string;
  onChange: (title: string) => void;
  onCommit: () => unknown;
  onEnter: () => void;
  onCancel?: () => void;
  focus?: "start" | "select";
  placeholder?: string;
  className?: string;
}) {
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const field = area.current?.querySelector("textarea");
    field?.focus();
    if (focus === "select") field?.select();
  }, []);
  return (
    <div ref={area} className={cx("min-w-0 flex-1 max-md:order-last max-md:basis-full", className)}>
      <Textarea
        rows={1}
        value={value}
        aria-label={t("Title")}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))}
        onBlur={() => void onCommit()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && onCancel) {
            onCancel();
            e.currentTarget.blur();
          }
          if (e.key !== "Enter") return;
          e.preventDefault();
          void Promise.resolve(onCommit()).then(onEnter);
        }}
        className={cx("border-transparent! bg-transparent! px-0! py-0! leading-tight! shadow-none!", PAGE_TITLE)}
      />
    </div>
  );
}
