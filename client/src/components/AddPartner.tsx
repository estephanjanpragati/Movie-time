import { useEffect, useState, type FormEvent } from 'react';
import { api, SERVER_URL } from '../lib/api';
import { nativePlugin } from '../lib/native';
import { set, toast, upsertChat } from '../lib/store';
import { IconCopy, IconShare } from './Icons';
import { Sheet } from './Sheet';

export function AddPartner({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [entered, setEntered] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .invite()
      .then((r) => setCode(r.code))
      .catch((e) => setError(e.message));
  }, []);

  const message = code
    ? `Let's use Movie Time to chat and watch movies together 🍿 My code is ${code}. Open ${SERVER_URL || location.origin} and tap "Enter a code".`
    : '';

  async function share() {
    if (!code) return;
    // The Android app's web view has no navigator.share: use the native share sheet.
    const nativeShare = nativePlugin<{ share(o: { title: string; text: string; dialogTitle?: string }): Promise<unknown> }>('Share');
    if (nativeShare) {
      try {
        await nativeShare.share({ title: 'Movie Time', text: message, dialogTitle: 'Send your code' });
      } catch {
        /* cancelled */
      }
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Movie Time', text: message });
        return;
      } catch {
        /* cancelled: fall through to copy */
      }
    }
    copy();
  }

  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast('Code copied');
    } catch {
      toast(`Your code is ${code}`);
    }
  }

  async function join(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { chat } = await api.join(entered);
      upsertChat(chat);
      set({ activeChatId: chat.id });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="Add your person" onClose={onClose}>
      <div className="pair">
        <section>
          <p className="muted small">Send them your code</p>
          <div className="code" aria-live="polite">
            {code ? code.split('').map((c, i) => <span key={i}>{c}</span>) : <span className="muted">······</span>}
          </div>
          <div className="row gap">
            <button className="btn btn-primary grow" onClick={share} disabled={!code}>
              <IconShare size={18} /> Share code
            </button>
            <button className="btn btn-soft" onClick={copy} disabled={!code} aria-label="Copy code">
              <IconCopy size={18} />
            </button>
          </div>
          <p className="muted tiny">Works once, for 24 hours.</p>
        </section>

        <div className="or">
          <span>or</span>
        </div>

        <form onSubmit={join}>
          <p className="muted small">Got a code from them? Enter it here</p>
          <input
            className="input code-input"
            placeholder="ABC123"
            value={entered}
            onChange={(e) => setEntered(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            aria-label="Partner's code"
          />
          {error && <p className="error">{error}</p>}
          <button className="btn btn-dark btn-block" disabled={entered.length < 6 || busy}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        </form>
      </div>
    </Sheet>
  );
}
