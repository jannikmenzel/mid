import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import { Download, X } from "lucide-react";
import { api, errorMessage, type Release } from "../lib/api";
import { appName } from "../lib/app";
import { UPDATE_EVENT } from "../lib/events";
import { t } from "../lib/i18n";
import { useCompact } from "../lib/platform";
import { MomentStroke, useMoment } from "./ActionMoment";
import { BottomSheet, useBackClose, useEscape, useFocusTrap, useFrozen, usePresence } from "./overlay";
import { Button, Card, cx, IconButton, ToolButton, useToast } from "./ui";

const HEADINGS: Record<string, string> = {
  Added: t("New"),
  Changed: t("Changed"),
  Fixed: t("Fixed"),
  Removed: t("Removed"),
};

const DISMISSED_KEY = "update-dismissed";
const VERSION_KEY = "last-version";

function readDismissed() {
  try {
    return sessionStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function swapLastVersion(current: string) {
  try {
    const last = localStorage.getItem(VERSION_KEY);
    localStorage.setItem(VERSION_KEY, current);
    return last;
  } catch {
    return current;
  }
}

export function useUpdate() {
  const toast = useToast();
  const moment = useMoment();
  const [available, setAvailable] = useState<Release | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [restarts, setRestarts] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [dismissed, setDismissed] = useState(readDismissed);

  useEffect(() => {
    api
      .updateStatus()
      .then((s) => {
        setAvailable(s.available);
        setCurrent(s.current);
        setRestarts(s.restarts);
      })
      .catch(() => {});
    const onChecked = (e: Event) => setAvailable((e as CustomEvent<Release | null>).detail);
    window.addEventListener(UPDATE_EVENT, onChecked);
    const unlisten = listen<Release>("update-available", (e) => setAvailable(e.payload));
    return () => {
      window.removeEventListener(UPDATE_EVENT, onChecked);
      unlisten.then((off) => off()).catch(() => {});
    };
  }, []);

  const install = async () => {
    if (!available) return;
    setInstalling(true);
    try {
      const vars = { current: available.version, app: appName() };
      const title = `${appName()} ${available.version}`;
      if (!restarts) {
        await moment.run(
          { kind: "update", title: t("Installing update"), detail: t("Version {current}, {app} closes during the install", vars) },
          () => api.installUpdate(),
          () => ({ kind: "update", title, detail: t("Download started. Open the file to install the update.") }),
        );
        setInstalling(false);
        return;
      }
      await moment.run(
        { kind: "update", title: t("Installing update"), detail: t("Version {current}, {app} restarts afterwards", vars) },
        () => api.installUpdate().then(() => new Promise<void>(() => {})),
        () => ({ kind: "update", title, detail: t("Update installed") }),
      );
    } catch (e) {
      toast.error(errorMessage(e));
      setInstalling(false);
    }
  };

  const dismiss = () => {
    if (!available) return;
    try {
      sessionStorage.setItem(DISMISSED_KEY, available.version);
    } catch {
      return setDismissed(available.version);
    }
    setDismissed(available.version);
  };

  return { available, current, restarts, installing, install, hinted: !!available && dismissed !== available.version, dismiss };
}

export type UpdateState = ReturnType<typeof useUpdate>;

export function useInstalledNotice(current: string | null, ready = true) {
  const moment = useMoment();
  useEffect(() => {
    if (!current || !ready) return;
    const last = swapLastVersion(current);
    if (last && last !== current && current.localeCompare(last, undefined, { numeric: true }) > 0) {
      void moment.show({ kind: "update", title: `${appName()} ${current}`, detail: t("Update installed"), instant: true });
    }
  }, [current, ready, moment]);
}

export function UpdateHint({ update, onOpen, className }: { update: UpdateState; onOpen: () => void; className?: string }) {
  if (!update.hinted || !update.available) return null;
  return (
    <div className={cx("raised flex items-center gap-1 rounded-md border border-line bg-panel py-1.5 pr-1 pl-2.5", className)}>
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <Download className="size-3.5 shrink-0 text-info" />
        <span className="min-w-0">
          <span className="block truncate text-xs">{t("Update available")}</span>
          <span className="block text-2xs text-muted">{t("Version {current}", { current: update.available.version })}</span>
        </span>
      </button>
      <IconButton label={t("Close")} onClick={update.dismiss}>
        <X className="size-3.5" />
      </IconButton>
    </div>
  );
}

export function inline(text: string) {
  return text.split(/(\*\*.+?\*\*|`[^`]+`)/g).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith("`")) return <code key={i} className="rounded bg-subtle px-1 font-mono text-2xs">{part.slice(1, -1)}</code>;
    return <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>;
  });
}

function UpdateHero({ release, restarts, className }: { release: Release; restarts: boolean; className?: string }) {
  return (
    <div className={cx("flex flex-col items-center gap-3 px-4 text-center lg:px-6", className)}>
      <svg viewBox="0 0 64 64" className="size-16" fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <MomentStroke d="M32 8a16 16 0 0 0 24 24a24 24 0 1 1-24-24z" at={150} ms={1300} />
        <MomentStroke d="M47 8v8M43 12h8" at={1150} ms={350} />
        <MomentStroke d="M55 19v4M53 21h4" at={1400} ms={300} />
      </svg>
      <div className="moment-text flex flex-col items-center gap-2">
        <h2 className="font-serif text-[28px] leading-tight font-normal tracking-tight">{`${appName()} ${release.version}`}</h2>
        <p className="text-[13px] text-balance text-muted lg:max-w-64 lg:text-body">
          {restarts ? t("Takes just a moment, then {app} restarts.", { app: appName() }) : t("Takes just a moment. {app} closes for it.", { app: appName() })}
        </p>
      </div>
    </div>
  );
}

function UpdateNotes({ release, className }: { release: Release; className?: string }) {
  return (
    <div className={cx("flex flex-col gap-3", className)}>
      {release.notes.map((section, i) => (
        <div key={i} className="update-rise" style={{ "--i": i } as CSSProperties}>
          <Card title={HEADINGS[section.title] ?? section.title}>
            <ul className="flex flex-col gap-2 p-4">
              {section.items.map((item, j) => (
                <li key={j} className="flex gap-2.5 text-body">
                  <span className="mt-2 size-1 shrink-0 rounded-full bg-muted" />
                  <span>{inline(item)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ))}
    </div>
  );
}

export function UpdateDialog({ update, open, onClose }: { update: UpdateState; open: boolean; onClose: () => void }) {
  const compact = useCompact();
  const panel = useRef<HTMLDivElement>(null);
  useEscape(open && !compact, onClose);
  useBackClose(open && !compact, onClose);
  useFocusTrap(open && !compact, panel);
  const { visible, state } = usePresence(open);
  const gone = open && !update.available;
  const release = useFrozen(update.available, open && !gone);
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!release) return null;
  const label = `${appName()} ${release.version}`;
  const install = () => {
    onClose();
    void update.install();
  };
  const footer = (
    <>
      <Button onClick={onClose} className={compact ? "basis-1/3" : "mr-auto"}>
        {t("Later")}
      </Button>
      <Button variant="primary" icon={<Download className="size-3.5" />} onClick={install}>
        {t("Update now")}
      </Button>
    </>
  );
  if (compact)
    return (
      <BottomSheet open={open} onClose={onClose} label={label} footer={footer} bodyClassName="" layer="z-50">
        <div className="relative isolate overflow-hidden [--sky-height:100%]">
          <div className="sky update-sky" aria-hidden />
          <UpdateHero release={release} restarts={update.restarts} className="pt-9 pb-6" />
          <UpdateNotes release={release} className="px-4 pt-1 pb-5" />
        </div>
      </BottomSheet>
    );
  if (!visible) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" data-state={state}>
      <div className="anim-overlay absolute inset-0 bg-overlay backdrop-blur-sm" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={label}
        className="floating anim-dialog relative isolate flex max-h-[min(640px,calc(100dvh-2rem))] w-full max-w-4xl overflow-hidden rounded-xl border border-line bg-panel [--sky-height:100%]"
      >
        <div className="sky update-sky" aria-hidden />
        <UpdateHero release={release} restarts={update.restarts} className="w-[38%] shrink-0 justify-center py-10" />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 justify-end px-2.5 pt-2.5">
            <ToolButton aria-label={t("Close")} title={t("Close")} onClick={onClose}>
              <X className="size-4" />
            </ToolButton>
          </div>
          <UpdateNotes release={release} className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-6" />
          <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer>
        </div>
      </div>
    </div>,
    document.body,
  );
}
