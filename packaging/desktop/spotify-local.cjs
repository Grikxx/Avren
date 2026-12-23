// On-device Spotify public playlist/album extractor for Electron Desktop.
// Uses an isolated, ephemeral, hidden BrowserWindow on the user's own IP:
// $0 Render bandwidth, 0 MB Render RAM, works reliably past 100 tracks.
const { BrowserWindow } = require("electron");

const MAX_WAIT_MS = 95_000;

async function extractSpotifyLocal(kind, id, signal) {
  if (!["playlist", "album"].includes(kind) || !/^[A-Za-z0-9]{22}$/.test(id)) {
    throw Object.assign(new Error("Invalid Spotify link."), { status: 400 });
  }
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

  try {
    const ses = win.webContents.session;
    // Block images, media, and fonts so local extraction is fast and light.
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

    const url = `https://open.spotify.com/${kind}/${id}`;
    await win.loadURL(url);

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
          if (stall > 0) {
            let node = grid;
            while (node) {
              if (node.scrollHeight > node.clientHeight + 20) node.scrollTop += Math.max(450, node.clientHeight * 0.85);
              node = node.parentElement;
            }
            window.scrollBy(0, 900);
          }
          if (collected.size > lastSize) {
            lastSize = collected.size;
            lastAdvance = Date.now();
            stall = 0;
          } else {
            stall++;
          }
          if (Date.now() - lastAdvance > 12000 && collected.size > 0) break;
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
    return {
      source: `spotify:${kind}:${id}`,
      ...result,
    };
  } finally {
    signal?.removeEventListener("abort", stop);
    stop();
  }
}

module.exports = { extractSpotifyLocal };
