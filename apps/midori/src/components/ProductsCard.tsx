import { useEffect, useState } from "react";
import { Badge, Button, Card, DeleteButton, ErrorNote, date, errorMessage, t, useToast } from "@mid/ui";
import { api, type ProductDatabase } from "../lib/api";
import { amount } from "../lib/format";

export function ProductsCard() {
  const toast = useToast();
  const [database, setDatabase] = useState<ProductDatabase | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .productDatabase()
      .then((found) => live && setDatabase(found))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const loaded = await api.loadProducts();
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
    <Card title={t("Product database")} actions={database && <Badge>{t("As of {date}", { date: date(database.date) })}</Badge>}>
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1">
          <span className="text-body">
            {database
              ? t("{n} products from Germany, {size} MB", { n: amount(database.products, 0), size: amount(database.bytes / 1_000_000, 0) })
              : t("Recognises products from Germany by their barcode. The download is about 10 MB.")}
          </span>
          <span className="text-xs text-muted">{t("Contains data from Open Food Facts (openfoodfacts.org), available under the Open Database License (ODbL).")}</span>
        </div>
        {error && <ErrorNote message={error} />}
        <div className="flex gap-2 max-sm:[&>button]:flex-1">
          <Button variant={database ? undefined : "primary"} loading={loading} onClick={() => void load()}>
            {database ? t("Update") : t("Download")}
          </Button>
          {(database || error) && !loading && <DeleteButton onConfirm={remove} />}
        </div>
      </div>
    </Card>
  );
}
