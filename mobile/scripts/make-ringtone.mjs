// Synthesizes the app's own ringtone (no third-party audio) and converts it for each platform:
//   resources/ringtone.ogg  Android notification channel sound (res/raw)
//   resources/ringtone.caf  iOS notification sound (must be under 30 s)
// Needs ffmpeg. Run: node scripts/make-ringtone.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../resources');
const RATE = 22050;
const SECONDS = 25;
const samples = new Float32Array(RATE * SECONDS);

// Two-note chime (E5+B5, then G5+D6), twice per ring, a ring every 3 seconds.
function chord(freqs, start, length, gain = 0.28) {
  const s0 = Math.floor(start * RATE);
  const n = Math.floor(length * RATE);
  for (let i = 0; i < n && s0 + i < samples.length; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.015) * Math.exp(-3.2 * t); // quick attack, bell-like decay
    let v = 0;
    for (const f of freqs) v += Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t);
    samples[s0 + i] += (gain * env * v) / freqs.length;
  }
}
for (let ring = 0; ring * 3 < SECONDS - 1; ring++) {
  const t = ring * 3;
  chord([659.25, 987.77], t, 0.6);
  chord([783.99, 1174.66], t + 0.28, 0.9);
  chord([659.25, 987.77], t + 1.0, 0.6);
  chord([783.99, 1174.66], t + 1.28, 0.9);
}

// 16-bit PCM WAV
const pcm = Buffer.alloc(samples.length * 2);
samples.forEach((v, i) => pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + pcm.length, 4);
header.write('WAVEfmt ', 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(1, 22);
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28);
header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(pcm.length, 40);
const wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ring-')), 'ringtone.wav');
fs.writeFileSync(wav, Buffer.concat([header, pcm]));

fs.mkdirSync(out, { recursive: true });
const ff = (...args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, ...args], { stdio: 'inherit' });
ff('-c:a', 'libvorbis', '-q:a', '3', path.join(out, 'ringtone.ogg'));
ff('-ar', '16000', '-c:a', 'adpcm_ima_qt', '-f', 'caf', path.join(out, 'ringtone.caf'));
console.log('Wrote resources/ringtone.ogg and resources/ringtone.caf');
