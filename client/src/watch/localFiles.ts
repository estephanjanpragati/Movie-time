import type { WatchSource } from '../lib/types';

// Object URLs for files picked on this device, keyed by the watch source they belong to.
const urls = new Map<string, string>();

const key = (s: Extract<WatchSource, { kind: 'file' }>) => `${s.name}:${s.size}`;

export function rememberLocalFile(source: Extract<WatchSource, { kind: 'file' }>, file: File) {
  const k = key(source);
  const old = urls.get(k);
  if (old) URL.revokeObjectURL(old);
  urls.set(k, URL.createObjectURL(file));
}

export function localFileFor(source: Extract<WatchSource, { kind: 'file' }>) {
  return urls.get(key(source)) || null;
}
