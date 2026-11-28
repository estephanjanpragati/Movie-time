/** Desktop / Android notifications while the app is in the background. */
export function notify(title: string, body: string, onClick?: () => void) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible') return;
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

export function canAskNotifications() {
  return typeof Notification !== 'undefined' && Notification.permission === 'default';
}

export async function askNotifications() {
  if (typeof Notification === 'undefined') return false;
  return (await Notification.requestPermission()) === 'granted';
}
