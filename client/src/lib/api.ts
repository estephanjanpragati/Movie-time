import type { Chat, Message, User } from './types';

/** Empty = same origin (web). Set VITE_SERVER_URL when bundling for Electron/Capacitor. */
export const SERVER_URL: string = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');

const TOKEN_KEY = 'mt.token';
const PUSH_KEY = 'mt.pushId';

/** This device's push registration, so the server knows when it's already open and skips the push. */
export function getPushId(): string | null {
  try {
    return localStorage.getItem(PUSH_KEY);
  } catch {
    return null;
  }
}

export function setPushId(id: string | null) {
  try {
    if (id) localStorage.setItem(PUSH_KEY, id);
    else localStorage.removeItem(PUSH_KEY);
  } catch {
    /* ignore */
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: stay signed in for this tab only */
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${SERVER_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error || 'Something went wrong. Try again.', res.status);
  return body as T;
}

export const api = {
  register: (name: string) =>
    request<{ token: string; user: User }>('/api/register', { method: 'POST', body: JSON.stringify({ name }) }),
  me: () => request<{ user: User }>('/api/me'),
  rename: (name: string) => request<{ user: User }>('/api/me', { method: 'PATCH', body: JSON.stringify({ name }) }),
  chats: () => request<{ chats: Chat[] }>('/api/chats'),
  invite: () => request<{ code: string; expiresAt: number }>('/api/invite', { method: 'POST' }),
  join: (code: string) => request<{ chat: Chat }>('/api/join', { method: 'POST', body: JSON.stringify({ code }) }),
  messages: (chatId: string, opts: { before?: number; afterId?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.before) q.set('before', String(opts.before));
    if (opts.afterId) q.set('afterId', opts.afterId);
    const qs = q.toString();
    return request<{ messages: Message[]; hasMore: boolean; reset?: boolean }>(
      `/api/chats/${encodeURIComponent(chatId)}/messages${qs ? `?${qs}` : ''}`,
    );
  },
  config: () => request<{ iceServers: RTCIceServer[] }>('/api/config'),
  pushConfig: () => request<{ webPushKey: string; fcm: boolean; apns: boolean }>('/api/push/config'),
  pushRegister: (body: { kind: 'web'; subscription: PushSubscriptionJSON } | { kind: 'fcm' | 'apns'; token: string }) =>
    request<{ id: string }>('/api/push/register', { method: 'POST', body: JSON.stringify(body) }),
};
