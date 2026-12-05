export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <rect x="3.1" y="3.1" width="8.2" height="8.2" rx="2" fill="currentColor" />
      <rect x="12.7" y="3.1" width="8.2" height="8.2" rx="2" fill="currentColor" fillOpacity="0.35" />
      <rect x="3.1" y="12.7" width="8.2" height="8.2" rx="2" fill="currentColor" fillOpacity="0.35" />
      <rect x="12.7" y="12.7" width="8.2" height="8.2" rx="2" fill="currentColor" fillOpacity="0.35" />
    </svg>
  );
}
