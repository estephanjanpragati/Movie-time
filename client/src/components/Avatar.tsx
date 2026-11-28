import type { User } from '../lib/types';

export function Avatar({ user, size = 44, showOnline = false }: { user: Pick<User, 'name' | 'color' | 'online'>; size?: number; showOnline?: boolean }) {
  const initials = user.name
    .split(/\s+/)
    .map((w) => [...w][0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.4, background: user.color }}>
      {initials}
      {showOnline && user.online && <span className="avatar-dot" aria-label="online" />}
    </span>
  );
}
