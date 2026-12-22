# Music in Avren

## Import a playlist

Open **Library → Import playlist**. Paste a public Spotify playlist or album link, or a public or unlisted YouTube or YouTube Music playlist link. You can also paste a link in Search. On Android, share the link to Avren from the source app.

- **YouTube Music** follows the available continuation pages. The review shows how many songs can be saved and which entries were unavailable. Avren keeps one copy of each playable song ID in source order.
- **Spotify** matches the title, artist and available duration against YouTube Music. Check **Needs review** for uncertain matches. Expand a song to play a candidate, search for a different recording or skip it. Only selected matches are saved.
- **If Spotify stops at 100**, open **Import a full Spotify playlist**. In the Spotify desktop app, click a row in your playlist, select all songs and copy. Paste the track links in Avren. Alternatively choose a Spotify account export such as `Playlist1.json` or a CSV with Track Name and Artist Name columns. The app reads the file locally and sends just the track identifiers or credits for matching. Leave the dialog open while it works. Large lists can take several minutes.
- **Save playlist** stores the full selection. The song range selector changes the visible page. Play all, filter and sort use the whole list. **Refresh** fetches the original source again for link imports. A partial Spotify preview cannot overwrite a longer saved list.
- Signed-in listeners sync playlists across their devices. Guest playlists stay in this browser. A library can contain 32 playlists. The app has no fixed track-count limit per playlist. Available device space, provider availability and the 24 MB JSON request limit still apply.

## Playback and privacy

Avren searches YouTube Music anonymously. The server uses yt-dlp for public audio-only streams and forwards byte ranges to the player. It retries transient failures. The player can retry with a different audio container when supported. If that fails, use **Retry**, **Skip**, **Other versions** or **Local files**. Playback needs no listener API key, YouTube login or Spotify account. Spotify links supply credits for matching. Playback availability depends on YouTube and the network where the Avren server runs.

- **Queue** offers selection, reordering, playback speed, a sleep timer and A–B repeat. Drag the grip or focus it and use the up and down arrow keys. Each listener's queue reopens paused on this device. An active remote player takes precedence.
- **Sound settings** includes preloading, crossfade, volume leveling, balance, an equalizer with named presets and a data saver for new streams. Preloading can use data before the next song starts.
- **Lyrics → Find lyrics** sends the online song's artist and title to [LRCLIB](https://lrclib.net/docs). Review a result and save it on this device. Local audio, artwork and lyrics stay local. Paste or import an LRC file for local tracks.
- **Settings → Pause history** stops new listening history, recent search and queue saves. Saved libraries and live device controls still work.
- In a playlist, use **…** to rename, pin, organize into a folder, duplicate, export or delete. **Select** handles bulk actions and manual order. Listening stats cover the most recent 500 plays.

## Running and testing

Run `npm run setup` with Node 20.12 or newer and Python 3 with venv. Run `npm run dev` for the web app at http://localhost:3000. Production uses `npm run build` then `npm start`. Use HTTPS outside localhost.

YouTube playback requires no configured API key. By default Avren reads public Spotify preview metadata. A server operator with a Spotify application can optionally set `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in the server environment or ignored `apps/api/.env` for [paginated playlist items](https://developer.spotify.com/documentation/web-api/reference/get-playlists-items). Set `SPOTIFY_MARKET` to a two-letter market code if needed. It defaults to US for that API. Availability depends on [app authorization](https://developer.spotify.com/documentation/web-api/tutorials/client-credentials-flow) and playlist visibility. Only transfer your own playlist metadata in accordance with [Spotify's policy](https://developer.spotify.com/policy). Keep secrets on the server.

Use `npm run check-types`, `npm run lint`, `npm test`, `npm run build` and `npm run test:browser`. The last command launches an isolated test server with disposable SQLite data and simulated provider responses. It uses installed Chrome or a Chromium executable specified by `CHROME_BIN`.
