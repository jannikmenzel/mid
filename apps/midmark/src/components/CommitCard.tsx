import { useEffect, useRef, useState } from "react";
import { Card, CardBody, dataChanged, Field, Input, t, useAttempt, useBeforeLeave, useQuery } from "@mid/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { commitMessage } from "../lib/message";
import { queries } from "../lib/queries";

function MessageField({ saved }: { saved: string }) {
  const { vault } = useApp();
  const attempt = useAttempt();
  const [text, setText] = useState(saved);
  const last = useRef(saved);
  const save = async () => {
    if (text === last.current) return;
    last.current = text;
    await attempt(() => api.saveCommitMessage(text));
    dataChanged();
  };
  const latest = useRef(save);
  latest.current = save;
  useBeforeLeave(save);
  useEffect(() => () => void latest.current(), []);
  return (
    <Field label={t("Default message")} hint={text.trim() ? commitMessage(text, vault!.name) : t("With {{date}} and {{time}}, other formats like {{date:DD.MM.YYYY}}")}>
      <Input value={text} placeholder={commitMessage("", vault!.name)} onChange={(e) => setText(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => e.key === "Enter" && void save()} />
    </Field>
  );
}

export function CommitCard() {
  const { vault } = useApp();
  const git = useQuery(queries.git());
  const { data } = useQuery(queries.commitMessage());
  if (!vault || !git.data || data === null) return null;
  return (
    <Card title={t("Version control")}>
      <CardBody>
        <MessageField key={data} saved={data} />
      </CardBody>
    </Card>
  );
}
