export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <rect x="4" y="5" width="16" height="4.6" rx="1.4" fill="currentColor" />
      <rect x="4" y="12" width="6.6" height="2.4" rx="1.1" fill="currentColor" fillOpacity="0.35" />
      <rect x="4" y="16.6" width="6.6" height="2.4" rx="1.1" fill="currentColor" fillOpacity="0.35" />
      <rect x="13" y="12" width="7" height="7" rx="1.8" fill="currentColor" />
    </svg>
  );
}
