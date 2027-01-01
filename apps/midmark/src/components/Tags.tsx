import { Badge, cx, ErrorNote, t, useDataChanged, useQuery } from "@mid/ui";
import { useApp } from "../lib/app";
import { queries } from "../lib/queries";
import { tagRows } from "../lib/tags";

export function Tags() {
  const { route, params, go } = useApp();
  const { data, error, reload } = useQuery(queries.tags());
  useDataChanged(reload);
  const open = route === "tags" ? params.tag?.toLowerCase() : null;
  if (error) return <ErrorNote message={error} />;
  if (data?.length === 0) return <p className="text-xs text-muted">{t("No tags yet")}</p>;
  return (
    <ul className="-mr-1 -ml-1.5 flex flex-col" aria-label={t("Tags")}>
      {data && tagRows(data).map(({ name, label, depth, notes }) => {
        const active = open === name.toLowerCase();
        return (
          <li key={name}>
            <button
              type="button"
              aria-current={active ? "page" : undefined}
              aria-label={notes === null ? name : `${name}, ${t("{n} notes", { n: notes })}`}
              style={{ paddingLeft: 6 + depth * 14 }}
              onClick={() => go("tags", { tag: name })}
              className={cx("flex min-h-8 w-full items-center gap-2 rounded-md pr-1 text-left hover:bg-hover touch:min-h-11", active && "bg-hover")}
            >
              <span className="flex min-w-0 flex-1">
                <Badge className={cx("max-w-full bg-fg/8! text-xs!", active && "text-fg!")}>
                  <span className="truncate">{label}</span>
                </Badge>
              </span>
              <span className="tabular shrink-0 text-xs text-muted">{notes}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
