const { app, BrowserWindow, session, shell, Menu, powerMonitor, powerSaveBlocker } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
// Chromium only sees the on-device player. Only the API bridge below uses
// the account server, including its persistent HttpOnly cookie jar.
const local = "https://player.avren.invalid";
const media = require("./media.cjs");
const { extractSpotifyLocal } = require("./spotify-local.cjs");
const origins = require(
  app.isPackaged
    ? path.join(process.resourcesPath, "origins.json")
    : "../../apps/web/lib/origins.json",
);
const { api } = origins;
const root = app.isPackaged
  ? path.join(process.resourcesPath, "player")
  : path.resolve(__dirname, "../../apps/web/out");
const art = [
  "i.ytimg.com",
  "lh3.googleusercontent.com",
  "yt3.googleusercontent.com",
  "yt3.ggpht.com",
  "c.saavncdn.com",
  "c.sop.saavncdn.com",
  "cdn-images.dzcdn.net",
  "e-cdns-images.dzcdn.net",
  "is1-ssl.mzstatic.com",
];
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain",
  ".webmanifest": "application/manifest+json",
};
const policy =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: " +
  art.map((name) => "https://" + name).join(" ") +
  "; media-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; worker-src 'none'";
app.whenReady().then(async () => {
  const player = session.defaultSession;
  await player.clearStorageData({
    storages: ["serviceworkers", "cachestorage"],
  });
  player.setPermissionRequestHandler((_wc, _permission, reply) => reply(false));
  player.setPermissionCheckHandler(() => false);
  player.on("will-download", (event, item, contents) => {
    if (
      !contents ||
      new URL(contents.getURL()).origin !== local ||
      !item.getURL().startsWith("blob:" + local + "/") ||
      !/\.(json|lrc|csv)$/i.test(item.getFilename()) ||
      !["application/json", "text/plain", "text/csv"].includes(
        item.getMimeType(),
      )
    )
      event.preventDefault();
  });

  const authorized = async () =>
    (await player.cookies.get({ url: api, name: "__Host-avren" })).some(
      (cookie) => cookie.httpOnly && cookie.secure,
    );
  media.listen(origins, authorized);
  // Never fetch a document, script, or stylesheet from the network.
  for (const scheme of ["https", "http"])
    player.protocol.handle(scheme, async (request) => {
      const url = new URL(request.url);
      if (url.origin !== local) {
        if (
          url.protocol === "https:" &&
          art.includes(url.hostname) &&
          request.method === "GET"
        )
          return player.fetch(request.url, {
            bypassCustomProtocolHandlers: true,
            credentials: "omit",
            redirect: "error",
          });
        return new Response(null, { status: 403 });
      }
      if (url.pathname.startsWith("/__avren/meta/") && request.method === "GET") {
        let target;
        if (url.pathname === "/__avren/meta/saavn") {
          target = "https://www.jiosaavn.com/api.php" + url.search;
        } else if (url.pathname === "/__avren/meta/itunes") {
          target = "https://itunes.apple.com/search" + url.search;
        } else if (url.pathname.startsWith("/__avren/meta/deezer/")) {
          const sub = url.pathname.slice("/__avren/meta/deezer/".length);
          if (/^(?:search|search\/artist|search\/album|artist\/\d+(?:\/top|\/albums|\/related)?)$/.test(sub)) {
            target = "https://api.deezer.com/" + sub + url.search;
          }
        }
        if (!target) return new Response(null, { status: 403 });
        try {
          const up = await player.fetch(target, {
            method: "GET",
            headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
            credentials: "omit",
            redirect: "error",
            bypassCustomProtocolHandlers: true,
            signal: request.signal,
          });
          const body = await up.arrayBuffer();
          return new Response(body, {
            status: up.status,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "private, max-age=120",
            },
          });
        } catch {
          return Response.json({ error: "Metadata unavailable" }, { status: 502 });
        }
      }
      if (url.pathname.startsWith("/__avren/spotify/")) {
        if (request.method !== "GET" || !(await authorized()))
          return Response.json({ error: "Sign in to Avren first." }, { status: 401 });
        const m = /^\/__avren\/spotify\/(playlist|album)\/([A-Za-z0-9]{22})$/.exec(url.pathname);
        if (!m) return Response.json({ error: "Invalid Spotify link." }, { status: 400 });
        try {
          const data = await extractSpotifyLocal(m[1], m[2], request.signal);
          return Response.json(data);
        } catch (err) {
          return Response.json(
            { error: err?.message || "Local Spotify import failed." },
            { status: err?.status || 502 },
          );
        }
      }
      if (url.pathname.startsWith("/__avren/"))
        return media.audio(
          url,
          request.method,
          request.headers.get("range") || undefined,
          request.signal,
          authorized,
        );
      if (url.pathname === "/hi" && ["GET", "HEAD"].includes(request.method)) {
        try {
          return await player.fetch(api + "/hi", {
            method: request.method,
            cache: "no-store",
            bypassCustomProtocolHandlers: true,
            redirect: "error",
            credentials: "omit",
          });
        } catch {
          return new Response(null, { status: 503 });
        }
      }
      if (url.pathname.startsWith("/api/")) {
        if (
          !["GET", "HEAD", "POST"].includes(request.method) ||
          request.destination === "document" ||
          request.destination === "script"
        )
          return new Response(null, { status: 403 });
        try {
          const headers = new Headers();
          for (const key of ["content-type", "x-avren", "x-avren-patch", "if-none-match", "range", "accept"]) {
            const value = request.headers.get(key);
            if (value) headers.set(key, value);
          }
          return await player.fetch(api + url.pathname + url.search, {
            method: request.method,
            headers,
            body:
              request.method === "POST"
                ? await request.arrayBuffer()
                : undefined,
            signal: request.signal,
            cache: "no-store",
            bypassCustomProtocolHandlers: true,
            redirect: "error",
            credentials: "include",
          });
        } catch {
          return Response.json(
            { error: "Avren server offline." },
            { status: 503 },
          );
        }
      }
      const file = url.pathname.endsWith("/")
        ? url.pathname + "index.html"
        : url.pathname;
      const type = types[path.extname(file)];
      if (
        !type ||
        request.method !== "GET" ||
        !/^\/[A-Za-z0-9_./~-]+$/.test(file) ||
        file.includes("..")
      )
        return new Response(null, { status: 404 });
      try {
        const data = await fs.promises.readFile(path.join(root, file));
        return new Response(data, {
          headers: {
            "Content-Type": type,
            "Content-Security-Policy": policy,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
          },
        });
      } catch {
        return new Response(null, { status: 404 });
      }
    });
  const win = new BrowserWindow({
    width: 1350,
    height: 875,
    minWidth: 360,
    minHeight: 530,
    autoHideMenuBar: true,
    backgroundColor: "#101012",
    icon: path.join(app.isPackaged ? process.resourcesPath : __dirname, "icon.png"),
    webPreferences: {
      // A minimized window still owns the audio graph, queue and device stream.
      backgroundThrottling: false,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    },
  });
  const web = win.webContents;
  let blocker;
  let releaseTimer;
  function releasePower() {
    clearTimeout(releaseTimer);
    if (blocker !== undefined) powerSaveBlocker.stop(blocker);
    blocker = undefined;
  }
  web.on("media-started-playing", () => {
    clearTimeout(releaseTimer);
    blocker ??= powerSaveBlocker.start("prevent-app-suspension");
  });
  web.on("media-paused", () => {
    clearTimeout(releaseTimer);
    // The outgoing and preloaded decks can swap in either event order.
    releaseTimer = setTimeout(() => {
      if (!web.isDestroyed() && !web.isCurrentlyAudible()) releasePower();
    }, 2500);
  });
  web.on("render-process-gone", releasePower);
  web.on("did-start-loading", releasePower);
  function resume() {
    if (!web.isDestroyed())
      void web.executeJavaScript("window.dispatchEvent(new Event('avren-resume'))").catch(() => {});
  }
  powerMonitor.on("resume", resume);
  powerMonitor.on("unlock-screen", resume);
  win.on("restore", resume);
  win.on("closed", () => {
    releasePower();
    powerMonitor.off("resume", resume);
    powerMonitor.off("unlock-screen", resume);
  });
  web.setUserAgent(web.getUserAgent() + " AvrenLocal/2");
  web.on("will-navigate", (event) => event.preventDefault());
  web.on("will-redirect", (event) => event.preventDefault());
  web.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (
      target.protocol === "https:" &&
      ["www.youtube.com", "policies.google.com"].includes(target.hostname)
    )
      void shell.openExternal(url);
    return { action: "deny" };
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Avren",
        submenu: [
          { role: "reload" },
          { role: "togglefullscreen" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
    ]),
  );
  await win.loadURL(local + "/");
});
app.on("window-all-closed", () => app.quit());
