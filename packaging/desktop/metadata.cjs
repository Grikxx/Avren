
// Both the packaged player and the signed-in loopback client use this
// allowlist. The caller cannot supply a destination or upstream credentials.
async function metadata(url, signal, authorized) {
  const path = url.pathname;
  if (path.startsWith("/__avren/spotify/")) {
    const m = /^\/__avren\/spotify\/(playlist|album)\/([A-Za-z0-9]{22})$/.exec(path);
    if (!m) return Response.json({ error: "Invalid Spotify link." }, { status: 400 });
    if (!(await authorized())) return Response.json({ error: "Sign in to Avren first." }, { status: 401 });
    try {
      const { extractSpotifyLocal } = require("./spotify-local.cjs");
      return Response.json(await extractSpotifyLocal(m[1], m[2], signal));
    } catch (err) {
      return Response.json({ error: err.message || "Spotify import failed." }, { status: 502 });
    }
  }
  const route = path.slice("/__avren/meta/".length);
  const headers = { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36" };
  let target, body;
  if (route === "saavn") target = "https://www.jiosaavn.com/api.php" + url.search;
  else if (route === "itunes") target = "https://itunes.apple.com/search" + url.search;
  else if (route === "lyrics") {
    target = "https://lrclib.net/api/search" + url.search;
    headers["User-Agent"] = "Avren (https://github.com/Grikxx/Avren)";
  }
  else if (route === "archive") target = "https://archive.org/advancedsearch.php" + url.search;
  else if (route === "audius") target = "https://api.audius.co/v1/tracks/search" + url.search;
  else if (/^deezer\/(?:search|search\/artist|search\/album|album\/\d+(?:\/tracks)?|artist\/\d+(?:\/top|\/albums|\/related)?)$/.test(route))
    target = "https://api.deezer.com/" + route.slice(7) + url.search;
  else if (/^track\/[a-zA-Z0-9]{22}$/.test(route)) target = "https://open.spotify.com/embed/" + route;
  else if (/^youtube\/info\/[\w-]{11}$/.test(route))
    target = "https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D" + route.slice(-11);
  else if (/^segments\/[\w-]{11}$/.test(route))
    target = "https://sponsor.ajay.app/api/skipSegments?videoID=" + route.slice(-11) + "&categories=%5B%22music_offtopic%22%5D";
  else if (/^youtube\/(browse|search|next)$/.test(route)) {
    body = url.searchParams.get("body");
    if (!body || body.length > 16000) return new Response(null, { status: 400 });
    target = "https://www.youtube.com/youtubei/v1/" + route.slice(8) + "?prettyPrint=false";
    headers["Content-Type"] = "application/json";
    headers.Origin = "https://www.youtube.com";
  } else return new Response(null, { status: 403 });
  try {
    const up = await fetch(target, {
      method: body ? "POST" : "GET", body, headers, redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12500)]),
    });
    if (!up.ok) return new Response(null, { status: up.status });
    return new Response(up.body, {
      headers: {
        "Content-Type": route.startsWith("track/") ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=120",
      },
    });
  } catch {
    return Response.json({ error: "Metadata unavailable" }, { status: 502 });
  }
}
module.exports = { metadata };
