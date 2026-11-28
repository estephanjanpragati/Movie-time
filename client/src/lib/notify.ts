import { nativePlugin } from './native';

/* eslint-disable @typescript-eslint/no-explicit-any */
type LocalNotifications = {
  schedule(opts: { notifications: { id: number; title: string; body: string; extra?: unknown }[] }): Promise<unknown>;
  checkPermissions(): Promise<{ display: string }>;
  requestPermissions(): Promise<{ display: string }>;
  addListener(event: string, cb: (e: any) => void): Promise<unknown>;
};

const clickHandlers = new Map<number, () => void>();
let nativeListening = false;

/** In the phone app the browser Notification API doesn't exist: use the LocalNotifications plugin. */
function native() {
  const ln = nativePlugin<LocalNotifications>('LocalNotifications');
  if (ln && !nativeListening) {
    nativeListening = true;
    ln.addListener('localNotificationActionPerformed', (e) => {
      const id = e?.notification?.id;
      clickHandlers.get(id)?.();
      clickHandlers.delete(id);
    }).catch(() => {});
  }
  return ln;
}

/** Notify about a message or call while the app is in the background. */
export function notify(title: string, body: string, onClick?: () => void) {
  if (document.visibilityState === 'visible') return;

  const ln = native();
  if (ln) {
    const id = Math.floor(Math.random() * 2_000_000_000);
    if (onClick) clickHandlers.set(id, onClick);
    ln.schedule({ notifications: [{ id, title, body }] }).catch(() => {});
    return;
  }

  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, icon: './icon-192.png', tag: title });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
  } catch {
    /* Some mobile browsers only allow notifications from a service worker. */
  }
}

/** Should we show the "turn on notifications" prompt? */
export async function canAskNotifications(): Promise<boolean> {
  const ln = native();
  if (ln) {
    try {
      const { display } = await ln.checkPermissions();
      return display === 'prompt' || display === 'prompt-with-rationale';
    } catch {
      return false;
    }
  }
  return typeof Notification !== 'undefined' && Notification.permission === 'default';
}

export async function askNotifications() {
  const ln = native();
  if (ln) {
    try {
      return (await ln.requestPermissions()).display === 'granted';
    } catch {
      return false;
    }
  }
  if (typeof Notification === 'undefined') return false;
  return (await Notification.requestPermission()) === 'granted';
}
