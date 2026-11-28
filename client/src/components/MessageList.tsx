import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clock, dayLabel, duration, isBigEmoji } from '../lib/format';
import { loadMessages } from '../lib/socket';
import { useStore } from '../lib/store';
import type { Chat, Message } from '../lib/types';

const EMPTY: Message[] = [];
const GROUP_GAP = 5 * 60 * 1000;

function CallPill({ msg, mine }: { msg: Message; mine: boolean }) {
  const meta = (msg.meta || {}) as { mode?: string; duration?: number; missed?: boolean; declined?: boolean };
  const watch = meta.mode === 'watch';
  let label: string;
  if (meta.missed) label = mine ? (meta.declined ? 'Call declined' : 'No answer') : 'Missed call';
  else label = `${watch ? 'Watch party' : 'Video call'} · ${duration(meta.duration || 0)}`;
  return (
    <div className={`pill${meta.missed && !mine ? ' pill-alert' : ''}`}>
      <span>{watch ? '🍿' : '📹'}</span> {label} <span className="pill-time">{clock(msg.createdAt)}</span>
    </div>
  );
}

export function MessageList({ chat, compact = false }: { chat: Chat; compact?: boolean }) {
  const messages = useStore((s) => s.messages[chat.id] || EMPTY);
  const loaded = useStore((s) => !!s.messages[chat.id]);
  const hasMore = useStore((s) => s.hasMore[chat.id]);
  const meId = useStore((s) => s.me?.id);
  const typing = useStore((s) => !!s.typing[chat.id]);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  /** Set while older messages are loading: the scroll height and first message before they arrive. */
  const older = useRef<{ height: number; firstId: string | undefined } | null>(null);

  useEffect(() => {
    stick.current = true;
    older.current = null;
  }, [chat.id]);

  useEffect(() => {
    if (!loaded) loadMessages(chat.id).catch(() => {});
  }, [chat.id, loaded]);

  // Keep pinned to the bottom when new messages arrive (unless the user scrolled up to read);
  // when older ones are prepended, keep the same message in view.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const pending = older.current;
    if (pending && messages[0]?.id !== pending.firstId) {
      el.scrollTop += el.scrollHeight - pending.height;
      older.current = null;
    } else if (stick.current && !pending) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, typing]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 60 && hasMore && !older.current) {
      const pending = { height: el.scrollHeight, firstId: messages[0]?.id };
      older.current = pending;
      setLoadingOlder(true);
      loadMessages(chat.id, true)
        .catch(() => {})
        // After React has rendered the new page (or if nothing came back), allow the next load.
        // Only clear our own load: by now the user may have opened another chat and started one there.
        .finally(() =>
          requestAnimationFrame(() => {
            if (older.current !== pending) return;
            older.current = null;
            setLoadingOlder(false);
          }),
        );
    }
  };

  // "Seen" goes under the last message I sent that they've read.
  const lastMine = [...messages].reverse().find((m) => m.from === meId && m.type === 'text');
  const seen = lastMine && !lastMine.pending && chat.partnerLastRead >= lastMine.createdAt;

  return (
    <div className={`messages${compact ? ' compact' : ''}`} ref={scroller} onScroll={onScroll}>
      {hasMore && <div className="muted tiny center pad">{loadingOlder ? 'Loading…' : ''}</div>}
      {messages.length === 0 && !compact && (
        <div className="chat-hello">
          <div className="empty-art">👋</div>
          <p className="muted">
            This is the start of your chat with <strong>{chat.partner.name}</strong>.
          </p>
        </div>
      )}
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
        const mine = m.from === meId;
        const joinsPrev = !newDay && prev && prev.type === 'text' && prev.from === m.from && m.createdAt - prev.createdAt < GROUP_GAP;
        const joinsNext =
          next && next.type === 'text' && next.from === m.from && next.createdAt - m.createdAt < GROUP_GAP &&
          new Date(next.createdAt).toDateString() === new Date(m.createdAt).toDateString();

        return (
          <Fragment key={m.id}>
            {newDay && <div className="day">{dayLabel(m.createdAt)}</div>}
            {m.type === 'call' && <CallPill msg={m} mine={mine} />}
            {m.type === 'watch' && (
              <div className="pill">
                <span>🍿</span> {mine ? 'You' : chat.partner.name} put on <strong>{m.text}</strong>
              </div>
            )}
            {m.type === 'text' && (
              <div className={`msg-row ${mine ? 'mine' : 'theirs'}${joinsPrev ? ' joined' : ''}`}>
                {isBigEmoji(m.text) ? (
                  <div className="big-emoji" title={clock(m.createdAt)}>
                    {m.text}
                  </div>
                ) : (
                  <div className={`bubble${joinsPrev ? ' j-top' : ''}${joinsNext ? ' j-bottom' : ''}${m.pending ? ' pending' : ''}`}>
                    <span className="bubble-text">{m.text}</span>
                    <span className="bubble-time">{clock(m.createdAt)}</span>
                  </div>
                )}
              </div>
            )}
            {m === lastMine && seen && <div className="seen">Seen</div>}
          </Fragment>
        );
      })}
      {typing && (
        <div className="msg-row theirs">
          <div className="bubble typing-bubble" aria-label={`${chat.partner.name} is typing`}>
            <i />
            <i />
            <i />
          </div>
        </div>
      )}
    </div>
  );
}
