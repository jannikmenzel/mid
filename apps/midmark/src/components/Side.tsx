import { type ReactNode, useEffect } from "react";
import { GitBranch, Hash, History } from "lucide-react";
import { IconButton, t, useDataChanged, useQuery, useRemembered } from "@mid/ui";
import { queries } from "../lib/queries";
import { Repository } from "./Repository";
import { Tags } from "./Tags";

type Tab = "git" | "history" | "tags";

const TABS = [
  { value: "git", label: t("Version control"), icon: GitBranch },
  { value: "history", label: t("History"), icon: History },
  { value: "tags", label: t("Tags"), icon: Hash },
] as const;

export function Side({ note, slot }: { note: boolean; slot: (host: HTMLElement | null) => void }) {
  const git = useQuery(queries.git());
  const [chosen, setChosen] = useRemembered<Tab>("midmark:side-tab", "git", TABS);
  useDataChanged(git.reload);
  useEffect(() => {
    const look = () => void git.reload();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [git.reload]);

  const tabs = TABS.filter((tab) => tab.value !== "git" || git.data || git.error);
  const tab = tabs.find((item) => item.value === chosen) ?? tabs[tabs.length - 1];
  const panels: Record<Tab, ReactNode> = {
    git: null,
    history: note ? <div ref={slot} /> : <p className="text-xs text-muted">{t("No note open")}</p>,
    tags: <Tags />,
  };
  const step = (by: number) => {
    const next = tabs[(tabs.indexOf(tab) + by + tabs.length) % tabs.length];
    setChosen(next.value);
    document.getElementById(`side-${next.value}`)?.focus();
  };
  return (
    <>
      <div
        role="tablist"
        aria-label={t("Sidebar")}
        className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") step(1);
          if (e.key === "ArrowLeft") step(-1);
        }}
      >
        {tabs.map(({ value, label, icon: Icon }) => (
          <IconButton key={value} id={`side-${value}`} role="tab" label={label} aria-selected={tab.value === value} aria-controls="side-panel" tabIndex={tab.value === value ? 0 : -1} active={tab.value === value} className="flex-1" onClick={() => setChosen(value)}>
            <Icon className="size-4 touch:size-5" />
          </IconButton>
        ))}
      </div>
      <div id="side-panel" role="tabpanel" aria-labelledby={`side-${tab.value}`} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-scroll py-3 pr-1 pl-3 [&::-webkit-scrollbar]:w-2!">
        {tabs[0].value === "git" && (
          <div className={tab.value === "git" ? "contents" : "hidden"}>
            <Repository git={git.data} error={git.error} reload={git.reload} />
          </div>
        )}
        {panels[tab.value]}
      </div>
    </>
  );
}
