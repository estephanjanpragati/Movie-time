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
console.log('Copied to mobile/www');
