// The packaged app and the signed-in web player use the same device resolver.
// This listener accepts no credentials, URLs, paths to files or shell options.
const { app } = require("electron");
const { metadata } = require("./metadata.cjs");
const { createServer } = require("node:http");
const { pipeline } = require("node:stream/promises");
const { Readable } = require("node:stream");
const path = require("node:path");
const resources = app.isPackaged
  ? process.resourcesPath
  : path.resolve(__dirname, "../../release/tools");
const resolver = require(
  app.isPackaged
    ? path.join(resources, "engine/device-audio.js")
    : "../../apps/api/dist/device-audio.js",
);
const binary = path.join(
  resources,
  process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp_linux",
);

async function audio(url, method, range, signal, authorized) {
  const route = /^\/__avren\/(audio|quality)\/([a-zA-Z0-9_-]{11})$/.exec(
    url.pathname,
  );
  if (!route || !["GET", "HEAD"].includes(method))
    return new Response(null, { status: 404 });
  if (!(await authorized()))
    return Response.json(
      { error: "Sign in to Avren on this computer." },
      { status: 401 },
    );
  try {
    const duration = Number(url.searchParams.get("duration"));
    const skipRaw = url.searchParams.get("skipSource") || "";
    const skipSources = skipRaw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => ["saavn", "audius", "archive", "piped", "youtube"].includes(s));
    const encRaw = url.searchParams.get("enc") || "";
    const hint = {
      title: url.searchParams.get("title")?.slice(0, 200) || undefined,
      artist: url.searchParams.get("artist")?.slice(0, 120) || undefined,
      duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      skipSources: skipSources.length ? skipSources : undefined,
      encUrl: /^[A-Za-z0-9+/=]{16,512}$/.test(encRaw) ? encRaw : undefined,
    };
    return await resolver.deviceAudio(
      binary,
      route[2],
      route[1] === "quality",
      method,
      url.searchParams.get("format") ?? "auto",
      range,
      signal,
      url.searchParams.get("warm") === "1",
      false,
      url.searchParams.get("refresh") === "1",
      hint,
    );
  } catch (e) {
    return Response.json(
      { error: e.status ? e.message : "Audio unavailable." },
      { status: e.status || 502 },
    );
  }
}
function listen({ web, bridge }, authorized) {
  const address = new URL(bridge);
  const server = createServer(async (req, res) => {
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    try {
      if (
        req.headers.host !== address.host ||
        req.headers.origin !== web ||
        !req.url.startsWith("/__avren/") ||
        !["GET", "HEAD", "OPTIONS"].includes(req.method)
      )
        return res.writeHead(403).end();
      res.setHeader("Access-Control-Allow-Origin", web);
      res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Range");
      res.setHeader(
        "Access-Control-Expose-Headers",
        "Content-Range, Accept-Ranges, X-Avren-Kbps, X-Avren-Source",
      );
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Cache-Control", "no-store");
      if (req.method === "OPTIONS") return res.writeHead(204).end();
      const url = new URL(req.url, bridge);
      const importing = req.method === "GET" && /^\/__avren\/(meta|spotify)\//.test(url.pathname);
      if (importing && !(await authorized())) return res.writeHead(401).end();
      const result = importing ? await metadata(url, abort.signal, authorized) : await audio(
        url,
        req.method,
        req.headers.range,
        abort.signal,
        authorized,
      );
      res.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body)
        await pipeline(Readable.fromWeb(result.body), res, {
          signal: abort.signal,
        });
      else res.end();
    } catch {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    }
  });
  server.on("error", () =>
    console.warn("Browser playback is unavailable on the local port."),
  );
  server.listen(Number(address.port), "127.0.0.1");
  app.once("before-quit", () => {
    server.close();
    server.closeAllConnections();
  });
}
module.exports = { audio, listen };
