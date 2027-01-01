import { useState } from "react";
import { AppearanceCard, AppLockCard, McpCard, PageHeader, SyncCard, Tabs, UpdatesCard, t } from "@mid/ui";
import { FoldersCard } from "../components/FoldersCard";
import { FormulasCard } from "../components/FormulasCard";
import { useApp } from "../lib/app";

export default function SettingsPage() {
  const { settings, updateSettings } = useApp();
  const [tab, setTab] = useState<"general" | "latex">("general");
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("Settings")} subtitle={t("Folder, formulas, appearance, lock, sync and updates.")} />
      <div className="overflow-x-auto">
        <Tabs
          items={[
            { value: "general", label: t("General") },
            { value: "latex", label: "LaTeX" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === "general" && (
        <>
          <FoldersCard />
          <AppearanceCard onLanguage={(language) => void updateSettings({ language })} />
          <AppLockCard />
          <UpdatesCard checkUpdates={settings.check_updates} onCheckUpdates={(v) => void updateSettings({ check_updates: v })} />
          <SyncCard />
          <McpCard />
        </>
      )}
      {tab === "latex" && <FormulasCard />}
    </div>
  );
}
