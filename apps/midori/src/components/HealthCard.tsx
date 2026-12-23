import { useEffect } from "react";
import { Badge, Button, Card, ErrorNote, relativeTime, t } from "@mid/ui";
import { type HealthStatus } from "../lib/api";
import { complete, connectHealth, connected, importHealth, openHealthSettings, refreshHealth, useHealth } from "../lib/health";

function badge(status: HealthStatus) {
  if (status.availability === "unsupported") return <Badge>{t("Not available")}</Badge>;
  if (status.availability === "update_required") return <Badge tone="warn">{t("Update required")}</Badge>;
  return connected(status) ? <Badge tone="pos">{t("Connected")}</Badge> : <Badge>{t("Not connected")}</Badge>;
}

export function HealthCard() {
  const { status, last, running, refused, error } = useHealth();

  useEffect(() => {
    void refreshHealth();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refreshHealth();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  if (!status && !error) return null;
  const available = status?.availability === "available";
  const reading = connected(status);
  const all = complete(status);

  const hint = !reading ? null : all && last && !last.found ? t("Nothing found. Another app has to share its data first.") : last && t("Last read {time}", { time: relativeTime(last.at) });

  return (
    <Card className={available || error ? undefined : "[&>header]:border-b-0"} title="Health Connect" actions={status && badge(status)}>
      {(available || error) && (
        <div className="flex flex-col gap-4 p-4">
          {hint && <p className="text-xs text-muted">{hint}</p>}
          {available && !all && refused && <p className="text-xs text-warn">{t("Allow access in the settings.")}</p>}
          {available && (
            <div className="flex gap-2 max-sm:[&>button]:flex-1">
              {reading ? (
                <Button loading={running} onClick={() => void importHealth()}>
                  {t("Read now")}
                </Button>
              ) : (
                <Button variant="primary" onClick={() => void connectHealth()}>
                  {t("Connect")}
                </Button>
              )}
              {reading && !all && !refused ? (
                <Button onClick={() => void connectHealth()}>{t("Allow more")}</Button>
              ) : (
                !all && <Button onClick={() => void openHealthSettings()}>{t("Settings")}</Button>
              )}
            </div>
          )}
          {error && <ErrorNote message={error} />}
        </div>
      )}
    </Card>
  );
}
