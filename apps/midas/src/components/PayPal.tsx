import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { errorMessage, relativeTime, useQuery, t, dataChanged, useDataChanged, afterFirstSync, DeleteButton, setSyncStatus, Badge, Button, Card, ErrorNote, Field, Input, PickSelect, useToast } from "@mid/ui";
import { api, type PaypalInfo, type PaypalSync } from "../lib/api";
import { COLORS } from "../lib/labels";
import { queries } from "../lib/queries";

const CHANGED = "paypal-changed";
const NEW = "new";
const PORT = 993;
const AUTO_AFTER_MS = 30 * 60 * 1000;

let running: Promise<PaypalSync> | null = null;

export function runPaypalSync(): Promise<PaypalSync> {
  if (!running) {
    setSyncStatus("paypal", t("Fetching {bank}...", { bank: "PayPal" }), "PayPal");
    running = api.paypalSync().finally(() => {
      running = null;
      setSyncStatus("paypal", null);
      window.dispatchEvent(new Event(CHANGED));
    });
  }
  return running;
}

const idle = () => (running ?? Promise.resolve()).then(
  () => {},
  () => {},
);

export const paypalReady = (info: PaypalInfo | null | undefined): info is PaypalInfo => Boolean(info?.has_password && info.account_id);

const due = (info: PaypalInfo) => !info.synced_at || Date.now() - Date.parse(info.synced_at) > AUTO_AFTER_MS;

function report(toast: ReturnType<typeof useToast>, result: PaypalSync) {
  if (result.imported) {
    dataChanged();
    toast.success(result.imported === 1 ? t("PayPal: 1 new booking") : t("PayPal: {n} new bookings", { n: result.imported }));
  }
  if (result.unverified)
    toast.warn(
      result.unverified === 1 ? t("PayPal: 1 mail without a valid signature was skipped") : t("PayPal: {n} mails without a valid signature were skipped", { n: result.unverified }),
    );
}

export function usePaypalAutoSync(ready: boolean) {
  const toast = useToast();
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    afterFirstSync()
      .then(() => api.paypalInfo())
      .then(async (info) => {
        if (!paypalReady(info) || !due(info)) return;
        report(toast, await runPaypalSync());
      })
      .catch(() => {});
  }, [ready]);
}

const server = (info: PaypalInfo | null) => (!info ? "" : info.port === PORT ? info.host : `${info.host}:${info.port}`);

export function PaypalCard() {
  const toast = useToast();
  const accounts = useQuery(queries.accounts());
  useDataChanged(accounts.reload);
  const [info, setInfo] = useState<PaypalInfo | null | undefined>(undefined);
  const [host, setHost] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [folder, setFolder] = useState("");
  const [accountId, setAccountId] = useState("");
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);

  const reload = () =>
    api
      .paypalInfo()
      .then(setInfo)
      .catch(() => setInfo((current) => (current === undefined ? null : current)));
  useEffect(() => {
    reload();
    window.addEventListener(CHANGED, reload);
    return () => window.removeEventListener(CHANGED, reload);
  }, []);

  useEffect(() => {
    setHost(server(info ?? null));
    setUser(info?.user ?? "");
    setFolder(info?.folder ?? "");
    setAccountId(info?.account_id ?? "");
  }, [info?.host, info?.port, info?.user, info?.folder, info?.account_id]);

  if (info === undefined) return null;
  const connected = paypalReady(info);
  const dirty =
    host.trim() !== server(info) || user.trim() !== (info?.user ?? "") || folder.trim() !== (info?.folder ?? "") || accountId !== (info?.account_id ?? "") || password !== "";
  const choices = (accounts.data ?? []).filter((a) => a.id === info?.account_id || (!a.archived && ["checking", "savings", "cash", "other"].includes(a.kind)));

  const save = async () => {
    setSaving(true);
    try {
      let account = accountId;
      if (account === NEW) {
        account = await api.saveAccount({
          name: "PayPal",
          kind: "checking",
          institution: "PayPal",
          iban: null,
          currency: "EUR",
          opening_balance_cents: 0,
          color: COLORS[(accounts.data?.length ?? 0) % COLORS.length],
          in_net_worth: true,
          archived: false,
        });
        setAccountId(account);
        dataChanged();
      }
      await idle();
      setInfo(await api.savePaypal({ host: host.trim(), user: user.trim(), password: password || null, folder: folder.trim() || null, account_id: account }));
      setPassword("");
      toast.success(t("Saved"));
    } catch (e) {
      toast.error(errorMessage(e));
      return;
    } finally {
      setSaving(false);
    }
    await fetchNow();
  };

  const disconnect = async () => {
    try {
      await api.deletePaypal();
      setInfo(null);
      setPassword("");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const fetchNow = async () => {
    setFetching(true);
    try {
      report(toast, await runPaypalSync());
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setFetching(false);
    }
  };

  return (
    <Card title="PayPal" actions={connected && info.synced_at && <Badge>{t("Fetched {time}", { time: relativeTime(info.synced_at) })}</Badge>}>
      <div className="flex flex-col gap-4 p-4">
        <p className="text-sm text-muted">{t("Midas reads your PayPal receipts from your mailbox and books them. Mails stay unread.")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("IMAP server")}>
            <Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="imap.gmail.com" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </Field>
          <Field label={t("User name")}>
            <Input value={user} onChange={(e) => setUser(e.target.value)} placeholder="name@example.org" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </Field>
          <Field label={t("Password")}>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={info?.has_password ? t("Saved") : t("App password")} autoComplete="off" />
          </Field>
          <Field label={t("Folder")}>
            <Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="INBOX" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </Field>
          <Field label={t("PayPal account")} className="sm:col-span-2">
            <PickSelect
              aria-label={t("PayPal account")}
              value={accountId}
              onChange={setAccountId}
              options={[
                { value: "", label: t("Choose account") },
                { value: NEW, label: t("Create new account") },
                ...choices.map((a) => ({ value: a.id, label: a.name, color: a.color })),
              ]}
            />
          </Field>
        </div>
        {info?.error && <ErrorNote message={info.error} />}
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          {dirty && (
            <Button variant="primary" className="w-full sm:w-auto" loading={saving} disabled={fetching || !host.trim() || !user.trim() || !accountId} onClick={save}>
              {t("Connect")}
            </Button>
          )}
          {connected && (
            <Button variant="primary" className="w-full sm:w-auto" icon={<RefreshCw className="size-3.5" />} loading={fetching} disabled={dirty} onClick={fetchNow}>
              {t("Fetch")}
            </Button>
          )}
          {info && <DeleteButton label={t("Disconnect")} onConfirm={disconnect} variant="secondary" icon={null} />}
        </div>
      </div>
    </Card>
  );
}
