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
import { nativePlugin } from './lib/native';
import { openFromNotification, setupPush } from './lib/push';
import { connect } from './lib/socket';
import { get, set, useStore } from './lib/store';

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
    // Keep this device's push registration fresh (only if notifications were already allowed).
    setupPush(false);
  }, [me]);

  // Opened from a notification: ?chat=…&answer=1 (new window) or a message from the service worker.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const chat = params.get('chat');
    if (chat) {
      openFromNotification(chat, params.get('answer') === '1');
      history.replaceState(history.state, '', location.pathname);
    }
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open-chat') openFromNotification(e.data.chatId, !!e.data.answer);
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);

  // Browser back button / gesture: close the open chat, but never leave mid-call.
  useEffect(() => {
    const onPop = () => {
      if (get().call) history.pushState({ call: true }, '');
      else set({ activeChatId: null });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Android app's hardware back button. Without a handler it would close the whole app.
  useEffect(() => {
    type AppPlugin = {
      addListener(e: 'backButton', cb: () => void): Promise<{ remove(): Promise<void> }>;
      minimizeApp(): Promise<void>;
    };
    const nativeApp = nativePlugin<AppPlugin>('App');
    if (!nativeApp) return;
    const handle = nativeApp.addListener('backButton', () => {
      const { call, incoming, activeChatId } = get();
      if (document.querySelector('.sheet')) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); // close the open sheet
      } else if (call || incoming) {
        // Stay put: a stray back press must not drop the call.
      } else if (activeChatId) {
        set({ activeChatId: null });
      } else {
        nativeApp.minimizeApp().catch(() => {}); // like other messengers: go to the background, keep running
      }
    });
    return () => {
      handle.then((h) => h.remove()).catch(() => {});
    };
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
