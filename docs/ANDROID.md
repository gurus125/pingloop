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
Push is built on both the server and the app. It switches on when you add a Firebase project:
1. Create a Firebase project and add an Android app with package `app.pingloop.mobile`. Download `google-services.json` into `android/app/`, then rebuild (`npx cap sync android && cd android && ./gradlew assembleRelease`). The Gradle build applies the Google services plugin only when that file exists.
2. On the API, set `FCM_SERVICE_ACCOUNT_JSON`. This is a service account key from Firebase → Project settings → Service accounts, as raw JSON or base64.

What the app does (`src/components/app/push-registrar.tsx`):
- It first checks, through the native `PingLoopNative.pushConfigured()`, that the build contains a Firebase project. Without one it never calls push registration. That is why the shipped debug APK, which has no `google-services.json`, runs safely with push switched off.
- A card on the dashboard asks for notification permission (Android 13+). The system dialog never appears uninvited, and "Not now" is remembered.
- Once permission is granted, the token is re-registered with `POST /api/devices` on every start, because tokens rotate.
- Tapping a reply notification opens that loop (`data.url`). Only same-site paths are followed.

The server side is tested against fake Google OAuth and FCM servers. **End to end with a real Firebase project is untested here.** Check it on a device with the manual test plan.

## App lock (fingerprint / face / PIN)
Turn it on in **Settings → Security → App lock**. It appears only in the Android app, and only when the phone has a screen lock.
- PingLoop asks for your fingerprint, face or device PIN when you open the app, and again after more than a minute in the background. A quick trip to another app doesn't re-prompt.
- The screen is covered the moment the app goes to the background. With the lock on, `FLAG_SECURE` also hides PingLoop in Recents and blocks screenshots.
- Native side: `PingLoopNativePlugin.java`, using AndroidX `BiometricPrompt` with `BIOMETRIC_STRONG | DEVICE_CREDENTIAL` on Android 11+ and `BIOMETRIC_WEAK | DEVICE_CREDENTIAL` on Android 8–10.
- This is a privacy lock for an unlocked phone, not encryption. Your session stays signed in. To cut off a lost phone, use Settings → Security → sign out other devices.

Manual check: turn the lock on, close the app from Recents, reopen, cancel the prompt (it stays locked), then unlock. Switch apps for 10 seconds (no prompt), then for 2 minutes (prompt).
