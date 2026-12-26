# Avren

A cross-platform music player for Android, Windows, Linux, and the web.

[Download v1.0.1](https://github.com/Grikxx/Avren/releases/tag/v1.0.1) · [Open the web player](https://playavren.vercel.app)

Create an account or sign in on each device. The native apps fetch music directly and sync your library with the Avren server. For browser streaming, keep the signed-in desktop app open on the same computer and allow local network access.

## Downloads

Get the latest release artifacts from [GitHub Releases](https://github.com/Grikxx/Avren/releases/tag/v1.0.1):

| Platform | File | Notes |
| --- | --- | --- |
| Android (API 26+) | `Avren-1.0.1.apk` | Signed with Avren's release signing key |
| Windows (x64) | `Avren-1.0.1-x64.exe` | Portable executable |
| Linux (x86-64) | `Avren-1.0.1-x86_64.AppImage` | Make executable (`chmod +x`) and run |
| Web | [playavren.vercel.app](https://playavren.vercel.app) | Streams via the local signed-in desktop app |

Verify downloads against the `SHA256SUMS` file attached to the release.

> **Android signing note:** `Avren-1.0.1.apk` uses Avren's release signing key. Earlier local test builds signed with a different key require a matching tester update to keep local data. Back up local files before changing signing channels.

## Features

- **Resilient playback** — Android uses the platform media renderer by default (with audio effects available in Sound settings), supports headset resume after pause, recovers from interrupted streams at the last playback position, and reuses completed local copies.
- **Discovery & library** — Browse Home and Suggestions, search songs/artists/albums/links (`Ctrl+K`), manage Liked Songs, followed artists, albums, EPs, podcasts, downloads, and playlists (with import and pinning).
- **Smarter shuffle & history** — Shuffle offers **Fewer repeats** and **Standard**. Recently Played groups playlists, and History shows the songs played from each playlist alongside a separate **Timeline**.
- **Avren Recap** — Choose a date range in Listening Stats and open Recap to see your listening time, top song, top artist and busiest hour. The last slide can play your top five songs.
- **Lyrics** — With preloading enabled in Sound settings, Android and desktop can look up the current title and artist directly through LRCLIB. The device caches matches and skips background lyrics requests in private listening and data saver modes. Other lookups wait until you open Lyrics.
- **Social & multi-device** — Real-time Chat, Jam listening sessions, Stats, device handoff, and compact incremental library sync across devices (without echoing the active device's own queue back).
- **Appearance** — Settings → Appearance combines six themes (`Midnight`, `Ember`, `Iris`, `Ocean`, `Forest`, `Paper`), eight presets, 24 accent choices, saved looks, live previews, and fine-grained player, artwork, typography, lyrics, layout, and motion controls.

## Repository Layout

- `apps/web` — Next.js web/static client shared by the browser, desktop, and Android apps
- `apps/api` — Express + TypeScript backend API (deployed to Render)
- `packaging/desktop` — Electron packaging for Windows portable `.exe` and Linux `.AppImage`
- `packaging/android` — Native Android wrapper, playback service, and APK build script
- `packages/` — Shared UI, ESLint, and TypeScript workspace packages
- `scripts/` — Setup, dev, build, verification, and native-tool scripts

## Development

Requirements: Node.js `>=20.12`, pnpm `9`.

```sh
# Install dependencies, audio tooling, and Playwright Chromium shell
npm run setup

# Start local development
npm run dev

# Build API, static web output, and offline service worker
npm run build

# Start production API server locally
npm start
```

### Verification

```sh
npm test              # API unit tests
npm run check-types   # Type-check API and web
npm run lint          # Lint web app
npm run test:desktop  # Desktop checks
npm run test:browser  # Browser player checks
npm run test:android  # Android checks
```

### Packaging

```sh
npm run package:desktop   # Build Linux AppImage and Windows portable exe into release/desktop/
npm run package:android   # Build Android APK (requires Android SDK build-tools 35.0.0 & platform 35)
```

Release binaries and signing keys stay outside Git (ignored via `.gitignore`).

## Deployment

- **Web player** — Deployed to Vercel using root [`vercel.json`](vercel.json), which builds `apps/web/out` and rewrites `/api/*` to the API server.
- **API server** — Deployed to Render using [`render.yaml`](render.yaml) on branch `deploy/avren` (`autoDeployTrigger: off`). Health check endpoint: `/hi`.

## Third-Party Software

See [`packaging/THIRD_PARTY.md`](packaging/THIRD_PARTY.md) for licensing notes covering yt-dlp, youtubedl-android / CPython, Electron, Next.js, React, and other bundled dependencies.
