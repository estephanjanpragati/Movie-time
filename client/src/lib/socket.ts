import { io, type Socket } from 'socket.io-client';
import { api, getPushId, getToken, SERVER_URL, setToken } from './api';
import { get, patchChat, patchPartner, putMessage, set, toast, upsertChat } from './store';
import type { Chat, Message, User } from './types';
import { notify } from './notify';

let socket: Socket | null = null;
let clockOffset = 0;

export const getSocket = () => socket;

/** Current time on the server's clock (ms). Used to line up playback. */
export const serverNow = () => Date.now() + clockOffset;

async function syncClock(s: Socket) {
  const samples: { offset: number; rtt: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const server = await new Promise<number>((resolve) => s.timeout(3000).emit('time', (err: unknown, t: number) => resolve(err ? NaN : t)));
    const t1 = Date.now();
    if (!Number.isNaN(server)) samples.push({ offset: server - (t0 + t1) / 2, rtt: t1 - t0 });
  }
  if (samples.length) {
    samples.sort((a, b) => a.rtt - b.rtt);
    clockOffset = samples[0].offset;
  }
}

export async function refreshChats() {
  const { chats } = await api.chats();
  set({ chats, chatsLoaded: true });
}

export async function loadMessages(chatId: string, older = false) {
  const current = get().messages[chatId];
  const before = older && current?.length ? current[0].createdAt : undefined;
  const { messages, hasMore } = await api.messages(chatId, { before });
  set((s) => ({
    messages: { ...s.messages, [chatId]: older ? [...messages, ...(s.messages[chatId] || [])] : messages },
    hasMore: { ...s.hasMore, [chatId]: hasMore },
  }));
}

/** Fetch messages after the newest one we hold and merge them in, keeping loaded history. */
async function catchUp(chatId: string) {
  const held = (get().messages[chatId] || []).filter((m) => !m.pending);
  let afterId = held[held.length - 1]?.id;
  if (!afterId) return loadMessages(chatId);
  for (let page = 0; page < 10; page++) {
    const { messages, hasMore, reset } = await api.messages(chatId, { afterId });
    // Our cursor is gone: start over from the latest page.
    if (reset) return loadMessages(chatId);
    messages.forEach((m) => putMessage(m));
    if (!hasMore) return;
    afterId = messages[messages.length - 1].id;
  }
  // Missed too much to page through: show the latest page rather than leave a gap.
  await loadMessages(chatId);
}

export function connect(): Socket {
  if (socket) return socket;
  const s = io(SERVER_URL || undefined, {
    auth: (cb) => cb({ token: getToken(), pushId: getPushId() }),
    transports: ['websocket', 'polling'],
  });
  socket = s;

  s.on('connect', () => {
    set({ connected: true });
    syncClock(s);
    refreshChats().catch(() => {});
    // Catch up on anything missed while offline, keeping the history already on screen.
    for (const chatId of Object.keys(get().messages)) catchUp(chatId).catch(() => {});
  });
  s.on('disconnect', () => set({ connected: false }));
  s.on('connect_error', (err) => {
    if (err.message === 'unauthorized') {
      setToken(null);
      s.disconnect();
      socket = null;
      set({ me: null });
    }
  });

  s.on('chat:new', (chat: Chat) => {
    const isNew = !get().chats.some((c) => c.id === chat.id);
    upsertChat(chat);
    if (isNew) {
      toast(`You're connected with ${chat.partner.name} 💞`);
      if (!get().activeChatId) set({ activeChatId: chat.id });
    }
  });

  s.on('message:new', (msg: Message) => {
    const { me, activeChatId } = get();
    putMessage(msg);
    const viewing = activeChatId === msg.chatId && document.visibilityState === 'visible';
    patchChat(msg.chatId, (c) => ({
      lastMessage: msg,
      unread: msg.from !== me?.id && !viewing ? c.unread + 1 : c.unread,
    }));
    if (msg.from !== me?.id) {
      set((st) => ({ typing: { ...st.typing, [msg.chatId]: false } }));
      if (viewing) markRead(msg.chatId);
      else if (msg.type === 'text') {
        const chat = get().chats.find((c) => c.id === msg.chatId);
        notify(chat?.partner.name || 'New message', msg.text, () => set({ activeChatId: msg.chatId }));
      }
    }
  });

  const typingTimers: Record<string, ReturnType<typeof setTimeout>> = {};
  s.on('typing', ({ chatId, typing }: { chatId: string; typing: boolean }) => {
    clearTimeout(typingTimers[chatId]);
    set((st) => ({ typing: { ...st.typing, [chatId]: typing } }));
    if (typing) typingTimers[chatId] = setTimeout(() => set((st) => ({ typing: { ...st.typing, [chatId]: false } })), 6000);
  });

  s.on('chat:read', ({ chatId, userId, at }: { chatId: string; userId: string; at: number }) => {
    if (userId === get().me?.id) patchChat(chatId, { unread: 0 });
    else patchChat(chatId, { partnerLastRead: at });
  });

  s.on('presence', ({ userId, online, lastSeen }: { userId: string; online: boolean; lastSeen: number }) =>
    patchPartner(userId, { online, lastSeen }),
  );
  s.on('user:updated', (user: User) => patchPartner(user.id, user));

  return s;
}

export function disconnect() {
  socket?.disconnect();
  socket = null;
}

export function markRead(chatId: string) {
  socket?.emit('chat:read', { chatId });
  patchChat(chatId, { unread: 0 });
}

let sendSeq = 0;
export function sendMessage(chatId: string, text: string) {
  const me = get().me;
  if (!me || !text.trim()) return;
  const tempId = `tmp_${++sendSeq}_${Date.now()}`;
  const optimistic: Message = {
    id: tempId,
    chatId,
    from: me.id,
    type: 'text',
    text: text.trim(),
    meta: null,
    createdAt: serverNow(),
    pending: true,
  };
  putMessage(optimistic);
  patchChat(chatId, { lastMessage: optimistic });

  const s = socket;
  if (!s) return;
  s.timeout(10_000).emit('message:send', { chatId, text }, (err: unknown, res: { message?: Message; error?: string }) => {
    if (err || res?.error || !res.message) {
      set((st) => ({
        messages: { ...st.messages, [chatId]: (st.messages[chatId] || []).filter((m) => m.id !== tempId) },
      }));
      toast(res?.error || "Message didn't send. Check your connection.");
      return;
    }
    putMessage(res.message, tempId);
  });
}

let typingSent = false;
let typingTimer: ReturnType<typeof setTimeout> | undefined;
export function sendTyping(chatId: string) {
  clearTimeout(typingTimer);
  if (!typingSent) {
    socket?.emit('typing', { chatId, typing: true });
    typingSent = true;
  }
  typingTimer = setTimeout(() => {
    socket?.emit('typing', { chatId, typing: false });
    typingSent = false;
  }, 2500);
}
