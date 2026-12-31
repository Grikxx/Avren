# Avren music pipeline handoff

## Continuation prompt for the next agent

> Continue from Avren v1.0.4. Review this handoff and the implementation plan before changing the player. Keep music processing on the device, preserve JioSaavn and explicit video selections, and keep the selected Suggestions mix and its order stable across visits. Use synthetic audio and mocked metadata for the regression checks. Record the results here and leave the next concrete step for the following session.

Read `apps/web/AGENTS.md` and the installed Next static export guide for web work. The [plan](README.md), [original audit](audit.md) and [experiments](experiments.md) describe the v1.0.3 baseline. Their line numbers and measurements predate these changes.

## Current changes

- The shared route guard in `apps/api/src/music-routes.ts` keeps the hosted account API from running the music pipeline when `AVREN_API_ONLY=1`. Android and Electron use intercepted `/__avren/` requests. Hosted web uses the signed-in desktop companion on this machine. A localhost installation runs its own resolver. Provider requests still need connectivity. Sign-in, library and listening history sync, social features, cross-device controls and Jam retain their account services.
- `apps/web/lib/device-music.ts`, `device-deezer.ts`, `device-meta.ts` and `device-import.ts` handle search, video links, artist and release metadata, lyrics and optional segment lookups locally. Recommendations no longer upload extra brain feedback. Preserve this boundary during errors and timeouts. The device uses the existing play counts on tracks and avoids separate background video count lookups.
- `recordings.ts` groups alternate sources by recording. `artist-directory.ts` checks catalog overlap, preserves credit and release associations and shares cached profiles across entry points. `all-music.tsx` loads releases in batches of eight with two workers. Incomplete results, retry, offline, private and data saver cases matter.
- Suggestions has a cover and vinyl layout, artist and genre controls and new activity, time and emotion mixes. The latest requests include Happy, Sad, Gym, Morning, Afternoon and Night, a broader mood picker, low latency, and stable lists across page visits. Keep the queue unchanged while browsing.
- `moods.ts` defines 28 manual mixes. `mix-cache.ts` restores the last selection and final song order for the current local day, capped at 40 mixes per listener. Private mixes remain in memory only. `scripts/check-pipeline.cjs` checks that opening Happy again, changing tabs and reloading the app keep the same order with no new catalog request. Manual refresh fetches once. Keep the music route assertions intact.
- Android notification Play and Pause use command IDs. The service retries one missing receipt after 250 ms. Only a new decoder progress sample can start or renew the playing clock. A notification resume without progress times out after six seconds, with a retry available. Ordinary cold starts and offline recovery retain a separate window.
- The player promotes a pending next-track read and shares identical whole-file reads within a listener session. Cancellation detaches one consumer, and the last cancellation aborts the request. Account and privacy changes invalidate these reads.
- Libraries with at least 2,000 entries use a local search worker when available. The index lives for one library and listener session. Results carry request IDs. The synchronous implementation remains available for small collections and worker failures. The worker receives only searchable track fields and playlist titles and IDs.
- Device pagination retains partial artist releases after interrupted lookups and rejects incomplete albums. Tests cover interrupted pagination and incomplete albums using synthetic responses.

## Remaining work

1. Measure resume on physical Android devices, including Bluetooth, focus loss, sleep, renderer death and service reclaim. The current retained WebView still owns playback. Continue the [native playback plan](README.md#notification-resume) behind a test switch, starting with local fixtures. Preserve Jam and cross-device ownership.
2. Measure how often the full-file promotion deadline is hit. Implement bounded byte ranges shared between decoder, preloader and downloads. Keep the existing full-copy checks for the legacy path. Investigate cold starts and output crackle on hardware.
3. Measure worker startup, memory and ranking latency on the target devices. The current worker rebuilds after library changes. Add incremental updates if needed. Expand multilingual fixtures and partial-provider tests without claiming complete catalog coverage.

## Verification so far

The v1.0.4 fixture suite covers 87 tests, including all 28 manual moods, owner isolation, partial releases, malformed media ranges and shared audio reads. The exported shell checks exercise a 10,000-track search across successive queries, stable mixes and a Next command with the pending response held for 850 ms.

In an isolated Android 36 emulator with network disabled, a development package using the actual service and WebView, mocked sign-in and a generated WAV recovered a dropped Play with the same ID. A stalled Play stayed in buffering, switched to an error at six seconds, and resumed after another Play. A screen-off media key resumed the tone after a pause of more than two minutes. These checks observe media clocks and service status. They do not measure speaker latency or prove behavior on a physical phone.

The signed v1.0.4 APK installed over the v1.0.3 release and opened on the emulator. Both APKs have the same signing certificate. The desktop suite passed against the extracted Linux AppImage. The Windows portable archive passed an integrity check and contains the same player export as the APK and AppImage. It still needs a run on Windows.

## Verification commands

Run these from the repository root. The browser suites require the generated export.

```sh
rtk git status --short --untracked-files=all
work=$(rtk mktemp -d)
rtk env AVREN_DATA_DIR="$work/tests" TURSO_DATABASE_URL="" TURSO_AUTH_TOKEN="" NODE_ENV=test npm test
rtk npm run check-types
rtk npm run lint
rtk env NEXT_TELEMETRY_DISABLED=1 npm run build
rtk npm run test:browser
rtk env AVREN_SCREENSHOTS="$work/screens" npm run test:android
rtk javac -d "$work" packaging/android/AudioBody.java scripts/CheckAudioBody.java packaging/android/PlaybackMonitor.java scripts/CheckPlaybackMonitor.java
rtk java -cp "$work" app.avren.music.CheckAudioBody
rtk java -cp "$work" app.avren.music.CheckPlaybackMonitor
rtk env -u AVREN_KEYSTORE ANDROID_HOME="$ANDROID_HOME" AVREN_ANDROID_OUT="$work/apk" npm run package:android
rtk node scripts/native-tools.mjs desktop
rtk env npm_config_offline=true packaging/desktop/node_modules/.bin/electron-builder --projectDir packaging/desktop --linux --dir --x64 --publish never -c.directories.output="$work/desktop"
rtk env AVREN_DESKTOP_BIN="$work/desktop/linux-unpacked/avren-desktop" npm run test:desktop
rtk git diff --check
```

Focused checks include `rtk npm run test:android -- --preload`, `rtk npm run test:android -- --pipeline`, `rtk npm run test:android -- --artists` and `rtk npm run test:browser -- --artists`. Builds go in a disposable folder to preserve preexisting release artifacts.
