export interface User {
  id: string;
  name: string;
  color: string;
  online: boolean;
  lastSeen: number | null;
}

export type MessageType = 'text' | 'call' | 'watch';

export interface Message {
  id: string;
  chatId: string;
  from: string;
  type: MessageType;
  text: string;
  meta: Record<string, unknown> | null;
  createdAt: number;
  /** Client-only: still on its way to the server. */
  pending?: boolean;
}

export interface Chat {
  id: string;
  createdAt: number;
  partner: User;
  lastMessage: Message | null;
  unread: number;
  partnerLastRead: number;
}

export type WatchSource =
  | { kind: 'youtube'; videoId: string; title: string }
  | { kind: 'url'; url: string; title: string }
  /** Both people pick their own copy of the same file; playback is synced. */
  | { kind: 'file'; name: string; size: number; title: string }
  /** One person broadcasts their screen or a file as a live video track. */
  | { kind: 'stream'; streamId: string; title: string; from: string; what: 'screen' | 'file' };

export interface WatchState {
  source: WatchSource;
  playing: boolean;
  /** Seconds into the video at `updatedAt`. */
  position: number;
  /** Server clock, ms. */
  updatedAt: number;
  by: string;
}

export type CallStatus = 'outgoing' | 'incoming' | 'connecting' | 'active';

export interface CallInfo {
  chatId: string;
  mode: 'video' | 'watch';
  status: CallStatus;
  isCaller: boolean;
  startedAt: number | null;
}
