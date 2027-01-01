import { Card, Empty, ErrorNote, PageHeader, Skeleton, t, useDataChanged, useQuery } from "@mid/ui";
import { NoteRow } from "../components/NoteRow";
import { queries } from "../lib/queries";

export default function TagPage({ tag }: { tag: string }) {
  const { data, error, reload } = useQuery(queries.tagged(tag));
  useDataChanged(reload);
  return (
    <>
      <PageHeader title={`#${tag}`} subtitle={t("{n} notes", { n: data?.length ?? 0 })} />
      {error ? (
        <ErrorNote message={error} />
      ) : (
        <Card className="overflow-hidden">
          {!data ? (
            <Skeleton />
          ) : data.length ? (
            <ul>
              {data.map((path) => (
                <NoteRow key={path} path={path} />
              ))}
            </ul>
          ) : (
            <Empty title={t("No results")} />
          )}
        </Card>
      )}
    </>
  );
}
