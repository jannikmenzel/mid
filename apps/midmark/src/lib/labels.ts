import { t } from "@mid/ui";
import type { Version } from "./api";

export const ORIGINS: Record<Version["origin"], string> = {
  this_device: t("This device"),
  other_device: t("Another device"),
  other_app: t("Another app"),
  assistant: t("Assistant"),
};
