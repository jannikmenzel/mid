import { AppearanceCard, AppLockCard, IS_ANDROID, McpCard, PageHeader, SyncCard, UpdatesCard, dataChanged, t } from "@mid/ui";
import { HealthCard } from "../components/HealthCard";
import { ProductsCard } from "../components/ProductsCard";
import { ProfileCard } from "../components/ProfileCard";
import { useApp } from "../lib/app";

export default function SettingsPage() {
  const { settings, updateSettings } = useApp();
  return (
    <>
      <PageHeader title={t("Settings")} subtitle={t("Profile, sync and updates.")} />
      <div className="flex flex-col gap-4">
        <AppearanceCard onLanguage={(language) => void updateSettings({ language })} />
        <ProfileCard />
        {IS_ANDROID && <HealthCard />}
        <ProductsCard />
        <AppLockCard />
        <UpdatesCard checkUpdates={settings.check_updates} onCheckUpdates={(v) => void updateSettings({ check_updates: v })} />
        <SyncCard onDownloaded={dataChanged} />
        <McpCard />
      </div>
    </>
  );
}
