import { useEffect, useState } from "react";
import { api, errorMessage, type SyncMode } from "../lib/api";
import { relativeTime } from "../lib/format";
import { appName } from "../lib/app";
import { t } from "../lib/i18n";
import { doneMessage, loadSyncInfo, setSyncInfo, syncNow, useSyncStatus } from "../lib/sync";
import { PassphraseInput } from "./PassphraseInput";
import { Badge, Button, Card, Dialog, ErrorNote, Field, Input, useToast } from "./ui";

export function SyncCard({ onDownloaded }: { onDownloaded?: () => void }) {
  const toast = useToast();
  const { info, running, conflict, error } = useSyncStatus();
  const [url, setUrl] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!info) loadSyncInfo();
  }, []);

  useEffect(() => {
    if (!info) return;
    setUrl(info.url);
    setUser(info.user);
  }, [info?.url, info?.user]);

  if (!info)
    return error ? (
      <Card title={t("Sync")}>
        <div className="p-4">
          <ErrorNote message={error} />
        </div>
      </Card>
    ) : null;
  const dirty = url.trim().replace(/\/+$/, "") !== info.url || user.trim() !== info.user || password !== "" || passphrase !== "";

  const save = async () => {
    if (saving || !dirty) return;
    if (!url.trim()) return info.configured ? setLeaving(true) : undefined;
    setSaving(true);
    try {
      const saved = await api.saveSyncSettings({ url, user, password: password || null, passphrase: passphrase || null });
      setSyncInfo(saved);
      setPassword("");
      setPassphrase("");
      toast.success(t("Saved"));
      if (passphrase && saved.configured) void run("auto");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async () => {
    setSaving(true);
    try {
      setSyncInfo(await api.saveSyncSettings({ url: "", user: "", password: null, passphrase: null }));
      setPassword("");
      setPassphrase("");
      setLeaving(false);
      toast.success(t("Sync disconnected"));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const run = async (mode: SyncMode) => {
    const outcome = await syncNow(mode, onDownloaded);
    const done = outcome && doneMessage(outcome);
    if (done) toast.success(done);
  };

  return (
    <Card
      title={t("Sync")}
      actions={
        conflict ? (
          <Badge tone="warn">{t("Conflict")}</Badge>
        ) : (
          info.synced_at && <Badge>{t("Synced {time}", { time: relativeTime(info.synced_at) })}</Badge>
        )
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label={t("Folder address")} className="md:col-span-2">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={`https://example.com/webdav/${appName().toLowerCase()}`}
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </Field>
          <Field label={t("User")}>
            <Input value={user} onChange={(e) => setUser(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </Field>
          <Field label={t("Password")}>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={info.has_password ? t("Saved") : ""} />
          </Field>
          <Field label={t("Passphrase")} className="md:col-span-2">
            <PassphraseInput value={passphrase} onChange={setPassphrase} onEnter={save} placeholder={info.has_passphrase ? t("Saved") : ""} />
          </Field>
        </div>
        {error && <ErrorNote message={error} />}
        <div className="flex flex-col gap-2 sm:flex-row">
          {dirty ? (
            <Button variant="primary" className="w-full sm:w-auto" disabled={!url.trim() && !info.configured} loading={saving && !leaving} onClick={save}>
              {t("Save")}
            </Button>
          ) : (
            <Button variant="primary" className="w-full sm:w-auto" loading={running} disabled={!info.configured} onClick={() => run("auto")}>
              {t("Sync now")}
            </Button>
          )}
          {info.configured && (
            <Button className="w-full sm:w-auto" onClick={() => setLeaving(true)}>
              {t("Disconnect")}
            </Button>
          )}
        </div>
      </div>
      <Dialog
        open={leaving}
        onClose={() => setLeaving(false)}
        title={t("Disconnect the sync?")}
        footer={
          <>
            <Button onClick={() => setLeaving(false)}>{t("Cancel")}</Button>
            <Button loading={saving} onClick={() => void disconnect()}>
              {t("Disconnect")}
            </Button>
          </>
        }
      >
        <p className="text-body text-muted">{t("Your data stays on this device and on the server. To connect again you need the address, the password and the passphrase.")}</p>
      </Dialog>
    </Card>
  );
}
