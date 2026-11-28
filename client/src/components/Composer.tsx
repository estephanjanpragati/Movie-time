import { useRef, useState, type KeyboardEvent } from 'react';
import { sendMessage, sendTyping } from '../lib/socket';
import { IconHeart, IconSend, IconSmile } from './Icons';

const QUICK = ['❤️', '😘', '🥺', '😂', '🍿', '🥰', '😴', '🤗'];

export function Composer({ chatId, autoFocus = false }: { chatId: string; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [emoji, setEmoji] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  };

  const send = (value = text) => {
    if (!value.trim()) return;
    sendMessage(chatId, value);
    setText('');
    requestAnimationFrame(() => {
      resize();
      ref.current?.focus();
    });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on desktop; on phones the return key adds a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="composer-wrap">
      {emoji && (
        <div className="quick-emoji">
          {QUICK.map((q) => (
            <button key={q} onClick={() => send(q)} aria-label={`Send ${q}`}>
              {q}
            </button>
          ))}
        </div>
      )}
      <div className="composer">
        <button className={`icon-btn${emoji ? ' on' : ''}`} onClick={() => setEmoji((v) => !v)} aria-label="Quick emoji">
          <IconSmile size={22} />
        </button>
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder="Message…"
          autoFocus={autoFocus}
          onChange={(e) => {
            setText(e.target.value);
            resize();
            if (e.target.value) sendTyping(chatId);
          }}
          onKeyDown={onKey}
          aria-label="Message"
        />
        {text.trim() ? (
          <button className="send-btn" onClick={() => send()} aria-label="Send">
            <IconSend size={20} />
          </button>
        ) : (
          <button className="icon-btn heart-btn" onClick={() => send('❤️')} aria-label="Send a heart">
            <IconHeart size={24} />
          </button>
        )}
      </div>
    </div>
  );
}
