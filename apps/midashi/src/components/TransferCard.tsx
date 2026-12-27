import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { Button, Card, dataChanged, errorMessage, t, todayIso, useToast } from "@mid/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/app";

export function TransferCard() {
  const { space } = useApp();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"import" | "export" | null>(null);
  const attempt = async (kind: "import" | "export", action: () => Promise<string | null>) => {
    setBusy(kind);
    try {
      const done = await action();
      if (done) toast.success(done);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const load = (file: File) =>
    attempt("import", async () => {
      const { pages, skipped } = await api.importPages(file, space.id);
      dataChanged();
      return skipped ? t("{n} pages imported, {skipped} skipped", { n: pages, skipped }) : t("{n} pages imported", { n: pages });
    });
  const save = () =>
    attempt("export", async () => {
      const missing = await api.missingFiles();
      if (!(await api.exportPages(`Midashi ${todayIso()}.zip`))) return null;
      if (!missing) return t("Exported");
      toast.warn(t("Exported without {n} files that are not on this device yet", { n: missing }));
      return null;
    });
  return (
    <Card title={t("Import and export")}>
      <div className="p-4">
        <div className="flex flex-wrap gap-2">
          <Button icon={<Download className="size-3.5" />} loading={busy === "export"} onClick={save}>
            {t("Export")}
          </Button>
          <Button icon={<Upload className="size-3.5" />} loading={busy === "import"} onClick={() => input.current?.click()}>
            {t("Import")}
          </Button>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept=".zip,.md,.markdown,application/zip,text/markdown"
        className="hidden"
        aria-label={t("Import")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void load(file);
        }}
      />
    </Card>
  );
}
