// Video calls (WebRTC, peer-to-peer) plus the "watch together" session that rides on top.
// Signalling goes through the Socket.IO server; media never touches it.

import type { Socket } from 'socket.io-client';
import { api } from '../lib/api';
import { notify } from '../lib/notify';
import { getSocket, serverNow } from '../lib/socket';
import { addReaction, get, set, toast } from '../lib/store';
import type { User, WatchSource, WatchState } from '../lib/types';
import { primeAudio, startRingback, startRingtone, stopRinging } from './ringer';

type Signal = {
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit | null;
  cameraStreamId?: string;
  mic?: boolean;
  cam?: boolean;
};

let pc: RTCPeerConnection | null = null;
let polite = false;
let makingOffer = false;
let ignoreOffer = false;
let queued: Signal[] = [];
let partnerCameraId: string | null = null;
let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
let iceLoaded = false;
let socketId: string | undefined;

/** What we're broadcasting to the partner (screen share or a file being played here). */
let broadcast: { stream: MediaStream; senders: RTCRtpSender[]; onStop: () => void } | null = null;
/** The <video> playing a local file that we stream to the partner. Lives outside React so re-renders don't stop it. */
let castVideo: HTMLVideoElement | null = null;

async function loadIce() {
  if (iceLoaded) return;
  try {
    iceServers = (await api.config()).iceServers;
    iceLoaded = true;
  } catch {
    /* keep the default STUN server */
  }
}

function emitAck<T = { ok?: boolean; error?: string }>(event: string, payload: unknown): Promise<T> {
  const s = getSocket();
  if (!s?.connected) return Promise.resolve({ error: "You're offline. Check your connection." } as T);
  return new Promise((resolve) =>
    s.timeout(8000).emit(event, payload, (err: unknown, res: T) =>
      resolve(err ? ({ error: 'The server did not answer. Try again.' } as T) : res),
    ),
  );
}

function signal(data: Signal) {
  const call = get().call;
  if (call) getSocket()?.emit('rtc:signal', { chatId: call.chatId, data });
}

async function openMedia(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Video calls need a secure (https) connection.');
  }
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  } catch (err) {
    if ((err as DOMException)?.name === 'NotAllowedError') {
      throw new Error('Allow camera and microphone access to start a call.');
    }
    // No camera (or it's busy): fall back to voice.
    const voice = await navigator.mediaDevices.getUserMedia({ audio }).catch(() => {
      throw new Error('Could not use your microphone.');
    });
    toast('Camera unavailable, joining with audio only');
    return voice;
  }
}

function useLocalStream(stream: MediaStream) {
  const hasCam = stream.getVideoTracks().length > 0;
  set({ localStream: stream, micOn: true, camOn: hasCam });
}

function createPeer(isPolite: boolean) {
  polite = isPolite;
  makingOffer = false;
  ignoreOffer = false;
  partnerCameraId = null;
  const peer = new RTCPeerConnection({ iceServers });
  pc = peer;

  peer.onnegotiationneeded = async () => {
    try {
      makingOffer = true;
      await peer.setLocalDescription();
      signal({ description: peer.localDescription!.toJSON(), cameraStreamId: get().localStream?.id });
    } catch (err) {
      console.error('[call] negotiation failed', err);
    } finally {
      makingOffer = false;
    }
  };

  peer.onicecandidate = ({ candidate }) => signal({ candidate: candidate ? candidate.toJSON() : null });

  peer.ontrack = ({ track, streams }) => {
    const stream = streams[0] || new MediaStream([track]);
    if (!partnerCameraId || stream.id === partnerCameraId) {
      partnerCameraId ||= stream.id;
      // New object so React re-renders even when tracks arrive one by one.
      set({ remoteStream: new MediaStream(stream.getTracks()) });
      stream.onaddtrack = () => set({ remoteStream: new MediaStream(stream.getTracks()) });
    } else {
      set({ remoteBroadcast: stream });
    }
  };

  peer.onconnectionstatechange = () => {
    const state = peer.connectionState;
    const call = get().call;
    if (!call) return;
    if (state === 'connected') {
      set({ call: { ...call, status: 'active', startedAt: call.startedAt || Date.now() }, reconnecting: false });
    } else if (state === 'disconnected') {
      set({ reconnecting: true });
    } else if (state === 'failed') {
      set({ reconnecting: true });
      if (!polite) peer.restartIce();
    }
  };

  const stream = get().localStream;
  if (stream) for (const track of stream.getTracks()) peer.addTrack(track, stream);

  const backlog = queued;
  queued = [];
  backlog.forEach(handleSignal);
}

async function handleSignal(data: Signal) {
  if (!pc) {
    queued.push(data);
    return;
  }
  const peer = pc;
  try {
    if (data.cameraStreamId) partnerCameraId = data.cameraStreamId;
    if (typeof data.mic === 'boolean') set({ partnerMicOn: data.mic });
    if (typeof data.cam === 'boolean') set({ partnerCamOn: data.cam });

    if (data.description) {
      const offerCollision =
        data.description.type === 'offer' && (makingOffer || peer.signalingState !== 'stable');
      ignoreOffer = !polite && offerCollision;
      if (ignoreOffer) return;
      await peer.setRemoteDescription(data.description);
      if (data.description.type === 'offer') {
        await peer.setLocalDescription();
        signal({ description: peer.localDescription!.toJSON(), cameraStreamId: get().localStream?.id });
      }
    } else if (data.candidate !== undefined) {
      try {
        await peer.addIceCandidate(data.candidate ?? undefined);
      } catch (err) {
        if (!ignoreOffer) throw err;
      }
    }
  } catch (err) {
    console.error('[call] signal error', err);
  }
}

function cleanup() {
  stopRinging();
  stopBroadcast();
  pc?.close();
  pc = null;
  queued = [];
  partnerCameraId = null;
  get().localStream?.getTracks().forEach((t) => t.stop());
  set({
    call: null,
    incoming: null,
    localStream: null,
    remoteStream: null,
    remoteBroadcast: null,
    watch: null,
    reactions: [],
    reconnecting: false,
    partnerCamOn: true,
    partnerMicOn: true,
  });
}

// ---------------------------------------------------------------- public API

export async function startCall(chatId: string, mode: 'video' | 'watch') {
  primeAudio();
  if (get().call) return;
  const s = getSocket();
  if (!s?.connected) return toast("You're offline. Check your connection.");

  set({ call: { chatId, mode, status: 'outgoing', isCaller: true, startedAt: null } });
  let stream: MediaStream;
  try {
    [stream] = await Promise.all([openMedia(), loadIce()]);
  } catch (err) {
    set({ call: null });
    return toast((err as Error).message);
  }
  if (get().call?.chatId !== chatId) {
    stream.getTracks().forEach((t) => t.stop()); // hung up while the camera was starting
    return;
  }
  useLocalStream(stream);
  socketId = s.id;

  const res = await emitAck<{ ok?: boolean; error?: string; joinExisting?: boolean; mode?: 'video' | 'watch' }>(
    'call:invite',
    { chatId, mode },
  );
  if (res.joinExisting) {
    // They called at the same moment: pick up their call instead.
    const partner = get().chats.find((c) => c.id === chatId)?.partner;
    if (partner) {
      set({ call: null, incoming: { chatId, mode: res.mode || mode, from: partner } });
      await acceptCall(stream);
      return;
    }
  }
  if (res.error) {
    cleanup();
    return toast(res.error);
  }
  if (get().call?.status === 'outgoing') startRingback();
}

export async function acceptCall(existingStream?: MediaStream) {
  primeAudio();
  const inc = get().incoming;
  if (!inc) return;
  stopRinging();
  set({ incoming: null, call: { chatId: inc.chatId, mode: inc.mode, status: 'connecting', isCaller: false, startedAt: null } });

  let stream = existingStream;
  try {
    if (!stream) [stream] = await Promise.all([openMedia(), loadIce()]);
  } catch (err) {
    getSocket()?.emit('call:decline', { chatId: inc.chatId });
    cleanup();
    return toast((err as Error).message);
  }
  if (get().call?.chatId !== inc.chatId) {
    stream.getTracks().forEach((t) => t.stop());
    return;
  }
  useLocalStream(stream);
  socketId = getSocket()?.id;

  const res = await emitAck<{ ok?: boolean; error?: string; watch?: WatchState | null }>('call:accept', { chatId: inc.chatId });
  if (res.error) {
    cleanup();
    return toast(res.error);
  }
  if (res.watch) set({ watch: res.watch });
  createPeer(true);
}

export function declineCall() {
  const inc = get().incoming;
  if (!inc) return;
  stopRinging();
  getSocket()?.emit('call:decline', { chatId: inc.chatId });
  set({ incoming: null });
}

export function hangUp() {
  const call = get().call;
  if (call) getSocket()?.emit('call:end', { chatId: call.chatId });
  cleanup();
}

export function toggleMic() {
  const stream = get().localStream;
  const on = !get().micOn;
  stream?.getAudioTracks().forEach((t) => (t.enabled = on));
  set({ micOn: on });
  signal({ mic: on });
}

export function toggleCam() {
  const stream = get().localStream;
  if (!stream?.getVideoTracks().length) return toast('No camera found');
  const on = !get().camOn;
  stream.getVideoTracks().forEach((t) => (t.enabled = on));
  set({ camOn: on });
  signal({ cam: on });
}

let flipping = false;

export async function flipCamera() {
  if (flipping) return; // a double tap would open two cameras
  const stream = get().localStream;
  const old = stream?.getVideoTracks()[0];
  if (!stream || !old) return;
  flipping = true;
  try {
    const current = old.getSettings();
    // The camera sender (not a screen-share sender, which has its own stream).
    const sender = pc?.getSenders().find((s) => s.track === old);

    // Phones report which way the camera faces; laptops with several webcams don't,
    // so there we step to the next camera in the device list.
    let target: MediaTrackConstraints;
    let original: MediaTrackConstraints | true = current.deviceId ? { deviceId: { exact: current.deviceId } } : true;
    if (current.facingMode === 'user' || current.facingMode === 'environment') {
      target = { facingMode: { exact: current.facingMode === 'user' ? 'environment' : 'user' } };
      original = { facingMode: { exact: current.facingMode } };
    } else {
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId);
      const others = cams.filter((c) => c.deviceId !== current.deviceId);
      if (!others.length) return toast('No other camera found');
      const index = cams.findIndex((c) => c.deviceId === current.deviceId);
      const next = index === -1 ? others[0] : cams[(index + 1) % cams.length];
      target = { deviceId: { exact: next.deviceId } };
    }

    const open = (video: MediaTrackConstraints | true) =>
      navigator.mediaDevices
        .getUserMedia({ video })
        .then((s) => s.getVideoTracks()[0] || null)
        .catch(() => null);

    let track = await open(target);
    if (!track) {
      // Some phones can't open two cameras at once: free the current one and try again.
      old.stop();
      track = await open(target);
      if (!track) {
        // Put the original camera back so the call keeps its video.
        const restored = (await open(original)) || (await open(true));
        toast("Couldn't switch camera");
        if (restored) swapTrack(stream, old, restored, sender);
        return;
      }
    }
    old.stop();
    swapTrack(stream, old, track, sender);
  } finally {
    flipping = false;
  }
}

function swapTrack(stream: MediaStream, old: MediaStreamTrack, track: MediaStreamTrack, sender?: RTCRtpSender) {
  track.enabled = get().camOn;
  stream.removeTrack(old);
  stream.addTrack(track);
  sender?.replaceTrack(track).catch(() => {});
  set({ localStream: new MediaStream(stream.getTracks()) });
}

export async function canFlipCamera() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput').length > 1;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- watch together

export function loadWatch(source: WatchSource) {
  const call = get().call;
  const me = get().me;
  if (!call || !me) return;
  if (source.kind !== 'stream') stopBroadcast();
  getSocket()?.emit('watch:load', { chatId: call.chatId, source });
  set({ watch: { source, playing: false, position: 0, updatedAt: serverNow(), by: me.id } });
}

export function pushWatchState(playing: boolean, position: number) {
  const call = get().call;
  const watch = get().watch;
  const me = get().me;
  if (!call || !watch || !me) return;
  getSocket()?.emit('watch:state', { chatId: call.chatId, playing, position });
  set({ watch: { ...watch, playing, position, updatedAt: serverNow(), by: me.id } });
}

export function stopWatch() {
  const call = get().call;
  stopBroadcast();
  if (call) getSocket()?.emit('watch:stop', { chatId: call.chatId });
  set({ watch: null });
}

export function sendReaction(emoji: string) {
  const call = get().call;
  if (!call) return;
  getSocket()?.emit('watch:reaction', { chatId: call.chatId, emoji });
  addReaction(emoji, true);
}

/** Send a live stream (screen share, or a <video> playing a local file) to the partner. */
function startBroadcast(stream: MediaStream, what: 'screen' | 'file', title: string, onStop: () => void) {
  const me = get().me;
  if (!pc || !me) {
    onStop();
    return toast('Wait for the call to connect first');
  }
  stopBroadcast();
  const peer = pc;
  const senders = stream.getTracks().map((t) => peer.addTrack(t, stream));
  broadcast = { stream, senders, onStop };
  // captureStream() can add tracks late (e.g. audio once it starts).
  stream.addEventListener('addtrack', (e) => {
    if (broadcast?.stream === stream && pc === peer) broadcast.senders.push(peer.addTrack(e.track, stream));
  });
  stream.getVideoTracks()[0]?.addEventListener('ended', () => {
    if (broadcast?.stream === stream) stopWatch();
  });
  loadWatch({ kind: 'stream', streamId: stream.id, title, from: me.id, what });
}

function stopBroadcast() {
  if (!broadcast) return;
  const { senders, onStop } = broadcast;
  broadcast = null;
  if (pc && pc.signalingState !== 'closed') {
    for (const sender of senders) {
      try {
        pc.removeTrack(sender);
      } catch {
        /* already gone */
      }
    }
  }
  onStop();
}

export async function shareScreen() {
  if (!navigator.mediaDevices?.getDisplayMedia) return toast("Screen sharing isn't available on this device");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
  } catch {
    return; // cancelled
  }
  const name = get().me?.name || 'Partner';
  startBroadcast(stream, 'screen', `${name}'s screen`, () => stream.getTracks().forEach((t) => t.stop()));
}

type CapturableVideo = HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream };

export const canStreamFile = () => {
  const proto = HTMLVideoElement.prototype as CapturableVideo;
  return typeof proto.captureStream === 'function' || typeof proto.mozCaptureStream === 'function';
};

/** Play a file from this device and stream it live, for when only one of you has the movie. */
export async function streamFile(file: File, title: string) {
  const video = document.createElement('video') as CapturableVideo;
  const url = URL.createObjectURL(file);
  video.src = url;
  video.playsInline = true;
  video.controls = true;
  video.className = 'player-media';
  const done = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    if (castVideo === video) castVideo = null;
  };
  try {
    await video.play();
  } catch {
    done();
    return toast("This file can't be played here. Try an .mp4 file.");
  }
  const capture = video.captureStream?.bind(video) || video.mozCaptureStream!.bind(video);
  const stream = capture();
  castVideo = video;
  startBroadcast(stream, 'file', title, done);
}

export const getCastVideo = () => castVideo;
export const getBroadcastStream = () => broadcast?.stream || null;
export const isBroadcasting = () => !!broadcast;

// ---------------------------------------------------------------- answering from a notification

let autoAnswer: { chatId: string; until: number } | null = null;

/** "Answer" was tapped on a notification: pick up as soon as the call reaches this device. */
export function answerWhenRinging(chatId: string) {
  if (get().incoming?.chatId === chatId) {
    acceptCall();
    return;
  }
  autoAnswer = { chatId, until: Date.now() + 30_000 };
}

// ---------------------------------------------------------------- socket wiring

export function attachCallHandlers(s: Socket) {
  s.on('connect', async () => {
    const call = get().call;
    if (!call || call.status === 'incoming') return;
    const previous = socketId;
    socketId = s.id;
    if (call.status === 'outgoing') {
      // We lost the server while ringing; the server ended that call.
      cleanup();
      return toast('Call dropped, try again');
    }
    const res = await emitAck<{ ok?: boolean; error?: string; watch?: WatchState | null }>('call:rejoin', {
      chatId: call.chatId,
      previousSocket: previous,
    });
    if (res.error) {
      cleanup();
      toast('Call ended');
    } else if (res.watch !== undefined) {
      set({ watch: res.watch });
    }
  });

  s.on('call:incoming', ({ chatId, mode, from }: { chatId: string; mode: 'video' | 'watch'; from: User }) => {
    const call = get().call;
    if (call) {
      if (call.chatId !== chatId) s.emit('call:decline', { chatId });
      return;
    }
    loadIce();
    set({ incoming: { chatId, mode, from } });
    if (autoAnswer?.chatId === chatId && Date.now() < autoAnswer.until) {
      autoAnswer = null;
      acceptCall();
      return;
    }
    startRingtone();
    notify(from.name, mode === 'watch' ? 'wants to watch something with you 🍿' : 'is video calling you', () => {});
  });

  s.on('call:answered-elsewhere', ({ chatId }: { chatId: string }) => {
    if (get().incoming?.chatId === chatId) {
      stopRinging();
      set({ incoming: null });
    }
  });

  s.on('call:accepted', ({ chatId }: { chatId: string }) => {
    const call = get().call;
    if (!call || call.chatId !== chatId) return;
    stopRinging();
    set({ call: { ...call, status: 'connecting' } });
    createPeer(false);
  });

  s.on('call:ended', ({ chatId, reason }: { chatId: string; reason: string }) => {
    const { call, incoming, chats } = get();
    if (incoming?.chatId === chatId && !call) {
      stopRinging();
      set({ incoming: null });
      return;
    }
    if (call?.chatId !== chatId) return;
    const name = chats.find((c) => c.id === chatId)?.partner.name || 'They';
    const wasOutgoing = call.status === 'outgoing';
    cleanup();
    if (reason === 'declined') toast(`${name} can't answer right now`);
    else if (reason === 'missed' && wasOutgoing) toast(`${name} didn't pick up`);
    else if (reason === 'lost') toast('Call dropped');
    else toast('Call ended');
  });

  s.on('rtc:signal', ({ data }: { data: Signal }) => {
    if (get().call) handleSignal(data);
  });

  s.on('watch:state', (state: WatchState | null) => {
    if (!get().call) return;
    if (!state) {
      stopBroadcast();
      set({ watch: null });
      return;
    }
    const current = get().watch;
    // Someone else switched the video: our own broadcast (if any) is over.
    if (state.source.kind !== 'stream' || state.source.from !== get().me?.id) {
      if (current?.source.kind === 'stream' && current.source.from === get().me?.id) stopBroadcast();
    }
    set({ watch: state });
  });

  s.on('watch:reaction', ({ emoji }: { emoji: string }) => {
    if (get().call) addReaction(emoji, false);
  });
}
