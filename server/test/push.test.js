// Push notifications against local fakes of the three push services:
// a web push endpoint (we decrypt the payload ourselves), Firebase (OAuth + send) and Apple (HTTP/2).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(20);
  }
  throw new Error('timed out waiting');
}
function verifyJwt(jwt, publicKey, alg) {
  const [h, p, sig] = jwt.split('.');
  const data = Buffer.from(`${h}.${p}`);
  const signature = Buffer.from(sig, 'base64url');
  const ok =
    alg === 'ES256'
      ? crypto.verify('sha256', data, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)
      : crypto.verify('sha256', data, publicKey, signature);
  return ok ? JSON.parse(Buffer.from(p, 'base64url')) : null;
}

/** RFC 8291 (aes128gcm) decryption, as a browser would do it. */
function decryptWebPush(body, ecdh, authSecret) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const senderPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const shared = ecdh.computeSecret(senderPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), senderPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, info, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end--; // strip padding, then the 0x02 delimiter
  return JSON.parse(plain.subarray(0, end).toString());
}

// ---------------------------------------------------------------- fakes
const web = { requests: [] };
const fcm = { tokenRequests: [], messages: [] };
const apns = { requests: [] };
let app, appIo, appPush, agent, base, servers, keys;
const h2Sessions = new Set();
const sockets = [];

before(async () => {
  // Web push service (HTTPS with a throwaway certificate).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-test-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  const webSrv = https.createServer({ key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) }, (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      web.requests.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(req.url.includes('gone') ? 410 : 201).end();
    });
  });

  // Firebase: OAuth token endpoint + FCM v1 send.
  const fcmSrv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.url === '/token') {
        fcm.tokenRequests.push(Object.fromEntries(new URLSearchParams(raw)));
        return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access_token: 'at-1', expires_in: 3600 }));
      }
      const body = JSON.parse(raw);
      fcm.messages.push({ url: req.url, auth: req.headers.authorization, message: body.message });
      if (body.message.token.startsWith('dead')) {
        return res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({
          error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] },
        }));
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"name":"projects/p/messages/1"}');
    });
  });

  // Apple (HTTP/2, cleartext for the test).
  const apnsSrv = http2.createServer();
  apnsSrv.on('session', (s) => h2Sessions.add(s));
  apnsSrv.on('stream', (stream, headers) => {
    let raw = '';
    stream.on('data', (c) => (raw += c));
    stream.on('end', () => {
      apns.requests.push({ headers, payload: JSON.parse(raw) });
      if (headers[':path'].includes('/dead')) {
        stream.respond({ ':status': 410 });
        return stream.end(JSON.stringify({ reason: 'Unregistered' }));
      }
      stream.respond({ ':status': 200 });
      stream.end();
    });
  });

  const [webPort, fcmPort, apnsPort] = await Promise.all([listen(webSrv), listen(fcmSrv), listen(apnsSrv)]);
  servers = [webSrv, fcmSrv, apnsSrv];

  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  keys = { rsaPublic: rsa.publicKey, ecPublic: ec.publicKey, webPort };

  agent = new https.Agent({ rejectUnauthorized: false });
  ({ server: app, io: appIo, push: appPush } = createApp({
    log: { error() {} },
    env: {
      PUSH_EXTRA_HOSTS: `localhost:${webPort}`,
      VAPID_SUBJECT: 'mailto:test@example.com',
      FCM_SERVICE_ACCOUNT: JSON.stringify({
        project_id: 'movie-time-test',
        client_email: 'push@movie-time-test.iam.gserviceaccount.com',
        private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }),
        token_uri: `http://127.0.0.1:${fcmPort}/token`,
      }),
      FCM_ENDPOINT: `http://127.0.0.1:${fcmPort}`,
      APNS_KEY: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }),
      APNS_KEY_ID: 'KEY1234567',
      APNS_TEAM_ID: 'TEAM123456',
      APNS_BUNDLE_ID: 'app.movietime.couple',
      APNS_HOST: `http://127.0.0.1:${apnsPort}`,
    },
    pushOptions: { webAgent: agent },
  }));
  base = `http://localhost:${await listen(app)}`;
});

after(() => {
  sockets.forEach((s) => s.disconnect());
  appIo.close();
  appPush.close();
  agent.destroy();
  h2Sessions.forEach((s) => s.destroy());
  for (const srv of [app, ...servers]) {
    srv.closeAllConnections?.();
    srv.close();
  }
});

async function api(p, { token, body } = {}) {
  const res = await fetch(base + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}
function socketFor(token, auth = {}) {
  const s = connect(base, { auth: { token, ...auth }, transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return new Promise((resolve, reject) => {
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
const ack = (s, event, payload) => new Promise((r) => s.emit(event, payload, r));

test('calls ring, missed calls replace the ring, messages notify, and dead devices are dropped', async () => {
  const ana = (await api('/api/register', { body: { name: 'Ana' } })).body;
  const ben = (await api('/api/register', { body: { name: 'Ben' } })).body;
  const { code } = (await api('/api/invite', { token: ana.token, body: {} })).body;
  const chatId = (await api('/api/join', { token: ben.token, body: { code } })).body.chat.id;

  const cfg = (await api('/api/push/config')).body;
  assert.equal(cfg.fcm, true);
  assert.equal(cfg.apns, true);
  assert.match(cfg.webPushKey, /^[\w-]{80,}$/);

  // Ben's three devices: a browser, an Android phone, an iPhone.
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const subscription = {
    endpoint: `https://localhost:${keys.webPort}/push/ben-browser`,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') },
  };
  const webId = (await api('/api/push/register', { token: ben.token, body: { kind: 'web', subscription } })).body.id;
  await api('/api/push/register', { token: ben.token, body: { kind: 'fcm', token: 'fcm-ben-android-0123456789' } });
  await api('/api/push/register', { token: ben.token, body: { kind: 'apns', token: 'a'.repeat(64) } });

  // Arbitrary hosts are refused (no making the server call internal addresses).
  const bad = await api('/api/push/register', {
    token: ben.token,
    body: { kind: 'web', subscription: { ...subscription, endpoint: 'https://169.254.169.254/latest' } },
  });
  assert.equal(bad.status, 400);

  // ---- Ana calls; Ben has the app closed everywhere.
  const sa = await socketFor(ana.token);
  assert.deepEqual(await ack(sa, 'call:invite', { chatId, mode: 'watch' }), { ok: true });
  await waitFor(() => web.requests.length && fcm.messages.length && apns.requests.length);

  const w = web.requests[0];
  assert.equal(w.headers.ttl, '45');
  assert.equal(w.headers.urgency, 'high');
  assert.match(w.headers.authorization, /^vapid t=/);
  const ring = decryptWebPush(w.body, ecdh, authSecret);
  assert.equal(ring.type, 'call');
  assert.equal(ring.chatId, chatId);
  assert.equal(ring.title, 'Ana');
  assert.match(ring.body, /watch/);
  assert.ok(ring.declineToken);

  const claims = verifyJwt(fcm.tokenRequests[0].assertion, keys.rsaPublic, 'RS256');
  assert.ok(claims, 'Firebase OAuth assertion is signed with the service account key');
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
  const f = fcm.messages[0];
  assert.equal(f.url, '/v1/projects/movie-time-test/messages:send');
  assert.equal(f.auth, 'Bearer at-1');
  assert.equal(f.message.token, 'fcm-ben-android-0123456789');
  assert.equal(f.message.android.priority, 'high');
  assert.equal(f.message.android.ttl, '45s');
  assert.equal(f.message.android.notification.channel_id, 'calls');
  assert.equal(f.message.android.notification.tag, `call-${chatId}`);
  assert.equal(f.message.data.type, 'call');

  const a = apns.requests[0];
  assert.equal(a.headers[':path'], `/3/device/${'a'.repeat(64)}`);
  assert.equal(a.headers['apns-topic'], 'app.movietime.couple');
  assert.equal(a.headers['apns-push-type'], 'alert');
  assert.equal(a.headers['apns-priority'], '10');
  assert.equal(a.headers['apns-collapse-id'], `call-${chatId}`);
  assert.ok(verifyJwt(a.headers.authorization.replace('bearer ', ''), keys.ecPublic, 'ES256'), 'APNs token is signed with the .p8 key');
  assert.equal(a.payload.aps.sound, 'ringtone.caf');
  assert.equal(a.payload.aps['interruption-level'], 'time-sensitive');

  // ---- Ben opens the app from the notification: the ringing call shows up straight away.
  const sbOpen = connect(base, { auth: { token: ben.token }, transports: ['websocket'], forceNew: true });
  sockets.push(sbOpen);
  const pending = await new Promise((r) => sbOpen.once('call:incoming', r));
  assert.equal(pending.chatId, chatId);
  assert.equal(pending.from.name, 'Ana');
  sbOpen.disconnect();
  await sleep(50);

  // ---- Ana gives up before Ben answers: "missed call" replaces the ring on every device.
  const before = { web: web.requests.length, fcm: fcm.messages.length, apns: apns.requests.length };
  sa.emit('call:end', { chatId });
  await waitFor(() => web.requests.length > before.web && fcm.messages.length > before.fcm && apns.requests.length > before.apns);
  assert.equal(decryptWebPush(web.requests.at(-1).body, ecdh, authSecret).type, 'missed');
  assert.equal(fcm.messages.at(-1).message.android.notification.channel_id, 'messages');
  assert.equal(fcm.messages.at(-1).message.android.notification.tag, `call-${chatId}`, 'same tag, so it replaces the ring');
  assert.equal(apns.requests.at(-1).headers['apns-collapse-id'], `call-${chatId}`);
  assert.equal(apns.requests.at(-1).payload.aps.sound, 'default');

  // ---- Decline straight from the notification (no login, one-off token from the ring push).
  const ringCount = web.requests.length;
  await ack(sa, 'call:invite', { chatId, mode: 'video' });
  await waitFor(() => web.requests.length > ringCount);
  const token = decryptWebPush(web.requests.at(-1).body, ecdh, authSecret).declineToken;
  assert.equal((await api(`/api/calls/${chatId}/decline`, { body: { token: 'nope' } })).body.ok, false);
  const ended = new Promise((r) => sa.once('call:ended', r));
  assert.equal((await api(`/api/calls/${chatId}/decline`, { body: { token } })).body.ok, true);
  assert.equal((await ended).reason, 'declined');

  // ---- A device that's open right now gets the call in the app, not as a push.
  const sbBrowser = await socketFor(ben.token, { pushId: webId });
  await sleep(50);
  const counts = { web: web.requests.length, fcm: fcm.messages.length };
  await ack(sa, 'call:invite', { chatId, mode: 'video' });
  await waitFor(() => fcm.messages.length > counts.fcm);
  await sleep(200);
  assert.equal(web.requests.length, counts.web, 'no push to the browser that is already open');
  sa.emit('call:end', { chatId });
  sbBrowser.disconnect();
  await sleep(100);

  // ---- A message while Ben is offline.
  const m = fcm.messages.length;
  await ack(sa, 'message:send', { chatId, text: 'call me when you wake up ❤️' });
  await waitFor(() => fcm.messages.length > m);
  const msgPush = fcm.messages.at(-1).message;
  assert.equal(msgPush.notification.title, 'Ana');
  assert.equal(msgPush.notification.body, 'call me when you wake up ❤️');
  assert.equal(msgPush.android.notification.channel_id, 'messages');

  // ---- Uninstalled apps: Firebase/Apple say the token is gone, so it's dropped.
  await api('/api/push/register', { token: ben.token, body: { kind: 'fcm', token: 'dead-android-token-0123456789' } });
  await api('/api/push/register', { token: ben.token, body: { kind: 'apns', token: `dead${'b'.repeat(60)}` } });
  const m2 = fcm.messages.length;
  await ack(sa, 'message:send', { chatId, text: 'hello?' });
  await waitFor(() => fcm.messages.filter((x) => x.message.token.startsWith('dead')).length > 0 && fcm.messages.length > m2);
  await sleep(200);
  const m3 = { fcm: fcm.messages.length, apns: apns.requests.length };
  await ack(sa, 'message:send', { chatId, text: 'still there?' });
  await waitFor(() => fcm.messages.length > m3.fcm);
  await sleep(200);
  const tokensNow = fcm.messages.slice(m3.fcm).map((x) => x.message.token);
  assert.ok(!tokensNow.some((t) => t.startsWith('dead')), 'dead Android token no longer used');
  const apnsNow = apns.requests.slice(m3.apns).map((r) => r.headers[':path']);
  assert.ok(!apnsNow.some((p) => p.includes('/dead')), 'dead iPhone token no longer used');
});
