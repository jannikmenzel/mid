import { AppearanceCard, AppLockCard, McpCard, PageHeader, SyncCard, UpdatesCard, dataChanged, setLang, t } from "@mid/ui";
import { useApp } from "../lib/app";

export default function SettingsPage() {
  const { settings, updateSettings } = useApp();
  return (
    <>
      <PageHeader title={t("Settings")} subtitle={t("Appearance, lock, sync and updates.")} />
      <div className="flex flex-col gap-4">
        <AppearanceCard
          onLanguage={async (language) => {
            await updateSettings({ language });
            setLang(language);
          }}
        />
        <AppLockCard />
        <UpdatesCard checkUpdates={settings.check_updates} onCheckUpdates={(v) => void updateSettings({ check_updates: v })} />
        <SyncCard onDownloaded={dataChanged} />
        <McpCard />
      </div>
    </>
  );
}
