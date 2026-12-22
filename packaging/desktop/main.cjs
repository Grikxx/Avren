const { app, BrowserWindow, session, shell, Menu } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const setup = pathToFileURL(path.join(__dirname, "setup.html")).href;
const offline = "https://offline.avren.invalid";
const root = app.isPackaged
  ? path.join(process.resourcesPath, "player")
  : path.resolve(__dirname, "../../apps/web/out");
const art = [
  "i.ytimg.com",
  "lh3.googleusercontent.com",
  "yt3.googleusercontent.com",
  "yt3.ggpht.com",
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
function parse(address) {
  try {
    const url = new URL(address);
    if (
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return;
    if (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(url.hostname))
    )
      return url.origin;
  } catch {}
}
app.whenReady().then(async () => {
  const config = path.join(app.getPath("userData"), "server.txt");
  let server =
    (fs.existsSync(config) && parse(fs.readFileSync(config, "utf8"))) ||
    offline;
  const player = session.defaultSession;
  await player.clearStorageData({
    storages: ["serviceworkers", "cachestorage"],
  });
  player.setPermissionRequestHandler((_wc, _permission, reply) => reply(false));
  player.setPermissionCheckHandler(() => false);
  player.on("will-download", (event, item, contents) => {
    if (
      !contents ||
      new URL(contents.getURL()).origin !== server ||
      !item.getURL().startsWith("blob:" + server + "/") ||
      !/\.(json|lrc|csv)$/i.test(item.getFilename()) ||
      !["application/json", "text/plain", "text/csv"].includes(
        item.getMimeType(),
      )
    )
      event.preventDefault();
  });

  // Keep the configured origin for cookies, IndexedDB and SSE. No HTML,
  // styles or executable code can fall through to a remote web server.
  for (const scheme of ["https", "http"])
    player.protocol.handle(scheme, async (request) => {
      const url = new URL(request.url);
      if (url.origin !== server) {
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
      if (url.pathname.startsWith("/api/")) {
        if (server === offline)
          return Response.json(
            { error: "Connect an Avren server in Settings." },
            { status: 503 },
          );
        try {
          return await player.fetch(request, {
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
    icon: path.join(__dirname, "icon.png"),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    },
  });
  const web = win.webContents;
  web.setUserAgent(web.getUserAgent() + " AvrenLocal/1");
  const showSetup = () => win.loadURL(setup);
  const visit = () => win.loadURL(server + "/");
  web.on("will-navigate", (event, address) => {
    const url = new URL(address);
    event.preventDefault();
    if (url.origin === server && url.pathname === "/__avren/connect")
      return void showSetup();
    if (web.getURL() === setup && url.protocol === "avren:") {
      if (url.host === "back") return void visit();
      if (url.host === "connect") {
        const origin = parse(url.searchParams.get("address"));
        if (origin) {
          server = origin;
          fs.writeFileSync(config, server);
          void visit();
        }
      }
    }
  });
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
          {
            label: "Change server",
            accelerator: "CmdOrCtrl+Shift+S",
            click: showSetup,
          },
          { role: "reload" },
          { role: "togglefullscreen" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
    ]),
  );
  await visit();
});
app.on("window-all-closed", () => app.quit());
