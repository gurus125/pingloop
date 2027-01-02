import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The Android app is a native shell around the deployed PingLoop web app, so the
 * website and the APK share one backend, one database and the same accounts.
 *
 * Two build modes:
 *  1. Production (recommended): bake in your deployment URL
 *       CAP_SERVER_URL=https://app.yourdomain.com npx cap sync android
 *  2. Connect screen (default when CAP_SERVER_URL is unset): the app opens a bundled
 *     screen (mobile-shell/index.html) that asks for the server URL once and remembers it.
 *     Handy for testing against a LAN dev server, e.g. http://192.168.1.20:3000.
 */
const serverUrl = process.env.CAP_SERVER_URL;
const cleartext = !serverUrl || serverUrl.startsWith("http://");

const config: CapacitorConfig = {
  appId: "app.pingloop.mobile",
  appName: "PingLoop",
  webDir: "mobile-shell",
  server: serverUrl
    ? { url: serverUrl, cleartext, androidScheme: "https", errorPath: "offline.html" }
    : { androidScheme: "https", cleartext: true, allowNavigation: ["*"] },
  android: {
    allowMixedContent: cleartext,
    backgroundColor: "#0f8f66",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: "#0f8f66",
      androidScaleType: "CENTER_CROP",
      showSpinner: false,
    },
    StatusBar: { overlaysWebView: false, style: "DEFAULT" },
  },
};

export default config;
