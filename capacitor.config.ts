import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The Android app is a native shell around the deployed PingLoop web app, so the
 * website and the APK share one backend, one database and the same accounts.
 *
 *   CAP_SERVER_URL=https://your-domain.com npx cap sync android
 *
 * For an emulator against a local dev server use http://10.0.2.2:3000.
 * If the server is unreachable, the bundled offline screen in ./mobile-shell is shown.
 */
const serverUrl = process.env.CAP_SERVER_URL ?? "https://pingloop.example.com";
const cleartext = serverUrl.startsWith("http://");

const config: CapacitorConfig = {
  appId: "app.pingloop.mobile",
  appName: "PingLoop",
  webDir: "mobile-shell",
  server: {
    url: serverUrl,
    cleartext,
    androidScheme: "https",
    errorPath: "offline.html",
  },
  android: {
    allowMixedContent: cleartext,
    backgroundColor: "#0f8f66",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: "#0f8f66",
      androidScaleType: "CENTER_CROP",
      showSpinner: false,
    },
    StatusBar: {
      overlaysWebView: false,
      style: "DEFAULT",
    },
  },
};

export default config;
