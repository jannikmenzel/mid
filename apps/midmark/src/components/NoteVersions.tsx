import { useDataChanged, useQuery, Versions } from "@mid/ui";
import { queries } from "../lib/queries";

export function NoteVersions({ path, onRestore }: { path: string; onRestore: (text: string) => Promise<unknown> }) {
  const { data, error, reload } = useQuery(queries.versions(path));
  useDataChanged(reload);
  return <Versions versions={data} error={error} onRestore={({ text }) => onRestore(text)} />;
}
