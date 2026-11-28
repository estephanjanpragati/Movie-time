// Builds the web client pointed at your deployed server and copies it into www/ for Capacitor.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const client = path.resolve(mobile, '../client');
const { serverUrl } = JSON.parse(fs.readFileSync(path.join(mobile, 'app.config.json'), 'utf8'));
const url = process.env.SERVER_URL || serverUrl;

if (!url || url.includes('example.com')) {
  console.error('Set your server address in mobile/app.config.json (or SERVER_URL=...) first.');
  process.exit(1);
}
if (!url.startsWith('https://')) {
  console.warn(`Warning: ${url} is not https. Phones only allow camera/mic and secure sockets over https.`);
}

console.log(`Building web app for ${url} …`);
execSync('npm run build', { cwd: client, stdio: 'inherit', env: { ...process.env, VITE_SERVER_URL: url } });

const www = path.join(mobile, 'www');
fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(path.join(client, 'dist'), www, { recursive: true });
fs.rmSync(path.join(www, 'test.mp4'), { force: true });
// iOS installs this as the incoming-call sound (Library/Sounds) on first launch.
fs.copyFileSync(path.join(mobile, 'resources/ringtone.caf'), path.join(www, 'ringtone.caf'));
// Android must not start Firebase without its config file (that would crash the app).
const fcm = fs.existsSync(path.join(mobile, 'google-services.json'));
fs.writeFileSync(path.join(www, 'native.json'), JSON.stringify({ fcm }));
console.log(`Copied to mobile/www (Android push: ${fcm ? 'on' : 'off until google-services.json is added'})`);
