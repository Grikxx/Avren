// Avren v4 3-Tier On-Device Spotify Public Playlist/Album Extractor.
// Runs entirely on the user's computer & residential IP ($0 Render bandwidth, 0 MB Render RAM):
//   Tier 1: Fast Embed __NEXT_DATA__ (~300ms, no browser needed for playlists <= 50 tracks)
//   Tier 2: Pathfinder GraphQL Paginated JSON Interceptor (100, 500, 2,000+ songs in seconds!)
//   Tier 3: Hardened overlayscrollbars DOM Scroll Fallback
const { BrowserWindow } = require("electron");

const MAX_WAIT_MS = 95_000;

async function tryEmbedFastPath(kind, id, signal) {
  try {
    const res = await fetch(`https://open.spotify.com/embed/${kind}/${id}`, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(7000)]) : AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return null;
    const j = JSON.parse(m[1]);
    const entity = j?.props?.pageProps?.state?.data?.entity;
    const list = entity?.trackList;
    if (!Array.isArray(list) || !list.length) return null;
    // Embed caps at 50 tracks: only trust it when strictly < 50 (meaning the whole playlist fit!).
    if (list.length >= 50) return null;
    const credits = list.flatMap((t) => {
      if (!t?.title) return [];
      const uriMatch = String(t.uri || "").match(/spotify:track:([A-Za-z0-9]{22})/);
      return [{
        title: String(t.title).slice(0, 150),
        artist: String(t.subtitle || "Unknown").slice(0, 100),
        duration: Math.max(0, Math.round((Number(t.duration) || 0) / 1000)),
        ...(uriMatch ? { spotifyTrack: uriMatch[1] } : {}),
      }];
    });
    if (!credits.length) return null;
    return {
      source: `spotify:${kind}:${id}`,
      name: String(entity?.name || entity?.title || "Spotify playlist").trim().slice(0, 50),
      credits,
      missing: [],
      duplicates: 0,
      truncated: false,
    };
  } catch {
    return null;
  }
}

async function extractSpotifyLocal(kind, id, signal) {
  if (!["playlist", "album"].includes(kind) || !/^[A-Za-z0-9]{22}$/.test(id)) {
    throw Object.assign(new Error("Invalid Spotify link."), { status: 400 });
  }
  // Tier 1: Ultra-fast embed JSON for playlists <= 49 songs (no browser spawn!)
  const fast = await tryEmbedFastPath(kind, id, signal);
  if (fast) return fast;

  // Tier 2 + 3: Hidden sandboxed BrowserWindow with Pathfinder GraphQL pagination + scroll fallback.
  const win = new BrowserWindow({
    show: false,
    width: 1360,
    height: 1800,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: "spotify-import-ephemeral-" + Date.now(),
      images: false,
    },
  });
  const stop = () => {
    try {
      if (!win.isDestroyed()) win.destroy();
    } catch { /* ignore */ }
  };
  signal?.addEventListener("abort", stop, { once: true });

  let capturedAuth = "";
  let capturedClientToken = "";
  let capturedHash = "";
  let capturedOp = "";

  try {
    const ses = win.webContents.session;
    ses.webRequest.onBeforeSendHeaders(
      { urls: ["https://api-partner.spotify.com/pathfinder/*"] },
      (details, cb) => {
        const h = details.requestHeaders || {};
        for (const [k, v] of Object.entries(h)) {
          const lk = k.toLowerCase();
          if (lk === "authorization" && String(v).startsWith("Bearer ")) capturedAuth = String(v);
          if (lk === "client-token" && v) capturedClientToken = String(v);
        }
        try {
          const u = new URL(details.url);
          const op = u.searchParams.get("operationName");
          const ext = u.searchParams.get("extensions");
          if (op === "fetchPlaylist" || op === "getAlbum") {
            capturedOp = op;
            if (ext) {
              const parsed = JSON.parse(ext);
              const hash = parsed?.persistedQuery?.sha256Hash;
              if (hash) capturedHash = hash;
            }
          }
        } catch { /* ignore */ }
        cb({ requestHeaders: h });
      },
    );

    ses.webRequest.onBeforeRequest((details, cb) => {
      try {
        const u = new URL(details.url);
        const okHost = /(^|\.)(spotify\.com|spotifycdn\.com|scdn\.co)$/.test(u.hostname);
        const blockedType = ["image", "media", "font"].includes(details.resourceType);
        cb({ cancel: u.protocol !== "https:" || !okHost || blockedType });
      } catch {
        cb({ cancel: true });
      }
    });

    await win.loadURL(`https://open.spotify.com/${kind}/${id}`);

    // Wait briefly (up to 10s) for Spotify's web player to capture Pathfinder token + query hash
    const tokenWaitEnd = Date.now() + 10_000;
    while (Date.now() < tokenWaitEnd && !(capturedAuth && capturedHash && capturedOp)) {
      if (signal?.aborted) throw new Error("Cancelled");
      await new Promise((r) => setTimeout(r, 250));
    }

    // Tier 2: Pathfinder paginated JSON (fetches 100 tracks/page -> 1,000 tracks in ~3s!)
    if (capturedAuth && capturedHash && capturedOp === "fetchPlaylist" && kind === "playlist") {
      const pathfinderResult = await win.webContents.executeJavaScript(`
        (async () => {
          const auth = ${JSON.stringify(capturedAuth)};
          const ct = ${JSON.stringify(capturedClientToken)};
          const hash = ${JSON.stringify(capturedHash)};
          const uri = "spotify:playlist:${id}";
          const headers = { authorization: auth, accept: "application/json", ...(ct ? { "client-token": ct } : {}) };
          const fetchPage = async (offset) => {
            const variables = JSON.stringify({ uri, offset, limit: 100, enableWatchFeedEntrypoint: false });
            const extensions = JSON.stringify({ persistedQuery: { version: 1, sha256Hash: hash } });
            const url = "https://api-partner.spotify.com/pathfinder/v1/query?operationName=fetchPlaylist&variables="
              + encodeURIComponent(variables) + "&extensions=" + encodeURIComponent(extensions);
            const r = await fetch(url, { headers });
            if (!r.ok) return null;
            return await r.json();
          };
          const first = await fetchPage(0);
          const pl = first?.data?.playlistV2;
          const content = pl?.content;
          if (!content?.items) return null;
          const total = Number(content.totalCount) || content.items.length;
          const allItems = [...content.items];
          for (let off = 100; off < total && off < 5000; off += 100) {
            const next = await fetchPage(off);
            const items = next?.data?.playlistV2?.content?.items;
            if (!Array.isArray(items) || !items.length) break;
            allItems.push(...items);
          }
          const credits = [];
          for (const item of allItems) {
            const track = item?.itemV2?.data;
            if (!track || track.__typename !== "Track") continue;
            const title = (track.name || "").trim();
            const artist = (track.artists?.items || []).map(a => a?.profile?.name || "").filter(Boolean).join(", ");
            const durMs = Number(track.trackDuration?.totalMilliseconds) || 0;
            const uriMatch = String(track.uri || "").match(/spotify:track:([A-Za-z0-9]{22})/);
            if (title && artist) {
              credits.push({
                title: title.slice(0, 150),
                artist: artist.slice(0, 100),
                duration: Math.max(0, Math.round(durMs / 1000)),
                ...(uriMatch ? { spotifyTrack: uriMatch[1] } : {}),
              });
            }
          }
          if (!credits.length) return null;
          return {
            name: String(pl.name || "Spotify playlist").trim().slice(0, 50),
            credits,
            missing: [],
            duplicates: 0,
            truncated: total > 5000,
          };
        })();
      `, true).catch(() => null);

      if (pathfinderResult?.credits?.length) {
        return { source: `spotify:${kind}:${id}`, ...pathfinderResult };
      }
    }

    // Tier 3: Hardened DOM Scroll Fallback (targets overlayscrollbars viewport + grid + window)
    const script = `
      (async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const deadline = Date.now() + ${MAX_WAIT_MS};
        const titleWaitEnd = Date.now() + 20000;
        let grid = null;
        while (Date.now() < titleWaitEnd) {
          grid = document.querySelector('[data-testid="playlist-tracklist"][aria-rowcount], [data-testid="album-tracklist"][aria-rowcount], [role="grid"][aria-rowcount]');
          if (grid && grid.querySelector('[data-testid="tracklist-row"]')) break;
          await sleep(250);
        }
        if (!grid) return { error: "Spotify didn't load the track list. Make sure the playlist is public." };
        const nameEl = document.querySelector('h1, [data-testid="entityTitle"] h1');
        const name = (nameEl?.textContent || document.title.replace(/\\s*[|-]\\s*Spotify.*$/i, "") || "Spotify playlist").trim().slice(0, 50);
        const headerCount = Number(grid.getAttribute("aria-rowcount")) || 0;
        const total = headerCount > 1 ? headerCount - 1 : 0;
        const collected = new Map();
        let lastSize = 0;
        let lastAdvance = Date.now();
        let stall = 0;
        while (Date.now() < deadline && (!total || collected.size < total)) {
          const rows = Array.from(grid.querySelectorAll('[data-testid="tracklist-row"]'));
          for (const row of rows) {
            const idxRaw = Number(row.closest('[aria-rowindex]')?.getAttribute('aria-rowindex'));
            const key = Number.isFinite(idxRaw) && idxRaw >= 1 ? idxRaw - 1 : collected.size + 1;
            const tLink = row.querySelector('a[href^="/track/"]');
            const title = tLink?.textContent?.trim() || "";
            const artist = Array.from(row.querySelectorAll('a[href^="/artist/"]'))
              .map(a => a.textContent?.trim()).filter(Boolean).join(", ");
            const time = row.querySelector('[role="gridcell"]:last-child')?.textContent?.trim() || "";
            const trackMatch = (tLink?.getAttribute("href") || "").match(/\\/track\\/([A-Za-z0-9]{22})/);
            if (title && artist && !collected.has(key)) {
              collected.set(key, {
                index: key,
                title: title.slice(0, 150),
                artist: artist.slice(0, 100),
                time,
                spotifyTrack: trackMatch ? trackMatch[1] : undefined,
              });
            }
          }
          if (rows.length) rows[rows.length - 1].scrollIntoView({ block: "center", behavior: "instant" });
          const scrollers = document.querySelectorAll('[data-overlayscrollbars-viewport], [data-testid="main-view-container"] div');
          for (const sc of scrollers) {
            if (sc.scrollHeight > sc.clientHeight + 80) {
              sc.scrollTop += Math.max(500, sc.clientHeight * 0.85);
            }
          }
          window.scrollBy(0, 900);
          if (collected.size > lastSize) {
            lastSize = collected.size;
            lastAdvance = Date.now();
            stall = 0;
          } else stall++;
          if (Date.now() - lastAdvance > 14000 && collected.size > 0) break;
          await sleep(stall > 2 ? 320 : 160);
        }
        const ordered = Array.from(collected.values()).sort((a, b) => a.index - b.index);
        if (!ordered.length) return { error: "No public songs found in this Spotify list." };
        const credits = ordered.map(({ title, artist, time, spotifyTrack }) => {
          const duration = /^\\d+(:[0-5]\\d){1,2}$/.test(time)
            ? time.split(":").reduce((s, n) => s * 60 + Number(n), 0)
            : 0;
          return { title, artist, duration, ...(spotifyTrack ? { spotifyTrack } : {}) };
        });
        return { name, credits, missing: [], duplicates: 0, truncated: false };
      })();
    `;

    const result = await win.webContents.executeJavaScript(script, true);
    if (!result || result.error) {
      throw Object.assign(new Error(result?.error || "Spotify import failed locally."), { status: 502 });
    }
    return { source: `spotify:${kind}:${id}`, ...result };
  } finally {
    signal?.removeEventListener("abort", stop);
    stop();
  }
}

module.exports = { extractSpotifyLocal };
