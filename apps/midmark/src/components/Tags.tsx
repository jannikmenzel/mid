import { Badge, cx, ErrorNote, t, useDataChanged, useQuery } from "@mid/ui";
import { useApp } from "../lib/app";
import { queries } from "../lib/queries";

export function Tags() {
  const { route, params, go } = useApp();
  const { data, error, reload } = useQuery(queries.tags());
  useDataChanged(reload);
  const open = route === "tags" ? params.tag?.toLowerCase() : null;
  if (error) return <ErrorNote message={error} />;
  if (data?.length === 0) return <p className="text-xs text-muted">{t("No tags yet")}</p>;
  return (
    <ul className="-mr-1 -ml-1.5 flex flex-col" aria-label={t("Tags")}>
      {data?.map(({ name, notes }) => {
        const active = open === name.toLowerCase();
        return (
          <li key={name}>
            <button
              type="button"
              aria-current={active ? "page" : undefined}
              aria-label={`${name}, ${t("{n} notes", { n: notes })}`}
              onClick={() => go("tags", { tag: name })}
              className={cx("flex min-h-8 w-full items-center gap-2 rounded-md pr-1 pl-1.5 text-left hover:bg-hover touch:min-h-11", active && "bg-hover")}
            >
              <span className="flex min-w-0 flex-1">
                <Badge className={cx("max-w-full bg-fg/8! text-xs!", active && "text-fg!")}>
                  <span className="truncate">{name}</span>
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
