import { t, useDataChanged, useQuery, Versions } from "@mid/ui";
import { ORIGINS } from "../lib/labels";
import { queries } from "../lib/queries";

export function PageVersions({ id, onRestore }: { id: string; onRestore: (version: number) => Promise<unknown> }) {
  const { data, error, reload } = useQuery(queries.versions(id));
  useDataChanged(reload);
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-3">
      <h3 className="text-body leading-8 text-muted">{t("History")}</h3>
      <Versions versions={data?.map(({ markdown, origin, ...version }) => ({ ...version, text: markdown, note: origin === "this_device" ? undefined : ORIGINS[origin] }))} error={error} onRestore={({ id: version }) => onRestore(version)} />
    </div>
  );
}
