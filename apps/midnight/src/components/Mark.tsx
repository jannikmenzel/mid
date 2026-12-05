export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M5 15a7 7 0 0 1 14 0z" fill="currentColor" />
      <rect x="3" y="16.5" width="18" height="1.6" rx="0.8" fill="currentColor" />
    </svg>
  );
}
