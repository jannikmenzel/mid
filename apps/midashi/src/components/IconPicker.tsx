import { useEffect, useMemo, useState } from "react";
import { FileText } from "lucide-react";
import { cx, Input, t, useFloatingPanel } from "@mid/ui";
import { findIcons, loadIcons, splitIcon, useIcons } from "../lib/icons";
import { colorOf, TONES } from "../lib/labels";
import { PageIcon } from "./PageIcon";

const SHOWN = 160;

export function IconPicker({ icon, fallback, onChange, size = "md" }: { icon: string | null; fallback?: string | null; onChange: (icon: string) => void; size?: "md" | "lg" }) {
  const popover = useFloatingPanel(380, 316, t("Icon"));
  const all = useIcons();
  const [query, setQuery] = useState("");
  const { name, tone } = splitIcon(icon || fallback);
  const [picked, setPicked] = useState(tone);
  useEffect(() => setPicked(tone), [tone]);
  useEffect(() => {
    if (popover.open) void loadIcons();
    else setQuery("");
  }, [popover.open]);
  const found = useMemo(() => findIcons(all, query).slice(0, SHOWN), [all, query]);
  const write = (next: string, color: string) => onChange(color === "neutral" ? next : `${next}:${color}`);
  const big = size === "lg";
  return (
    <div ref={popover.anchor} className="relative">
      <button
        type="button"
        aria-label={t("Icon")}
        title={t("Icon")}
        aria-expanded={popover.open}
        onClick={() => (popover.open ? popover.hide() : popover.show())}
        className={cx("inline-flex shrink-0 items-center justify-center rounded-md hover:bg-hover", big ? "size-10 touch:size-11" : "size-8 touch:size-11")}
      >
        {name ? <PageIcon icon={icon} fallback={fallback} className={big ? "size-7" : "size-5"} /> : <FileText className={cx("text-muted/60", big ? "size-7" : "size-5")} />}
      </button>
      {popover.panel(
        <>
          <div className="flex flex-col gap-2 border-b border-line p-2">
            <Input autoFocus value={query} placeholder={t("Search…")} aria-label={t("Search…")} onChange={(e) => setQuery(e.target.value)} />
            <div className="flex items-center gap-1" role="radiogroup" aria-label={t("Color")}>
              {TONES.map((color) => (
                <button
                  key={color.value}
                  type="button"
                  role="radio"
                  aria-checked={picked === color.value}
                  aria-label={color.label}
                  title={color.label}
                  onClick={() => {
                    setPicked(color.value);
                    if (name) write(name, color.value);
                  }}
                  className={cx("flex size-7 items-center justify-center rounded-md hover:bg-hover touch:size-10", picked === color.value && "bg-hover")}
                >
                  <span className="size-3.5 rounded-full" style={{ background: colorOf(color.value) ?? "var(--muted)" }} />
                </button>
              ))}
            </div>
          </div>
          <div className="grid max-h-64 min-h-0 grid-cols-8 content-start gap-0.5 overflow-y-auto p-2" style={{ color: colorOf(picked) ?? undefined }}>
            {found.map(({ name: id, Icon }) => (
              <button
                key={id}
                type="button"
                aria-label={id}
                title={id}
                onClick={() => {
                  write(id, picked);
                  popover.hide();
                }}
                className={cx("flex aspect-square items-center justify-center rounded-md hover:bg-hover", id === name && "bg-hover")}
              >
                <Icon className="size-4.5" />
              </button>
            ))}
            {!found.length && <p className="col-span-8 px-1 py-2 text-body text-muted">{t("No results")}</p>}
          </div>
          {icon && (
            <button
              type="button"
              onClick={() => {
                onChange("");
                popover.hide();
              }}
              className="border-t border-line px-3 py-2 text-left text-body text-muted hover:bg-subtle hover:text-fg"
            >
              {t("No icon")}
            </button>
          )}
        </>,
      )}
    </div>
  );
}
