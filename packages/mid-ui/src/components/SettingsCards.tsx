import { useEffect, useState } from "react";
import { Check, ChevronRight, Copy, Download } from "lucide-react";
import { api, errorMessage, type McpAccess, type McpSetup } from "../lib/api";
import { appName } from "../lib/app";
import { notifyUpdateChecked } from "../lib/events";
import { useAsync } from "../lib/hooks";
import { LANGUAGES, lang, setLang, t, type Lang } from "../lib/i18n";
import { IS_MAC } from "../lib/platform";
import { BIOMETRICS, PinFlow, type PinMode } from "./LockScreen";
import { ThemePicker } from "./ThemePicker";
import { UpdateDialog, useUpdate } from "./Update";
import { Badge, Button, Card, ErrorNote, Field, Section, Select, Toggle, useToast } from "./ui";

export function AppearanceCard({ onLanguage, onboarding = false }: { onLanguage?: (lang: Lang) => void; onboarding?: boolean }) {
  return (
    <Card title={t("Appearance")}>
      <div className="flex flex-col gap-6 p-4">
        {!onboarding && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label={t("Language")}>
              <Select value={lang()} onChange={(e) => (onLanguage ?? setLang)(e.target.value as Lang)}>
                {LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted">{t("Theme")}</span>
          <ThemePicker wide={onboarding} />
        </div>
      </div>
    </Card>
  );
}

export function AppLockCard() {
  const toast = useToast();
  const status = useAsync(() => api.pinEnabled(), []);
  const [mode, setMode] = useState<PinMode | null>(null);
  const enabled = status.data ?? false;
  const bio = useAsync(() => api.biometricsStatus(), [enabled]);
  const switchBio = async (on: boolean) => {
    try {
      const now = await api.setBiometrics(on);
      bio.setData({ available: true, enabled: now });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card title={t("App lock")} actions={enabled && <Badge tone="pos">{t("On")}</Badge>}>
      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-4 max-sm:flex-col">
          <span className="flex flex-col">
            <span className="text-body">{t("Lock with PIN")}</span>
            <span className="text-xs text-muted">{t("A forgotten PIN cannot be reset")}</span>
          </span>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            {enabled ? (
              <>
                <Button className="w-full sm:w-auto" onClick={() => setMode("change")}>{t("Change PIN")}</Button>
                <Button className="w-full sm:w-auto" onClick={() => setMode("off")}>{t("Turn off")}</Button>
              </>
            ) : (
              <Button variant="primary" className="w-full sm:w-auto" onClick={() => setMode("set")} disabled={status.loading}>
                {t("Set PIN")}
              </Button>
            )}
          </div>
        </div>
        {enabled && bio.data?.available && (
          <Toggle
            checked={bio.data.enabled}
            onChange={switchBio}
            label={IS_MAC ? t("Unlock with {method}", { method: BIOMETRICS }) : t("Unlock with biometrics")}
            hint={t("Instead of entering the PIN")}
          />
        )}
      </div>
      {mode && (
        <PinFlow
          mode={mode}
          onClose={() => setMode(null)}
          onDone={(on) => {
            setMode(null);
            status.setData(on);
          }}
        />
      )}
    </Card>
  );
}

export function UpdatesCard({ checkUpdates, onCheckUpdates }: { checkUpdates: boolean; onCheckUpdates: (v: boolean) => void }) {
  const toast = useToast();
  const state = useUpdate();
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      const release = await api.checkUpdate();
      notifyUpdateChecked(release);
      if (!release) toast.success(t("{app} is up to date", { app: appName() }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };
  return (
    <Card title={t("Updates")} actions={state.current && <Badge>{t("Version {current}", { current: state.current })}</Badge>}>
      <div className="flex flex-col gap-4 p-4">
        <Toggle
          checked={checkUpdates}
          onChange={onCheckUpdates}
          label={t("Check for updates automatically")}
          hint={t("At startup and every six hours")}
        />
        <div>
          <Button className="w-full sm:w-auto" loading={checking} onClick={check}>
            {t("Check now")}
          </Button>
        </div>
        {state.available && (
          <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-3 rounded-md border border-line bg-subtle px-3 py-2 text-left hover:bg-hover">
            <Download className="size-4 shrink-0 text-info" />
            <span className="min-w-0 flex-1">
              <span className="block text-body">{t("Update available")}</span>
              <span className="block text-xs text-muted">{t("Version {current}", { current: state.available.version })}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted" />
          </button>
        )}
      </div>
      <UpdateDialog update={state} open={open} onClose={() => setOpen(false)} />
    </Card>
  );
}

export interface McpOption {
  key: string;
  label: string;
  hint: string;
}

export function McpCard({ options = [] }: { options?: McpOption[] }) {
  const toast = useToast();
  const [setup, setSetup] = useState<McpSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const load = () =>
    api
      .mcpSetup()
      .then((s) => {
        setSetup(s);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    load();
  }, []);
  const install = async () => {
    setInstalling(true);
    try {
      await api.mcpInstallClaudeDesktop();
      await load();
      toast.success(t("Added to Claude Desktop. Restart Claude Desktop to use it."));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setInstalling(false);
    }
  };
  if (!setup && !error) return null;
  const s = setup;
  return (
    <Card title={t("MCP server")} actions={s && (s.server_exists ? <Badge tone="pos">{t("Available")}</Badge> : <Badge tone="warn">{t("Not found")}</Badge>)}>
      <div className="flex flex-col gap-4 p-4">
        {error && <ErrorNote message={error} />}
        {s && !s.server_exists && (
          <p className="text-xs text-warn">{t("{server} was not found next to the app. In development, build it with: cargo build --bin {server}", { server: `${appName().toLowerCase().replace(/\s+/g, "-")}-mcp` })}</p>
        )}
        <McpAccessSection options={options} />
        {s && (
          <>
            <Section title="Claude Desktop">
              <div className="flex flex-wrap items-center gap-3">
                <Button variant={s.desktop_configured ? undefined : "primary"} className="w-full sm:w-auto" loading={installing} disabled={!s.server_exists} onClick={install}>
                  {s.desktop_configured ? t("Add again") : t("Add to Claude Desktop")}
                </Button>
                {s.desktop_configured ? <Badge tone="pos">{t("Configured")}</Badge> : <Badge>{t("Not configured")}</Badge>}
              </div>
              <p className="text-xs text-muted">{t("Or add this to the configuration file yourself:")}</p>
              {s.desktop_config_path && (
                <code className="block text-xs text-muted" data-selectable>
                  {s.desktop_config_path}
                </code>
              )}
              <CopyBlock text={s.desktop_snippet} />
            </Section>
            <Section title="Claude Code">
              <p className="text-xs text-muted">{t("Run in the terminal:")}</p>
              <CopyBlock text={s.claude_code_command} />
            </Section>
          </>
        )}
      </div>
    </Card>
  );
}

function McpAccessSection({ options }: { options: McpOption[] }) {
  const toast = useToast();
  const [access, setAccess] = useState<McpAccess | null>(null);
  useEffect(() => {
    api
      .getMcpAccess()
      .then(setAccess)
      .catch((e) => toast.error(errorMessage(e)));
  }, []);
  if (!access) return null;
  const update = async (patch: Record<string, boolean>) => {
    const previous = access;
    const next: McpAccess = { ...access, ...patch };
    setAccess(next);
    try {
      setAccess(await api.saveMcpAccess(next));
    } catch (e) {
      setAccess(previous);
      toast.error(errorMessage(e));
    }
  };
  return (
    <Section title={t("Access")}>
      <Toggle
        checked={access.read_only}
        onChange={(v) => update({ read_only: v })}
        label={t("Read only")}
        hint={t("AI assistants can read your data but cannot create, change or delete anything.")}
      />
      {options.map((o) => (
        <Toggle key={o.key} checked={access[o.key] ?? false} onChange={(v) => update({ [o.key]: v })} label={o.label} hint={o.hint} />
      ))}
    </Section>
  );
}

export function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
      <pre className="min-w-0 flex-1 overflow-x-auto rounded-md bg-subtle px-2.5 py-2 text-xs" data-selectable>
        {text}
      </pre>
      <Button className="w-full sm:w-auto" icon={copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} onClick={copy}>
        {copied ? t("Copied") : t("Copy")}
      </Button>
    </div>
  );
}
