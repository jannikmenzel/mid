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
  const data = status ? [status.steps && t("Steps"), status.active_calories && t("Active calories"), status.exercise && t("Workouts"), status.sleep && t("Sleep"), status.weight && t("Weight"), status.body_fat && t("Body fat")].filter(Boolean) : [];
  const all = complete(status);

  return (
    <Card title="Health Connect" actions={status && badge(status)}>
      <div className="flex flex-col gap-4 p-4">
        {status?.availability === "unsupported" && <p className="text-body">{t("Health Connect is not available on this device.")}</p>}
        {status?.availability === "update_required" && <p className="text-body">{t("Update Health Connect, then come back.")}</p>}
        {available && (
          <>
            <div className="flex flex-col gap-1">
              <span className="text-body">{reading ? t("Reads {data}", { data: data.join(", ") }) : t("Reads steps, active calories, workouts, sleep, weight and body fat.")}</span>
              {reading && last && (
                <span className="text-xs text-muted">
                  {t("Last read {time}", { time: relativeTime(last.at) })}
                </span>
              )}
              {all && last && !last.found && <span className="text-xs text-warn">{t("Nothing found. Another app has to share its data with Health Connect first.")}</span>}
              {!all && refused && <span className="text-xs text-warn">{t("Android only asks twice. Allow access in the Health Connect settings.")}</span>}
            </div>
            <div className="flex gap-2 max-sm:[&>button]:flex-1">
              {reading ? (
                <Button variant="primary" loading={running} onClick={() => void importHealth()}>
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
          </>
        )}
        {error && <ErrorNote message={error} />}
      </div>
    </Card>
  );
}
