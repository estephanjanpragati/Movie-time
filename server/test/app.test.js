import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { createApp, networkKey, trustProxySetting } from '../src/app.js';

let server;
let base;
const sockets = [];

before(async () => {
  ({ server } = createApp({}));
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});

after(() => {
  sockets.forEach((s) => s.disconnect());
  server.close();
});

async function api(path, { token, body, method } = {}) {
  const res = await fetch(base + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

function socketFor(token) {
  const s = connect(base, { auth: { token }, transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return new Promise((resolve, reject) => {
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

const next = (s, event) => new Promise((r) => s.once(event, r));
const ack = (s, event, payload) => new Promise((r) => s.emit(event, payload, r));

test('two people pair, chat, call and watch in sync', async () => {
  const a = (await api('/api/register', { body: { name: '  Ana  ' } })).body;
  const b = (await api('/api/register', { body: { name: 'Ben' } })).body;
  assert.equal(a.user.name, 'Ana');

  assert.equal((await api('/api/register', { body: { name: '   ' } })).status, 400);
  assert.equal((await api('/api/me', { token: 'nope-not-a-real-token-at-all' })).status, 401);

  const { code } = (await api('/api/invite', { token: a.token, body: {} })).body;
  assert.match(code, /^[A-Z0-9]{6}$/);
  assert.equal((await api('/api/join', { token: a.token, body: { code } })).status, 400, 'cannot use own code');

  const sa = await socketFor(a.token);
  const chatNew = next(sa, 'chat:new');
  const joined = await api('/api/join', { token: b.token, body: { code: code.toLowerCase() } });
  assert.equal(joined.status, 200);
  const chatId = joined.body.chat.id;
  assert.equal(joined.body.chat.partner.name, 'Ana');
  assert.equal((await chatNew).partner.name, 'Ben');
  assert.equal((await api('/api/join', { token: b.token, body: { code } })).status, 404, 'codes work once');

  const sb = await socketFor(b.token);

  // chat
  const incomingMsg = next(sa, 'message:new');
  const sent = await ack(sb, 'message:send', { chatId, text: '  hi 👋  ' });
  assert.equal(sent.message.text, 'hi 👋');
  assert.equal((await incomingMsg).text, 'hi 👋');
  const history = await api(`/api/chats/${chatId}/messages`, { token: a.token });
  assert.equal(history.body.messages.length, 1);

  const chats = (await api('/api/chats', { token: a.token })).body.chats;
  assert.equal(chats[0].unread, 1);
  const read = next(sb, 'chat:read');
  sa.emit('chat:read', { chatId });
  await read;
  assert.equal((await api('/api/chats', { token: a.token })).body.chats[0].unread, 0);

  // a stranger can't read or post
  const c = (await api('/api/register', { body: { name: 'Eve' } })).body;
  assert.equal((await api(`/api/chats/${chatId}/messages`, { token: c.token })).status, 404);
  const sc = await socketFor(c.token);
  assert.ok((await ack(sc, 'message:send', { chatId, text: 'hey' })).error);

  // call: Ana calls Ben
  const ringing = next(sb, 'call:incoming');
  assert.deepEqual(await ack(sa, 'call:invite', { chatId, mode: 'watch' }), { ok: true });
  assert.equal((await ringing).from.name, 'Ana');
  const accepted = next(sa, 'call:accepted');
  assert.equal((await ack(sb, 'call:accept', { chatId })).ok, true);
  await accepted;

  // signalling is relayed only between the two call sockets
  const sig = next(sb, 'rtc:signal');
  sa.emit('rtc:signal', { chatId, data: { description: { type: 'offer', sdp: 'x' } } });
  assert.equal((await sig).data.description.type, 'offer');

  // watch together
  const loaded = next(sb, 'watch:state');
  sa.emit('watch:load', { chatId, source: { kind: 'youtube', videoId: 'abc123def45', title: 'Our song' } });
  const w1 = await loaded;
  assert.equal(w1.source.videoId, 'abc123def45');
  assert.equal(w1.playing, false);

  const played = next(sa, 'watch:state');
  sb.emit('watch:state', { chatId, playing: true, position: 42.5 });
  const w2 = await played;
  assert.equal(w2.playing, true);
  assert.equal(w2.position, 42.5);
  assert.ok(Math.abs(w2.updatedAt - Date.now()) < 1000);

  const reaction = next(sb, 'watch:reaction');
  sa.emit('watch:reaction', { chatId, emoji: '❤️' });
  assert.equal((await reaction).emoji, '❤️');

  // hang up: both told, history records the call
  const endedA = next(sa, 'call:ended');
  const logged = new Promise((r) => sa.on('message:new', (m) => m.type === 'call' && r(m)));
  sb.emit('call:end', { chatId });
  assert.equal((await endedA).reason, 'ended');
  const callMsg = await logged;
  assert.equal(callMsg.meta.mode, 'watch');
  assert.equal(callMsg.meta.missed, false);

  const types = (await api(`/api/chats/${chatId}/messages`, { token: b.token })).body.messages.map((m) => m.type);
  assert.deepEqual(types, ['text', 'watch', 'call']);
});

test('guessing invite codes is rate limited', async () => {
  const limited = createApp({ limits: { join: { limit: 3 } } });
  await new Promise((r) => limited.server.listen(0, r));
  const url = `http://localhost:${limited.server.address().port}`;
  const call = (path, body, token) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
  try {
    const guesser = (await call('/api/register', { name: 'Guesser' })).body;
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await call('/api/join', { code: `ZZZZZ${i}` }, guesser.token)).status);
    assert.deepEqual(statuses, [404, 404, 404, 429, 429]);
  } finally {
    limited.io.close();
    limited.server.close();
  }
});

test('catching up after a reconnect returns only newer messages, oldest first', async () => {
  const a = (await api('/api/register', { body: { name: 'Kai' } })).body;
  const b = (await api('/api/register', { body: { name: 'Noor' } })).body;
  const { code } = (await api('/api/invite', { token: a.token, body: {} })).body;
  const chatId = (await api('/api/join', { token: b.token, body: { code } })).body.chat.id;
  const sa = await socketFor(a.token);
  const sent = [];
  for (const text of ['one', 'two', 'three']) {
    sent.push((await ack(sa, 'message:send', { chatId, text })).message);
    await new Promise((r) => setTimeout(r, 5));
  }
  const res = await api(`/api/chats/${chatId}/messages?afterId=${sent[0].id}`, { token: b.token });
  assert.deepEqual(res.body.messages.map((m) => m.text), ['two', 'three']);
  assert.equal(res.body.hasMore, false);

  const paged = await api(`/api/chats/${chatId}/messages?afterId=${sent[0].id}&limit=1`, { token: b.token });
  assert.deepEqual(paged.body.messages.map((m) => m.text), ['two']);
  assert.equal(paged.body.hasMore, true);

  const unknown = await api(`/api/chats/${chatId}/messages?afterId=m_gone`, { token: b.token });
  assert.equal(unknown.body.reset, true);
});

test('rate limits group IPv6 clients by /64 and read proxy settings safely', () => {
  assert.equal(networkKey('203.0.113.9'), '203.0.113.9');
  assert.equal(networkKey('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(networkKey('2001:db8:aa:bb:1::1'), networkKey('2001:db8:aa:bb:ffff:2:3:4'));
  assert.notEqual(networkKey('2001:db8:aa:bb::1'), networkKey('2001:db8:aa:bc::1'));

  assert.equal(trustProxySetting(undefined), 'loopback, linklocal, uniquelocal');
  assert.equal(trustProxySetting('true'), true);
  assert.equal(trustProxySetting('FALSE'), false);
  assert.equal(trustProxySetting('2'), 2);
  assert.equal(trustProxySetting('10.0.0.0/8'), '10.0.0.0/8');
});
