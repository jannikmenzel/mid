import { t } from "@mid/ui";

export function OfGoal({ value }: { value: string | null }) {
  return value === null ? null : <span className="ml-1.5 text-xs font-normal tracking-normal whitespace-nowrap text-muted">{t("of {value}", { value })}</span>;
}
