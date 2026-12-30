import { useState } from "react";
import { ArrowLeft, ArrowRight, Plus, X } from "lucide-react";
import { Button, dataChanged, DeleteButton, Disclosure, errorMessage, Field, IconButton, Input, PickSelect, Segmented, Sheet, t, Toggle, useToast } from "@mid/ui";
import { api, type Filter, type Op, type PageType, type Sort, type View, type ViewConfig } from "../lib/api";
import { textToIds, textToNames, toIds, toNames } from "../lib/formula";
import { BUILT_IN, CHARTS, EMPTY_CONFIG, FORMATS, LAYOUTS, opsOf, SIZES, TITLE, TONES } from "../lib/labels";
import { noteError } from "../lib/metric";
import { moved } from "../lib/order";
import { dateProperty, endProperty, groupProperty, GROUPS, nestProperty, nests, ordered } from "../lib/rows";
import { PageIcon } from "./PageIcon";
import { failing, FormulaInput, type TotalInput } from "./Totals";
import { presetsFor } from "../lib/totals";
import { PropertyField } from "./PropertyField";

const DATED = ["calendar", "timeline"];
const MEASURED = ["chart", "metric"];

export function ViewSheet({ type: start, types, blockId, view, views, onClose, onSaved }: { type: PageType; types: PageType[]; blockId: string | null; view: View | null; views: View[]; onClose: () => void; onSaved: (id: string | null) => void }) {
  const toast = useToast();
  const [type, setType] = useState(start);
  const [name, setName] = useState(view?.name ?? "");
  const [layout, setLayout] = useState(view?.layout ?? "table");
  const [config, setConfig] = useState<ViewConfig>(view?.config ?? EMPTY_CONFIG);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [order, setOrder] = useState(() => views.map((v) => v.id));
  const fields = [...BUILT_IN, ...type.properties];
  const fieldOptions = fields.map((p) => ({ value: p.id, label: p.name }));
  const groups = type.properties.filter((p) => GROUPS.includes(p.kind) || (layout === "chart" && p.kind === "date"));
  const dates = type.properties.filter((p) => p.kind === "date");
  const now: View = { id: "", type_id: type.id, block_id: blockId, name, layout, config };
  const group = groupProperty(type.properties, now)?.id ?? null;
  const date = dateProperty(type.properties, now)?.id ?? null;
  const end = endProperty(type.properties, now)?.id ?? null;
  const parents = type.properties.filter((p) => nests(p, type.id));
  const nest = nestProperty(type.properties, now)?.id ?? null;
  const measures = [{ value: "", label: t("Entries") }, ...type.properties.filter((p) => p.kind === "number" || p.kind === "checkbox").flatMap((p) => presetsFor(p.kind === "number" ? "number" : "any", p.id).map((preset) => ({ value: preset.formula, label: `${preset.label}: ${p.name}` })))];
  const [formula, setFormula] = useState<string | null>(() => (measures.some((measure) => measure.value === config.measure) ? null : toNames(config.measure, [TITLE, ...type.properties])));
  const [note, setNote] = useState(() => textToNames(config.note, [TITLE, ...type.properties]));
  const input: TotalInput = { formula: "", sort: "number", own: TITLE, fields: [TITLE, ...type.properties], columns: new Map([TITLE, ...type.properties].map((p) => [p.id, []])), rows: 0 };
  const storedNote = textToIds(note.trim(), input.fields);
  const badNote = layout === "metric" ? noteError(storedNote, input.columns) : null;
  const wrong = (MEASURED.includes(layout) && formula !== null && (!formula.trim() || Boolean(failing(formula.trim(), input)))) || Boolean(badNote);
  const patch = (next: Partial<ViewConfig>) => setConfig((c) => ({ ...c, ...next }));
  const setFilter = (at: number, next: Partial<Filter>) => patch({ filters: config.filters.map((f, i) => (i === at ? { ...f, ...next } : f)) });
  const setSort = (at: number, next: Partial<Sort>) => patch({ sorts: config.sorts.map((s, i) => (i === at ? { ...s, ...next } : s)) });
  const place = view ? order.indexOf(view.id) : -1;
  const step = (by: -1 | 1) => setOrder((list) => moved(list, view!.id, list[place + by], by < 0 ? "before" : "after"));

  const attempt = async (action: () => Promise<string | null>) => {
    setBusy(true);
    try {
      const id = await action();
      dataChanged();
      onSaved(id);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    attempt(async () => {
      const id = await api.saveView({ id: view?.id ?? null, type_id: type.id, block_id: blockId, name, layout, config: { ...config, group: layout === "calendar" ? config.group : group, date: DATED.includes(layout) ? date : config.date, measure: formula === null ? config.measure : toIds(formula.trim(), input.fields), note: storedNote, nest: layout === "table" ? nest : config.nest } });
      if (order.some((other, at) => other !== views[at]?.id)) await api.arrangeViews(order);
      return id;
    });
  const properties = ordered(type.properties, now);
  const nameOf = (id: string) => fields.find((p) => p.id === id)?.name;
  const orNone = (parts: (string | undefined)[]) => (parts.some(Boolean) ? parts : [t("None")]);
  const section = (id: string) => ({ open: open === id, onToggle: () => setOpen(open === id ? null : id) });

  return (
    <Sheet
      open
      onClose={onClose}
      title={view ? t("Edit view") : t("New view")}
      footer={
        <>
          {view && views.length > 1 && (
            <DeleteButton
              className="mr-auto"
              onConfirm={() =>
                attempt(async () => {
                  await api.deleteView(view.id);
                  return null;
                })
              }
            />
          )}
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim() || wrong} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <section className="flex flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3">
          {!view && types.length > 1 && (
            <Field label={t("Database")}>
              <PickSelect
                value={type.id}
                options={types.map((kind) => ({ value: kind.id, label: kind.name, icon: <PageIcon icon={kind.icon} /> }))}
                onChange={(id) => {
                  setType(types.find((kind) => kind.id === id) ?? type);
                  setConfig(EMPTY_CONFIG);
                  setFormula(null);
                  setNote("");
                }}
              />
            </Field>
          )}
          <div className="flex items-end gap-1.5">
            <Field label={t("Name")} className="min-w-0 flex-1">
              <Input value={name} autoFocus={!view} onChange={(e) => setName(e.target.value)} />
            </Field>
            {view && views.length > 1 && (
              <>
                <IconButton label={t("Move left")} disabled={place <= 0} onClick={() => step(-1)} className="disabled:opacity-40">
                  <ArrowLeft className="size-3.5" />
                </IconButton>
                <IconButton label={t("Move right")} disabled={place === order.length - 1} onClick={() => step(1)} className="disabled:opacity-40">
                  <ArrowRight className="size-3.5" />
                </IconButton>
              </>
            )}
          </div>
          <Field label={t("Layout")}>
            <PickSelect value={layout} aria-label={t("Layout")} options={LAYOUTS} onChange={(next) => setLayout(next as View["layout"])} />
          </Field>
          {DATED.includes(layout) &&
            (dates.length ? (
              <Field label={layout === "timeline" ? t("Start") : t("Date")}>
                <PickSelect value={date ?? ""} options={dates.map((p) => ({ value: p.id, label: p.name }))} onChange={(id) => patch({ date: id })} />
              </Field>
            ) : (
              <p className="text-body text-muted">{layout === "timeline" ? t("A timeline needs a property of the kind date.") : t("A calendar needs a property of the kind date.")}</p>
            ))}
          {layout === "timeline" && dates.length > 1 && (
            <Field label={t("End")}>
              <PickSelect value={end ?? ""} options={[{ value: "", label: t("None") }, ...dates.filter((p) => p.id !== date).map((p) => ({ value: p.id, label: p.name }))]} onChange={(id) => patch({ end: id || null })} />
            </Field>
          )}
          {layout === "chart" && <Segmented items={CHARTS} value={config.chart || "bar"} onChange={(chart) => patch({ chart })} />}
          {["table", "list", "board", "timeline", "chart"].includes(layout) &&
            (groups.length ? (
              <Field label={layout === "board" ? t("Columns from") : t("Group by")}>
                <PickSelect value={group ?? ""} options={[...(layout === "board" || layout === "chart" ? [] : [{ value: "", label: t("Nothing") }]), ...groups.map((p) => ({ value: p.id, label: p.name }))]} onChange={(id) => patch({ group: id || null })} />
              </Field>
            ) : (
              (layout === "board" || layout === "chart") && <p className="text-body text-muted">{layout === "chart" ? t("A chart needs a property to group by.") : t("A board needs a property to group by.")}</p>
            ))}
          {layout === "table" && parents.length > 0 && (
            <Field label={t("Subrows by")}>
              <PickSelect value={nest ?? ""} options={[{ value: "", label: t("Nothing") }, ...parents.map((p) => ({ value: p.id, label: p.name }))]} onChange={(id) => patch({ nest: id || null })} />
            </Field>
          )}
          {MEASURED.includes(layout) && (
            <Field label={t("Value")}>
              <PickSelect
                value={formula === null ? config.measure : "formula"}
                options={[...measures, { value: "formula", label: t("Formula...") }]}
                onChange={(measure) => {
                  if (measure === "formula") return setFormula(toNames(config.measure || "ROWS()", input.fields));
                  setFormula(null);
                  patch({ measure });
                }}
              />
            </Field>
          )}
          {MEASURED.includes(layout) && formula !== null && <FormulaInput input={input} value={formula} onChange={setFormula} preview={false} />}
          {layout === "metric" && (
            <>
              <Field label={t("Line below")} hint={badNote && <span className="text-neg">{badNote}</span>}>
                <Input value={note} placeholder={t("of {ROWS()} entries")} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <Field label={t("Color")}>
                <PickSelect value={config.color || "neutral"} aria-label={t("Color")} options={TONES} onChange={(color) => patch({ color })} />
              </Field>
              <Segmented items={FORMATS} value={config.format || "number"} onChange={(format) => patch({ format })} />
            </>
          )}
          {layout === "board" && (
            <Field label={t("Column width")}>
              <Segmented items={SIZES} value={config.size} onChange={(size) => patch({ size })} />
            </Field>
          )}
        </section>
        <Disclosure title={t("Filter")} parts={orNone(config.filters.map((filter) => nameOf(filter.property)))} {...section("filter")}>
          {config.filters.length > 1 && (
            <Segmented
              items={[
                { value: "all", label: t("All apply") },
                { value: "any", label: t("At least one applies") },
              ]}
              value={config.any ? "any" : "all"}
              onChange={(way) => patch({ any: way === "any" })}
            />
          )}
          {config.filters.length > 0 && (
            <div className="divide-y divide-line">
              {config.filters.map((filter, at) => {
                const property = fields.find((p) => p.id === filter.property);
                if (!property) return null;
                return (
                  <div key={at} className="flex items-start gap-1.5 py-3 first:pt-0 last:pb-0">
                    <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
                      <PickSelect
                        value={filter.property}
                        aria-label={t("Property")}
                        options={fieldOptions}
                        onChange={(id) => setFilter(at, { property: id, op: opsOf(fields.find((p) => p.id === id)?.kind ?? "text")[0].value, value: null })}
                      />
                      <PickSelect value={filter.op} aria-label={t("Condition")} options={opsOf(property.kind)} onChange={(op) => setFilter(at, { op: op as Op })} />
                      {!["empty", "not_empty"].includes(filter.op) && (
                        <div className="col-span-2 min-w-0">
                          <PropertyField key={filter.property} mode="filter" property={property} value={filter.value} onChange={(value) => setFilter(at, { value: value ?? (property.kind === "checkbox" ? false : null) })} />
                        </div>
                      )}
                    </div>
                    <IconButton label={t("Remove filter")} onClick={() => patch({ filters: config.filters.filter((_, i) => i !== at) })}>
                      <X className="size-3.5" />
                    </IconButton>
                  </div>
                );
              })}
            </div>
          )}
          <Button size="sm" className="self-start" icon={<Plus className="size-3.5" />} onClick={() => patch({ filters: [...config.filters, { property: (type.properties[0] ?? TITLE).id, op: opsOf((type.properties[0] ?? TITLE).kind)[0].value, value: null }] })}>
            {t("Add filter")}
          </Button>
        </Disclosure>
        {layout !== "metric" && (
          <Disclosure title={t("Sort")} parts={orNone(config.sorts.map((sort) => nameOf(sort.property) && `${nameOf(sort.property)} ${sort.descending ? "↓" : "↑"}`))} {...section("sort")}>
            {config.sorts.map((sort, at) => (
              <div key={at} className="flex items-center gap-1.5">
                <PickSelect value={sort.property} aria-label={t("Sort")} options={fieldOptions} onChange={(property) => setSort(at, { property })} className="min-w-0 flex-1" />
                <PickSelect
                  value={sort.descending ? "down" : "up"}
                  aria-label={t("Direction")}
                  options={[
                    { value: "up", label: t("Ascending") },
                    { value: "down", label: t("Descending") },
                  ]}
                  onChange={(way) => setSort(at, { descending: way === "down" })}
                  className="w-36"
                />
                <IconButton label={t("Remove")} onClick={() => patch({ sorts: config.sorts.filter((_, i) => i !== at) })}>
                  <X className="size-3.5" />
                </IconButton>
              </div>
            ))}
            <Button size="sm" className="self-start" icon={<Plus className="size-3.5" />} onClick={() => patch({ sorts: [...config.sorts, { property: (fields.find((p) => !config.sorts.some((s) => s.property === p.id)) ?? TITLE).id, descending: false }] })}>
              {t("Add sorting")}
            </Button>
          </Disclosure>
        )}
        {layout !== "metric" && properties.length > 0 && (
          <Disclosure title={t("Visible properties")} parts={[t("{n} of {total}", { n: properties.filter((p) => !config.hidden.includes(p.id)).length, total: properties.length })]} {...section("properties")}>
            {properties.map((property) => (
              <Toggle
                key={property.id}
                label={property.name}
                checked={!config.hidden.includes(property.id)}
                onChange={(on) => patch({ hidden: on ? config.hidden.filter((id) => id !== property.id) : [...config.hidden, property.id] })}
              />
            ))}
          </Disclosure>
        )}
      </div>
    </Sheet>
  );
}
