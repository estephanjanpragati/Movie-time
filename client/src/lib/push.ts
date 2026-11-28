// Push notifications so calls ring (and messages arrive) while the app is closed.
// Browsers / installed web app: Web Push via the service worker.
// Android / iPhone app: Capacitor's PushNotifications plugin (Firebase / Apple push).

import { answerWhenRinging } from '../call/callManager';
import { api, setPushId } from './api';
import { nativePlatform, nativePlugin } from './native';
import { getSocket } from './socket';
import { set } from './store';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Listener = { remove(): Promise<void> };
type PushPlugin = {
  checkPermissions(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  createChannel(channel: Record<string, unknown>): Promise<void>;
  addListener(event: string, cb: (e: any) => void): Promise<Listener>;
};
type FilesystemPlugin = {
  stat(o: { path: string; directory: string }): Promise<unknown>;
  writeFile(o: { path: string; directory: string; data: string; recursive?: boolean }): Promise<unknown>;
};

function registered(id: string) {
  setPushId(id);
  getSocket()?.emit('push:bind', { id }); // this device is open right now: no pushes to it
}

/** Open the chat a notification was about (and answer, if that's what was tapped). */
export function openFromNotification(chatId: string, answer = false) {
  if (!chatId) return;
  set({ activeChatId: chatId });
  if (answer) answerWhenRinging(chatId);
}

/**
 * Turn push on for this device. `interactive` = the user just tapped something, so we may ask for
 * permission; otherwise we only refresh an existing registration. Resolves true when push is on.
 */
export async function setupPush(interactive: boolean): Promise<boolean> {
  try {
    return nativePlatform() === 'web' ? await setupWeb(interactive) : await setupNative(interactive);
  } catch (err) {
    console.warn('[push]', err);
    return false;
  }
}

// ---------------------------------------------------------------- web

function keyBytes(base64url: string) {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64url.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) =>
  !!a && a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === b[i]);

async function setupWeb(interactive: boolean) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') return false;
  if (Notification.permission === 'default') {
    if (!interactive || (await Notification.requestPermission()) !== 'granted') return false;
  }
  if (Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return false;
  await navigator.serviceWorker.ready;

  const key = keyBytes((await api.pushConfig()).webPushKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe(); // the server's keys changed
    sub = null;
  }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  registered((await api.pushRegister({ kind: 'web', subscription: sub.toJSON() })).id);
  return true;
}

// ---------------------------------------------------------------- Android / iPhone app

let nativeReady = false;

async function setupNative(interactive: boolean) {
  const push = nativePlugin<PushPlugin>('PushNotifications');
  if (!push) return false;
  const platform = nativePlatform();

  if (platform === 'android') {
    // Without google-services.json in the build Firebase isn't set up, and register() would crash the app.
    const flags = await fetch('./native.json')
      .then((r) => r.json())
      .catch(() => ({}));
    if (!flags.fcm) return false;
    // Calls get their own channel: full-screen-priority, with the 25-second ringtone.
    await push.createChannel({
      id: 'calls',
      name: 'Calls',
      description: 'Incoming calls',
      importance: 5,
      visibility: 1,
      sound: 'ringtone.ogg',
      vibration: true,
      lights: true,
      lightColor: '#FF3D6E',
    });
    await push.createChannel({
      id: 'messages',
      name: 'Messages',
      description: 'New messages and missed calls',
      importance: 4,
      visibility: 0,
      vibration: true,
    });
  }
  if (platform === 'ios') await installIosRingtone();

  let perm = await push.checkPermissions();
  if (perm.receive.startsWith('prompt')) {
    if (!interactive) return false;
    perm = await push.requestPermissions();
  }
  if (perm.receive !== 'granted') return false;

  if (!nativeReady) {
    nativeReady = true;
    await push.addListener('registration', async ({ value }: { value: string }) => {
      try {
        registered((await api.pushRegister({ kind: platform === 'ios' ? 'apns' : 'fcm', token: value })).id);
      } catch (err) {
        console.warn('[push] could not save device token', err);
      }
    });
    await push.addListener('registrationError', (err) => console.warn('[push] registration failed', err));
    // Tapped a notification: open that chat. A call still ringing is re-sent by the server on connect.
    await push.addListener('pushNotificationActionPerformed', ({ notification }) =>
      openFromNotification(notification?.data?.chatId),
    );
  }
  await push.register();
  return true;
}

/** iOS plays custom notification sounds from Library/Sounds; copy ours there once. */
async function installIosRingtone() {
  const fs = nativePlugin<FilesystemPlugin>('Filesystem');
  if (!fs) return;
  const where = { path: 'Sounds/ringtone.caf', directory: 'LIBRARY' };
  try {
    await fs.stat(where);
    return; // already there
  } catch {
    /* not yet */
  }
  try {
    const bytes = new Uint8Array(await (await fetch('./ringtone.caf')).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    await fs.writeFile({ ...where, data: btoa(binary), recursive: true });
  } catch (err) {
    console.warn('[push] could not install ringtone; calls will use the default sound', err);
  }
}
