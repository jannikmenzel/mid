import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button, dataChanged, DeleteButton, errorMessage, Field, IconButton, Input, PickSelect, Section, Sheet, t, useQuery, useToast } from "@mid/ui";
import { api, type Choice, type Kind, type PageType, type Property, type PropertyInput } from "../lib/api";
import { useApp, useTypes } from "../lib/app";
import { KINDS, TONES } from "../lib/labels";
import { queries } from "../lib/queries";
import { PageIcon } from "./PageIcon";

export function Options({ options, onChange }: { options: Choice[]; onChange: (options: Choice[]) => void }) {
  const set = (at: number, patch: Partial<Choice>) => onChange(options.map((o, i) => (i === at ? { ...o, ...patch } : o)));
  return (
    <div className="flex flex-col gap-1.5">
      {options.map((option, at) => (
        <div key={option.id} className="flex items-center gap-1.5">
          <Input value={option.name} aria-label={t("Option")} placeholder={t("Option")} onChange={(e) => set(at, { name: e.target.value })} className="min-w-0 flex-1" />
          <PickSelect value={option.color || "neutral"} aria-label={t("Color")} options={TONES} onChange={(color) => set(at, { color })} className="w-28" />
          <IconButton label={t("Remove {tag}", { tag: option.name })} onClick={() => onChange(options.filter((_, i) => i !== at))}>
            <X className="size-3.5" />
          </IconButton>
        </div>
      ))}
      <Button size="sm" variant="ghost" className="self-start" icon={<Plus className="size-3.5" />} onClick={() => onChange([...options, { id: crypto.randomUUID(), name: "", color: TONES[options.length % TONES.length].value }])}>
        {t("Add option")}
      </Button>
    </div>
  );
}

export function TargetSelect({ target, onChange }: { target: string | null; onChange: (target: string | null) => void }) {
  const { types } = useTypes();
  return (
    <PickSelect
      value={target ?? ""}
      aria-label={t("Links to")}
      options={[{ value: "", label: t("All pages") }, ...(types ?? []).map((kind) => ({ value: kind.id, label: kind.name, icon: <PageIcon icon={kind.icon} /> }))]}
      onChange={(next) => onChange(next || null)}
    />
  );
}

export function PropertySheet({ property, type, onClose }: { property: Property | null; type: PageType | null; onClose: () => void }) {
  const { space } = useApp();
  const toast = useToast();
  const { data: all } = useQuery(queries.properties(space.id));
  const [draft, setDraft] = useState<PropertyInput>(() => ({
    id: property?.id ?? null,
    name: property?.name ?? "",
    kind: property?.kind ?? "text",
    options: property?.options.map((option) => ({ ...option })) ?? [],
    target: property?.target ?? null,
  }));
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<PropertyInput>) => setDraft((now) => ({ ...now, ...patch }));
  const attempt = async (action: () => Promise<unknown>) => {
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
  const save = () => attempt(() => api.saveProperty(property ? null : type!.id, { ...draft, options: draft.options.filter((o) => o.name.trim()) }));
  const spare = property || !type ? [] : (all ?? []).filter((p) => !type.properties.some((own) => own.id === p.id));
  return (
    <Sheet
      open
      onClose={onClose}
      title={property ? t("Edit property") : t("New property")}
      footer={
        <>
          {property && <DeleteButton className="mr-auto" onConfirm={() => attempt(() => api.deleteProperty(property.id))} />}
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" loading={busy} disabled={!draft.name.trim()} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {spare.length > 0 && (
          <PickSelect
            value=""
            placeholder={t("Use an existing one")}
            aria-label={t("Use an existing one")}
            options={spare.map((p) => ({ value: p.id, label: p.name, trailing: KINDS.find((k) => k.value === p.kind)?.label }))}
            onChange={(id) => {
              const found = spare.find((p) => p.id === id);
              if (found) void attempt(() => api.saveProperty(type!.id, { id: found.id, name: found.name, kind: found.kind, options: found.options, target: found.target }));
            }}
          />
        )}
        <section className="flex flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3">
          <Field label={t("Name")}>
            <Input value={draft.name} autoFocus={!property} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label={t("Kind")}>
            <PickSelect value={draft.kind} aria-label={t("Kind")} disabled={property !== null} options={KINDS} onChange={(kind) => set({ kind: kind as Kind })} />
          </Field>
          {draft.kind === "relation" && (
            <Field label={t("Links to")}>
              <TargetSelect target={draft.target} onChange={(target) => set({ target })} />
            </Field>
          )}
        </section>
        {draft.kind.includes("select") && (
          <Section title={t("Options")}>
            <Options options={draft.options} onChange={(options) => set({ options })} />
          </Section>
        )}
        {property && type && (
          <Button variant="ghost" className="self-start" onClick={() => attempt(() => api.unlinkProperty(type.id, property.id))}>
            {t("Remove from type")}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
