import type { WatchSource } from '../lib/types';

function youtubeId(url: URL): string | null {
  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') return url.pathname.slice(1).split('/')[0] || null;
  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    if (url.searchParams.get('v')) return url.searchParams.get('v');
    const m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{6,})/);
    if (m) return m[1];
  }
  return null;
}

/** Turn whatever the user pasted into something we can play in sync. */
export function parseLink(input: string): WatchSource | { error: string } {
  const text = input.trim();
  if (!text) return { error: 'Paste a link first' };
  if (/^[\w-]{11}$/.test(text)) return { kind: 'youtube', videoId: text, title: 'YouTube video' };

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { error: "That doesn't look like a link" };
  }

  const yt = youtubeId(url);
  if (yt) return { kind: 'youtube', videoId: yt, title: 'YouTube video' };

  const host = url.hostname.replace(/^www\./, '');
  // Dropbox share links: ask for the raw file.
  if (host === 'dropbox.com' || host.endsWith('.dropbox.com')) {
    url.searchParams.delete('dl');
    url.searchParams.set('raw', '1');
  }
  // Google Drive share links: use the direct download URL (works for files shared "Anyone with the link").
  if (host === 'drive.google.com') {
    const m = url.pathname.match(/\/file\/d\/([\w-]+)/);
    const fileId = m?.[1] || url.searchParams.get('id');
    if (fileId) {
      return {
        kind: 'url',
        url: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`,
        title: 'Google Drive video',
      };
    }
  }

  const file = decodeURIComponent(url.pathname.split('/').pop() || '');
  return { kind: 'url', url: url.toString(), title: file && /\.\w{2,4}$/.test(file) ? file : host };
}

export function prettyTitle(name: string) {
  return name
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/[._]+/g, ' ')
    .trim();
}
