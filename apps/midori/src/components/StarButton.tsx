import { Star } from "lucide-react";
import { IconButton, t } from "@mid/ui";

export function StarButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <IconButton label={active ? t("Remove from favourites") : t("Add to favourites")} aria-pressed={active} onClick={onClick}>
      <Star className={active ? "size-4 fill-current text-fg touch:size-5" : "size-4 touch:size-5"} />
    </IconButton>
  );
}
