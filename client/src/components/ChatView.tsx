import { useEffect } from 'react';
import { startCall } from '../call/callManager';
import { lastSeen } from '../lib/format';
import { loadMessages, markRead } from '../lib/socket';
import { activeChat, set, useStore } from '../lib/store';
import { Avatar } from './Avatar';
import { Composer } from './Composer';
import { IconBack, IconVideo, IconWatch } from './Icons';
import { MessageList } from './MessageList';

export function ChatView() {
  const chat = useStore(activeChat);
  const typing = useStore((s) => (chat ? !!s.typing[chat.id] : false));
  const loaded = useStore((s) => (chat ? !!s.messages[chat.id] : false));
  const inCall = useStore((s) => !!s.call);
  const chatId = chat?.id;

  useEffect(() => {
    if (!chatId) return;
    if (!loaded) loadMessages(chatId).catch(() => {});
    markRead(chatId);
    const onVisible = () => document.visibilityState === 'visible' && markRead(chatId);
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [chatId, loaded]);

  if (!chat) {
    return (
      <section className="chat-view chat-view-empty">
        <div className="empty">
          <div className="empty-art">🍿</div>
          <h2>Pick a chat</h2>
          <p className="muted">Then tap the screen icon to start a video call and watch something together.</p>
        </div>
      </section>
    );
  }

  const status = typing ? 'typing…' : chat.partner.online ? 'online' : lastSeen(chat.partner.lastSeen);

  return (
    <section className="chat-view">
      <header className="chat-head">
        <button
          className="icon-btn back-btn"
          onClick={() => (history.state?.chat ? history.back() : set({ activeChatId: null }))}
          aria-label="Back to chats"
        >
          <IconBack />
        </button>
        <Avatar user={chat.partner} size={40} showOnline />
        <div className="chat-head-text">
          <div className="chat-head-name">{chat.partner.name}</div>
          <div className={`chat-head-status${typing ? ' typing-text' : ''}`}>{status}</div>
        </div>
        <button
          className="icon-btn head-action watch-action"
          onClick={() => startCall(chat.id, 'watch')}
          disabled={inCall}
          aria-label="Video call and watch together"
          title="Watch together"
        >
          <IconWatch />
        </button>
        <button
          className="icon-btn head-action"
          onClick={() => startCall(chat.id, 'video')}
          disabled={inCall}
          aria-label="Video call"
          title="Video call"
        >
          <IconVideo />
        </button>
      </header>
      <MessageList chat={chat} />
      <Composer chatId={chat.id} />
    </section>
  );
}
