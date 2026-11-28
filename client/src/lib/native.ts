// Access to the Capacitor phone app's native plugins, without bundling Capacitor into the web app.
// Inside the Android/iOS app, Capacitor injects `window.Capacitor` with every installed plugin;
// on the web these helpers return null and the browser APIs are used instead.

/* eslint-disable @typescript-eslint/no-explicit-any */
interface CapacitorGlobal {
  isNativePlatform?(): boolean;
  getPlatform?(): string;
  isPluginAvailable?(name: string): boolean;
  Plugins: Record<string, any>;
}

const cap = () => (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;

export const isNativeApp = () => !!cap()?.isNativePlatform?.();

/** 'android' | 'ios' in the phone app, 'web' otherwise. */
export const nativePlatform = () => (isNativeApp() ? cap()?.getPlatform?.() || 'web' : 'web');

/** A native plugin, or null when it isn't installed / we're on the web. */
export function nativePlugin<T = any>(name: string): T | null {
  const c = cap();
  if (!c?.isNativePlatform?.() || !c.isPluginAvailable?.(name)) return null;
  return (c.Plugins[name] as T) || null;
}
