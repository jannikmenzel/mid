import { Plus, X } from "lucide-react";
import { t, useQuery, Button, Field, IconButton, PercentInput, PickSelect } from "@mid/ui";
import { api, type Classification, type Share, type TaxonomyKey } from "../lib/api";
import { categoryOptions, FULL, fromBp, toBp } from "../lib/allocation";
import { queries } from "../lib/queries";

export interface ClassRow {
  category: string;
  text: string;
}

export type ClassDraft = Record<TaxonomyKey, ClassRow[]>;

const TAXONOMIES: TaxonomyKey[] = ["sectors", "regions", "risk"];

export function emptyDraft(): ClassDraft {
  return { sectors: [], regions: [], risk: [] };
}

export function draftOf(list: Classification[]): ClassDraft {
  const draft = emptyDraft();
  for (const c of list) draft[c.taxonomy].push({ category: c.category, text: fromBp(c.weight_bp) });
  return draft;
}

export function sharesOf(rows: ClassRow[], single = false): Share[] {
  return rows
    .filter((r) => r.category)
    .map((r) => ({ category: r.category, weight_bp: single ? FULL : (toBp(r.text) ?? 0) }))
    .filter((s) => s.weight_bp > 0);
}

export async function saveDraft(securityId: string, draft: ClassDraft, before: ClassDraft) {
  for (const taxonomy of TAXONOMIES) {
    const single = taxonomy === "risk";
    const next = sharesOf(draft[taxonomy], single);
    if (JSON.stringify(next) !== JSON.stringify(sharesOf(before[taxonomy], single))) {
      await api.setClassification(securityId, taxonomy, next);
    }
  }
}

function Shares({ taxonomy, label, rows, onChange }: { taxonomy: TaxonomyKey; label: string; rows: ClassRow[]; onChange: (rows: ClassRow[]) => void }) {
  const categories = useQuery(queries.taxonomy(taxonomy));
  const options = categoryOptions(categories.data ?? []);
  const used = rows.reduce((s, r) => s + (toBp(r.text) ?? 0), 0);
  const set = (i: number, patch: Partial<ClassRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => onChange([...rows, { category: "", text: fromBp(Math.max(0, FULL - used)) }]);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">{label}</span>
        {rows.length > 0 && used < FULL && <span className="text-xs text-muted">{t("{pct} % not assigned", { pct: fromBp(FULL - used) })}</span>}
        {used > FULL && <span className="text-xs text-neg">{t("More than 100 %")}</span>}
      </div>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_6.5rem_auto] items-center gap-2">
          <PickSelect value={r.category} options={options} onChange={(v) => set(i, { category: v })} placeholder={t("Pick a category")} aria-label={label} />
          <PercentInput value={r.text} onChange={(v) => set(i, { text: v })} />
          <IconButton label={t("Remove")} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <X className="size-4" />
          </IconButton>
        </div>
      ))}
      <div>
        <Button size="sm" icon={<Plus className="size-3.5" />} onClick={add}>
          {t("Add share")}
        </Button>
      </div>
    </div>
  );
}

export function ClassificationFields({ draft, onChange, synced }: { draft: ClassDraft; onChange: (draft: ClassDraft) => void; synced: boolean }) {
  const risk = useQuery(queries.taxonomy("risk"));
  const riskOptions = [
    { value: "", label: t("Not set") },
    ...categoryOptions(risk.data ?? [], (c) => c.depth === 1),
  ];
  const set = (taxonomy: TaxonomyKey, rows: ClassRow[]) => onChange({ ...draft, [taxonomy]: rows });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-body font-medium">{t("Classification")}</span>
        {synced && <span className="text-xs text-muted">{t("From Wealthfolio until you change it")}</span>}
      </div>
      <Field label={t("Risk class")} hint={t("1 is low risk, 7 is high risk, as on the key information sheet.")}>
        <PickSelect value={draft.risk[0]?.category ?? ""} options={riskOptions} onChange={(v) => set("risk", v ? [{ category: v, text: "100" }] : [])} aria-label={t("Risk class")} />
      </Field>
      <Shares taxonomy="sectors" label={t("Sectors")} rows={draft.sectors} onChange={(rows) => set("sectors", rows)} />
      <Shares taxonomy="regions" label={t("Regions and countries")} rows={draft.regions} onChange={(rows) => set("regions", rows)} />
    </div>
  );
}
