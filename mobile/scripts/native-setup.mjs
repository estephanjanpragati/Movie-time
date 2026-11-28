// Prepares the native projects that `cap add` generated (safe to run again after every sync):
//  - camera / microphone / notification permissions
//  - the ringtone for incoming-call notifications
//  - push notifications: Firebase config on Android, device-token forwarding on iOS
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resources = path.join(mobile, 'resources');

// ---------------------------------------------------------------- Android
const androidApp = path.join(mobile, 'android/app');
if (fs.existsSync(androidApp)) {
  const manifest = path.join(androidApp, 'src/main/AndroidManifest.xml');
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
  }
  console.log(`Android: permissions ${lines.length ? `added (${lines.length})` : 'already present'}`);

  // Ringtone for the "Calls" notification channel.
  const raw = path.join(androidApp, 'src/main/res/raw');
  fs.mkdirSync(raw, { recursive: true });
  fs.copyFileSync(path.join(resources, 'ringtone.ogg'), path.join(raw, 'ringtone.ogg'));
  console.log('Android: call ringtone installed');

  // Firebase: Capacitor's build applies the google-services plugin once this file is present.
  const gs = path.join(mobile, 'google-services.json');
  if (fs.existsSync(gs)) {
    fs.copyFileSync(gs, path.join(androidApp, 'google-services.json'));
    console.log('Android: google-services.json installed (push notifications on)');
  } else {
    console.log('Android: no mobile/google-services.json yet, so push notifications are off (see README)');
  }
}

// ---------------------------------------------------------------- iOS
const iosApp = path.join(mobile, 'ios/App/App');
if (fs.existsSync(iosApp)) {
  const plist = path.join(iosApp, 'Info.plist');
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
  console.log(`iOS: Info.plist ${added ? `updated (${added})` : 'already set up'}`);

  // Push: hand the APNs device token to Capacitor (its template leaves this out).
  const delegate = path.join(iosApp, 'AppDelegate.swift');
  let swift = fs.readFileSync(delegate, 'utf8');
  if (!swift.includes('capacitorDidRegisterForRemoteNotifications')) {
    const methods = `
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
`;
    const end = swift.lastIndexOf('}');
    swift = `${swift.slice(0, end)}${methods}${swift.slice(end)}`;
    fs.writeFileSync(delegate, swift);
    console.log('iOS: push token forwarding added to AppDelegate.swift');
  }
  console.log('iOS: in Xcode, add the "Push Notifications" capability (Signing & Capabilities) to receive calls while closed');
}
