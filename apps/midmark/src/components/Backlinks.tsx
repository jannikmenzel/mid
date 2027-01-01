import { useState } from "react";
import { Card, Disclosure, t, useDataChanged, useQuery } from "@mid/ui";
import { queries } from "../lib/queries";
import { plain } from "../editor/outline";
import { NoteRow } from "./NoteRow";

export function Backlinks({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  const links = useQuery(queries.backlinks(path));
  useDataChanged(links.reload);
  const hits = links.data;
  if (!hits?.length) return null;
  return (
    <Disclosure title={t("Linked from")} parts={[String(hits.length)]} open={open} onToggle={() => setOpen(!open)}>
      <Card className="overflow-hidden">
        <ul>
          {hits.map((hit) => (
            <NoteRow key={hit.path} path={hit.path} meta={[plain(hit.snippet)]} />
          ))}
        </ul>
      </Card>
    </Disclosure>
  );
}
