import { Plus } from "lucide-react";
import { PageHeader, Tabs, t } from "@mid/ui";
import { useApp } from "../lib/app";

type Tab = "activity" | "body";

const TABS: { value: Tab; label: string }[] = [
  { value: "activity", label: t("Activity") },
  { value: "body", label: t("Body") },
];

export function FitnessHeader({ tab, add }: { tab: Tab; add: { label: string; onClick: () => void } }) {
  const { go } = useApp();
  return (
    <>
      <PageHeader title={t("Fitness")} subtitle={t("Activity and body.")} primary={{ ...add, icon: <Plus className="size-3.5" /> }} />
      <Tabs items={TABS} value={tab} onChange={(next) => next !== tab && go(next)} />
    </>
  );
}
