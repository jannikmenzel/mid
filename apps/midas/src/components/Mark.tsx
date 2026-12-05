export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="12" cy="12" r="8" fill="currentColor" />
      <circle cx="12" cy="12" r="5.6" fill="none" stroke="var(--bg)" strokeOpacity="0.35" strokeWidth="0.8" />
    </svg>
  );
}
