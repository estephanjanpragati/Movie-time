import { useEffect, useReducer, useRef, useState } from 'react';
import { getBroadcastStream, getCastVideo, stopWatch } from '../call/callManager';
import { StreamVideo } from '../components/Video';
import { useStore } from '../lib/store';
import type { WatchSource } from '../lib/types';
import { videoAdapter, youtubeAdapter, type PlayerAdapter } from './adapters';
import { localFileFor, rememberLocalFile } from './localFiles';
import { useWatchSync } from './useWatchSync';

function SyncOverlay({ adapter }: { adapter: PlayerAdapter | null }) {
  const { needsTap, resync } = useWatchSync(adapter);
  if (!needsTap) return null;
  return (
    <button className="tap-sync" onClick={resync}>
      ▶ Tap to join playback
    </button>
  );
}

function YouTubeView({ videoId }: { videoId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [adapter, setAdapter] = useState<PlayerAdapter | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    let made: PlayerAdapter | null = null;
    youtubeAdapter(host.current!, videoId, undefined, (msg) => live && setError(msg))
      .then((a) => {
        made = a;
        if (live) setAdapter(a);
        else a.destroy();
      })
      .catch(() => live && setError("Couldn't load YouTube. Check your connection."));
    return () => {
      live = false;
      made?.destroy();
    };
  }, [videoId]);

  return (
    <div className="player-frame">
      <div ref={host} className="yt-host" />
      {error && <PlayerError text={error} />}
      <SyncOverlay adapter={adapter} />
    </div>
  );
}

function FileVideo({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [adapter, setAdapter] = useState<PlayerAdapter | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const a = videoAdapter(ref.current!);
    setAdapter(a);
    return () => a.destroy();
  }, [src]);

  return (
    <div className="player-frame">
      <video
        ref={ref}
        className="player-media"
        src={src}
        controls
        playsInline
        preload="auto"
        onError={() =>
          setError("This video can't be played here. Use a direct link to an .mp4 or .webm file, or pick a file instead.")
        }
      />
      {error && <PlayerError text={error} />}
      <SyncOverlay adapter={adapter} />
    </div>
  );
}

function PickYourCopy({ source, onPicked }: { source: Extract<WatchSource, { kind: 'file' }>; onPicked: () => void }) {
  const partner = useStore((s) => s.chats.find((c) => c.id === s.call?.chatId)?.partner.name || 'Your partner');
  const [warn, setWarn] = useState('');
  return (
    <div className="player-frame player-ask">
      <div className="player-ask-card">
        <div className="empty-art">🎞️</div>
        <p>
          {partner} put on <strong>{source.title}</strong>.
        </p>
        <p className="muted small">Choose your copy of the same file and it will play in sync.</p>
        <label className="btn btn-primary">
          Choose file
          <input
            type="file"
            accept="video/*,.mkv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.name !== source.name && Math.abs(f.size - source.size) > 1024) {
                setWarn(`Heads up: their file is “${source.name}”. Different versions can drift.`);
              }
              rememberLocalFile(source, f);
              onPicked();
            }}
          />
        </label>
        {warn && <p className="muted tiny">{warn}</p>}
      </div>
    </div>
  );
}

function BroadcastView({ source }: { source: Extract<WatchSource, { kind: 'stream' }> }) {
  const meId = useStore((s) => s.me?.id);
  const remote = useStore((s) => s.remoteBroadcast);
  const holder = useRef<HTMLDivElement>(null);
  const mine = source.from === meId;

  // Sender playing a file: mount the long-lived <video> here so they get normal controls.
  useEffect(() => {
    if (!mine || source.what !== 'file') return;
    const v = getCastVideo();
    const box = holder.current;
    if (v && box) box.appendChild(v);
    return () => {
      if (v && box?.contains(v)) box.removeChild(v);
    };
  }, [mine, source.what, source.streamId]);

  if (mine && source.what === 'file') return <div className="player-frame" ref={holder} />;
  if (mine) {
    return (
      <div className="player-frame">
        <StreamVideo stream={getBroadcastStream()} muted className="player-media" />
        <div className="player-note">
          You're sharing your screen.{' '}
          <button className="link-btn" onClick={stopWatch}>
            Stop
          </button>
        </div>
      </div>
    );
  }
  const ready = remote && remote.id === source.streamId;
  return (
    <div className="player-frame">
      {ready ? <StreamVideo stream={remote} className="player-media" /> : <div className="player-wait">Connecting to {source.title}…</div>}
    </div>
  );
}

function PlayerError({ text }: { text: string }) {
  return (
    <div className="player-error">
      <p>{text}</p>
    </div>
  );
}

export function WatchPlayer() {
  const watch = useStore((s) => s.watch);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  if (!watch) return null;
  const { source } = watch;
  switch (source.kind) {
    case 'youtube':
      return <YouTubeView key={source.videoId} videoId={source.videoId} />;
    case 'url':
      return <FileVideo key={source.url} src={source.url} />;
    case 'file': {
      const url = localFileFor(source);
      return url ? <FileVideo key={url} src={url} /> : <PickYourCopy source={source} onPicked={bump} />;
    }
    case 'stream':
      return <BroadcastView key={source.streamId} source={source} />;
  }
}
