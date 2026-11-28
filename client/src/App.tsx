import { useEffect, useState } from 'react';
import { attachCallHandlers } from './call/callManager';
import { primeAudio } from './call/ringer';
import { AddPartner } from './components/AddPartner';
import { CallScreen } from './components/CallScreen';
import { ChatList } from './components/ChatList';
import { ChatView } from './components/ChatView';
import { IncomingCall } from './components/IncomingCall';
import { Logo } from './components/Logo';
import { Onboarding } from './components/Onboarding';
import { api, ApiError, getToken, setToken } from './lib/api';
import { connect } from './lib/socket';
import { set, useStore } from './lib/store';

function Toast() {
  const text = useStore((s) => s.toast);
  return text ? (
    <div className="toast" role="status">
      {text}
    </div>
  ) : null;
}

export function App() {
  const me = useStore((s) => s.me);
  const activeChatId = useStore((s) => s.activeChatId);
  const inCall = useStore((s) => !!s.call);
  const [booting, setBooting] = useState(() => !!getToken());
  const [adding, setAdding] = useState(false);

  // Restore the session.
  useEffect(() => {
    if (!getToken()) return;
    let timer: ReturnType<typeof setTimeout>;
    const attempt = () =>
      api
        .me()
        .then(({ user }) => {
          set({ me: user });
          setBooting(false);
        })
        .catch((err) => {
          if (err instanceof ApiError && err.status === 401) {
            setToken(null);
            setBooting(false);
          } else timer = setTimeout(attempt, 3000); // server unreachable: keep trying
        });
    attempt();
    return () => clearTimeout(timer);
  }, []);

  // Realtime connection once signed in.
  useEffect(() => {
    if (!me) return;
    const s = connect();
    if (!s.hasListeners('call:incoming')) attachCallHandlers(s);
  }, [me]);

  // Phone back button closes the open chat.
  useEffect(() => {
    const onPop = () => set({ activeChatId: null });
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Let ringtones play later (browsers need one tap first).
  useEffect(() => {
    const unlock = () => primeAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  if (booting) {
    return (
      <div className="splash">
        <Logo size={64} />
      </div>
    );
  }
  if (!me) return <Onboarding />;

  return (
    <div className={`app${activeChatId ? ' chat-open' : ''}`}>
      <ChatList onAdd={() => setAdding(true)} />
      <ChatView />
      {adding && <AddPartner onClose={() => setAdding(false)} />}
      {inCall && <CallScreen />}
      <IncomingCall />
      <Toast />
    </div>
  );
}
