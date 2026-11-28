import { create } from 'zustand';
import type { CallInfo, Chat, Message, User, WatchState } from './types';

export interface Reaction {
  id: number;
  emoji: string;
  mine: boolean;
}

interface State {
  me: User | null;
  chats: Chat[];
  chatsLoaded: boolean;
  activeChatId: string | null;
  messages: Record<string, Message[]>;
  hasMore: Record<string, boolean>;
  typing: Record<string, boolean>;
  connected: boolean;

  call: CallInfo | null;
  incoming: { chatId: string; mode: 'video' | 'watch'; from: User } | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  /** Extra stream (screen / file broadcast) received from the partner. */
  remoteBroadcast: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  partnerMicOn: boolean;
  partnerCamOn: boolean;
  /** Peer connection dropped and is trying to come back. */
  reconnecting: boolean;
  watch: WatchState | null;
  reactions: Reaction[];
  toast: string | null;
}

export const useStore = create<State>(() => ({
  me: null,
  chats: [],
  chatsLoaded: false,
  activeChatId: null,
  messages: {},
  hasMore: {},
  typing: {},
  connected: false,

  call: null,
  incoming: null,
  localStream: null,
  remoteStream: null,
  remoteBroadcast: null,
  micOn: true,
  camOn: true,
  partnerMicOn: true,
  partnerCamOn: true,
  reconnecting: false,
  watch: null,
  reactions: [],
  toast: null,
}));

export const set = useStore.setState;
export const get = useStore.getState;

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string) {
  clearTimeout(toastTimer);
  set({ toast: text });
  toastTimer = setTimeout(() => set({ toast: null }), 3200);
}

let reactionId = 0;
export function addReaction(emoji: string, mine: boolean) {
  const r = { id: ++reactionId, emoji, mine };
  set((s) => ({ reactions: [...s.reactions.slice(-20), r] }));
  setTimeout(() => set((s) => ({ reactions: s.reactions.filter((x) => x.id !== r.id) })), 2600);
}

export function upsertChat(chat: Chat) {
  set((s) => {
    const rest = s.chats.filter((c) => c.id !== chat.id);
    return { chats: sortChats([chat, ...rest]) };
  });
}

export function patchChat(chatId: string, patch: Partial<Chat> | ((c: Chat) => Partial<Chat>)) {
  set((s) => ({
    chats: sortChats(
      s.chats.map((c) => (c.id === chatId ? { ...c, ...(typeof patch === 'function' ? patch(c) : patch) } : c)),
    ),
  }));
}

export function patchPartner(userId: string, patch: Partial<User>) {
  set((s) => ({
    chats: s.chats.map((c) => (c.partner.id === userId ? { ...c, partner: { ...c.partner, ...patch } } : c)),
  }));
}

function sortChats(chats: Chat[]) {
  return [...chats].sort(
    (a, b) => (b.lastMessage?.createdAt || b.createdAt) - (a.lastMessage?.createdAt || a.createdAt),
  );
}

/** Adds or replaces (by id) a message; `replaceId` swaps an optimistic one. */
export function putMessage(msg: Message, replaceId?: string) {
  set((s) => {
    const list = s.messages[msg.chatId];
    if (!list) return {};
    const without = list.filter((m) => m.id !== msg.id && m.id !== replaceId);
    const next = [...without, msg].sort((a, b) => a.createdAt - b.createdAt);
    return { messages: { ...s.messages, [msg.chatId]: next } };
  });
}

export const activeChat = (s: State) => s.chats.find((c) => c.id === s.activeChatId) || null;
