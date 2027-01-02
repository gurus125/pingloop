// Native helpers available inside the PingLoop Android app (see PingLoopNativePlugin.java).
// Resolves to null in a normal browser, or in an older app build without the plugin, so every
// feature built on it simply doesn't appear there.
export interface PingLoopNative {
  biometricStatus(): Promise<{ available: boolean; reason: string }>;
  authenticate(options: { title?: string; subtitle?: string }): Promise<{ ok: boolean }>;
  setSecureScreen(options: { enabled: boolean }): Promise<void>;
  pushConfigured(): Promise<{ configured: boolean }>;
}

declare global {
  interface Window {
    /** End-to-end tests stand in for the native plugin with this. */
    __pingloopNativeMock?: PingLoopNative;
  }
}

let plugin: Promise<PingLoopNative | null> | null = null;

export function nativeHelpers(): Promise<PingLoopNative | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (window.__pingloopNativeMock) return Promise.resolve(window.__pingloopNativeMock);
  plugin ??= import("@capacitor/core")
    .then(({ Capacitor, registerPlugin }) =>
      Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("PingLoopNative") ? registerPlugin<PingLoopNative>("PingLoopNative") : null,
    )
    .catch(() => null);
  return plugin;
}

export const APP_LOCK_KEY = "pl_app_lock";
