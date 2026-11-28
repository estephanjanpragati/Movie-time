import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Installable app + offline shell (web only; Electron/Capacitor ship their own files).
// Also the push receiver that makes calls ring while the app is closed.
const wrapped = /electron/i.test(navigator.userAgent) || 'Capacitor' in window;
if ('serviceWorker' in navigator && import.meta.env.PROD && window.isSecureContext && !wrapped) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
