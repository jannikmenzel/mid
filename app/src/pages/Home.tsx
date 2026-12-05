import { PageHeader, t } from "@mid/ui";
import { APP_NAME } from "../lib/i18n";

export default function HomePage() {
  return <PageHeader title={APP_NAME} subtitle={t("Your first page. Replace it with your own.")} />;
}
