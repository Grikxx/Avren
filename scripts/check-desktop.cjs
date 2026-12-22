// Exercise the packaged Linux client with an isolated profile and API-only server.
const { _electron } = require("playwright-core");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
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
  AVREN_LOSSLESS_DIR: dir,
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
writeFileSync(
  join(dir, track.id + ".flac"),
  flac,
);
const requests = [];
const server = http.createServer((req, res) => {
  requests.push(req.url);
  if (req.url === "/api/search")
    return res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify([track]));
  if (req.url.startsWith("/api/views/")) return res.end("{}");
  if (req.url.startsWith("/api/quality/"))
    return res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ flac: true, rates: {} }));
  if (req.url.startsWith("/api/")) app(req, res);
  else res.writeHead(404).end();
});
async function run() {
  await initialize();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const desktop = await _electron.launch({
    executablePath: resolve("release/desktop/linux-unpacked/avren-desktop"),
    args: ["--ozone-platform=headless", "--user-data-dir=" + dir],
    env: { ...process.env, XDG_CONFIG_HOME: dir },
    timeout: 15000,
  });
  try {
    const page = await desktop.firstWindow();
    await page.setViewportSize({ width: 1280, height: 800 });
    page.setDefaultTimeout(7000);
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await page.locator(".library-shortcuts").getByText("Downloads", { exact: true }).click();
    await page.getByRole("heading", { name: "Downloads" }).waitFor();
    console.log("Opened local downloads before configuration.");
    await page.getByTitle("Sign in", { exact: true }).click();
    await page.getByText("Connect server", { exact: true }).click();
    await page.getByLabel("Server address").fill("http://127.0.0.1:" + port);
    await page.getByText("Connect", { exact: true }).click();
    await page.getByTitle("Sign in", { exact: true }).click();
    await page.getByText("Create an account", { exact: true }).click();
    await page.getByLabel("Username").fill("packaged");
    await page.getByLabel("Password").fill("test desktop music");
    await page.locator("dialog .primary").click();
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
      const details = page.locator(".quality-controls details").filter({hasText:name});
      await details.locator("summary").click();
      await details.getByRole("radio", {name:"Lossless · FLAC"}).check();
    }
    await page.getByTitle("Close", { exact: true }).click();
    await button("Search").click();
    await page.getByLabel("Search music").fill("Test recording");
    await page.locator("main .track-info").first().click();
    await page.locator("footer .timeline").getByText("0:01").waitFor();
    await page.locator("footer [title=Pause]").click();
    await page.getByTitle("Options for Test recording").first().click();
    await page.getByTitle("Download song", { exact: true }).click();
    await page.getByText("Saved to Downloads").waitFor();
    assert(
      requests.some(
        (path) => path === "/api/audio/" + track.id + "?format=flac",
      ),
    );
    assert(requests.every((path) => path.startsWith("/api/")));
    console.log(
      "Sign-in, session cookie and live devices worked against an API-only host.",
    );
    server.close();
    server.closeAllConnections();
    await page.reload();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await button("Downloads").click();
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
