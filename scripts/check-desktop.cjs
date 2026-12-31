// Exercise the packaged Linux client with an isolated profile and API-only server.
const { _electron } = require("playwright-core");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { once } = require("node:events");
const http = require("node:http");
const dir = mkdtempSync(join(tmpdir(), "avren-electron-test-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  TURSO_DATABASE_URL: "",
  TURSO_AUTH_TOKEN: "",
  AVREN_DATA_DIR: dir,
  AVREN_API_ONLY: "1",
});
const { app } = require("../apps/api/dist/index.js");
const { initialize, db } = require("../apps/api/dist/db.js");
const flac = require("./test-flac.cjs");
const track = {
  title: "Test recording",
  artist: "Avren",
  id: "01234567890",
  duration: 4,
  coverUrl: "/art/records.jpg",
};
const { clientSyntheticId } = require("../apps/api/dist/provider-ids.js");
const { musicEndpoint } = require("../apps/api/dist/music-routes.js");
const requests = [];
const server = http.createServer((req, res) => {
  requests.push(req.url);
  if (req.url.startsWith("/api/")) app(req, res);
  else res.writeHead(404).end();
});
async function run() {
  await initialize();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  for (const path of ["search/all","recommend/feed","artist","lyrics","saavn/reco","meta/enrich","brain/feedback","audio/01234567890"]) {
    const resp = await fetch("http://127.0.0.1:"+port+"/api/"+path);
    assert.equal(resp.status, 404, path);
    assert.match((await resp.json()).error, /on your device/);
  }
  requests.length = 0;
  const desktop = await _electron.launch({
    executablePath: resolve(process.env.AVREN_DESKTOP_BIN || "release/desktop/linux-unpacked/avren-desktop"),
    args: [
      "--ozone-platform=headless",
      "--user-data-dir=" + dir,
      "--host-resolver-rules=MAP avren-api.onrender.com ~NOTFOUND",
    ],
    env: { ...process.env, XDG_CONFIG_HOME: dir },
    timeout: 15000,
  });
  try {
    const page = await desktop.firstWindow();
    await page.setViewportSize({ width: 1280, height: 800 });
    page.setDefaultTimeout(7000);
    // Use a disposable HTTP API and a synthetic track in place of the real
    // provider. Keep the packaged protocol handlers and login checks intact.
    await desktop.evaluate(
      ({ session }, { port, host, fixture, song, recording }) => {
        // Substitute only the upstream catalog response. The native bridge
        // and its route allowlist still process the renderer request.
        globalThis.fetch = async input => {
          const url = new URL(input);
          if (url.hostname === "www.jiosaavn.com" &&
              url.searchParams.get("__call") === "search.getResults" &&
              url.searchParams.get("q") === recording.title)
            return Response.json({ results: [{ ...recording, primary_artists:recording.artist,
              encrypted_media_url:"synthetic-test-metadata" }] });
          return Response.json({}, {status:503});
        };
        const player = session.defaultSession;
        const fetch = player.fetch.bind(player);
        player.fetch = (url, options) => {
          if (!url.startsWith(host + "/api/"))
            throw Error("Unexpected request");
          return fetch(
            "http://127.0.0.1:" + port + url.slice(host.length),
            options,
          );
        };
        const cookies = player.cookies.get.bind(player.cookies);
        player.cookies.get = async (filter) => {
          if (filter.url !== host || filter.name !== "__Host-avren")
            return cookies(filter);
          const local = await cookies({
            url: "http://127.0.0.1:" + port,
            name: "avren",
          });
          return local.map((cookie) => ({ ...cookie, secure: true }));
        };
        const cache = process.getBuiltinModule("module")._cache;
        const engine = Object.keys(cache).find((key) =>
          key.endsWith("/engine/device-audio.js"),
        );
        cache[engine].exports.deviceAudio = async (
          bin,
          id,
          quality,
          method,
          format,
        ) => {
          if (id !== song || !bin.endsWith("/yt-dlp_linux"))
            throw Error("Unexpected source");
          if (quality) return Response.json({ flac: true, rates: {} });
          if (format !== "flac") throw Error("Expected FLAC");
          return new Response(Buffer.from(fixture, "base64"), {
            headers: { "Content-Type": "audio/flac" },
          });
        };
      },
      {
        port,
        host: require("../apps/web/lib/origins.json").api,
        fixture: flac.toString("base64"),
        song: clientSyntheticId("sv",track.id),
        recording: track,
      },
    );
    await page.reload();
    assert.equal(page.url(), "https://player.avren.invalid/");
    await page.getByRole("heading", { name: "Sign in to Avren" }).waitFor();
    assert.equal(await page.locator("footer, .workspace, .side").count(), 0);
    assert(requests.includes("/api/me"));
    assert.equal(
      await page.evaluate(
        async () => (await fetch("/__avren/audio/01234567890")).status,
      ),
      401,
    );
    await page.getByText("Create an account", { exact: true }).click();
    await page.getByLabel("Username").fill("packaged");
    await page.getByLabel("Password").fill("test desktop music");
    await page.locator("form .primary").click();
    await page.getByTitle("Account settings", { exact: true }).waitFor();
    await page.getByTitle("Devices", { exact: true }).click();
    await page
      .locator("dialog")
      .getByText("This device", { exact: false })
      .waitFor();
    await page.reload();
    await page.getByTitle("Account settings", { exact: true }).waitFor();
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Settings").click();
    await button("Sound settings").click();
    for (const name of ["Streaming quality", "Download quality"]) {
      const details = page
        .locator(".quality-controls details")
        .filter({ hasText: name });
      await details.locator("summary").click();
      await details.getByRole("radio", { name: "Lossless · FLAC" }).check();
    }
    await page.getByTitle("Close", { exact: true }).click();
    await button("Search").click();
    await page.getByLabel("Search music").fill("Test recording");
    await page.locator("main .track-info").first().click();
    await page.locator("footer .timeline").getByText("0:01").waitFor();
    const syncs = requests.filter(url => url === "/api/me").length;
    await button("Reload").click();
    await page.getByText("Library updated").waitFor();
    assert.equal(requests.filter(url => url === "/api/me").length, syncs + 1);
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
    await page.locator("footer .timeline").getByText("0:02").waitFor();
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
    await page.locator("footer [title=Pause]").click();
    await page.getByTitle("Options for Test recording").first().click();
    await page.getByTitle("Download song", { exact: true }).click();
    await page.getByText("Saved to Downloads").waitFor();
    // A wake event should replace a silent SSE stream with the same device ID.
    const streams = () => requests.filter(url => url.startsWith("/api/live?"));
    const before = streams();
    await page.waitForTimeout(1100);
    await desktop.evaluate(({powerMonitor}) => powerMonitor.emit("resume"));
    for(let n=0;n<40 && streams().length===before.length;n++) await page.waitForTimeout(50);
    assert(streams().length > before.length);
    assert.equal(streams().at(-1), before.at(-1));
    console.log("Hidden playback advanced and desktop wake reconnected with the same device ID.");
    assert(!requests.some(path => musicEndpoint.test(path.slice(5))), "Hosted music request");
    assert(requests.every((path) => path.startsWith("/api/")));
    console.log(
      "Sign-in, session cookie and live devices worked against an API-only host.",
    );
    server.close();
    server.closeAllConnections();
    await page.reload();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await page
      .locator(".library-shortcuts")
      .getByText("Downloads", { exact: true })
      .click();
    await button("Play all").click();
    await page.locator("footer .timeline").getByText("0:01").waitFor();
    console.log("FLAC streamed, downloaded and played offline after reload.");
    await button("Library").click();
    await page.getByText("Local files", { exact: true }).click();
    await page.getByText("Add files", { exact: true }).waitFor();
    console.log("Local library reopened with server stopped.");
  } catch (error) {
    const page = desktop.windows()[0];
    console.error(
      "Requests",
      requests.map((s) => s.split("?")[0]),
      page?.url(),
      await page
        ?.locator("body")
        .innerText({ timeout: 1200 })
        .catch(() => "unavailable"),
    );
    throw error;
  } finally {
    await desktop.close();
  }
}
run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    server.close();
    server.closeAllConnections();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
