import { useState, type FormEvent } from 'react';
import { canStreamFile, loadWatch, shareScreen, streamFile } from '../call/callManager';
import { IconCast, IconFile, IconScreen, IconYouTube } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { rememberLocalFile } from './localFiles';
import { parseLink, prettyTitle } from './sources';

export function WatchPicker({ onClose }: { onClose: () => void }) {
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const canShare = !!navigator.mediaDevices?.getDisplayMedia && matchMedia('(pointer: fine)').matches;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseLink(link);
    if ('error' in parsed) return setError(parsed.error);
    loadWatch(parsed);
    onClose();
  };

  return (
    <Sheet title="What are we watching?" onClose={onClose}>
      <form className="watch-link" onSubmit={submit}>
        <div className="input-with-icon">
          <IconYouTube size={20} />
          <input
            className="input"
            placeholder="Paste a YouTube or video link"
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              setError('');
            }}
            inputMode="url"
            autoFocus
            aria-label="Video link"
          />
        </div>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={!link.trim()}>
          Play for both of us
        </button>
        <p className="muted tiny">YouTube, or a direct .mp4 / .webm link. Dropbox and Google Drive share links work too.</p>
      </form>

      <div className="or">
        <span>or</span>
      </div>

      <div className="watch-options">
        <label className="option">
          <span className="option-icon">
            <IconFile />
          </span>
          <span className="option-text">
            <strong>We both have the file</strong>
            <span className="muted small">Each of you picks your copy. Full quality, perfectly in sync.</span>
          </span>
          <input
            type="file"
            accept="video/*,.mkv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const source = { kind: 'file' as const, name: f.name, size: f.size, title: prettyTitle(f.name) };
              rememberLocalFile(source, f);
              loadWatch(source);
              onClose();
            }}
          />
        </label>

        {canStreamFile() && (
          <label className="option">
            <span className="option-icon">
              <IconCast />
            </span>
            <span className="option-text">
              <strong>Stream a file from this device</strong>
              <span className="muted small">Only you have the movie? Play it here and they watch live.</span>
            </span>
            <input
              type="file"
              accept="video/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                streamFile(f, prettyTitle(f.name));
                onClose();
              }}
            />
          </label>
        )}

        {canShare && (
          <button
            className="option"
            onClick={() => {
              onClose();
              shareScreen();
            }}
          >
            <span className="option-icon">
              <IconScreen />
            </span>
            <span className="option-text">
              <strong>Share my screen</strong>
              <span className="muted small">Show a tab or app. Tick “share audio” so they hear it too.</span>
            </span>
          </button>
        )}
      </div>
    </Sheet>
  );
}
