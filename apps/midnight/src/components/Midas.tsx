import type { ReactNode } from "react";

export function MidasMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="12" cy="12" r="8" fill="#a3842c" />
    </svg>
  );
}

export function MidasNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-md bg-subtle px-3 py-2 text-xs">
      <MidasMark className="size-3.5 shrink-0" />
      <span className="flex-1">{children}</span>
    </div>
  );
}
