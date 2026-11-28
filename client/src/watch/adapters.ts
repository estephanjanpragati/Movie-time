// A tiny common interface over the YouTube player and a plain <video> element,
// so the sync logic doesn't care which one is playing.

export type PlayerEvent = 'play' | 'pause' | 'seek' | 'ready';

export interface PlayerAdapter {
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  time(): number;
  playing(): boolean;
  /** Stalled waiting for data (don't treat the lag as a user seek). */
  buffering(): boolean;
  ready(): boolean;
  onEvent(cb: (e: PlayerEvent) => void): void;
  destroy(): void;
}

export function videoAdapter(el: HTMLVideoElement): PlayerAdapter {
  let listener: (e: PlayerEvent) => void = () => {};
  const on = (name: string, e: PlayerEvent) => {
    const fn = () => listener(e);
    el.addEventListener(name, fn);
    return () => el.removeEventListener(name, fn);
  };
  const offs = [on('play', 'play'), on('pause', 'pause'), on('seeked', 'seek'), on('loadedmetadata', 'ready')];
  return {
    play: () => el.play(),
    pause: () => el.pause(),
    seek: (t) => {
      el.currentTime = t;
    },
    time: () => el.currentTime || 0,
    playing: () => !el.paused && !el.ended,
    buffering: () => el.readyState < 3 || el.seeking,
    ready: () => el.readyState >= 1,
    onEvent: (cb) => {
      listener = cb;
    },
    destroy: () => offs.forEach((off) => off()),
  };
}

// ---------------------------------------------------------------- YouTube

/* Minimal typing for the bits of the IFrame API we use. */
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getPlayerState(): number;
  getVideoData?(): { title?: string };
  getIframe?(): HTMLIFrameElement;
  destroy(): void;
}
declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: unknown) => YTPlayer; PlayerState: Record<string, number> };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<void> | null = null;
function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  apiPromise ||= new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      apiPromise = null;
      reject(new Error("Couldn't load YouTube"));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

const YT_PLAYING = 1;
const YT_PAUSED = 2;
const YT_BUFFERING = 3;
const YT_ENDED = 0;

export async function youtubeAdapter(
  host: HTMLElement,
  videoId: string,
  onTitle?: (title: string) => void,
  onError?: (message: string) => void,
): Promise<PlayerAdapter> {
  await loadYouTubeApi();
  const mount = document.createElement('div');
  host.appendChild(mount);

  let listener: (e: PlayerEvent) => void = () => {};
  let isReady = false;
  let lastState = -1;
  let player: YTPlayer;

  await new Promise<void>((resolve) => {
    player = new window.YT!.Player(mount, {
      videoId,
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin },
      events: {
        onReady: () => {
          isReady = true;
          const title = player.getVideoData?.()?.title;
          if (title) onTitle?.(title);
          resolve();
          listener('ready');
        },
        onStateChange: (e: { data: number }) => {
          const prev = lastState;
          lastState = e.data;
          if (e.data === YT_PLAYING) listener(prev === YT_BUFFERING ? 'seek' : 'play');
          else if (e.data === YT_PAUSED || e.data === YT_ENDED) listener('pause');
        },
        onError: (e: { data: number }) => {
          const msg =
            e.data === 101 || e.data === 150
              ? "The owner of this video doesn't allow it to be played in other apps."
              : "YouTube couldn't play this video.";
          onError?.(msg);
          resolve();
        },
      },
    });
  });

  return {
    play: async () => player.playVideo(),
    pause: () => player.pauseVideo(),
    seek: (t) => player.seekTo(t, true),
    time: () => (isReady ? player.getCurrentTime() || 0 : 0),
    playing: () => isReady && player.getPlayerState() === YT_PLAYING,
    buffering: () => isReady && player.getPlayerState() === YT_BUFFERING,
    ready: () => isReady,
    onEvent: (cb) => {
      listener = cb;
    },
    destroy: () => {
      // The API swaps `mount` for an iframe, so remember the iframe to clean up ourselves
      // if destroy() fails. Only our own player goes: the host may hold a newer one.
      let iframe: HTMLIFrameElement | undefined;
      try {
        iframe = player.getIframe?.();
      } catch {
        /* not created */
      }
      try {
        player.destroy();
      } catch {
        /* already gone */
      }
      iframe?.remove();
      mount.remove();
    },
  };
}
