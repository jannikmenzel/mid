import { AppearanceCard, AppLockCard, McpCard, PageHeader, SyncCard, UpdatesCard, t } from "@mid/ui";
import { CommitCard } from "../components/CommitCard";
import { FoldersCard } from "../components/FoldersCard";
import { useApp } from "../lib/app";

export default function SettingsPage() {
  const { settings, updateSettings } = useApp();
  return (
    <>
      <PageHeader title={t("Settings")} subtitle={t("Folder, appearance, lock, sync and updates.")} />
      <div className="flex flex-col gap-4">
        <FoldersCard />
        <CommitCard />
        <AppearanceCard onLanguage={(language) => void updateSettings({ language })} />
        <AppLockCard />
        <UpdatesCard checkUpdates={settings.check_updates} onCheckUpdates={(v) => void updateSettings({ check_updates: v })} />
        <SyncCard />
        <McpCard />
      </div>
    </>
  );
}
