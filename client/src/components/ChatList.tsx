import { useEffect, useState } from 'react';
import { shortWhen } from '../lib/format';
import { set, useStore } from '../lib/store';
import type { Chat, Message } from '../lib/types';
import { askNotifications, canAskNotifications } from '../lib/notify';
import { Avatar } from './Avatar';
import { IconBell, IconPlus } from './Icons';
import { Logo } from './Logo';

function preview(msg: Message | null, meId: string | undefined, typing: boolean) {
  if (typing) return <span className="typing-text">typing…</span>;
  if (!msg) return <span className="muted">Say hi 👋</span>;
  const mine = msg.from === meId;
  if (msg.type === 'call') {
    const m = msg.meta as { missed?: boolean; mode?: string } | null;
    return m?.missed ? (mine ? '📹 Call not answered' : '📹 Missed call') : m?.mode === 'watch' ? '🍿 Watch party' : '📹 Video call';
  }
  if (msg.type === 'watch') return `🍿 Watched ${msg.text}`;
  return `${mine ? 'You: ' : ''}${msg.text}`;
}

export function ChatList({ onAdd }: { onAdd: () => void }) {
  const chats = useStore((s) => s.chats);
  const loaded = useStore((s) => s.chatsLoaded);
  const activeId = useStore((s) => s.activeChatId);
  const me = useStore((s) => s.me);
  const typing = useStore((s) => s.typing);
  const connected = useStore((s) => s.connected);
  const [askBell, setAskBell] = useState(false);
  useEffect(() => {
    canAskNotifications().then(setAskBell);
  }, []);

  const open = (chat: Chat) => {
    if (!activeId) history.pushState({ chat: chat.id }, '');
    set({ activeChatId: chat.id });
  };

  return (
    <aside className="chat-list">
      <header className="list-head">
        <div className="brand">
          <Logo size={30} />
          <h1>Chats</h1>
        </div>
        <button className="icon-btn" onClick={onAdd} aria-label="Add your person">
          <IconPlus />
        </button>
      </header>

      {!connected && loaded && <div className="banner">Connecting…</div>}

      {askBell && chats.length > 0 && (
        <button
          className="banner banner-action"
          onClick={async () => {
            await askNotifications();
            setAskBell(false);
          }}
        >
          <IconBell size={16} /> Turn on notifications so you never miss a call
        </button>
      )}

      <div className="list-scroll">
        {loaded && chats.length === 0 && (
          <div className="empty">
            <div className="empty-art">💌</div>
            <h2>Invite your person</h2>
            <p className="muted">Share a code with your partner. Once they enter it, your chat appears here.</p>
            <button className="btn btn-primary" onClick={onAdd}>
              Add your person
            </button>
          </div>
        )}

        {chats.map((chat) => (
          <button
            key={chat.id}
            className={`chat-row${chat.id === activeId ? ' active' : ''}`}
            onClick={() => open(chat)}
          >
            <Avatar user={chat.partner} size={52} showOnline />
            <span className="chat-row-main">
              <span className="chat-row-top">
                <span className="chat-row-name">{chat.partner.name}</span>
                {chat.lastMessage && (
                  <span className={`chat-row-time${chat.unread ? ' unread' : ''}`}>{shortWhen(chat.lastMessage.createdAt)}</span>
                )}
              </span>
              <span className="chat-row-bottom">
                <span className={`chat-row-preview${chat.unread ? ' unread' : ''}`}>
                  {preview(chat.lastMessage, me?.id, !!typing[chat.id])}
                </span>
                {chat.unread > 0 && <span className="badge">{chat.unread > 99 ? '99+' : chat.unread}</span>}
              </span>
            </span>
          </button>
        ))}
      </div>

      {me && (
        <footer className="list-foot muted tiny">
          Signed in as <strong>{me.name}</strong>
        </footer>
      )}
    </aside>
  );
}
