// Movie Time for Windows / macOS / Linux.
// A thin, locked-down window around the web app, with camera, mic and screen sharing enabled.
const { app, BrowserWindow, desktopCapturer, session, shell } = require('electron');
const path = require('path');
const config = require('./config.json');

const APP_URL = process.env.MOVIE_TIME_URL || config.url;
const appOrigin = new URL(APP_URL).origin;

const ALLOWED = new Set(['media', 'display-capture', 'notifications', 'fullscreen', 'clipboard-sanitized-write', 'screen-wake-lock']);

function offlinePage(message) {
  const html = `<!doctype html><meta charset="utf-8"><title>Movie Time</title>
  <body style="margin:0;height:100vh;display:grid;place-items:center;font:15px system-ui;background:#111015;color:#f3f2f7;text-align:center">
  <div><div style="font-size:44px">📡</div><h2>Can't reach Movie Time</h2>
  <p style="opacity:.7;max-width:340px">${message}</p>
  <button onclick="location.href='${APP_URL}'" style="margin-top:12px;padding:12px 22px;border:0;border-radius:999px;background:#ff3d6e;color:#fff;font-weight:600;cursor:pointer">Try again</button></div>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 380,
    minHeight: 600,
    title: 'Movie Time',
    backgroundColor: '#111015',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });

  win.loadURL(APP_URL);

  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (isMainFrame && url.startsWith(appOrigin)) win.loadURL(offlinePage(`Check your internet connection. (${desc})`));
  });

  // Links to other sites open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(appOrigin) && !url.startsWith('data:')) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
}

app.whenReady().then(() => {
  const ses = session.defaultSession;
  const fromApp = (wc, origin) => (origin || wc?.getURL() || '').startsWith(appOrigin);

  ses.setPermissionRequestHandler((wc, permission, callback, details) =>
    callback(ALLOWED.has(permission) && fromApp(wc, details.requestingUrl)),
  );
  ses.setPermissionCheckHandler((wc, permission, origin) => ALLOWED.has(permission) && fromApp(wc, origin));

  // "Share my screen": use the OS picker where there is one (macOS), else share the main screen.
  ses.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => callback({ video: sources[0], audio: process.platform === 'win32' ? 'loopback' : undefined }))
        .catch(() => callback({}));
    },
    { useSystemPicker: true },
  );

  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// One window only: a second launch focuses the existing one.
if (!app.requestSingleInstanceLock()) app.quit();
else
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
