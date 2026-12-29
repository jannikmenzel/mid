import { useEffect, useState } from "react";
import { Button, Card, DeleteButton, ErrorNote, errorMessage, t, useToast } from "@mid/ui";
import { api, type ProductDatabase } from "../lib/api";

let running: Promise<ProductDatabase> | null = null;

const loadProducts = () =>
  (running ??= api.loadProducts().finally(() => {
    running = null;
  }));

export function ProductsCard() {
  const toast = useToast();
  const [database, setDatabase] = useState<ProductDatabase | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(running !== null);

  useEffect(() => {
    let live = true;
    api
      .productDatabase()
      .then((found) => live && setDatabase(found))
      .catch((e) => live && setError(errorMessage(e)));
    running
      ?.then((loaded) => {
        if (!live) return;
        setDatabase(loaded);
        setError(null);
      })
      .catch(() => undefined)
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const loaded = await loadProducts();
      toast.success(loaded.date === database?.date ? t("The product database is up to date") : t("Product database loaded"));
      setDatabase(loaded);
      setError(null);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const remove = async () => {
    try {
      await api.deleteProducts();
      setDatabase(null);
      setError(null);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (database === undefined && !error) return null;

  return (
    <Card
      className={error ? undefined : "[&>header]:border-b-0"}
      title={t("Product database")}
      actions={
        <div className="flex shrink-0 gap-2">
          {(database || error) && !loading && <DeleteButton size="sm" collapse className="max-md:px-0! touch:h-8!" onConfirm={remove} />}
          <Button size="sm" className="touch:h-8! touch:px-3!" variant={database ? undefined : "primary"} loading={loading} onClick={() => void load()}>
            {database ? t("Update") : t("Download")}
          </Button>
        </div>
      }
    >
      {error && (
        <div className="p-4">
          <ErrorNote message={error} />
        </div>
      )}
    </Card>
  );
}
