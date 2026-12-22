export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M4.6 19.4C3 10.4 9.2 4.4 20 4c-.4 10.8-6.4 17-15.4 15.4z" fill="currentColor" />
      <path d="M7.4 16.6 14.6 9.4" fill="none" stroke="var(--bg)" strokeOpacity="0.35" strokeWidth="0.8" strokeLinecap="round" />
    </svg>
  );
}
