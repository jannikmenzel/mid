import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PieChart, Plus, X } from "lucide-react";
import {
  errorMessage,
  money,
  parseMoney,
  t,
  dataChanged,
  useDataChanged,
  useDebounced,
  useQuery,
  useToast,
  Amount,
  Button,
  Card,
  CategoryDot,
  cx,
  Empty,
  ErrorNote,
  Field,
  IconButton,
  Input,
  Meter,
  PercentInput,
  PickSelect,
  Segmented,
  Sheet,
  Skeleton,
  type PickOption,
} from "@mid/ui";
import { api, type Allocation as AllocationData, type AllocationBucket, type AllocationKey, type TaxonomyKey } from "../lib/api";
import { categoryOptions, evenTargets, FULL, fromBp, toBp } from "../lib/allocation";
import { queries } from "../lib/queries";
import { percent } from "../lib/units";

const TAXONOMIES: { value: AllocationKey; label: string }[] = [
  { value: "sectors", label: t("Sectors") },
  { value: "regions", label: t("Regions") },
  { value: "risk", label: t("Risk") },
  { value: "custom", label: t("Custom") },
];

type Mode = "rebalance" | "buy";

const OTHERS: PickOption = { value: "other", label: t("Others"), description: t("Everything without its own target") };

function BucketRow({ b, targets }: { b: AllocationBucket; targets: boolean }) {
  const target = b.target_pct === null ? null : t("Target {pct}", { pct: percent(b.target_pct, false) });
  return (
    <li className="flex flex-col gap-1.5 px-4 py-2.5">
      <span className="flex items-center gap-2 text-body">
        <CategoryDot color={b.color ?? "var(--muted)"} />
        <span className="min-w-0 truncate">{b.name}</span>
        <span className="tabular shrink-0 text-xs text-muted max-sm:hidden">{money(b.value_cents)}</span>
        <span className="tabular ml-auto shrink-0 pl-2 text-right">{percent(b.actual_pct, false)}</span>
      </span>
      <span className="flex items-center gap-3">
        <span className="relative flex-1">
          <Meter value={b.actual_pct} color={b.color ?? "var(--muted)"} label={b.name} />
          {b.target_pct !== null && <span className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-fg" style={{ left: `calc(${Math.min(100, b.target_pct)}% - 1px)` }} title={target ?? undefined} />}
        </span>
        {targets && <span className="tabular min-w-20 shrink-0 text-right text-xs whitespace-nowrap text-muted">{target}</span>}
      </span>
    </li>
  );
}

function Suggestion({ a, mode }: { a: AllocationData; mode: Mode }) {
  if (mode === "rebalance" && a.classified_cents === 0) return <p className="px-4 py-3 text-body text-muted">{t("Nothing to shift")}</p>;
  const rows = a.buckets.map((b) => ({ b, cents: mode === "buy" ? b.buy_cents : b.rebalance_cents })).filter((r) => r.cents !== 0);
  if (rows.length === 0) return mode === "buy" ? null : <p className="px-4 py-3 text-body text-muted">{t("Your depot matches the targets.")}</p>;
  return (
    <ul className={cx("divide-y divide-line", mode === "buy" && "border-t border-line")}>
      {rows.map(({ b, cents }) => (
        <li key={b.key} className="flex items-center gap-3 px-4 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-medium">{cents > 0 ? t("Buy {name}", { name: b.name }) : t("Sell {name}", { name: b.name })}</span>
            {b.holders.length > 0 && (
              <span className="block truncate text-xs text-muted">
                {t("e.g. with {names}", {
                  names: b.holders
                    .slice(0, 3)
                    .map((h) => h.name)
                    .join(", "),
                })}
              </span>
            )}
          </span>
          <Amount cents={cents} className="text-right text-body" />
        </li>
      ))}
    </ul>
  );
}

interface TargetRow {
  category: string;
  text: string;
}

type SheetProps = { open: boolean; data: AllocationData | null; onClose: () => void };

function CategorySheet({ taxonomy, ...props }: SheetProps & { taxonomy: TaxonomyKey }) {
  const categories = useQuery(queries.taxonomy(taxonomy));
  const current = (props.data?.buckets ?? []).filter((b) => b.key !== "other" && b.value_cents > 0).map((b) => ({ key: b.key, pct: b.actual_pct }));
  return (
    <TargetSheet
      {...props}
      taxonomy={taxonomy}
      options={[
        OTHERS,
        ...categoryOptions(categories.data ?? [], (c) => taxonomy !== "risk" || c.depth === 0),
      ]}
      current={current}
      placeholder={t("Pick a category")}
    />
  );
}

function PositionSheet(props: SheetProps) {
  const portfolio = useQuery(queries.portfolio());
  const held = new Map<string, { name: string; value: number }>();
  for (const h of portfolio.data?.open ?? []) {
    const e = held.get(h.security_id) ?? { name: h.name, value: 0 };
    held.set(h.security_id, { ...e, value: e.value + h.value_cents });
  }
  const total = [...held.values()].reduce((s, h) => s + h.value, 0);
  const list = [...held.entries()].filter(([, h]) => h.value > 0).sort((x, y) => y[1].value - x[1].value);
  return (
    <TargetSheet
      {...props}
      taxonomy="custom"
      options={[
        OTHERS,
        ...list.map(([id, h]) => ({ value: id, label: h.name })),
        ...(props.data?.buckets ?? []).filter((b) => b.key !== OTHERS.value && !list.some(([id]) => id === b.key)).map((b) => ({ value: b.key, label: b.name })),
      ]}
      current={list.map(([id, h]) => ({ key: id, pct: total > 0 ? (h.value / total) * 100 : 0 }))}
      placeholder={t("Pick a position")}
    />
  );
}

function TargetSheet({
  open,
  taxonomy,
  data,
  onClose,
  options,
  current,
  placeholder,
}: SheetProps & { taxonomy: AllocationKey; options: PickOption[]; current: { key: string; pct: number }[]; placeholder: string }) {
  const toast = useToast();
  const [rows, setRows] = useState<TargetRow[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open || !data) return;
    if (data.targets.length > 0) {
      setRows(data.targets.map((x) => ({ category: x.category, text: fromBp(x.target_bp) })));
      return;
    }
    const bp = evenTargets(current.map((c) => c.pct));
    setRows(current.map((c, i) => ({ category: c.key, text: fromBp(bp[i]) })));
  }, [open, taxonomy, current.length > 0]);
  const sum = rows.reduce((s, r) => s + (toBp(r.text) ?? 0), 0);
  const set = (i: number, patch: Partial<TargetRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const store = async (list: TargetRow[]) => {
    setSaving(true);
    try {
      await api.setTargets(
        taxonomy,
        list.filter((r) => r.category).map((r) => ({ category: r.category, weight_bp: toBp(r.text) ?? 0 })),
      );
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t("Target allocation")}
      footer={
        <>
          {data && data.targets.length > 0 && (
            <Button onClick={() => store([])} className="mr-auto" disabled={saving}>
              {t("Remove targets")}
            </Button>
          )}
          <Button onClick={onClose} className="max-md:hidden">
            {t("Cancel")}
          </Button>
          <Button variant="primary" loading={saving} onClick={() => store(rows)}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_6.5rem_auto] items-center gap-2">
            <PickSelect value={r.category} options={options} onChange={(v) => set(i, { category: v })} placeholder={placeholder} aria-label={placeholder} />
            <PercentInput value={r.text} onChange={(v) => set(i, { text: v })} />
            <IconButton label={t("Remove")} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              <X className="size-4" />
            </IconButton>
          </div>
        ))}
        <div className="flex items-center justify-between gap-2">
          <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setRows([...rows, { category: "", text: fromBp(Math.max(0, FULL - sum)) }])}>
            {t("Add target")}
          </Button>
          <span className={sum === FULL ? "tabular text-xs text-muted" : "tabular text-xs text-neg"}>{t("Total {pct}", { pct: percent(sum / 100, false) })}</span>
        </div>
      </div>
    </Sheet>
  );
}

function Shares({ a }: { a: AllocationData }) {
  const custom = a.taxonomy === "custom";
  if (a.value_cents === 0) return <Empty icon={<PieChart className="size-6" />} title={t("No positions yet")} />;
  if (custom && !a.has_targets) return <Empty icon={<PieChart className="size-6" />} title={t("No custom allocation yet")} />;
  if (a.classified_cents === 0 && !a.has_targets)
    return (
      <Empty
        icon={<PieChart className="size-6" />}
        title={t("Nothing classified yet")}
        text={t("Open a security under Positions and set its risk class, sectors and regions. A Wealthfolio sync brings them along.")}
      />
    );
  return (
    <>
      <ul className="max-md:divide-y max-md:divide-line md:grid md:grid-cols-2 md:py-1.5">
        {a.buckets.map((b) => (
          <BucketRow key={b.key} b={b} targets={a.has_targets} />
        ))}
      </ul>
      {a.unassigned_cents > 0 && (
        <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
          {custom
            ? t("{amount} in other positions, left out", { amount: money(a.unassigned_cents) })
            : t("{amount} not classified and left out of the shares", { amount: money(a.unassigned_cents) })}
        </p>
      )}
    </>
  );
}

const MARGIN = 16;
const FOLLOW_MS = 400;

function useGrowingPanel() {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const until = useRef(0);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const inner = ref.current;
    const outer = frame.current;
    if (!inner || !outer || typeof ResizeObserver === "undefined") return;
    let last = outer.offsetHeight;
    const follow = () => {
      const grown = outer.offsetHeight > last;
      last = outer.offsetHeight;
      const main = outer.closest("main");
      if (!grown || !main || performance.now() > until.current) return;
      const view = main.getBoundingClientRect();
      const bar = document.querySelector(".tabbar")?.getBoundingClientRect();
      const bottom = bar?.height ? Math.min(view.bottom, bar.top) : view.bottom;
      const top = (outer.closest("section") ?? outer).getBoundingClientRect().top;
      const by = Math.min(outer.getBoundingClientRect().bottom + MARGIN - bottom, top - view.top);
      if (by > 0) main.scrollTop += by;
    };
    const settled = (e: TransitionEvent) => {
      if (e.target === outer && e.propertyName === "height") until.current = 0;
    };
    const content = new ResizeObserver(() => setHeight(inner.offsetHeight));
    const box = new ResizeObserver(follow);
    content.observe(inner);
    box.observe(outer);
    outer.addEventListener("transitionend", settled);
    return () => {
      content.disconnect();
      box.disconnect();
      outer.removeEventListener("transitionend", settled);
    };
  }, []);
  const reveal = () => {
    until.current = performance.now() + FOLLOW_MS;
  };
  return { ref, frame, height, reveal };
}

function useAllocation(taxonomy: AllocationKey, contribution = 0) {
  const query = useQuery(queries.allocation(taxonomy, contribution));
  useDataChanged(query.reload);
  return query;
}

export function Allocation() {
  const [taxonomy, setTaxonomy] = useState<AllocationKey>("sectors");
  const [mode, setMode] = useState<Mode>("rebalance");
  const [amount, setAmount] = useState("");
  const [editing, setEditing] = useState(false);
  const wanted = mode === "buy" ? Math.max(0, parseMoney(amount) ?? 0) : 0;
  const contribution = useDebounced(wanted, 300);
  const all = {
    sectors: useAllocation("sectors"),
    regions: useAllocation("regions"),
    risk: useAllocation("risk"),
    custom: useAllocation("custom", contribution),
  };
  const { data: a, error } = all[taxonomy];
  const targetLabel = a?.has_targets ? t("Edit targets") : t("Set targets");
  const updating = all.custom.loading || (mode === "buy" && contribution !== wanted);
  const panel = useGrowingPanel();

  return (
    <div className="flex flex-col gap-4">
      <Button variant="primary" onClick={() => setEditing(true)} disabled={!a || a.value_cents === 0} className="md:hidden">
        {targetLabel}
      </Button>
      <Card
        title={t("Allocation")}
        actions={
          <Button size="sm" variant="primary" onClick={() => setEditing(true)} disabled={!a || a.value_cents === 0} className="max-md:hidden">
            {targetLabel}
          </Button>
        }
      >
        <div className="border-b border-line px-4 py-3">
          <Segmented
            items={TAXONOMIES}
            value={taxonomy}
            onChange={(v) => {
              panel.reveal();
              setTaxonomy(v);
            }}
          />
        </div>
        <div ref={panel.frame} className="overflow-hidden transition-[height] duration-200 ease-out motion-reduce:transition-none" style={{ height: panel.height }}>
          <div ref={panel.ref} role="group" aria-label={TAXONOMIES.find((x) => x.value === taxonomy)?.label}>
            {a ? (
              <Shares a={a} />
            ) : error ? (
              <div className="p-4">
                <ErrorNote message={error} />
              </div>
            ) : (
              <Skeleton rows={4} />
            )}
            {taxonomy === "custom" && a?.has_targets && (
              <section className="border-t border-line">
                <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-1">
                  <h3 className="text-body font-medium">{t("Rebalancing")}</h3>
                  <Segmented
                    items={[
                      { value: "rebalance" as Mode, label: t("Shift") },
                      { value: "buy" as Mode, label: t("Buy only") },
                    ]}
                    value={mode}
                    onChange={(v) => {
                      panel.reveal();
                      setMode(v);
                    }}
                  />
                </div>
                {mode === "buy" && (
                  <div className="px-4 py-3">
                    <Field label={t("Amount to invest")}>
                      <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="500,00" />
                    </Field>
                  </div>
                )}
                <div className={cx("transition-opacity", updating && "opacity-50")} aria-busy={updating}>
                  {error ? (
                    <div className="px-4 pt-1 pb-4">
                      <ErrorNote message={error} />
                    </div>
                  ) : (
                    <Suggestion a={a} mode={mode} />
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      </Card>
      {taxonomy === "custom" ? (
        <PositionSheet open={editing} data={a} onClose={() => setEditing(false)} />
      ) : (
        <CategorySheet open={editing} taxonomy={taxonomy} data={a} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}
