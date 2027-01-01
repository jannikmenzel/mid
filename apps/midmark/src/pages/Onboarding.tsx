import { useState } from "react";
import { FolderOpen } from "lucide-react";
import { Button, OnboardingScreen, OnboardingWelcome, ThemePicker, t, useSteps } from "@mid/ui";
import { Mark } from "../components/Mark";
import { useApp } from "../lib/app";
import { APP_NAME } from "../lib/i18n";

type Step = "welcome" | "theme" | "folder";

export default function Onboarding() {
  const { vault, openVault, updateSettings } = useApp();
  const { step, dir, go, back } = useSteps<Step>("welcome");
  const [busy, setBusy] = useState(false);

  const finish = async () => {
    setBusy(true);
    await updateSettings({ onboarded: true });
    setBusy(false);
  };

  if (step === "welcome")
    return <OnboardingWelcome mark={<Mark className="size-16 overflow-visible" />} name={APP_NAME} onStart={() => go("theme")} onSkip={finish} onLanguage={(language) => void updateSettings({ language })} busy={busy} />;

  if (step === "theme")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={{ index: 0, total: 2 }}
        onBack={back}
        title={t("Light or dark?")}
        actions={
          <Button variant="primary" className="w-full" onClick={() => go("folder")}>
            {t("Next")}
          </Button>
        }
      >
        <ThemePicker wide />
      </OnboardingScreen>
    );

  return (
    <OnboardingScreen
      step={step}
      dir={dir}
      progress={{ index: 1, total: 2 }}
      onBack={back}
      title={t("Where are your notes?")}
      text={t("Pick a folder with Markdown files or an empty one. An Obsidian vault works as it is.")}
      actions={
        <Button variant="primary" className="w-full" loading={busy} disabled={!vault} onClick={finish}>
          {t("Done")}
        </Button>
      }
    >
      <Button className="w-full" icon={<FolderOpen className="size-3.5" />} onClick={() => void openVault()}>
        <span className="truncate">{vault?.name ?? t("Open folder")}</span>
      </Button>
    </OnboardingScreen>
  );
}
