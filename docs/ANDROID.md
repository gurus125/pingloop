# Android app

## Build modes
- **Connect screen** (default; used for `dist/PingLoop-debug.apk`): the first launch asks for the server URL.
- **Production**: `CAP_SERVER_URL=https://app.yourdomain.com npx cap sync android` bakes in the URL.

App Links host: `./gradlew assembleRelease -PappLinkHost=app.yourdomain.com`, or the `APP_LINK_HOST` environment variable. Serve `https://app.yourdomain.com/.well-known/assetlinks.json` by setting `ANDROID_SHA256_CERT_FINGERPRINTS` on the web app; get the fingerprint with `keytool -list -v -keystore pingloop-release.jks`.

The version comes from `package.json`: `versionName` is `x.y.z` and `versionCode` is `x*10000 + y*100 + z`. Bump `package.json` for each release.

## Manual test plan (run on a device or emulator before each release)
This build environment has no Android emulator (no KVM), so this checklist hasn't been run yet.
1. Install: `adb install -r dist/PingLoop-debug.apk`. The launcher shows the PingLoop icon; the splash appears and then the connect screen.
2. Enter an unreachable URL: an error appears. Enter your server (same Wi-Fi LAN IP for a dev server): the login screen loads.
3. Sign up and sign in; create a loop with the DONE button; the thread shows a simulated message within about 10 s.
4. **Back button**: from a loop it goes back to the list; from the Home tab it exits the app.
5. **Keyboard**: in the composer, the DONE button stays visible above the keyboard (adjustResize).
6. **Dark mode**: switch the system theme; the status bar icons stay legible.
7. **Offline**: turn on airplane mode and relaunch; the offline/connect screen shows "You're offline". Reconnect and retry.
8. **Share target**: share text from Chrome or Notes, choose PingLoop, and the composer opens with the text prefilled.
9. **App Links** (production build): tap `https://app.yourdomain.com/loops/<id>` in Gmail and it opens in the app.
10. Kill the app, then check from the web that loops keep sending (they run on the server).
11. **Settings → App server → Change** returns to the connect screen.

## Play Store checklist
- A signed AAB from `./gradlew bundleRelease` (the keystore is described in the README). Enroll in Play App Signing.
- Listing: app name "PingLoop", short description "One touch. Every follow-up handled.", a 512×512 icon (`assets/icon-only.png`, resized), a 1024×500 feature graphic, and 4–8 phone screenshots.
- Privacy policy URL: `https://app.yourdomain.com/privacy`.
- **Data safety**: collects email, name, contacts' phone numbers and emails, and messages (app functionality); data is encrypted in transit; users can request deletion (in-app, Settings → Delete account).
- Target API level: 37 (current Capacitor template). Content rating questionnaire: business/productivity.

## Push notifications (reply alerts)
The server side is done: device registration (`POST /api/devices`), an FCM HTTP v1 sender, and a notification when a contact replies. Tested against fake Google OAuth and FCM servers. To turn it on:
1. Create a Firebase project, add an Android app with package `app.pingloop.mobile`, and download `google-services.json` into `android/app/`.
2. Add the plugin: run `npm i @capacitor/push-notifications`, then `npx cap sync android`. The Capacitor Android template applies the Google services Gradle plugin when `google-services.json` is present.
3. Register the token in the web app (for example in `src/components/native-bridge.tsx`): call `PushNotifications.requestPermissions()`, then `register()`, and on `registration` POST `{ token, platform: "android" }` to `/api/devices`. On `pushNotificationActionPerformed`, navigate to `notification.data.url`.
4. On the API, set `FCM_SERVICE_ACCOUNT_JSON` (a service account key from Firebase → Project settings → Service accounts, as raw JSON or base64).

Without a `google-services.json` the plugin would crash the app, which is why the shipped APK doesn't include it.
