import { useEffect, useRef, useState } from 'react';
import {
  canFlipCamera,
  flipCamera,
  hangUp,
  sendReaction,
  stopWatch,
  toggleCam,
  toggleMic,
} from '../call/callManager';
import { duration } from '../lib/format';
import { markRead } from '../lib/socket';
import { useStore } from '../lib/store';
import type { Chat } from '../lib/types';
import { WatchPicker } from '../watch/WatchPicker';
import { WatchPlayer } from '../watch/WatchPlayer';
import { Avatar } from './Avatar';
import { Composer } from './Composer';
import {
  IconChat,
  IconClose,
  IconFlip,
  IconHangUp,
  IconMic,
  IconMicOff,
  IconSmile,
  IconStop,
  IconVideo,
  IconVideoOff,
  IconWatch,
} from './Icons';
import { MessageList } from './MessageList';
import { StreamVideo } from './Video';

const REACTIONS = ['❤️', '😂', '😮', '😭', '🔥', '😘'];

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function Timer({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return <>{duration((Date.now() - since) / 1000)}</>;
}

function Reactions() {
  const reactions = useStore((s) => s.reactions);
  return (
    <div className="reactions" aria-hidden="true">
      {reactions.map((r) => (
        <span
          key={r.id}
          className={`reaction ${r.mine ? 'mine' : 'theirs'}`}
          style={{ ['--x' as string]: `${(r.id * 37) % 60}px` }}
        >
          {r.emoji}
        </span>
      ))}
    </div>
  );
}

function PartnerTile({ chat, large }: { chat: Chat; large?: boolean }) {
  const remote = useStore((s) => s.remoteStream);
  const camOn = useStore((s) => s.partnerCamOn);
  const micOn = useStore((s) => s.partnerMicOn);
  const hasVideo = !!remote?.getVideoTracks().length && camOn;
  return (
    <div className={`tile partner-tile${large ? ' large' : ''}`}>
      {/* Keep the element mounted so their voice keeps playing when the camera is off. */}
      <StreamVideo stream={remote} className={hasVideo ? '' : 'hidden-video'} />
      {!hasVideo && (
        <div className="tile-avatar">
          <Avatar user={chat.partner} size={large ? 96 : 56} />
        </div>
      )}
      {!micOn && (
        <span className="tile-muted" aria-label="Partner muted">
          <IconMicOff size={14} />
        </span>
      )}
    </div>
  );
}

function SelfTile() {
  const local = useStore((s) => s.localStream);
  const camOn = useStore((s) => s.camOn);
  const me = useStore((s) => s.me);
  return (
    <div className="tile self-tile">
      {camOn && local?.getVideoTracks().length ? (
        <StreamVideo stream={local} muted mirror />
      ) : (
        me && (
          <div className="tile-avatar">
            <Avatar user={me} size={44} />
          </div>
        )
      )}
    </div>
  );
}

export function CallScreen() {
  const call = useStore((s) => s.call);
  const chat = useStore((s) => s.chats.find((c) => c.id === s.call?.chatId));
  const watch = useStore((s) => s.watch);
  const micOn = useStore((s) => s.micOn);
  const camOn = useStore((s) => s.camOn);
  const local = useStore((s) => s.localStream);
  const reconnecting = useStore((s) => s.reconnecting);
  const [picker, setPicker] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [tray, setTray] = useState(false);
  const [idle, setIdle] = useState(false);
  // Phone held sideways: the movie goes full screen and your faces shrink to little bubbles.
  const landscapePhone = useMediaQuery('(orientation: landscape) and (max-height: 560px)');
  const [watchMode, setWatchMode] = useState(call?.mode === 'watch');
  const [flippable, setFlippable] = useState(false);
  const autoPicked = useRef(false);
  const messageCount = useStore((s) => (s.call ? s.messages[s.call.chatId]?.length || 0 : 0));

  // While the chat panel is open, what arrives there is read.
  useEffect(() => {
    if (chatOpen && call) markRead(call.chatId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOpen, messageCount]);

  // Phones' back gesture shouldn't leave the page (and drop the call): App re-adds this entry.
  useEffect(() => {
    history.pushState({ ...(history.state || {}), call: true }, '');
  }, []);

  useEffect(() => {
    canFlipCamera().then(setFlippable);
  }, [local]);

  // Follow the shared session: switch to the watch layout when something starts,
  // back to a plain call when either of you stops it.
  const hadWatch = useRef(!!watch);
  useEffect(() => {
    if (watch) setWatchMode(true);
    else if (hadWatch.current) {
      setWatchMode(false);
      setChatOpen(false);
    }
    hadWatch.current = !!watch;
  }, [watch]);

  // "Watch together" call: once connected, the caller picks what to watch.
  useEffect(() => {
    if (call?.status === 'active' && call.mode === 'watch' && call.isCaller && !watch && !autoPicked.current) {
      autoPicked.current = true;
      setPicker(true);
    }
  }, [call?.status, call?.mode, call?.isCaller, watch]);

  // Full-screen watching on a sideways phone: fade the buttons out after a few seconds; a tap brings them back.
  const canIdle = landscapePhone && watchMode && call?.status === 'active' && !chatOpen && !tray && !picker;
  useEffect(() => {
    if (!canIdle) {
      setIdle(false);
      return;
    }
    let timer = setTimeout(() => setIdle(true), 4000);
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), 4000);
    };
    window.addEventListener('pointerdown', wake, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', wake, true);
    };
  }, [canIdle]);

  // Keep the screen awake during calls.
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    let done = false;
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };
    nav.wakeLock
      ?.request('screen')
      .then((l) => {
        if (done) l.release().catch(() => {});
        else lock = l;
      })
      .catch(() => {});
    return () => {
      done = true;
      lock?.release().catch(() => {});
    };
  }, []);

  if (!call || !chat) return null;

  const status =
    call.status === 'outgoing'
      ? 'Calling…'
      : call.status === 'connecting'
        ? 'Connecting…'
        : reconnecting
          ? 'Reconnecting…'
          : null;

  const watching = watchMode && call.status === 'active';

  return (
    <div className={`call${watching ? ' watching' : ''}${chatOpen && watching ? ' with-chat' : ''}${idle ? ' idle' : ''}`}>
      {/* While the buttons are hidden, the first tap only brings them back (it doesn't pause the movie). */}
      {idle && <button className="wake-layer" aria-label="Show call controls" onClick={() => setIdle(false)} />}
      {watching ? (
        <>
          <div className="watch-area">
            {watch ? (
              <WatchPlayer />
            ) : (
              <div className="player-frame player-ask">
                <div className="player-ask-card">
                  <div className="empty-art">🍿</div>
                  <p>Pick something to watch together</p>
                  <button className="btn btn-primary" onClick={() => setPicker(true)}>
                    Choose a video
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="faces">
            <PartnerTile chat={chat} />
            <SelfTile />
          </div>
        </>
      ) : (
        <div className="call-stage">
          {call.status === 'active' ? (
            <PartnerTile chat={chat} large />
          ) : (
            <div className="call-waiting">
              {camOn && local?.getVideoTracks().length ? <StreamVideo stream={local} muted mirror className="call-preview" /> : null}
              <div className="call-waiting-info">
                <Avatar user={chat.partner} size={112} />
                <h2>{chat.partner.name}</h2>
                <p>{status}</p>
              </div>
            </div>
          )}
          {call.status === 'active' && <SelfTile />}
        </div>
      )}

      <div className="call-top">
        <span className="call-name">{chat.partner.name}</span>
        <span className="call-status">
          {status || (call.startedAt ? <Timer since={call.startedAt} /> : null)}
          {watch && !status && <> · {watch.source.title}</>}
        </span>
      </div>

      <Reactions />

      {tray && (
        <div className="reaction-tray">
          {REACTIONS.map((r) => (
            <button key={r} onClick={() => sendReaction(r)} aria-label={`React ${r}`}>
              {r}
            </button>
          ))}
        </div>
      )}

      <div className="call-controls">
        <button className={`ctl${micOn ? '' : ' off'}`} onClick={toggleMic} aria-label={micOn ? 'Mute' : 'Unmute'}>
          {micOn ? <IconMic /> : <IconMicOff />}
        </button>
        <button className={`ctl${camOn ? '' : ' off'}`} onClick={toggleCam} aria-label={camOn ? 'Turn camera off' : 'Turn camera on'}>
          {camOn ? <IconVideo /> : <IconVideoOff />}
        </button>
        {flippable && (
          <button className="ctl" onClick={flipCamera} aria-label="Switch camera">
            <IconFlip />
          </button>
        )}
        {call.status === 'active' && (
          <>
            <button
              className={`ctl${watching ? ' on' : ''}`}
              onClick={() => (watching ? setPicker(true) : (setWatchMode(true), !watch && setPicker(true)))}
              aria-label={watching ? 'Change what we watch' : 'Watch together'}
              title="Watch together"
            >
              <IconWatch />
            </button>
            <button className={`ctl${tray ? ' on' : ''}`} onClick={() => setTray((v) => !v)} aria-label="Reactions">
              <IconSmile />
            </button>
            {watching && (
              <button className={`ctl${chatOpen ? ' on' : ''}`} onClick={() => setChatOpen((v) => !v)} aria-label="Chat">
                <IconChat />
              </button>
            )}
            {watching && (
              <button
                className="ctl"
                onClick={() => {
                  if (watch) stopWatch();
                  setWatchMode(false);
                  setChatOpen(false);
                }}
                aria-label="Stop watching"
                title="Stop watching"
              >
                <IconStop />
              </button>
            )}
          </>
        )}
        <button className="ctl end" onClick={hangUp} aria-label="End call">
          <IconHangUp />
        </button>
      </div>

      {chatOpen && watching && (
        <aside className="call-chat">
          <div className="call-chat-head">
            <strong>Chat</strong>
            <button className="icon-btn" onClick={() => setChatOpen(false)} aria-label="Close chat">
              <IconClose size={18} />
            </button>
          </div>
          <MessageList chat={chat} compact />
          <Composer chatId={chat.id} />
        </aside>
      )}

      {picker && <WatchPicker onClose={() => setPicker(false)} />}
    </div>
  );
}
