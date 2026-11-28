import { useCallback, useEffect, useRef, useState } from 'react';
import { pushWatchState } from '../call/callManager';
import { serverNow } from '../lib/socket';
import { useStore } from '../lib/store';
import type { WatchState } from '../lib/types';
import type { PlayerAdapter, PlayerEvent } from './adapters';

/** Where the shared timeline is right now. */
export function expectedPosition(w: WatchState) {
  return w.position + (w.playing ? Math.max(0, serverNow() - w.updatedAt) / 1000 : 0);
}

const SEEK_THRESHOLD = 0.75; // when applying a remote change while playing
const PAUSED_SEEK_THRESHOLD = 0.25; // paused: line up on the same frame
const USER_SEEK_THRESHOLD = 1.0; // local position this far from the shared timeline = the user moved it
const DRIFT_THRESHOLD = 1.2; // while both are playing
const ECHO_MS = 1500; // how long we wait for the player to echo a change we made

type Echo = 'play' | 'pause' | 'seek';

/**
 * Keeps a player locked to the shared watch state:
 * - local play / pause / seek  -> sent to the partner
 * - partner's play / pause / seek -> applied here
 * - drift while playing -> corrected quietly
 *
 * When we move the player ourselves it fires the same events a person would, so we
 * note which events we caused ("echoes") and swallow exactly those.
 */
export function useWatchSync(adapter: PlayerAdapter | null) {
  const watch = useStore((s) => s.watch);
  const meId = useStore((s) => s.me?.id);
  const [needsTap, setNeedsTap] = useState(false);
  const echoes = useRef({ play: 0, pause: 0, seek: 0, until: 0 });
  const stuckSince = useRef(0);
  const watchRef = useRef(watch);
  watchRef.current = watch;

  const expectEcho = (kind: Echo) => {
    const e = echoes.current;
    if (Date.now() > e.until) e.play = e.pause = e.seek = 0;
    e[kind]++;
    e.until = Date.now() + ECHO_MS;
  };
  const takeEcho = (event: PlayerEvent) => {
    const e = echoes.current;
    if (Date.now() > e.until || event === 'ready') return false;
    if (e[event] > 0) {
      e[event]--;
      return true;
    }
    // YouTube reports a play that had to buffer first as "playing after buffering" (a 'seek').
    if (event === 'seek' && e.play > 0) {
      e.play--;
      return true;
    }
    return false;
  };
  const echoesPending = () => {
    const e = echoes.current;
    return Date.now() < e.until && e.play + e.pause + e.seek > 0;
  };

  const apply = useCallback(
    async (w: WatchState | null) => {
      if (!adapter || !w || !adapter.ready()) return;
      const target = expectedPosition(w);
      if (Math.abs(adapter.time() - target) > (w.playing ? SEEK_THRESHOLD : PAUSED_SEEK_THRESHOLD)) {
        expectEcho('seek');
        adapter.seek(target);
      }
      if (w.playing && !adapter.playing()) {
        expectEcho('play');
        try {
          await adapter.play();
          setNeedsTap(false);
        } catch {
          setNeedsTap(true); // autoplay blocked until the user taps
        }
      } else if (!w.playing && adapter.playing()) {
        expectEcho('pause');
        adapter.pause();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [adapter],
  );

  // Partner changed something (or we just joined): follow it.
  useEffect(() => {
    if (watch && watch.by !== meId) apply(watch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watch?.updatedAt, watch?.playing, watch?.position, apply]);

  // Local player events.
  useEffect(() => {
    if (!adapter) return;
    adapter.onEvent((e) => {
      if (e === 'ready') {
        apply(watchRef.current);
        return;
      }
      if (takeEcho(e)) return;
      const w = watchRef.current;
      if (!w) return;
      const playing = adapter.playing();
      const t = adapter.time();
      if (playing === w.playing && Math.abs(t - expectedPosition(w)) < USER_SEEK_THRESHOLD) return;
      if (playing) setNeedsTap(false);
      pushWatchState(playing, t);
    });
    if (adapter.ready()) apply(watchRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, apply]);

  // Heartbeat: drift correction, scrubbing while paused, blocked autoplay.
  useEffect(() => {
    if (!adapter) return;
    const timer = setInterval(() => {
      const w = watchRef.current;
      if (!w || !adapter.ready() || echoesPending()) return;
      const t = adapter.time();
      const playing = adapter.playing();
      const target = expectedPosition(w);

      if (!w.playing && !playing) {
        stuckSince.current = 0;
        // Scrubbed while paused (YouTube doesn't always fire an event for this).
        if (Math.abs(t - w.position) > USER_SEEK_THRESHOLD && !adapter.buffering()) pushWatchState(false, t);
      } else if (w.playing && playing) {
        stuckSince.current = 0;
        setNeedsTap(false);
        if (!adapter.buffering() && Math.abs(t - target) > DRIFT_THRESHOLD) {
          expectEcho('seek');
          adapter.seek(target);
        }
      } else if (w.playing && !playing) {
        if (adapter.buffering()) return;
        stuckSince.current ||= Date.now();
        if (Date.now() - stuckSince.current > 2500) setNeedsTap(true);
      } else {
        // We're playing but the shared state says paused, and the pause never reached us.
        expectEcho('pause');
        adapter.pause();
      }
    }, 500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter]);

  const resync = useCallback(() => {
    setNeedsTap(false);
    stuckSince.current = 0;
    apply(watchRef.current);
  }, [apply]);

  return { needsTap, resync };
}
