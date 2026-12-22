# Music in Avren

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
- **Sound settings** includes preloading, crossfade, volume leveling, balance, an equalizer with named presets and a data saver for new streams. Preloading can use data before the next song starts.
- Opening **Lyrics** for an online song looks up the artist and title through [LRCLIB](https://lrclib.net/docs). Avren checks the recording and duration, shows word or line timing when supplied, and tries YouTube Music for plain text by song ID if needed. Tap a timed line to seek. Scrolling pauses automatic following until you choose **Follow lyrics**. Use **Edit lyrics** to choose a version, adjust timing or save your own text. Local tracks use local lyrics only.
- Automatic lyrics are cached per listener on this device for up to seven days and 24 songs. Manual saves take priority. **Settings → Pause history** stops new automatic lyric cache entries, listening history, skip and completion feedback, recent searches and queue saves. Saved libraries and live device controls still work.
- In a playlist, use **…** to rename, pin, organize into a folder, duplicate, export or delete. **Select** handles bulk actions and manual order. Listening stats cover the most recent 500 plays.

## Running and testing

Run `npm run setup` with Node 20.12 or newer and Python 3 with venv. Run `npm run dev` for the web app at http://localhost:3000. Production uses `npm run build` then `npm start`. Use HTTPS outside localhost.

Setup installs a headless Chromium build for long public Spotify playlists. Existing servers can run `npm run setup:spotify` or set `CHROME_BIN` to an installed Chromium executable. Run the server as a non-root user with Chromium sandbox support. The importer opens a fresh unsigned browser with no saved login and reads the visible public track list. It can fall back to the preview if the browser cannot start, Spotify changes the page, the list is unavailable or the two-minute reading limit expires.

YouTube playback requires no configured API key. A server operator with a Spotify application can optionally set `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in the server environment or ignored `apps/api/.env` for [paginated playlist items](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items). Set `SPOTIFY_MARKET` to a two-letter market code if needed. It defaults to US for that API. Availability depends on [app authorization](https://developer.spotify.com/documentation/web-api/tutorials/client-credentials-flow) and playlist visibility. Only transfer your own playlist metadata in accordance with [Spotify's policy](https://developer.spotify.com/policy). Keep secrets on the server.

Use `npm run check-types`, `npm run lint`, `npm test`, `npm run build` and `npm run test:browser`. The last command launches an isolated test server with disposable SQLite data and simulated provider responses. It uses the Chromium build from setup or `CHROME_BIN`.
