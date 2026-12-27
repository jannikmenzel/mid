import { useState } from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { Button, dataChanged, DeleteButton, Disclosure, Empty, errorMessage, Field, IconButton, Input, ListRow, PickSelect, Section, Sheet, t, useDataChanged, useQuery, useToast } from "@mid/ui";
import { Editor } from "../editor/Editor";
import { api, type Kind, type PageType, type Property, type PropertyInput } from "../lib/api";
import { KINDS } from "../lib/labels";
import { useApp } from "../lib/app";
import { queries } from "../lib/queries";
import { IconPicker } from "./IconPicker";
import { Options, PropertySheet, TargetSelect } from "./PropertySheet";

type Draft = PropertyInput & { key: string };

let count = 0;
const nextKey = () => `new-${++count}`;
const withKey = (property: PropertyInput): Draft => ({ ...property, options: property.options.map((o) => ({ ...o })), key: property.id ?? nextKey() });

const firstLine = (markdown: string) =>
  markdown
    .trim()
    .split("\n")[0]
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#+ |[*`~]/g, "");

function Form({ type, onClose, onSaved, onDeleted }: { type: PageType | null; onClose: () => void; onSaved: (id: string) => void; onDeleted: () => void }) {
  const toast = useToast();
  const { space } = useApp();
  const { data: all } = useQuery(queries.properties(space.id));
  const [name, setName] = useState(type?.name ?? "");
  const [icon, setIcon] = useState(type?.icon ?? "");
  const [template, setTemplate] = useState(type?.template ?? "");
  const [properties, setProperties] = useState<Draft[]>(() => (type?.properties ?? []).map(withKey));
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (key: string) => setOpen(open === key ? null : key);
  const set = (key: string, patch: Partial<Draft>) => setProperties((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const move = (at: number, step: number) =>
    setProperties((list) => {
      const next = [...list];
      [next[at], next[at + step]] = [next[at + step], next[at]];
      return next;
    });
  const add = () => {
    const property = withKey({ id: null, name: "", kind: "text", options: [], target: null });
    setProperties((list) => [...list, property]);
    setOpen(property.key);
  };
  const spare = (all ?? []).filter((p) => !properties.some((q) => q.id === p.id));

  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    attempt(async () => {
      const unnamed = properties.find((property) => !property.name.trim());
      if (unnamed) setOpen(unnamed.key);
      const input = properties.map(({ key: _, ...property }) => ({ ...property, options: property.options.filter((o) => o.name.trim()) }));
      onSaved(await api.saveType({ id: type?.id ?? null, space_id: space.id, name, icon: icon || null, template, properties: input }));
    });

  return (
    <Sheet
      open
      onClose={onClose}
      title={type ? t("Edit type") : t("New type")}
      footer={
        <>
          {type && (
            <DeleteButton
              className="mr-auto"
              onConfirm={() =>
                attempt(async () => {
                  await api.deleteType(type.id);
                  onDeleted();
                })
              }
            />
          )}
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="flex items-end gap-2 rounded-lg bg-subtle px-3.5 py-3">
          <IconPicker icon={icon || null} onChange={setIcon} />
          <Field label={t("Name")} className="min-w-0 flex-1">
            <Input value={name} autoFocus={!type} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        <Section title={t("Properties")}>
          {properties.length > 0 && (
            <div className="divide-y divide-line rounded-lg border border-line">
              {properties.map((property, at) => (
                <Disclosure key={property.key} row title={property.name || t("New property")} parts={[KINDS.find((k) => k.value === property.kind)?.label]} open={open === property.key} onToggle={() => toggle(property.key)}>
                  <div className="flex items-center gap-1.5">
                    <Input value={property.name} autoFocus={property.id === null} aria-label={t("Name of the property")} placeholder={t("Name")} onChange={(e) => set(property.key, { name: e.target.value })} className="min-w-0 flex-1" />
                    <PickSelect value={property.kind} aria-label={t("Kind")} disabled={property.id !== null} options={KINDS} onChange={(kind) => set(property.key, { kind: kind as Kind })} className="w-36" />
                  </div>
                  {(property.kind === "select" || property.kind === "multi_select") && <Options options={property.options} onChange={(options) => set(property.key, { options })} />}
                  {property.kind === "relation" && <TargetSelect target={property.target} onChange={(target) => set(property.key, { target })} />}
                  <div className="flex items-center gap-1">
                    <IconButton label={t("Move up")} disabled={at === 0} onClick={() => move(at, -1)} className="disabled:opacity-40">
                      <ArrowUp className="size-3.5" />
                    </IconButton>
                    <IconButton label={t("Move down")} disabled={at === properties.length - 1} onClick={() => move(at, 1)} className="disabled:opacity-40">
                      <ArrowDown className="size-3.5" />
                    </IconButton>
                    <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setProperties((list) => list.filter((p) => p.key !== property.key))}>
                      {t("Remove from type")}
                    </Button>
                  </div>
                </Disclosure>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" icon={<Plus className="size-3.5" />} onClick={add}>
              {t("New property")}
            </Button>
            {spare.length > 0 && (
              <PickSelect
                value=""
                placeholder={t("Use an existing one")}
                aria-label={t("Use an existing one")}
                className="w-56"
                options={spare.map((p) => ({ value: p.id, label: p.name, trailing: KINDS.find((k) => k.value === p.kind)?.label }))}
                onChange={(id) => {
                  const found = spare.find((p) => p.id === id);
                  if (found) setProperties((list) => [...list, withKey(found)]);
                }}
              />
            )}
          </div>
        </Section>
        <Disclosure title={t("Template")} parts={[firstLine(template) || t("Empty")]} open={open === "template"} onToggle={() => toggle("template")}>
          <div className="field rounded-md border border-line p-3">
            <Editor initial={template} onChange={setTemplate} compact />
          </div>
        </Disclosure>
      </div>
    </Sheet>
  );
}

export function TypeSheet({ open, ...rest }: { open: boolean; type: PageType | null; onClose: () => void; onSaved: (id: string) => void; onDeleted: () => void }) {
  return open ? <Form {...rest} /> : null;
}

export function PropertiesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { space } = useApp();
  const { data, reload } = useQuery(queries.properties(space.id));
  const [editing, setEditing] = useState<Property | null>(null);
  useDataChanged(reload);
  return (
    <>
      <Sheet open={open} onClose={onClose} title={t("Properties")}>
        <ul>
          {data?.map((property) => (
            <ListRow key={property.id} title={property.name} value={<span className="text-xs text-muted">{KINDS.find((k) => k.value === property.kind)?.label}</span>} onClick={() => setEditing(property)} />
          ))}
        </ul>
        {data && !data.length && <Empty title={t("No properties yet")} />}
      </Sheet>
      {editing && <PropertySheet property={editing} type={null} onClose={() => setEditing(null)} />}
    </>
  );
}
