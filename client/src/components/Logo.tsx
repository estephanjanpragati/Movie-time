/** Two overlapping screens with a heart: the app mark. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="logo">
      <defs>
        <linearGradient id="mt-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff6a88" />
          <stop offset="1" stopColor="#ff3d6e" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#mt-g)" />
      <rect x="12" y="17" width="40" height="27" rx="6" fill="none" stroke="#fff" strokeWidth="4" />
      <path d="M24 51h16" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <path
        d="M32 38.5s-8-4.6-8-10.2a4.4 4.4 0 018-2.5 4.4 4.4 0 018 2.5c0 5.6-8 10.2-8 10.2z"
        fill="#fff"
      />
    </svg>
  );
}
