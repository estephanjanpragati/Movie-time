// Ring tones made with Web Audio, so there are no sound files to ship.

let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

function audio() {
  ctx ||= new AudioContext();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(freqs: number[], start: number, length: number, gain = 0.12) {
  const ac = audio();
  const g = ac.createGain();
  g.gain.setValueAtTime(0, ac.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, ac.currentTime + start + 0.02);
  g.gain.setValueAtTime(gain, ac.currentTime + start + length - 0.05);
  g.gain.linearRampToValueAtTime(0, ac.currentTime + start + length);
  g.connect(ac.destination);
  for (const f of freqs) {
    const o = ac.createOscillator();
    o.type = 'sine';
    o.frequency.value = f;
    o.connect(g);
    o.start(ac.currentTime + start);
    o.stop(ac.currentTime + start + length);
  }
}

/** Incoming call: a bright little two-note chime, repeating. */
export function startRingtone() {
  stopRinging();
  const play = () => {
    tone([659.25, 987.77], 0, 0.22);
    tone([783.99, 1174.66], 0.26, 0.32);
    tone([659.25, 987.77], 1.0, 0.22);
    tone([783.99, 1174.66], 1.26, 0.32);
  };
  try {
    play();
    timer = setInterval(play, 3000);
  } catch {
    /* audio blocked until the user taps something */
  }
  if ('vibrate' in navigator) navigator.vibrate?.([400, 200, 400]);
}

/** Outgoing call: the soft "it's ringing" tone. */
export function startRingback() {
  stopRinging();
  const play = () => tone([440, 480], 0, 1.2, 0.05);
  try {
    play();
    timer = setInterval(play, 3500);
  } catch {
    /* ignore */
  }
}

export function stopRinging() {
  clearInterval(timer);
  timer = undefined;
  if ('vibrate' in navigator) navigator.vibrate?.(0);
}

/** Unlock audio on the first tap so the ringtone can play later (iOS/Safari). */
export function primeAudio() {
  try {
    audio();
  } catch {
    /* ignore */
  }
}
