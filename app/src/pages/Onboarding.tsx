import { useState } from "react";
import { Button, OnboardingScreen, OnboardingWelcome, ThemePicker, lang, setLang, t, useSteps, type Lang } from "@mid/ui";
import { Mark } from "../components/Mark";
import { useApp } from "../lib/app";
import { APP_NAME } from "../lib/i18n";

type Step = "welcome" | "theme";

export default function Onboarding() {
  const { updateSettings } = useApp();
  const { step, dir, go, back } = useSteps<Step>("welcome");
  const [busy, setBusy] = useState(false);

  const finish = async () => {
    setBusy(true);
    await updateSettings({ onboarded: true });
    setBusy(false);
  };

  const chooseLang = async (next: Lang) => {
    if (next === lang()) return;
    await updateSettings({ language: next });
    setLang(next);
  };

  if (step === "welcome")
    return <OnboardingWelcome mark={<Mark className="size-16 overflow-visible" />} name={APP_NAME} onStart={() => go("theme")} onSkip={finish} onLanguage={(v) => void chooseLang(v)} busy={busy} />;

  return (
    <OnboardingScreen
      step={step}
      dir={dir}
      progress={{ index: 0, total: 1 }}
      onBack={back}
      title={t("Light or dark?")}
      text={t("You can change this any time in the settings.")}
      actions={
        <Button variant="primary" className="w-full" loading={busy} onClick={finish}>
          {t("Done")}
        </Button>
      }
    >
      <ThemePicker wide />
    </OnboardingScreen>
  );
}
