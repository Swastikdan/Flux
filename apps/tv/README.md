# Flux for Android TV and Fire TV

Native Kotlin + Compose for TV client. It only talks to a paired Flux Server
(or, in **Online** mode, TMDB + the Vidy embed, like the mobile app) — no local
library. Media3 plays server files directly; the online player is a WebView.

Build from this folder (JDK 17, Android SDK with platform 37.2):

```bash
./gradlew :app:assembleRelease
```

The **TV build, lint, and tests** check runs on pull requests. Run the same
validation locally with `./gradlew :app:testDebugUnitTest :app:lintRelease
:app:assembleRelease`. The tests run on the JVM and need no emulator or
server credentials.

The release APK (`app/build/outputs/apk/release/`) is R8-shrunk and signed with
`apps/tv/preview.keystore`, so it sideloads on Fire TV (`adb install`).
The TMDB token comes from `TMDB_TOKEN` (env or the repo's `.env`).
UI icons are generated from the shared Keyline set with
`bun apps/tv/tools/extract-icons.ts` from the repo root.

- Servers on the same network appear on the connect screen (`_flux._tcp`).
- Flux Server's LAN certificate is trusted after you confirm its SHA-256
  fingerprint once; cleartext stays disabled.
- Devices under ~2 GB RAM get smaller image caches, RGB_565 artwork, a
  48 MB playback buffer and no screen transitions.
