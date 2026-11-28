import { acceptCall, declineCall } from '../call/callManager';
import { useStore } from '../lib/store';
import { Avatar } from './Avatar';
import { IconHangUp, IconVideo } from './Icons';

export function IncomingCall() {
  const incoming = useStore((s) => s.incoming);
  if (!incoming) return null;
  const watch = incoming.mode === 'watch';
  return (
    <div className="incoming" role="alertdialog" aria-label={`Incoming call from ${incoming.from.name}`}>
      <div className="incoming-card">
        <div className="incoming-pulse">
          <Avatar user={incoming.from} size={104} />
        </div>
        <h2>{incoming.from.name}</h2>
        <p>{watch ? 'wants to watch something with you 🍿' : 'Video call…'}</p>
        <div className="incoming-actions">
          <div>
            <button className="ctl end big" onClick={declineCall} aria-label="Decline">
              <IconHangUp />
            </button>
            <span>Decline</span>
          </div>
          <div>
            <button className="ctl accept big" onClick={() => acceptCall()} aria-label="Accept">
              <IconVideo />
            </button>
            <span>Accept</span>
          </div>
        </div>
      </div>
    </div>
  );
}
