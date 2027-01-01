import { useEffect, useRef, useState } from "react";
import { Card, Input, t, useAttempt, useBeforeLeave, useDataChanged, useQuery } from "@mid/ui";
import { api } from "../lib/api";
import { queries } from "../lib/queries";
import { titleFrom } from "../lib/template";

export function TemplateTitle({ template }: { template: string }) {
  const attempt = useAttempt();
  const { data, reload } = useQuery(queries.templateTitles());
  useDataChanged(reload);
  const stored = data?.find((entry) => entry.template === template)?.title ?? "";
  const [title, setTitle] = useState(stored);
  useEffect(() => setTitle(stored), [stored]);
  const save = async () => {
    if (data && title.trim() !== stored) await attempt(() => api.saveTemplateTitle(template, title));
  };
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => () => void latest.current(), []);
  useBeforeLeave(() => latest.current());
  return (
    <Card glass>
      <label className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-body">
        <span className="shrink-0 font-medium">{t("Title of new notes")}</span>
        <Input
          value={title}
          spellCheck={false}
          className="w-auto min-w-40 flex-1"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
        />
        {title.trim() && <span className="shrink-0 text-muted">{titleFrom(title)}</span>}
      </label>
    </Card>
  );
}
