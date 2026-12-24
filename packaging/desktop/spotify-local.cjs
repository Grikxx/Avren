const { BrowserWindow } = require("electron");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

async function extractSpotifyLocal(kind, id, signal) {
  if (!["playlist", "album"].includes(kind) || !/^[A-Za-z0-9]{22}$/.test(id))
    throw Object.assign(new Error("Invalid Spotify link."), { status: 400 });
  const stop = AbortSignal.any([AbortSignal.timeout(120000), ...(signal ? [signal] : [])]);
  stop.throwIfAborted();
  const win = new BrowserWindow({
    show: false, width: 1360, height: 1800,
    webPreferences: {
      preload: path.join(__dirname, "spotify-preload.cjs"),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      partition: "spotify-import-" + crypto.randomUUID(),
      images: false, backgroundThrottling: false,
    },
  });
  const destroy = () => { if (!win.isDestroyed()) win.destroy(); };
  stop.addEventListener("abort", destroy, { once: true });
  try {
    const target = "https://open.spotify.com/" + kind + "/" + id;
    const web = win.webContents;
    web.setUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36");
    web.setWindowOpenHandler(() => ({ action: "deny" }));
    web.session.setPermissionRequestHandler((_wc, _permission, reply) => reply(false));
    web.session.webRequest.onBeforeRequest((details, cb) => {
      const u = new URL(details.url);
      const allowed = u.protocol === "https:" && !u.port &&
        /(^|\.)(spotify\.com|spotifycdn\.com|scdn\.co)$/.test(u.hostname) &&
        !["image", "media", "font", "subFrame"].includes(details.resourceType) &&
        (details.resourceType !== "mainFrame" || u.href === target);
      cb({ cancel: !allowed });
    });
    await win.loadURL(target);
    for (;;) {
      stop.throwIfAborted();
      const data = await web.executeJavaScript("window.__avrenResult || null");
      if (data?.error) throw new Error(data.error);
      if (data?.source === "spotify:" + kind + ":" + id && data.credits?.length) return data;
      await delay(250, undefined, { signal: stop });
    }
  } finally {
    stop.removeEventListener("abort", destroy);
    destroy();
  }
}
module.exports = { extractSpotifyLocal };
