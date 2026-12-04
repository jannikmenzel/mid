export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="4 4 16 16" className={className} aria-hidden>
      <rect x="4" y="4" width="16" height="16" rx="3.5" fill="currentColor" />
      <rect x="7.625" y="8.6875" width="8.75" height="0.6875" rx="0.34375" fill="var(--bg)" fillOpacity="0.35" />
      <rect x="7.625" y="14.625" width="8.75" height="0.6875" rx="0.34375" fill="var(--bg)" fillOpacity="0.35" />
      <circle cx="12" cy="12" r="2" fill="var(--bg)" />
    </svg>
  );
}
