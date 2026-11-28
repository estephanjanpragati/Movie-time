# Movie Time

A simple app for couples in a long-distance relationship. **Chat like you do on WhatsApp or Instagram, start a video call with one tap, and watch the same video at the same moment while still seeing each other's faces.**

It runs on phones (Android, iPhone) and computers (Windows, macOS, Linux) from one codebase.

| Chats | Watching together (phone) | Incoming call |
| --- | --- | --- |
| <img src="docs/chat-phone.jpg" width="240"> | <img src="docs/watching-phone.jpg" width="240"> | <img src="docs/incoming-phone.jpg" width="240"> |

<img src="docs/watching-desktop.jpg" width="820" alt="Watching together on desktop with the chat open">

## Why not just use a watch-party app?

Watch-party apps like Rave sync the video and give you text and **voice** chat. For couples that isn't enough: you want to *see* each other while you watch. Movie Time is built around that:

| | Rave-style apps | Movie Time |
| --- | --- | --- |
| Synced playback | ✅ | ✅ |
| Text chat | ✅ (in the room) | ✅ A full messenger: history, “Seen”, typing, big emoji |
| Voice | ✅ | ✅ |
| **Face-to-face video while watching** | ❌ | ✅ Your faces stay on screen beside the movie |
| Public rooms, strangers, feeds | ✅ | ❌ On purpose: it's just the two of you |
| Signup | Account / social login | Type your name, swap a 6-letter code |

## Features

- **Chat**: real-time messages, typing indicator, “Seen” receipts, unread badges, online / last seen, a one-tap ❤️ button, quick emoji, big emoji-only messages, and call history in the conversation.
- **Video calls**: one tap from the chat. Mute, camera on/off, switch front/back camera. Ringtone, accept/decline, “missed call”, and automatic reconnect if the network blips. Video and audio go **directly between your two devices** (WebRTC); the server never sees them.
- **Watch together** (the 📺 button), from four sources:
  - **YouTube** or any **direct video link** (.mp4/.webm, plus Dropbox and Google Drive share links)
  - **We both have the file**: each of you picks your own copy, so it plays at full quality, perfectly in sync
  - **Stream a file from this device**: only one of you has the movie? It plays on that device and streams live to the other
  - **Share my screen** (computers): for anything else, in a tab or an app
- **Real sync**: play, pause and seek on either side and the other follows. Small drift is corrected silently while playing, and paused frames line up exactly. If a browser blocks autoplay, a “Tap to join playback” button appears.
- **Reactions**: ❤️ 😂 😮 😭 🔥 😘 float up on both screens.
- **Chat while watching**: a side panel on computers, a bottom sheet on phones.
- **Layouts**: on a phone held upright, the movie sits on top and your two faces fill the space below. Sideways, or on a computer, the movie fills the screen and the faces sit at the side.
- Light and dark mode, installable as an app (PWA), and notifications for messages and calls while the app is in the background.

## How it works

```
 phone / laptop (React app)                 server (Node + Socket.IO)
 ┌──────────────────────────┐   messages,   ┌──────────────────────────┐
 │ chat UI · call · player  │◄─ call setup ─►│ users · pairing · chat   │
 └────────────┬─────────────┘   & sync events│ history (JSON file)      │
              │                              └──────────────────────────┘
              │ camera, mic, screen / file stream: peer-to-peer (WebRTC)
              ▼
 partner's phone / laptop
```

**Sync:** the shared state is `{ playing, position, updatedAt }` stamped with the server's clock. Each device works out its offset to the server clock when it connects. To find where the movie *should* be, it computes `position + (now − updatedAt)`. When you press play, pause or seek, your device sends a new state and your partner's device jumps to it. The app keeps track of which player events it caused itself, so applying a remote change never gets echoed back.

## Run it on your computer

Requires Node.js 20+.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173 in two different browsers (or one normal window and one private window), sign in as two people, and pair them with the code.

Production build (the server also serves the web app):

```bash
npm run build
```

```bash
npm start
```

That serves everything on http://localhost:3001.

Tests:

```bash
npm test
```

## Put it online (needed for phones)

Browsers only allow the camera and microphone on **https** (or localhost), so deploy the server somewhere with https. Any Node host works (Render, Railway, Fly.io, a VPS behind Caddy/nginx), or use the Docker image:

```bash
docker build -t movie-time .
```

```bash
docker run -p 3001:3001 -v movie-time-data:/data movie-time
```

For a quick test from your phone, a tunnel such as `cloudflared tunnel --url http://localhost:3001` gives you a temporary https address.

| Environment variable | What it does |
| --- | --- |
| `PORT` | Port to listen on (default `3001`) |
| `DATA_FILE` | Where users and messages are stored (default `server/data/db.json`) |
| `TRUST_PROXY` | Which proxies to trust for the visitor's real address. The default trusts proxies on private networks, which covers Render, Fly.io and a local nginx. If every visitor hits the sign-up limit at once, your host's proxy is on a public address: set this to the number of proxies in front of the app (usually `1`). Also accepts `true`, `false`, or a list of addresses. |
| `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | A TURN relay. **Recommended:** without one, some calls on mobile data or strict Wi-Fi won't connect. Coturn, Twilio, Cloudflare Calls or Metered all work. `TURN_URL` may hold several URLs, comma-separated. |
| `ICE_SERVERS` | Or give the full WebRTC `iceServers` JSON yourself |

## Phone app

**Easiest:** open your https address on the phone and install it.
- **Android (Chrome):** menu ⋮ → *Install app*.
- **iPhone (Safari):** Share → *Add to Home Screen*.

It then opens full-screen with its own icon, like a native app.

**Store builds (Capacitor):** put your server address in `mobile/app.config.json`, then:

```bash
cd mobile && npm install
```

```bash
npm run add:android
```

```bash
npm run android
```

For iPhone, use `npm run add:ios` and then `npm run ios` (needs a Mac with Xcode). The scripts build the web app for your server, create the native project, and add the camera, microphone and notification permissions. After later changes, run `npm run sync`.

The phone app also uses three Capacitor plugins:
- **App:** the Android back button closes sheets and chats, does nothing during a call, and sends the app to the background from the chat list instead of quitting.
- **Share:** "Share code" opens the phone's share sheet.
- **Local Notifications:** messages and calls show notifications while the app is in the background.

## Desktop app

The desktop app is a small Electron window around your deployed app. It adds camera, mic and screen-share permissions and opens other links in the normal browser.

1. Put your server address in `desktop/config.json`.
2. Then:

```bash
cd desktop && npm install
```

```bash
npm start
```

To build an installer (`.exe`, `.dmg` or `.AppImage`):

```bash
npm run dist
```

## Good to know

- **Netflix, Prime Video, Disney+ etc.** use DRM, which blocks other apps from syncing them and turns screen shares black. This affects every watch-party app; Rave works around it by having each person log into their own account inside its built-in browser. Here, use YouTube, your own files, or links.
- **Echo:** the movie's sound can leak into your microphone. Earphones give the best experience.
- **YouTube inside the store builds:** some videos refuse to play outside youtube.com. The iPhone app runs from a `capacitor://` address, which YouTube may refuse to play; this hasn't been tested on a real iPhone yet. If it fails, the fix is to host the YouTube player on a small page on your own server and embed that page instead.
- **Calls in the background:** when the phone app goes to the background mid-call, Android may cut off the camera and microphone, and iOS suspends the app after a short while. Keeping a call alive in the background needs native call support (a foreground service on Android, CallKit on iOS).
- **Abuse limits:** each network can create 20 accounts an hour. Each person, and each network, gets 10 invite-code attempts per 15 minutes, so codes can't be guessed. An IPv6 network counts as its whole /64 block, so switching addresses doesn't get around the limit.
- **Storage:** messages live in one JSON file, which is fine for one server and a handful of couples. Swap `server/src/store.js` for Postgres or SQLite before scaling up.
- **Notifications** only arrive while the app is open or in the background. On iPhone that's only a short while, because iOS suspends background apps. Notifications for a fully closed app, including ringing for incoming calls, need a push service (FCM/APNs). That's the natural next step.

## Project layout

```
server/   Node + Express + Socket.IO: accounts, pairing codes, chat, call signalling, watch sync
client/   React + TypeScript web app (also the PWA)
  src/components/   chat list, conversation, call screen, sheets
  src/call/         WebRTC call manager, ringtones
  src/watch/        player adapters (YouTube / <video>), sync hook, source picker
desktop/  Electron wrapper for Windows / macOS / Linux
mobile/   Capacitor wrapper for Android / iOS
```
