import { useState } from "react";
import { Button, OnboardingScreen, OnboardingWelcome, ThemePicker, errorMessage, t, useSteps, useToast } from "@mid/ui";
import { Mark } from "../components/Mark";
import { BasicFields, DietField, useProfileForm } from "../components/ProfileFields";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { APP_NAME } from "../lib/i18n";

type Step = "welcome" | "theme" | "diet" | "profile";

export default function Onboarding() {
  const { updateSettings } = useApp();
  const { step, dir, go, back } = useSteps<Step>("welcome");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const profile = useProfileForm();

  const finish = async () => {
    setBusy(true);
    await updateSettings({ onboarded: true });
    setBusy(false);
  };

  const save = async () => {
    if (!profile.loaded || profile.empty) return finish();
    const input = profile.read();
    if (!input) return toast.error(t("Check the date and the numbers"));
    try {
      await api.saveProfile(input);
    } catch (e) {
      return toast.error(errorMessage(e));
    }
    await finish();
  };

  if (step === "welcome")
    return <OnboardingWelcome mark={<Mark className="size-16 overflow-visible" />} name={APP_NAME} onStart={() => go("theme")} onSkip={finish} onLanguage={(language) => void updateSettings({ language })} busy={busy} />;

  if (step === "theme")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={{ index: 0, total: 3 }}
        onBack={back}
        title={t("Light or dark?")}
        text={t("You can change this any time in the settings.")}
        actions={
          <Button variant="primary" className="w-full" onClick={() => go("diet")}>
            {t("Continue")}
          </Button>
        }
      >
        <ThemePicker wide />
      </OnboardingScreen>
    );

  if (step === "diet")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={{ index: 1, total: 3 }}
        onBack={back}
        title={t("How do you eat?")}
        text={t("Midori only suggests what fits.")}
        actions={
          <Button variant="primary" className="w-full" onClick={() => go("profile")}>
            {t("Continue")}
          </Button>
        }
      >
        <DietField form={profile.form} set={profile.set} />
      </OnboardingScreen>
    );

  return (
    <OnboardingScreen
      step={step}
      dir={dir}
      progress={{ index: 2, total: 3 }}
      onBack={back}
      title={t("A few details")}
      text={t("Optional, for your calorie target.")}
      actions={
        <Button variant={profile.empty ? "secondary" : "primary"} className="w-full" loading={busy} onClick={save}>
          {profile.empty ? t("Skip") : t("Done")}
        </Button>
      }
    >
      <BasicFields form={profile.form} set={profile.set} />
    </OnboardingScreen>
  );
}
