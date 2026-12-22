# Music in Avren

## Friends and Avren Jam

1. Sign in with the same Avren server as your friends. In **Chat → Add friend**, enter their exact username and choose **Find friend → Send request**. Usernames ignore case. The other listener accepts in Chat. You can decline, cancel or remove a friend there too.
2. Friends can send messages, stickers and songs. For a song, open **… → Share and more**. Use the share icon on a playlist, album, artist page, mix or queue to send the playable tracks. The recipient can play or save a copy. Only the sender and recipient can open a chat attachment while they are friends. Local files stay on their device.
3. **Create link** makes a separate, unlisted copy of the track list for seven days. Anyone with that link can view it, even when signed out. Your server must be reachable by the recipient. For an individual song, **Copy song link** copies its provider link.
4. Play an online song, then open **Chat → Jam with friends → Start a Jam** and invite friends. You can also open Jam from the queue or Devices. Guests choose **Join Jam**. The host and up to 15 guests can change the queue, pause, seek and skip. Each listener streams their own audio and sets their own volume. A Jam uses one playback device per listener. Leave before transferring to another device.
5. The host sets the playback clock. Guests correct drift as the host reports progress. Same-account remotes advance between reports and follow pauses, buffering and seeks. Network delay and device buffering can still cause temporary differences. The host can end a Jam and guests can leave. Disconnecting the host or restarting the API ends the session. Run one API process for live features.

## Audio quality and offline music

- Open **Settings → Sound settings** for separate streaming and download quality. Choose Data saver, Normal, High or Highest available. The rates shown depend on the recording. Changing streaming quality reloads the current online song at the same position. Saved downloads take priority on subsequent plays.
- Automatic streaming uses a smaller stream on slow networks when the device reports connection information. On a reported 3G connection it can switch to the higher rate once buffered. Data saving, network conditions and device support affect preloading. A first request for an unfamiliar recording can take several seconds.
- With **Preload next song** enabled, Avren can resolve likely search results, hovered songs and the next queue entry early. The second player prepares the upcoming song near the end of playback, following queue edits, shuffle and repeat. Preloading and automatic caching can use data before you listen. Turn them off in Sound settings to limit speculative traffic.
- Choose **Download song** in a song menu or use the download arrow on a playlist or album. **Library → Downloads** shows progress, cancellation, local playback and removal. Explicit downloads stay separate from the 128 MB automatic cache for upcoming songs and replays. The cache favors frequently played and recent songs. **Clear cache** keeps explicit downloads. Pause history disables new automatic audio cache entries.
- Audio is stored in Avren on this device, per account and server. Browser storage limits and eviction still apply. Clearing app data or removing the app can erase downloads. Open the web player online once to install its offline shell. The app packages already include it. An offline restart uses the last signed-in listener’s local library snapshot. Reconnect to edit the synced library. Sign out before sharing a device.
- **Lossless · FLAC** needs an original file. Import personal FLAC files under **Library → Local files**. For streaming and downloading original FLAC files, a server operator can set `AVREN_LOSSLESS_DIR` to a dedicated directory containing `<11-character song ID>.flac`. Files in that directory are publicly streamable by song ID through the audio API. Only put music you intend and have permission to share there. Compressed online streams are never relabeled as lossless.

## Installable apps

The Android APK and Electron desktop packages include the exported player, scripts, styles, fonts and bundled artwork. They can launch and play local files before any server is configured. Android renders the bundled interface in a WebView. Connect through **Settings → Connect server** using the same trusted HTTPS origin on every device. Online music, account data, friends and live playback use that server. Localhost works for testing on the same machine. Changing servers also changes the local storage used by the player.

Run `npm run build` before each packaging run. For desktop, install the packaging dependencies with `npm --prefix packaging/desktop ci`, then run `npm run package:desktop`. For Android, set `ANDROID_HOME` to an SDK with API 35 and build tools 35.0.0, then run `npm run package:android`. You can override `BUILD_TOOLS` and `ANDROID_JAR`. Outputs are in `release/desktop` and `release/android`. The default APK is development-signed and the portable Windows build is unsigned. Run `npm run test:desktop` on Linux after packaging to check the installed interface, API session and offline FLAC playback.

## Import a playlist

Open **Library → Import playlist**. Paste a public Spotify playlist or album link, or a public or unlisted YouTube or YouTube Music playlist link. You can also paste a link in Search. On Android, share the link to Avren from the source app.

- **YouTube Music** follows the available continuation pages. The review shows how many songs can be saved and which entries were unavailable. Avren keeps one copy of each playable song ID in source order.
- **Spotify** needs one public playlist link. Choose **Preview playlist**. When the preview reaches 100 entries, Avren automatically tries to read the entire public list in order. It checks the row count, then matches the song titles, artists, versions and durations against YouTube Music. Unavailable entries and duplicates are reported separately.
- **Keep Avren open** while matching. You can close the dialog, listen and return to **Library** to check progress. Large lists can take several minutes. Cancel, reloading the page, closing the app or changing accounts ends the current unsaved import.
- **Needs review** shows uncertain matches. Expand a song to audition another recording, search or skip it. **Use best matches** accepts the closest alternatives together, which can include another master. **Save playlist** keeps both the playable songs and the remaining titles and artists. After saving, use **Match remaining songs** on the playlist to retry only those entries. Avren restores matches to their original positions. Skipping an entry deliberately removes it.
- **Retry full playlist** appears if Spotify shares only a preview. You can explicitly use that preview or open **Import a file or individual track links** for a Spotify export such as `Playlist1.json`, a CSV with Track Name and Artist Name columns or individual song links. Avren reads files locally and sends only the credits or track identifiers for matching. A partial Spotify preview cannot replace a longer saved list.
- The song range selector changes the visible page. Play all, filter and sort use all playable songs. **Refresh** requests the original source again for link imports.
- Signed-in listeners sync playlists across their devices. Guest playlists stay in this browser. A library can contain 32 playlists. The app has no fixed track-count limit per playlist. Available device space, provider availability and the 24 MB JSON request limit still apply.

## Suggestions

Import a playlist, like songs, follow artists or start listening to personalize **Suggestions**. Use **Play suggestions** or choose a song to start. Home stays focused on your library.

- **For you** builds a daily mix of up to 30 songs. It learns how often you finish or skip first plays and replays. It spaces out artists and lowers the priority of recent plays.
- **Artist mixes** use artists you often hear together in playlists or listening sessions. Pinning a playlist gives it more influence. A single large compilation contributes less than repeated pairings.
- **Discover** rotates on Monday in your local time. It excludes songs Avren recognizes in your library or recent listens and looks further into two unfamiliar artists when possible. Your feedback can change the list during the week. **Refresh** asks for another selection.
- **Replay** ranks the last 30 days of recorded plays. Using Next early in a song keeps it out of suggestions for up to 14 days. Playing it again can clear that signal. Choose **Hide from Suggestions** in the song menu to hide it until you restore it in **Settings → Hidden songs**.

Avren ranks songs in your browser using your own library and up to 500 recorded listens. Opening a personalized mix requests possible songs by track ID or artist name through the Avren server. YouTube Music supplies candidates. Avren combines their rankings with your preferences and filters duplicate recordings. Results depend on provider availability. The model has no access to your Spotify listening history. Guests keep their library on this device and signed-in listeners sync their library with their account.

## Playback and privacy

Avren searches YouTube Music anonymously. The server uses yt-dlp for public audio-only streams and forwards byte ranges to the player. It retries transient failures. The player can retry with a different audio container when supported. If that fails, use **Retry**, **Skip**, **Other versions** or **Local files**. Playback needs no listener API key, YouTube login or Spotify account. Spotify links supply credits for matching. Playback availability depends on YouTube and the network where the Avren server runs.

- **Queue** offers selection, reordering, playback speed, a sleep timer and A–B repeat. Drag the grip or focus it and use the up and down arrow keys. Each listener's queue reopens paused on this device. An active remote player takes precedence.
- **Sound settings** includes preloading, crossfade, volume leveling, balance, an equalizer with named presets and separate quality controls. Preloading can use data before the next song starts.
- Opening **Lyrics** for an online song looks up the artist and title through [LRCLIB](https://lrclib.net/docs). Avren checks the recording and duration, shows word or line timing when supplied, and tries YouTube Music for plain text by song ID if needed. Tap a timed line to seek. Scrolling pauses automatic following until you choose **Follow lyrics**. Use **Edit lyrics** to choose a version, adjust timing or save your own text. Local tracks use local lyrics only.
- Automatic lyrics are cached per listener on this device for up to seven days and 24 songs. Manual saves take priority. **Settings → Pause history** stops new automatic lyric cache entries, listening history, skip and completion feedback, recent searches and queue saves. Saved libraries and live device controls still work.
- In a playlist, use **…** to rename, pin, organize into a folder, duplicate, export or delete. **Select** handles bulk actions and manual order. Listening stats cover the most recent 500 plays.

## Running and testing

Run `npm run setup` with Node 20.12 or newer and Python 3 with venv. Run `npm run dev` for the web app at http://localhost:3000. Production uses `npm run build` then `npm start`. Use HTTPS outside localhost.

Setup installs a headless Chromium build for long public Spotify playlists. Existing servers can run `npm run setup:spotify` or set `CHROME_BIN` to an installed Chromium executable. Run the server as a non-root user with Chromium sandbox support. The importer opens a fresh unsigned browser with no saved login and reads the visible public track list. It can fall back to the preview if the browser cannot start, Spotify changes the page, the list is unavailable or the two-minute reading limit expires.

YouTube playback requires no configured API key. A server operator with a Spotify application can optionally set `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in the server environment or ignored `apps/api/.env` for [paginated playlist items](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items). Set `SPOTIFY_MARKET` to a two-letter market code if needed. It defaults to US for that API. Availability depends on [app authorization](https://developer.spotify.com/documentation/web-api/tutorials/client-credentials-flow) and playlist visibility. Only transfer your own playlist metadata in accordance with [Spotify's policy](https://developer.spotify.com/policy). Keep secrets on the server.

Use `npm run check-types`, `npm run lint`, `npm test`, `npm run build` and `npm run test:browser`. The last command launches an isolated test server with disposable SQLite data and simulated provider responses. It uses the Chromium build from setup or `CHROME_BIN`.
