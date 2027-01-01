export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M7.1 4H16.9A2.6 2.6 0 0 1 19.5 6.6V17.4A2.6 2.6 0 0 1 16.9 20H7.1A2.6 2.6 0 0 1 4.5 17.4V6.6A2.6 2.6 0 0 1 7.1 4Z" fill="currentColor" fillOpacity="0.35" />
      <path d="M11.4 4H16.4V13.1A0.7 0.7 0 0 1 15.27 13.66L13.9 12.6L12.53 13.66A0.7 0.7 0 0 1 11.4 13.1Z" fill="currentColor" />
    </svg>
  );
}
