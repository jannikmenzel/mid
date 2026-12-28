import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { t } from "../lib/i18n";
import { IconButton, Input } from "./ui";

export function PassphraseInput({ value, onChange, onEnter, placeholder }: { value: string; onChange: (value: string) => void; onEnter: () => void; placeholder?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block">
      <Input
        type={shown ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && onEnter()}
        placeholder={placeholder}
        autoComplete="new-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className="pr-9 touch:pr-11"
      />
      <IconButton size="sm" label={shown ? t("Hide passphrase") : t("Show passphrase")} aria-pressed={shown} onClick={() => setShown(!shown)} className="absolute top-1 right-1 touch:top-0.5">
        {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </IconButton>
    </span>
  );
}
