// Push notifications, so calls ring and messages arrive while the app is closed.
//
//  - Web push (browsers and installed web apps): works out of the box, keys are generated on first run.
//  - Android app: Firebase Cloud Messaging (FCM) HTTP v1. Set FCM_SERVICE_ACCOUNT(_FILE).
//  - iPhone app: Apple Push Notification service (APNs). Set APNS_KEY(_FILE), APNS_KEY_ID, APNS_TEAM_ID.
//
// FCM and APNs are called directly over HTTPS / HTTP/2 with signed JWTs, so there is no SDK to install.

import crypto from 'node:crypto';
import fs from 'node:fs';
import http2 from 'node:http2';
import { generateVAPIDKeys, sendNotification } from 'web-push';

const CALL_TTL_S = 45; // a ring that arrives later than this is pointless
const MESSAGE_TTL_S = 24 * 60 * 60;

const b64url = (input) => Buffer.from(typeof input === 'string' ? input : JSON.stringify(input)).toString('base64url');

/** Compact JWS. RS256 for Google, ES256 for Apple. */
export function signJwt(header, payload, privateKey) {
  const data = `${b64url(header)}.${b64url(payload)}`;
  const key = crypto.createPrivateKey(privateKey);
  const signature =
    header.alg === 'ES256'
      ? crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' })
      : crypto.sign('sha256', Buffer.from(data), key);
  return `${data}.${signature.toString('base64url')}`;
}

function readSecret(env, name) {
  if (env[name]) return env[name];
  if (env[`${name}_FILE`]) return fs.readFileSync(env[`${name}_FILE`], 'utf8');
  return null;
}

/** What each platform shows for a push. */
function render(msg) {
  switch (msg.type) {
    case 'call':
      return {
        title: msg.from,
        body: msg.mode === 'watch' ? 'wants to watch something with you 🍿' : 'Incoming video call 📹',
        tag: `call-${msg.chatId}`,
        ring: true,
        ttl: CALL_TTL_S,
      };
    case 'missed':
      return { title: msg.from, body: 'Missed call 📹', tag: `call-${msg.chatId}`, ttl: MESSAGE_TTL_S };
    case 'message':
      return { title: msg.from, body: msg.text, tag: `msg-${msg.chatId}`, ttl: MESSAGE_TTL_S };
    default:
      return { title: msg.from || 'Movie Time', body: msg.text || '', tag: 'other', ttl: MESSAGE_TTL_S };
  }
}

// Real browsers' push services. Anything else could be used to make this server send requests
// to internal addresses (SSRF), so other hosts are refused unless listed in PUSH_EXTRA_HOSTS.
// (Chrome uses fcm.googleapis.com, Chromium builds e.g. jmt17.google.com; Firefox, Safari and Edge their own.)
const PUSH_SERVICES = /(^|\.)(googleapis\.com|google\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/i;

export function createPush({ db, save, env = process.env, log = console, webAgent }) {
  const extraHosts = new Set((env.PUSH_EXTRA_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
  const allowedEndpoint = (endpoint) => {
    try {
      const url = new URL(endpoint);
      return url.protocol === 'https:' && (PUSH_SERVICES.test(url.hostname) || extraHosts.has(url.host.toLowerCase()));
    } catch {
      return false;
    }
  };
  db.push ||= {}; // userId -> [{ id, kind: 'web'|'fcm'|'apns', token?, subscription?, sandbox?, createdAt }]

  // ---------------------------------------------------------------- web push (VAPID)
  if (!env.VAPID_PUBLIC_KEY && !db.vapid) {
    db.vapid = generateVAPIDKeys(); // keep them, or every existing subscription breaks
    save();
  }
  const vapid = {
    subject: env.VAPID_SUBJECT || 'mailto:push@example.com',
    publicKey: env.VAPID_PUBLIC_KEY || db.vapid.publicKey,
    privateKey: env.VAPID_PRIVATE_KEY || db.vapid.privateKey,
  };

  // ---------------------------------------------------------------- FCM (Android)
  let fcm = null;
  const fcmRaw = readSecret(env, 'FCM_SERVICE_ACCOUNT');
  if (fcmRaw) {
    try {
      const sa = JSON.parse(fcmRaw);
      fcm = { sa, endpoint: env.FCM_ENDPOINT || 'https://fcm.googleapis.com', token: null, exp: 0 };
    } catch {
      log.error('[push] FCM_SERVICE_ACCOUNT is not valid JSON; Android push is off');
    }
  }

  async function fcmAccessToken() {
    if (fcm.token && fcm.exp > Date.now() + 60_000) return fcm.token;
    const now = Math.floor(Date.now() / 1000);
    const assertion = signJwt(
      { alg: 'RS256', typ: 'JWT' },
      {
        iss: fcm.sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: fcm.sa.token_uri,
        iat: now,
        exp: now + 3600,
      },
      fcm.sa.private_key,
    );
    const res = await fetch(fcm.sa.token_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) throw new Error(`FCM auth failed (${res.status})`);
    fcm.token = body.access_token;
    fcm.exp = Date.now() + (body.expires_in || 3600) * 1000;
    return fcm.token;
  }

  async function sendFcm(target, msg, view) {
    const data = Object.fromEntries(
      Object.entries({ type: msg.type, chatId: msg.chatId, mode: msg.mode }).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]),
    );
    const message = {
      token: target.token,
      notification: { title: view.title, body: view.body },
      data,
      android: {
        priority: view.ring ? 'high' : 'normal',
        ttl: `${view.ttl}s`,
        notification: {
          channel_id: view.ring ? 'calls' : 'messages',
          tag: view.tag, // a "missed call" replaces the ringing notification
          ...(view.ring ? { sound: 'ringtone', notification_priority: 'PRIORITY_MAX', visibility: 'PUBLIC' } : {}),
        },
      },
    };
    const send = async () =>
      fetch(`${fcm.endpoint}/v1/projects/${fcm.sa.project_id}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${await fcmAccessToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      });
    let res = await send();
    if (res.status === 401) {
      fcm.token = null; // expired early: refresh once
      res = await send();
    }
    if (res.ok) return 'ok';
    const body = await res.json().catch(() => ({}));
    const codes = (body.error?.details || []).map((d) => d.errorCode);
    if (res.status === 404 || codes.includes('UNREGISTERED')) return 'gone';
    log.error(`[push] FCM ${res.status}`, body.error?.message || '');
    return 'error';
  }

  // ---------------------------------------------------------------- APNs (iPhone)
  let apns = null;
  const apnsKey = readSecret(env, 'APNS_KEY');
  if (apnsKey && env.APNS_KEY_ID && env.APNS_TEAM_ID) {
    apns = {
      key: apnsKey.replace(/\\n/g, '\n'),
      keyId: env.APNS_KEY_ID,
      teamId: env.APNS_TEAM_ID,
      topic: env.APNS_BUNDLE_ID || 'app.movietime.couple',
      hosts: {
        production: env.APNS_HOST || 'https://api.push.apple.com',
        sandbox: env.APNS_SANDBOX_HOST || env.APNS_HOST || 'https://api.sandbox.push.apple.com',
      },
      sessions: {},
      jwt: null,
      jwtAt: 0,
    };
  }

  function apnsJwt() {
    // Apple wants the token refreshed between 20 and 60 minutes.
    if (!apns.jwt || Date.now() - apns.jwtAt > 40 * 60_000) {
      apns.jwt = signJwt({ alg: 'ES256', kid: apns.keyId }, { iss: apns.teamId, iat: Math.floor(Date.now() / 1000) }, apns.key);
      apns.jwtAt = Date.now();
    }
    return apns.jwt;
  }

  function apnsSession(which) {
    const existing = apns.sessions[which];
    if (existing && !existing.closed && !existing.destroyed) return existing;
    const session = http2.connect(apns.hosts[which]);
    session.on('error', () => {});
    session.on('close', () => apns.sessions[which] === session && delete apns.sessions[which]);
    session.on('goaway', () => session.close());
    session.unref?.();
    apns.sessions[which] = session;
    return session;
  }

  function apnsRequest(which, token, payload, view) {
    return new Promise((resolve) => {
      let req;
      try {
        req = apnsSession(which).request({
          ':method': 'POST',
          ':path': `/3/device/${token}`,
          authorization: `bearer ${apnsJwt()}`,
          'apns-topic': apns.topic,
          'apns-push-type': 'alert',
          'apns-priority': view.ring ? '10' : '5',
          'apns-expiration': String(Math.floor(Date.now() / 1000) + view.ttl),
          'apns-collapse-id': view.tag,
        });
      } catch (err) {
        return resolve({ status: 0, reason: err.message });
      }
      let status = 0;
      let body = '';
      req.setEncoding('utf8');
      req.on('response', (headers) => (status = headers[':status']));
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        let reason = '';
        try {
          reason = JSON.parse(body).reason || '';
        } catch {
          /* empty body on success */
        }
        resolve({ status, reason });
      });
      req.on('error', (err) => resolve({ status: 0, reason: err.message }));
      req.setTimeout(10_000, () => req.close());
      req.end(JSON.stringify(payload));
    });
  }

  async function sendApns(target, msg, view) {
    const payload = {
      aps: {
        alert: { title: view.title, body: view.body },
        // 25-second ringtone the app installs into Library/Sounds; falls back to the default sound.
        sound: view.ring ? 'ringtone.caf' : 'default',
        'interruption-level': view.ring ? 'time-sensitive' : 'active',
        'thread-id': msg.chatId,
      },
      type: msg.type,
      chatId: msg.chatId,
    };
    // Development builds get sandbox tokens; remember which environment each token belongs to.
    const order = target.sandbox ? ['sandbox', 'production'] : ['production', 'sandbox'];
    for (const which of order) {
      const res = await apnsRequest(which, target.token, payload, view);
      if (res.status === 200) {
        const sandbox = which === 'sandbox';
        if (target.sandbox !== sandbox) {
          target.sandbox = sandbox;
          save();
        }
        return 'ok';
      }
      if (res.status === 403 && res.reason === 'ExpiredProviderToken') apns.jwt = null;
      if (res.status === 410 || res.reason === 'Unregistered') return 'gone';
      if (res.reason !== 'BadDeviceToken') {
        log.error(`[push] APNs ${res.status} ${res.reason}`);
        return 'error';
      }
    }
    return 'gone'; // BadDeviceToken in both environments
  }

  // ---------------------------------------------------------------- web push
  async function sendWeb(target, msg, view) {
    try {
      await sendNotification(target.subscription, JSON.stringify({ ...msg, title: view.title, body: view.body, tag: view.tag }), {
        TTL: view.ttl,
        urgency: view.ring ? 'high' : 'normal',
        topic: view.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32), // a missed call replaces an undelivered ring
        vapidDetails: vapid,
        timeout: 10_000,
        ...(webAgent ? { agent: webAgent } : {}),
        // Servers whose outbound traffic must go through a proxy.
        ...(env.PUSH_HTTPS_PROXY ? { proxy: env.PUSH_HTTPS_PROXY } : {}),
      });
      return 'ok';
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) return 'gone';
      log.error(`[push] web push ${err.statusCode || ''} ${err.message}`);
      return 'error';
    }
  }

  // ---------------------------------------------------------------- public API
  const targetsOf = (userId) => db.push[userId] || [];

  function register(userId, { kind, token, subscription }) {
    if (kind === 'web') {
      if (!subscription?.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
        throw new Error('Invalid web push subscription.');
      }
      if (!allowedEndpoint(subscription.endpoint)) throw new Error('Unsupported push service.');
    } else if (kind === 'fcm' || kind === 'apns') {
      if (typeof token !== 'string' || !/^[\w:.-]{20,4096}$/.test(token)) throw new Error('Invalid device token.');
    } else {
      throw new Error('Unknown push type.');
    }
    const same = (t) => (kind === 'web' ? t.subscription?.endpoint === subscription.endpoint : t.kind === kind && t.token === token);
    // A device belongs to one account: drop it from anyone else (e.g. after signing in as someone new).
    let existing = null;
    for (const [uid, list] of Object.entries(db.push)) {
      const keep = list.filter((t) => {
        if (!same(t)) return true;
        if (uid === userId) existing = t;
        return uid === userId;
      });
      db.push[uid] = keep;
    }
    const clean = kind === 'web' ? { endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } } : null;
    if (existing) {
      if (clean) existing.subscription = clean;
    } else {
      existing = { id: `p_${crypto.randomBytes(9).toString('base64url')}`, kind, createdAt: Date.now() };
      if (clean) existing.subscription = clean;
      else existing.token = token;
      (db.push[userId] ||= []).push(existing);
      // Keep the list tidy: at most 10 devices per person.
      db.push[userId] = db.push[userId].slice(-10);
    }
    save();
    return existing;
  }

  function unregister(userId, id) {
    db.push[userId] = targetsOf(userId).filter((t) => t.id !== id);
    save();
  }

  /**
   * Send to every device of `userId` except those in `skip` (devices that are connected right now
   * and already showing it in the app). Resolves with a count per outcome.
   */
  async function send(userId, msg, { skip = new Set() } = {}) {
    const view = render(msg);
    const targets = targetsOf(userId).filter((t) => !skip.has(t.id));
    const outcomes = await Promise.all(
      targets.map(async (t) => {
        try {
          if (t.kind === 'web') return [t, await sendWeb(t, msg, view)];
          if (t.kind === 'fcm' && fcm) return [t, await sendFcm(t, msg, view)];
          if (t.kind === 'apns' && apns) return [t, await sendApns(t, msg, view)];
          return [t, 'unconfigured'];
        } catch (err) {
          log.error('[push]', err.message);
          return [t, 'error'];
        }
      }),
    );
    const gone = new Set(outcomes.filter(([, r]) => r === 'gone').map(([t]) => t.id));
    if (gone.size) {
      db.push[userId] = targetsOf(userId).filter((t) => !gone.has(t.id));
      save();
    }
    return outcomes.reduce((acc, [, r]) => ({ ...acc, [r]: (acc[r] || 0) + 1 }), {});
  }

  return {
    config: () => ({ webPushKey: vapid.publicKey, fcm: !!fcm, apns: !!apns }),
    owns: (userId, id) => targetsOf(userId).some((t) => t.id === id),
    register,
    unregister,
    send,
    close() {
      for (const s of Object.values(apns?.sessions || {})) s.close();
    },
  };
}
