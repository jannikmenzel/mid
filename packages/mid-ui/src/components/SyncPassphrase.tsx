import { useState } from "react";
import { errorMessage } from "../lib/api";
import { t } from "../lib/i18n";
import { doneMessage, savePassphrase, syncError, useSyncStatus } from "../lib/sync";
import { PassphraseInput } from "./PassphraseInput";
import { Button, Dialog, Field, useToast } from "./ui";

export function SyncPassphrase({ onDownloaded }: { onDownloaded?: () => void }) {
  const toast = useToast();
  const { info } = useSyncStatus();
  const [dismissed, setDismissed] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (saving || !passphrase.trim()) return;
    setSaving(true);
    try {
      const outcome = await savePassphrase(passphrase, onDownloaded);
      const done = outcome && doneMessage(outcome);
      if (done) toast.success(done);
      else if (!outcome) toast.error(syncError() ?? t("Sync failed"));
      setPassphrase("");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={Boolean(info?.needs_passphrase) && !dismissed}
      onClose={() => setDismissed(true)}
      title={t("Sync is now encrypted")}
      footer={
        <>
          <Button className="max-md:flex-1" onClick={() => setDismissed(true)}>
            {t("Later")}
          </Button>
          <Button variant="primary" className="max-md:flex-1" loading={saving} disabled={!passphrase.trim()} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-fg/70">{t("Choose a passphrase and enter the same one on every device. Until then sync is paused. The passphrase cannot be recovered.")}</p>
        <Field label={t("Passphrase")}>
          <PassphraseInput value={passphrase} onChange={setPassphrase} onEnter={save} />
        </Field>
      </div>
    </Dialog>
  );
}
