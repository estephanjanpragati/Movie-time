// Adds camera / microphone permissions to the native projects that `cap add` generated.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- Android
const manifest = path.join(mobile, 'android/app/src/main/AndroidManifest.xml');
if (fs.existsSync(manifest)) {
  let xml = fs.readFileSync(manifest, 'utf8');
  const lines = [
    '<uses-permission android:name="android.permission.CAMERA" />',
    '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
    '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
    '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
    '<uses-feature android:name="android.hardware.camera" android:required="false" />',
    '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
  ].filter((l) => !xml.includes(l.match(/name="([^"]+)"/)[1]));
  if (lines.length) {
    xml = xml.replace('</manifest>', `    ${lines.join('\n    ')}\n</manifest>`);
    fs.writeFileSync(manifest, xml);
    console.log(`Android: added ${lines.length} permission line(s)`);
  } else console.log('Android: permissions already present');
}

// ---- iOS
const plist = path.join(mobile, 'ios/App/App/Info.plist');
if (fs.existsSync(plist)) {
  let xml = fs.readFileSync(plist, 'utf8');
  const entries = {
    NSCameraUsageDescription: 'Movie Time uses your camera so you can see each other on video calls.',
    NSMicrophoneUsageDescription: 'Movie Time uses your microphone so you can talk on calls.',
  };
  let added = 0;
  for (const [key, value] of Object.entries(entries)) {
    if (xml.includes(`<key>${key}</key>`)) continue;
    xml = xml.replace(/<dict>/, `<dict>\n\t<key>${key}</key>\n\t<string>${value}</string>`);
    added++;
  }
  // Keep call audio going when the screen locks. (Not "voip": Apple rejects apps that declare it
  // without CallKit/PushKit, which this app doesn't use.)
  if (!xml.includes('<key>UIBackgroundModes</key>')) {
    xml = xml.replace(/<dict>/, '<dict>\n\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>audio</string>\n\t</array>');
    added++;
  }
  fs.writeFileSync(plist, xml);
  console.log(`iOS: added ${added} Info.plist entr${added === 1 ? 'y' : 'ies'}`);
}
