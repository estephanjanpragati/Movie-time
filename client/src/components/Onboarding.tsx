import { useState, type FormEvent } from 'react';
import { api, setToken } from '../lib/api';
import { set } from '../lib/store';
import { Logo } from './Logo';

export function Onboarding() {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { token, user } = await api.register(name);
      setToken(token);
      set({ me: user });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="onboarding">
      <div className="onboarding-card">
        <Logo size={72} />
        <h1>Movie Time</h1>
        <p className="muted">
          Chat, video call, and watch the same movie at the same moment with your person, however far apart you are.
        </p>
        <form onSubmit={submit}>
          <label className="field-label" htmlFor="name">
            What should your partner see you as?
          </label>
          <input
            id="name"
            className="input"
            placeholder="Your name"
            autoComplete="nickname"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          {error && <p className="error">{error}</p>}
          <button className="btn btn-primary btn-block" disabled={!name.trim() || busy}>
            {busy ? 'Setting up…' : 'Continue'}
          </button>
        </form>
        <ul className="onboarding-points">
          <li>
            <span>💬</span> Chat like you always do
          </li>
          <li>
            <span>📹</span> Video call with one tap
          </li>
          <li>
            <span>🍿</span> Watch together while you see each other
          </li>
        </ul>
      </div>
    </div>
  );
}
