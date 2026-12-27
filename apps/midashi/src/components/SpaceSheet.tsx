import { useState } from "react";
import { Button, dataChanged, DeleteButton, errorMessage, Field, Input, PickSelect, Sheet, t, useToast } from "@mid/ui";
import { api, type Space } from "../lib/api";
import { useApp, usePages } from "../lib/app";
import { titleOf } from "../lib/labels";
import { IconPicker } from "./IconPicker";
import { IconOf } from "./PageIcon";

export function SpaceSheet({ space, onClose }: { space: Space | null; onClose: () => void }) {
  const { spaces, enterSpace } = useApp();
  const { pages } = usePages();
  const toast = useToast();
  const [name, setName] = useState(space?.name ?? "");
  const [icon, setIcon] = useState(space?.icon ?? "");
  const [home, setHome] = useState(space?.home ?? "");
  const [busy, setBusy] = useState(false);
  const attempt = async (action: () => Promise<string | null>) => {
    setBusy(true);
    try {
      const next = await action();
      dataChanged();
      onClose();
      if (next) enterSpace(next);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    attempt(async () => {
      const id = await api.saveSpace({ id: space?.id ?? null, name, icon: icon || null, home: home || null });
      return space ? null : id;
    });
  const remove = () =>
    attempt(async () => {
      await api.deleteSpace(space!.id);
      return spaces.find((other) => other.id !== space!.id)!.id;
    });
  return (
    <Sheet
      open
      onClose={onClose}
      title={space ? t("Edit space") : t("New space")}
      footer={
        <>
          {space && spaces.length > 1 && <DeleteButton className="mr-auto" onConfirm={remove} />}
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <section className="flex flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3">
        <div className="flex items-end gap-2">
          <IconPicker icon={icon || null} onChange={setIcon} />
          <Field label={t("Name")} className="min-w-0 flex-1">
            <Input value={name} autoFocus={!space} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        {space && (
          <Field label={t("Home page")}>
            <PickSelect value={home} options={[{ value: "", label: t("All pages") }, ...(pages ?? []).filter((page) => !page.unlisted || page.id === home).map((page) => ({ value: page.id, label: titleOf(page), icon: <IconOf page={page} /> }))]} onChange={setHome} />
          </Field>
        )}
      </section>
    </Sheet>
  );
}
