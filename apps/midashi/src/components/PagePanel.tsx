import { useState, type ReactNode } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Button, Checkbox, cx, Disclosure, PickSelect, t, useDataChanged, useQuery } from "@mid/ui";
import type { Page, PageChange, Value } from "../lib/api";
import { useApp, useTypes } from "../lib/app";
import { queries } from "../lib/queries";
import { PageIcon } from "./PageIcon";
import { PageItem } from "./PageList";
import { PropertyField } from "./PropertyField";
import { PropertySheet } from "./PropertySheet";

type Entry = Page["values"][number];

const isEmpty = ({ property, value }: Entry) => property.kind !== "checkbox" && (value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length));

function Row({ label, quiet, inset, children }: { label: string; quiet: boolean; inset?: boolean; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-start gap-2">
      <span title={label} className="truncate text-body leading-8 text-muted touch:leading-11">
        {label}
      </span>
      <div className={cx("min-w-0", quiet && "quiet", inset && "pl-2.5")}>{children}</div>
    </div>
  );
}

export function PagePanel({ page, onChange, onValue }: { page: Page; onChange: (patch: Omit<PageChange, "id">) => void; onValue: (property: string, value: Value) => unknown }) {
  const { spaces } = useApp();
  const { types } = useTypes();
  const links = useQuery(queries.backlinks(page.id));
  useDataChanged(links.reload);
  const [adding, setAdding] = useState(false);
  const [linked, setLinked] = useState(false);
  const [folded] = useState(() => (page.values.every(isEmpty) ? [] : page.values.filter(isEmpty).map(({ property }) => property.id)));
  const [unfolded, setUnfolded] = useState(false);
  const type = types?.find((kind) => kind.id === page.type_id);
  const rest = page.values.filter((entry) => folded.includes(entry.property.id) && (unfolded || isEmpty(entry)));
  const empty = rest.filter(isEmpty).length;
  const row = (entry: Entry) => (
    <Row key={entry.property.id} label={entry.property.name} quiet={!isEmpty(entry)} inset={["checkbox", "files"].includes(entry.property.kind)}>
      <PropertyField property={entry.property} value={entry.value} self={page.id} onChange={(next) => onValue(entry.property.id, next)} />
    </Row>
  );
  return (
    <div className="flex flex-col gap-4">
      {(type || page.values.length > 0) && (
        <div className="flex flex-col gap-1.5">
          {page.values.filter((entry) => !rest.includes(entry)).map(row)}
          {empty > 0 && (
            <Button size="sm" variant="ghost" className="-ml-2.5 self-start text-muted" aria-expanded={unfolded} icon={<ChevronDown className={cx("size-3.5 transition-transform", unfolded && "rotate-180")} />} onClick={() => setUnfolded(!unfolded)}>
              {empty === 1 ? t("1 empty property") : t("{n} empty properties", { n: empty })}
            </Button>
          )}
          {unfolded && rest.map(row)}
          {type && (
            <Button size="sm" variant="ghost" className="-ml-2.5 self-start text-muted" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>
              {t("New property")}
            </Button>
          )}
        </div>
      )}
      {links.data && links.data.length > 0 && (
        <div className="-mr-1.5 -ml-3.5">
          <Disclosure row title={t("Linked from")} parts={[links.data.length]} open={linked} onToggle={() => setLinked(!linked)}>
            <ul className="-mx-3.5">
              {links.data.map((link) => (
                <PageItem key={link.id} page={link} types={types} />
              ))}
            </ul>
          </Disclosure>
        </div>
      )}
      <div className={cx("flex flex-col gap-1.5", (Boolean(type) || page.values.length > 0 || Boolean(links.data?.length)) && "border-t border-line pt-3")}>
        <Row label={t("Type")} quiet>
          <PickSelect
            aria-label={t("Type")}
            value={page.type_id ?? ""}
            options={[{ value: "", label: t("No type") }, ...(types ?? []).map((kind) => ({ value: kind.id, label: kind.name, icon: <PageIcon icon={kind.icon} /> }))]}
            onChange={(type_id) => onChange({ type_id })}
          />
        </Row>
        {spaces.length > 1 && (
          <Row label={t("Space")} quiet>
            <PickSelect aria-label={t("Space")} value={page.space_id} options={spaces.map((space) => ({ value: space.id, label: space.name, icon: <PageIcon icon={space.icon} /> }))} onChange={(space_id) => onChange({ space_id })} />
          </Row>
        )}
        <Row label={t("Hidden")} quiet inset>
          <span className="flex h-8 items-center touch:h-11">
            <Checkbox label={t("Hidden")} checked={page.unlisted} onChange={(unlisted) => onChange({ unlisted })} />
          </span>
        </Row>
        <div className="max-md:hidden">
          <Row label={t("Full width")} quiet inset>
            <span className="flex h-8 items-center touch:h-11">
              <Checkbox label={t("Full width")} checked={!page.narrow} onChange={(full) => onChange({ narrow: !full })} />
            </span>
          </Row>
        </div>
      </div>
      {adding && type && <PropertySheet property={null} type={type} onClose={() => setAdding(false)} />}
    </div>
  );
}
