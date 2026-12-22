import { type ReactNode } from "react";
import { Plus } from "lucide-react";
import { PageHeader, Tabs, t } from "@mid/ui";
import { useApp } from "../lib/app";

type Tab = "nutrition" | "nutrients" | "foods";

const TABS: { value: Tab; label: string }[] = [
  { value: "nutrition", label: t("Diary") },
  { value: "nutrients", label: t("Nutrients") },
  { value: "foods", label: t("My foods") },
];

export function NutritionHeader({ tab, actions }: { tab: Tab; actions?: ReactNode }) {
  const { go } = useApp();
  return (
    <>
      <PageHeader title={t("Nutrition")} subtitle={t("Diary, nutrients and own foods.")} actions={actions} primary={{ label: t("Add food"), icon: <Plus className="size-3.5" />, onClick: () => go("nutrition", { new: "1" }) }} />
      <Tabs items={TABS} value={tab} onChange={(next) => next !== tab && go(next)} />
    </>
  );
}
