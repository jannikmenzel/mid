import { Meta } from "@mid/ui";
import { type Macros } from "../lib/api";
import { kcal, macroParts } from "../lib/format";

export function MacroRow({ macros, energy = true }: { macros: Macros; energy?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2 text-body">
      <Meta className="text-xs text-muted" parts={macroParts(macros)} />
      {energy && <span className="tabular shrink-0 font-medium">{kcal(macros.kcal)}</span>}
    </div>
  );
}
