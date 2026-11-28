import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import { createPush } from './push.js';
import { createStore } from './store.js';

const COLORS = ['#ff5a7a', '#ff8a3d', '#f5b700', '#2bb673', '#1fb5c9', '#4f7cff', '#8a5cff', '#e255c9'];
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const CALL_GRACE_MS = 20_000;
const MAX_TEXT = 4000;

/**
 * Tiny fixed-window rate limiter (in memory, per key). Keeps invite codes from being
 * guessed and stops sign-up spam without another dependency.
 */
export function rateLimiter({ limit, windowMs }) {
  const hits = new Map();
  // Drop expired windows once per window, off the request path.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, windowMs);
  sweep.unref?.();
  return function allow(key) {
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    return entry.count <= limit;
  };
}

/**
 * The "network" a request comes from, for rate limiting: the IPv4 address, or the /64
 * prefix for IPv6 (one machine can easily use every address in its /64).
 */
export function networkKey(ip = '') {
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4) return v4[1];
  if (!ip.includes(':')) return ip;
  const addr = ip.split('%')[0].toLowerCase();
  const [head, tail] = addr.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = addr.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return `${groups
    .slice(0, 4)
    .map((g) => (parseInt(g || '0', 16) || 0).toString(16))
    .join(':')}::/64`;
}

/** TRUST_PROXY: "true"/"false", a hop count ("1"), or a list of addresses/subnets. */
export function trustProxySetting(value) {
  // Default: trust proxies on loopback / private networks, which is how Render, Fly.io,
  // Railway and a local nginx reach the app. Public clients can't spoof their address.
  if (value === undefined || value === '') return 'loopback, linklocal, uniquelocal';
  const v = String(value).trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  return String(value);
}

const id = (prefix) => `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;
const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

function inviteCode() {
  const bytes = crypto.randomBytes(6);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** ICE servers: STUN by default, TURN when configured (needed on strict NATs / mobile data). */
function iceServers() {
  if (process.env.ICE_SERVERS) {
    try {
      return JSON.parse(process.env.ICE_SERVERS);
    } catch {
      console.error('[config] ICE_SERVERS is not valid JSON, ignoring');
    }
  }
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) {
    servers.push({
      urls: process.env.TURN_URL.split(',').map((s) => s.trim()),
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL,
    });
  }
  return servers;
}

export function createApp({ dataFile, clientDir, limits = {}, env = process.env, log = console, pushOptions = {} } = {}) {
  const store = createStore(dataFile);
  const db = store.data;

  const registerLimit = rateLimiter({ limit: 20, windowMs: 60 * 60 * 1000, ...limits.register });
  const joinLimit = rateLimiter({ limit: 10, windowMs: 15 * 60 * 1000, ...limits.join });

  /** userId -> number of connected sockets */
  const online = new Map();
  /** chatId -> live call */
  const calls = new Map();
  /** push target id -> number of connected sockets on that device */
  const liveDevices = new Map();
  const push = createPush({ db, save: store.save, env, log, ...pushOptions });
  const connectedDevices = () => new Set([...liveDevices].filter(([, n]) => n > 0).map(([id]) => id));
  const sendPush = (userId, msg) =>
    push.send(userId, msg, { skip: connectedDevices() }).catch((err) => log.error('[push]', err.message));

  const app = express();
  // So rate limits see each visitor's real address when the app runs behind a proxy.
  app.set('trust proxy', trustProxySetting(process.env.TRUST_PROXY));
  app.use(cors());
  app.use(express.json({ limit: '32kb' }));

  // ---------- helpers ----------
  const publicUser = (u) => ({
    id: u.id,
    name: u.name,
    color: u.color,
    online: (online.get(u.id) || 0) > 0,
    lastSeen: u.lastSeen || null,
  });

  const userByToken = (token) => {
    if (typeof token !== 'string' || token.length < 20) return null;
    const uid = db.tokens[hash(token)];
    return uid ? db.users[uid] : null;
  };

  const chatsOf = (uid) => Object.values(db.chats).filter((c) => c.members.includes(uid));
  const partnerOf = (chat, uid) => chat.members.find((m) => m !== uid);
  const memberChat = (chatId, uid) => {
    const chat = db.chats[chatId];
    return chat && chat.members.includes(uid) ? chat : null;
  };

  function chatView(chat, uid) {
    const msgs = db.messages[chat.id] || [];
    const lastRead = chat.lastRead?.[uid] || 0;
    const partnerId = partnerOf(chat, uid);
    return {
      id: chat.id,
      createdAt: chat.createdAt,
      partner: publicUser(db.users[partnerId]),
      lastMessage: msgs[msgs.length - 1] || null,
      unread: msgs.filter((m) => m.from !== uid && m.createdAt > lastRead).length,
      partnerLastRead: chat.lastRead?.[partnerId] || 0,
    };
  }

  function addMessage(chatId, from, type, text, meta) {
    const msg = { id: id('m'), chatId, from, type, text, meta: meta || null, createdAt: Date.now() };
    (db.messages[chatId] ||= []).push(msg);
    store.save();
    io.to(`chat:${chatId}`).emit('message:new', msg);
    return msg;
  }

  function auth(req, res, next) {
    const header = req.get('authorization') || '';
    const user = userByToken(header.replace(/^Bearer\s+/i, ''));
    if (!user) return res.status(401).json({ error: 'Please sign in again.' });
    req.user = user;
    next();
  }

  const tooMany = (res) => res.status(429).json({ error: 'Too many tries. Wait a few minutes and try again.' });

  const cleanName = (name) => (typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 40) : '');

  // ---------- REST ----------
  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.get('/api/config', (_req, res) => res.json({ iceServers: iceServers() }));

  // ---------- push notifications ----------
  app.get('/api/push/config', (_req, res) => res.json(push.config()));

  app.post('/api/push/register', auth, (req, res) => {
    try {
      const target = push.register(req.user.id, req.body || {});
      res.json({ id: target.id });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/push/unregister', auth, (req, res) => {
    push.unregister(req.user.id, String(req.body?.id || ''));
    res.json({ ok: true });
  });

  // "Decline" straight from a notification: the service worker has no login, so the ring
  // push carries a one-off token for this call instead.
  app.post('/api/calls/:chatId/decline', (req, res) => {
    const call = calls.get(req.params.chatId);
    const token = String(req.body?.token || '');
    if (!call || call.callee || !call.declineToken || token.length !== call.declineToken.length ||
        !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(call.declineToken))) {
      return res.json({ ok: false });
    }
    endCall(call.chatId, 'declined');
    res.json({ ok: true });
  });

  app.post('/api/register', (req, res) => {
    if (!registerLimit(`net:${networkKey(req.ip)}`)) return tooMany(res);
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Tell us your name first.' });
    const token = crypto.randomBytes(32).toString('base64url');
    const user = {
      id: id('u'),
      name,
      color: COLORS[crypto.randomInt(COLORS.length)],
      createdAt: Date.now(),
      lastSeen: Date.now(),
    };
    db.users[user.id] = user;
    db.tokens[hash(token)] = user.id;
    store.save();
    res.json({ token, user: publicUser(user) });
  });

  app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

  app.patch('/api/me', auth, (req, res) => {
    const name = cleanName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Name cannot be empty.' });
    req.user.name = name;
    store.save();
    const user = publicUser(req.user);
    for (const chat of chatsOf(req.user.id)) {
      io.to(`user:${partnerOf(chat, req.user.id)}`).emit('user:updated', user);
    }
    res.json({ user });
  });

  app.get('/api/chats', auth, (req, res) => {
    const chats = chatsOf(req.user.id)
      .map((c) => chatView(c, req.user.id))
      .sort((a, b) => (b.lastMessage?.createdAt || b.createdAt) - (a.lastMessage?.createdAt || a.createdAt));
    res.json({ chats });
  });

  app.post('/api/invite', auth, (req, res) => {
    const now = Date.now();
    for (const [code, inv] of Object.entries(db.invites)) {
      if (inv.expiresAt < now) delete db.invites[code];
    }
    let entry = Object.entries(db.invites).find(([, inv]) => inv.userId === req.user.id);
    if (!entry) {
      let code;
      do code = inviteCode();
      while (db.invites[code]);
      db.invites[code] = { userId: req.user.id, expiresAt: now + INVITE_TTL_MS };
      entry = [code, db.invites[code]];
      store.save();
    }
    res.json({ code: entry[0], expiresAt: entry[1].expiresAt });
  });

  app.post('/api/join', auth, (req, res) => {
    // Every attempt counts, so codes can't be guessed by brute force (per person and per network).
    if (!joinLimit(`u:${req.user.id}`) || !joinLimit(`net:${networkKey(req.ip)}`)) return tooMany(res);
    const code = String(req.body?.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const invite = db.invites[code];
    if (!invite || invite.expiresAt < Date.now()) {
      return res.status(404).json({ error: 'That code did not work. Ask for a fresh one.' });
    }
    if (invite.userId === req.user.id) {
      return res.status(400).json({ error: 'That is your own code. Send it to your partner instead.' });
    }
    const inviter = db.users[invite.userId];
    delete db.invites[code];

    let chat = Object.values(db.chats).find(
      (c) => c.members.includes(inviter.id) && c.members.includes(req.user.id),
    );
    if (!chat) {
      chat = { id: id('c'), members: [inviter.id, req.user.id], createdAt: Date.now(), lastRead: {} };
      db.chats[chat.id] = chat;
      store.save();
    }
    // Put every connected device of both people into the chat room.
    io.in(`user:${inviter.id}`).socketsJoin(`chat:${chat.id}`);
    io.in(`user:${req.user.id}`).socketsJoin(`chat:${chat.id}`);
    io.to(`user:${inviter.id}`).emit('chat:new', chatView(chat, inviter.id));
    io.to(`user:${req.user.id}`).emit('chat:new', chatView(chat, req.user.id));
    res.json({ chat: chatView(chat, req.user.id) });
  });

  app.get('/api/chats/:id/messages', auth, (req, res) => {
    const chat = memberChat(req.params.id, req.user.id);
    if (!chat) return res.status(404).json({ error: 'Chat not found.' });
    const limit = Math.min(Number(req.query.limit) || 60, 200);
    const msgs = db.messages[chat.id] || [];
    if (req.query.afterId) {
      // Catching up after a reconnect: everything after a message we already have, oldest first.
      // Messages are stored in send order, so the id is an exact cursor (no timestamp ties).
      const index = msgs.findIndex((m) => m.id === req.query.afterId);
      if (index === -1) return res.json({ messages: msgs.slice(-limit), hasMore: false, reset: true });
      const rest = msgs.slice(index + 1);
      return res.json({ messages: rest.slice(0, limit), hasMore: rest.length > limit });
    }
    const before = Number(req.query.before) || Infinity;
    const all = msgs.filter((m) => m.createdAt < before);
    res.json({ messages: all.slice(-limit), hasMore: all.length > limit });
  });

  // ---------- static client ----------
  if (clientDir && fs.existsSync(path.join(clientDir, 'index.html'))) {
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/(api|socket\.io)\/).*/, (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  // ---------- realtime ----------
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: true }, maxHttpBufferSize: 64 * 1024 });

  io.use((socket, next) => {
    const user = userByToken(socket.handshake.auth?.token);
    if (!user) return next(new Error('unauthorized'));
    socket.data.uid = user.id;
    const pushId = socket.handshake.auth?.pushId;
    if (typeof pushId === 'string' && push.owns(user.id, pushId)) socket.data.pushId = pushId;
    next();
  });

  function setPresence(uid, isOnline) {
    const user = db.users[uid];
    if (!user) return;
    if (!isOnline) {
      user.lastSeen = Date.now();
      store.save();
    }
    for (const chat of chatsOf(uid)) {
      io.to(`user:${partnerOf(chat, uid)}`).emit('presence', {
        userId: uid,
        online: isOnline,
        lastSeen: user.lastSeen,
      });
    }
  }

  /** The socket on the other side of a call from `socketId`. */
  const otherSide = (call, socketId) => (call.caller.socket === socketId ? call.callee?.socket : call.caller.socket);
  const inCall = (call, socketId) => call && (call.caller.socket === socketId || call.callee?.socket === socketId);

  function endCall(chatId, reason) {
    const call = calls.get(chatId);
    if (!call) return;
    calls.delete(chatId);
    clearTimeout(call.graceTimer);
    clearTimeout(call.ringTimer);
    const chat = db.chats[chatId];
    // Tell both people's devices, so ringing stops everywhere.
    for (const uid of chat?.members || []) io.to(`user:${uid}`).emit('call:ended', { chatId, reason });
    const duration = call.startedAt ? Math.round((Date.now() - call.startedAt) / 1000) : 0;
    addMessage(chatId, call.caller.uid, 'call', '', {
      mode: call.mode,
      duration,
      missed: !call.startedAt,
      declined: reason === 'declined',
    });
    // Never answered (they hung up or it rang out): turn the ringing notification into "missed call".
    if (!call.startedAt && reason !== 'declined' && chat) {
      sendPush(partnerOf(chat, call.caller.uid), { type: 'missed', chatId, from: db.users[call.caller.uid]?.name });
    }
  }

  const bindDevice = (socket, id) => {
    if (socket.data.boundPush === id) return;
    if (socket.data.boundPush) liveDevices.set(socket.data.boundPush, (liveDevices.get(socket.data.boundPush) || 1) - 1);
    socket.data.boundPush = id;
    if (id) liveDevices.set(id, (liveDevices.get(id) || 0) + 1);
  };

  io.on('connection', (socket) => {
    const uid = socket.data.uid;
    socket.join(`user:${uid}`);
    for (const chat of chatsOf(uid)) socket.join(`chat:${chat.id}`);
    const count = (online.get(uid) || 0) + 1;
    online.set(uid, count);
    if (count === 1) setPresence(uid, true);
    bindDevice(socket, socket.data.pushId || null);

    // This device registered for push after connecting: it's live, don't push to it.
    socket.on('push:bind', (payload) => {
      const id = payload?.id;
      if (typeof id === 'string' && push.owns(uid, id)) bindDevice(socket, id);
    });

    // Opened the app from a ringing notification (or just came online): show the call that's still ringing.
    for (const call of calls.values()) {
      if (!call.callee && call.caller.uid !== uid && memberChat(call.chatId, uid)) {
        socket.emit('call:incoming', { chatId: call.chatId, mode: call.mode, from: publicUser(db.users[call.caller.uid]) });
      }
    }

    socket.on('time', (cb) => typeof cb === 'function' && cb(Date.now()));

    // ----- chat -----
    socket.on('message:send', (payload, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const chat = memberChat(payload?.chatId, uid);
      if (!chat) return reply({ error: 'Chat not found.' });
      const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, MAX_TEXT) : '';
      if (!text) return reply({ error: 'Empty message.' });
      const msg = addMessage(chat.id, uid, 'text', text, payload.replyTo ? { replyTo: String(payload.replyTo) } : null);
      const partner = partnerOf(chat, uid);
      if (!(online.get(partner) > 0)) {
        sendPush(partner, { type: 'message', chatId: chat.id, from: db.users[uid].name, text: text.length > 140 ? `${text.slice(0, 139)}…` : text });
      }
      reply({ message: msg });
    });

    socket.on('typing', (payload) => {
      const chat = memberChat(payload?.chatId, uid);
      if (chat) socket.to(`user:${partnerOf(chat, uid)}`).emit('typing', { chatId: chat.id, userId: uid, typing: !!payload.typing });
    });

    socket.on('chat:read', (payload) => {
      const chat = memberChat(payload?.chatId, uid);
      if (!chat) return;
      const at = Date.now();
      (chat.lastRead ||= {})[uid] = at;
      store.save();
      io.to(`chat:${chat.id}`).emit('chat:read', { chatId: chat.id, userId: uid, at });
    });

    // ----- calls -----
    socket.on('call:invite', (payload, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const chat = memberChat(payload?.chatId, uid);
      if (!chat) return reply({ error: 'Chat not found.' });
      const existing = calls.get(chat.id);
      if (existing) {
        // Both pressed "call" at the same time: just join the other person's call.
        if (existing.caller.uid !== uid && !existing.callee) return reply({ joinExisting: true, mode: existing.mode });
        return reply({ error: 'A call is already going on.' });
      }
      const mode = payload.mode === 'watch' ? 'watch' : 'video';
      const call = {
        chatId: chat.id,
        mode,
        caller: { uid, socket: socket.id },
        callee: null,
        startedAt: null,
        watch: null,
        declineToken: crypto.randomBytes(16).toString('base64url'),
      };
      call.ringTimer = setTimeout(() => calls.get(chat.id) === call && !call.callee && endCall(chat.id, 'missed'), 45_000);
      calls.set(chat.id, call);
      io.to(`user:${partnerOf(chat, uid)}`).emit('call:incoming', {
        chatId: chat.id,
        mode,
        from: publicUser(db.users[uid]),
      });
      // Ring their phones / browsers that aren't open right now.
      sendPush(partnerOf(chat, uid), { type: 'call', chatId: chat.id, mode, from: db.users[uid].name, declineToken: call.declineToken });
      reply({ ok: true });
    });

    socket.on('call:accept', (payload, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const call = calls.get(payload?.chatId);
      if (!call || call.callee || call.caller.uid === uid || !memberChat(call.chatId, uid)) {
        return reply({ error: 'This call has ended.' });
      }
      clearTimeout(call.ringTimer);
      call.callee = { uid, socket: socket.id };
      call.startedAt = Date.now();
      // Stop ringing on the callee's other devices.
      socket.to(`user:${uid}`).emit('call:answered-elsewhere', { chatId: call.chatId });
      io.to(call.caller.socket).emit('call:accepted', { chatId: call.chatId });
      reply({ ok: true, mode: call.mode, watch: call.watch });
    });

    socket.on('call:decline', (payload) => {
      const call = calls.get(payload?.chatId);
      if (call && !call.callee && call.caller.uid !== uid && memberChat(call.chatId, uid)) endCall(call.chatId, 'declined');
    });

    socket.on('call:end', (payload) => {
      const call = calls.get(payload?.chatId);
      if (call && (inCall(call, socket.id) || (!call.callee && call.caller.uid === uid))) endCall(call.chatId, 'ended');
    });

    // A device whose signalling socket reconnected mid-call claims its seat back.
    socket.on('call:rejoin', (payload, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const call = calls.get(payload?.chatId);
      if (!call) return reply({ error: 'ended' });
      const seat = call.caller.uid === uid ? call.caller : call.callee?.uid === uid ? call.callee : null;
      if (!seat || (seat.socket !== payload.previousSocket && seat.socket !== socket.id)) return reply({ error: 'ended' });
      seat.socket = socket.id;
      clearTimeout(call.graceTimer);
      call.graceTimer = null;
      reply({ ok: true, watch: call.watch });
    });

    socket.on('rtc:signal', (payload) => {
      const call = calls.get(payload?.chatId);
      if (!inCall(call, socket.id)) return;
      const to = otherSide(call, socket.id);
      if (to) io.to(to).emit('rtc:signal', { chatId: call.chatId, data: payload.data });
    });

    // ----- watch together (lives inside a call) -----
    socket.on('watch:load', (payload) => {
      const call = calls.get(payload?.chatId);
      if (!inCall(call, socket.id) || !payload.source || typeof payload.source !== 'object') return;
      const raw = JSON.stringify(payload.source);
      if (raw.length > 4000) return;
      const source = JSON.parse(raw);
      call.watch = { source, playing: false, position: 0, updatedAt: Date.now(), by: uid };
      const to = otherSide(call, socket.id);
      if (to) io.to(to).emit('watch:state', call.watch);
      if (source.title) addMessage(call.chatId, uid, 'watch', String(source.title).slice(0, 200), { kind: source.kind });
    });

    socket.on('watch:state', (payload) => {
      const call = calls.get(payload?.chatId);
      if (!inCall(call, socket.id) || !call.watch) return;
      call.watch = {
        ...call.watch,
        playing: !!payload.playing,
        position: Math.max(0, Number(payload.position) || 0),
        updatedAt: Date.now(),
        by: uid,
      };
      const to = otherSide(call, socket.id);
      if (to) io.to(to).emit('watch:state', call.watch);
    });

    socket.on('watch:stop', (payload) => {
      const call = calls.get(payload?.chatId);
      if (!inCall(call, socket.id)) return;
      call.watch = null;
      const to = otherSide(call, socket.id);
      if (to) io.to(to).emit('watch:state', null);
    });

    socket.on('watch:reaction', (payload) => {
      const call = calls.get(payload?.chatId);
      if (!inCall(call, socket.id)) return;
      const emoji = String(payload.emoji || '').slice(0, 8);
      const to = otherSide(call, socket.id);
      if (to && emoji) io.to(to).emit('watch:reaction', { chatId: call.chatId, emoji });
    });

    socket.on('disconnect', () => {
      bindDevice(socket, null);
      const left = (online.get(uid) || 1) - 1;
      if (left <= 0) {
        online.delete(uid);
        setPresence(uid, false);
      } else online.set(uid, left);

      for (const call of calls.values()) {
        if (!inCall(call, socket.id)) continue;
        if (!call.callee) {
          endCall(call.chatId, 'ended');
          continue;
        }
        // The video may still be flowing peer-to-peer; give the socket time to come back.
        clearTimeout(call.graceTimer);
        call.graceTimer = setTimeout(() => endCall(call.chatId, 'lost'), CALL_GRACE_MS);
      }
    });
  });

  io.on('close', () => push.close());
  return { app, server, io, store, push };
}
