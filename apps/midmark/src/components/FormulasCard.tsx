import { useEffect, useRef, useState } from "react";
import { Card, CardBody, Field, t, Textarea, Toggle, useAttempt, useBeforeLeave, useDataChanged, useQuery } from "@mid/ui";
import { USUAL } from "../editor/shortcuts";
import { api, type Formulas } from "../lib/api";
import { queries } from "../lib/queries";

export function FormulasCard() {
  const attempt = useAttempt();
  const { data, reload } = useQuery(queries.formulas());
  useDataChanged(reload);
  const [draft, setDraft] = useState(USUAL);
  const kept = useRef<Formulas | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!data) return;
    kept.current = data;
    setDraft(data.shortcuts.trim() ? data.shortcuts : USUAL);
  }, [data]);
  const save = (patch: Partial<Formulas>) => {
    const next = { ...kept.current!, ...patch };
    kept.current = next;
    queue.current = queue.current.then(() => attempt(() => api.saveFormulas(next)));
    return queue.current;
  };
  const leave = async () => {
    const shortcuts = draft.trim() === USUAL ? "" : draft.trim();
    if (kept.current && shortcuts !== kept.current.shortcuts) await save({ shortcuts });
  };
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => () => void latest.current(), []);
  useBeforeLeave(() => latest.current());
  if (!data) return null;
  return (
    <Card title={t("Formulas")}>
      <CardBody>
        <Toggle checked={data.on} onChange={(on) => void save({ on })} label={t("Complete while typing")} />
        {data.on && (
          <Field label={t("Short forms")}>
            <Textarea rows={8} value={draft} spellCheck={false} onChange={(e) => setDraft(e.target.value)} onBlur={() => {
                if (!draft.trim()) setDraft(USUAL);
                void leave();
              }} className="max-h-72 overflow-y-auto! font-mono" />
          </Field>
        )}
      </CardBody>
    </Card>
  );
}
