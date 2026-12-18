import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { IS_MAC, useCompact } from "../lib/platform";
import { cx, NOTICE } from "./ui";

type Entry = { key: string; text: string; title: string };

let entries: Entry[] = [];
const listeners = new Set<() => void>();

export function setSyncStatus(key: string, text: string | null, title = text ?? "") {
  const known = entries.some((e) => e.key === key);
  if (!text) entries = entries.filter((e) => e.key !== key);
  else entries = known ? entries.map((e) => (e.key === key ? { key, text, title } : e)) : [...entries, { key, text, title }];
  listeners.forEach((listener) => listener());
}

function useEntries() {
  const [list, setList] = useState(entries);
  useEffect(() => {
    const update = () => setList(entries);
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);
  return list;
}

function useSlot() {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.querySelector<HTMLElement>("[data-sync-slot]")), []);
  return slot;
}

export function SyncStatusDock() {
  const list = useEntries();
  const slot = useSlot();
  const compact = useCompact();
  if (!list.length) return null;
  if (compact)
    return (
      <div className={cx("fixed inset-x-3 top-[calc(env(safe-area-inset-top)+0.5rem)] z-[55] flex flex-col gap-2", IS_MAC && "left-24")}>
        {list.map((entry) => (
          <div key={entry.key} role="status" className={NOTICE}>
            <Loader2 className="size-4 shrink-0 animate-spin text-muted" />
            <span className="min-w-0 truncate" title={entry.title}>
              {entry.text}
            </span>
          </div>
        ))}
      </div>
    );
  const notices = list.map((entry) => (
    <div key={entry.key} role="status" className="raised anim-toast flex items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-2 text-xs">
      <Loader2 className="size-3.5 shrink-0 animate-spin text-muted" />
      <span className="min-w-0 truncate" title={entry.title}>
        {entry.text}
      </span>
    </div>
  ));
  if (slot) return createPortal(notices, slot);
  return <div className="fixed bottom-16 left-2 z-[55] flex flex-col gap-2">{notices}</div>;
}
