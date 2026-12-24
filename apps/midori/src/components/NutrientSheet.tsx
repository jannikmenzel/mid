import { useRef } from "react";
import { ErrorNote, ListGroup, ListRow, Sheet, Skeleton, lang, t, useDataChanged, useRetained } from "@mid/ui";
import { type NutrientIdea, type NutrientRow } from "../lib/api";
import { grams, kcal, percent, rounded, scale } from "../lib/format";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";
import { useQuickLog } from "./QuickLog";

export interface NutrientTarget {
  row: NutrientRow;
  reference: number;
  from: string;
  to: string;
}

export const nutrientName = (row: NutrientRow) => (lang() === "de" ? row.name_de : row.name_en);

const portion = (idea: NutrientIdea) => [idea.amount_mg === idea.portion_mg && idea.portion_name, grams(idea.amount_mg / 1000)].filter(Boolean).join(", ");

function Detail({ row, reference, from, to }: NutrientTarget) {
  const { logButton, logging } = useQuickLog();
  const listed = useRef<NutrientIdea[]>([]);
  const { data, error, reload } = useShown(queries.nutrientDetail(row.key, from, to), (d) => d.key === row.key && d.from === from && d.to === to);

  useDataChanged(reload);

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Skeleton rows={6} />;
  if (!logging) listed.current = (row.average ?? 0) < reference ? data.ideas : [];
  const ideas = listed.current;
  const value = (n: number) => `${rounded(n)} ${row.unit}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-lg border border-line">
        <ListGroup title={t("Your sources")} aside={from !== to && t("Avg. per day with entries")}>
          {data.sources.length === 0 && <li className="px-4 py-3 text-body text-muted">{t("No source in your entries")}</li>}
          {data.sources.map((source) => (
            <ListRow key={source.food_ref} title={source.name} meta={[value(source.average)]} value={percent(source.share * 100)} />
          ))}
        </ListGroup>
      </div>
      {ideas.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-line">
          <ListGroup title={t("What would help")}>
            {ideas.map((idea) => (
              <ListRow
                key={idea.food_ref}
                title={idea.name}
                meta={[portion(idea), kcal(scale(idea, idea.amount_mg / 100_000).kcal)]}
                value={
                  <span className="flex items-center gap-2">
                    {`+${value(idea.value)}`}
                    {logButton(idea)}
                  </span>
                }
              />
            ))}
          </ListGroup>
        </div>
      )}
    </div>
  );
}

export function NutrientSheet({ target, onClose }: { target: NutrientTarget | null; onClose: () => void }) {
  const shown = useRetained(target);
  return (
    <Sheet open={target !== null} onClose={onClose} title={shown && nutrientName(shown.row)}>
      {shown && <Detail key={shown.row.key} {...shown} />}
    </Sheet>
  );
}
