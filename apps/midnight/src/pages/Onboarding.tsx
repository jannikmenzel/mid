import { useState } from "react";
import { AppearanceCard, AppLockCard, Button, Card, CardBody, CurrencySelect, Field, Input, OnboardingDone, OnboardingScreen, OnboardingWelcome, Toggle, UpdatesCard, t, useSteps } from "@mid/ui";
import { type Settings } from "../lib/api";
import { useApp } from "../lib/nav";
import { Mark } from "../components/Mark";
import { CountrySelect, PlaceInput } from "../components/fields";

type Step = "welcome" | "company" | "tax" | "personal" | "done";

const PATH: Step[] = ["company", "tax", "personal"];

const DEFAULT_NOTE = "Thank you for your business.";

export default function Onboarding() {
  const { settings, updateSettings } = useApp();
  const { step, dir, go, back } = useSteps<Step>("welcome");
  const [form, setForm] = useState<Settings>(settings);
  const [useOwnName, setUseOwnName] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setForm((f) => ({ ...f, [k]: v }));
  const companyName = useOwnName ? form.company_owner.trim() : form.company_name.trim();
  const index = PATH.indexOf(step);
  const progress = index >= 0 ? { index, total: PATH.length } : undefined;

  const saveAndGo = async (patch: Partial<Settings>, next: Step) => {
    setBusy(true);
    const saved = await updateSettings(patch);
    setBusy(false);
    if (saved) go(next);
  };

  const saveCompany = () =>
    saveAndGo(
      {
        company_owner: form.company_owner,
        company_name: companyName,
        company_address_line1: form.company_address_line1,
        company_zip: form.company_zip,
        company_city: form.company_city,
        company_country: form.company_country,
        company_email: form.company_email,
        invoice_note: form.invoice_note === DEFAULT_NOTE ? t("Thank you for your business.") : form.invoice_note,
      },
      "tax",
    );

  const finish = async () => {
    if (!(await updateSettings({ onboarded: true }))) back();
  };

  if (step === "welcome")
    return <OnboardingWelcome mark={<Mark className="size-16 overflow-visible" />} name="Midnight" onStart={() => go("company")} onLanguage={(language) => void updateSettings({ language })} />;

  if (step === "company")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={progress}
        onBack={back}
        title={t("Company details")}
        text={t("These details appear on your invoices. You can change them later in the settings.")}
        actions={
          <Button variant="primary" className="w-full" loading={busy} disabled={!companyName} onClick={saveCompany}>
            {t("Continue")}
          </Button>
        }
      >
        <Card>
          <CardBody>
            <Field label={t("Your name")}>
              <Input value={form.company_owner} onChange={(e) => set("company_owner", e.target.value)} autoFocus />
            </Field>
            <Toggle checked={useOwnName} onChange={setUseOwnName} label={t("Use my name as the company name")} hint={t("If you don't have a separate company name")} />
            {!useOwnName && (
              <Field label={t("Company name")}>
                <Input value={form.company_name} onChange={(e) => set("company_name", e.target.value)} />
              </Field>
            )}
            <Field label={t("Street and number")}>
              <Input value={form.company_address_line1} onChange={(e) => set("company_address_line1", e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label={t("Postcode and town")}>
                <PlaceInput
                  zip={form.company_zip}
                  city={form.company_city}
                  onChange={(p) =>
                    setForm((f) => ({
                      ...f,
                      company_zip: p.zip,
                      company_city: p.city,
                      ...(p.country && { company_country: p.country }),
                    }))
                  }
                />
              </Field>
              <Field label={t("Country")}>
                <CountrySelect value={form.company_country} onChange={(v) => set("company_country", v)} />
              </Field>
            </div>
            <Field label={t("Email")}>
              <Input value={form.company_email} onChange={(e) => set("company_email", e.target.value)} />
            </Field>
          </CardBody>
        </Card>
      </OnboardingScreen>
    );

  if (step === "tax")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={progress}
        onBack={back}
        title={t("Tax and currency")}
        text={t("You can change both later in the settings.")}
        actions={
          <Button
            variant="primary"
            className="w-full"
            loading={busy}
            onClick={() =>
              saveAndGo(
                {
                  base_currency: form.base_currency,
                  small_business: form.small_business,
                },
                "personal",
              )
            }
          >
            {t("Continue")}
          </Button>
        }
      >
        <Card>
          <CardBody>
            <Field label={t("Currency")}>
              <CurrencySelect value={form.base_currency} onChange={(e) => set("base_currency", e.target.value)} />
            </Field>
            <Toggle checked={form.small_business} onChange={(v) => set("small_business", v)} label={t("Small business under § 19 UStG")} hint={t("Invoices without VAT")} />
          </CardBody>
        </Card>
      </OnboardingScreen>
    );

  if (step === "personal")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={progress}
        onBack={back}
        title={t("A few settings")}
        text={t("Theme, app lock and updates. You can change all of it later in Settings.")}
        actions={
          <Button variant="primary" className="w-full" onClick={() => go("done")}>
            {t("Continue")}
          </Button>
        }
      >
        <AppearanceCard onboarding />
        <AppLockCard />
        <UpdatesCard checkUpdates={settings.check_updates} onCheckUpdates={(v) => void updateSettings({ check_updates: v })} />
      </OnboardingScreen>
    );

  return <OnboardingDone title={t("Ready to go")} onDone={finish} />;
}
