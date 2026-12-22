import { t } from "@mid/ui";
import { AVERAGES, type Range } from "../lib/bars";

export const avg = (value: string) => t("Avg. {value}", { value });

export function Compared({ range }: { range: Range }) {
  return <p className="border-t border-line px-4 py-2 text-xs text-muted">{t("Compared with {range}", { range: AVERAGES[range] })}</p>;
}
