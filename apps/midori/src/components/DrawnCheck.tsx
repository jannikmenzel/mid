import { MomentStroke, cx } from "@mid/ui";

export const CHECK_MS = 650;

export function DrawnCheck({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cx("size-4 shrink-0", className)} fill="none" stroke="currentColor" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <MomentStroke d="M12 34l14 14 26-30" at={0} ms={350} />
    </svg>
  );
}
