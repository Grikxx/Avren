// Run after npm run build. All accounts, playback and provider responses are disposable.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { chromium } = require("playwright-core");
const dir = mkdtempSync(join(tmpdir(), "avren-browser-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  AVREN_DATA_DIR: dir,
  TURSO_DATABASE_URL: "",
  TURSO_AUTH_TOKEN: "",
});
const { app } = require("../apps/api/dist/index.js");
const { initialize, db } = require("../apps/api/dist/db.js");

function tone(seconds = 12) {
  const wav = Buffer.alloc(44 + seconds * 16000);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 44; i < wav.length; i += 2)
    wav.writeInt16LE(Math.round(1300 * Math.sin(i * 0.16)), i);
  return wav;
}
const audio = tone();
const songs = ["First", "Second", "Third"].map((title, i) => ({
  id: "0123456789" + i,
  title,
  artist: "The Echoes",
  duration: 12,
  coverUrl: "/art/records.jpg",
}));
const credits = songs.map(({ title, artist, duration }) => ({
  title,
  artist,
  duration,
}));
const spotify = "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M";
const failures = [];
const title = (page, value) => page.getByTitle(value, { exact: true });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const close = (page) => title(page, "Close").click();
const foot = (page) => page.locator("footer");
const dialog = (page) => page.locator("dialog");
const bar = (page) => foot(page).locator(".timeline time").first();

async function client(browser, url, width = 1280) {
  const page = await browser.newPage({
    viewport: { width, height: 840 },
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    window.audios = [];
    window.Audio = class extends Audio {
      constructor() {
        super();
        window.audios.push(this);
      }
    };
  });
  page.on("pageerror", (e) => failures.push(e.message));
  const log = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) log.push(r.url());
  });
  await page.route("**/api/playlist", (r) =>
    r.fulfill({
      json: {
        source: spotify,
        name: "River",
        credits,
        missing: [],
        truncated: false,
      },
    }),
  );
  await page.route("**/api/match", (r) =>
    r.fulfill({
      json: songs.map((song, i) => ({ matched: i !== 2, choices: [song] })),
    }),
  );
  await page.route("**/api/lyrics", (r) =>
    r.fulfill({
      json: [
        {
          id: 8,
          trackName: "First",
          artistName: "The Echoes",
          duration: 12,
          synced: true,
          text: "[00:00.00] One\n[00:03.00] Two",
        },
      ],
    }),
  );
  await page.route("**/api/search", (r) => r.fulfill({ json: songs }));
  await page.route("**/api/audio/**", (r) => {
    const url = r.request().url();
    if (url.endsWith(songs[0].id))
      return r.fulfill({ status: 502, json: { error: "Temporary failure" } });
    const offset = Number(
      r
        .request()
        .headers()
        .range?.match(/bytes=(\d+)-/)?.[1] || 0,
    );
    return r.fulfill({
      status: 206,
      headers: {
        "accept-ranges": "bytes",
        "content-range":
          "bytes " + offset + "-" + (audio.length - 1) + "/" + audio.length,
      },
      contentType: "audio/wav",
      body: audio.subarray(offset),
    });
  });
  await page.goto(url + "/#library", { waitUntil: "domcontentloaded" });
  await button(page, "Import playlist").waitFor();
  return { page, log };
}

async function playlist(page) {
  await button(page, "Import playlist").click();
  await page
    .getByLabel("Playlist link or ID")
    .fill("https://open.spotify.com/playlist/" + spotify.split(":")[2]);
  await button(page, "Preview playlist").click();
  await dialog(page).getByText("2 songs ready", { exact: false }).waitFor();
  await dialog(page).locator("summary").last().click();
  await dialog(page).locator(".match-entry .track-info").last().click();
  await dialog(page).getByText("3 songs ready", { exact: false }).waitFor();
  await button(page, "Save playlist").click();
  await title(page, "Playlist options").click();
  await page.getByLabel("Folder").fill("Night");
  await page.getByRole("switch", { name: "Pin playlist" }).click();
  await button(page, "Save changes").click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("Night · 3 songs", { exact: false }).waitFor();
  await page.getByLabel("Filter songs").fill("Second");
  assert.equal(await page.locator("main .track-row").count(), 1);
  await page.getByLabel("Filter songs").clear();
  await page.getByLabel("Sort songs").selectOption("Reverse order");
  assert.equal(
    await page.locator("main .track-row b").first().innerText(),
    "Third",
  );
  await page.getByLabel("Sort songs").selectOption("Original order");
}

async function playback(page, log) {
  await button(page, "Play all").click();
  await bar(page).getByText("0:01").waitFor({ state: "attached" });
  assert(log.some((url) => url.includes("?format=")));
  await title(foot(page), "Pause").click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await foot(page).getByText("First", { exact: true }).waitFor();
  assert.notEqual(await bar(page).innerText(), "0:00");
  await title(foot(page), "Play").click();
  await bar(page).getByText("0:02").waitFor();
  await title(foot(page), "Pause").click();
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("avren-guest")).listens.length,
    ),
    1,
  );
  await title(foot(page), "Queue").click();
  await button(dialog(page), "Lyrics").click();
  await button(page, "Find lyrics").click();
  await dialog(page).locator(".import-songs button").first().click();
  await button(page, "Save").click();
  await button(page, "Two").click();
  assert.equal(await bar(page).innerText(), "0:03");
  await button(page, "Back to queue").click();
  const grip = dialog(page).locator(".grip").last();
  await grip.focus();
  await page.keyboard.press("ArrowUp");
  assert.equal(
    await dialog(page).locator("[data-index='1'] b").innerText(),
    "Third",
  );
  await button(dialog(page), "Select").click();
  await page.getByLabel("Select Second").check();
  await button(page, "Remove 1").click();
  assert.equal(await dialog(page).locator("[data-index]").count(), 2);
  await button(page, "Sound").click();
  await page.getByLabel("Crossfade").fill("2");
  await page.getByRole("switch", { name: "Level song volume" }).click();
  await close(page);
  await title(foot(page), "Play").click();
  await foot(page).getByLabel("Seek").fill("9");
  await foot(page)
    .getByText("Third", { exact: true })
    .waitFor({ timeout: 2800 });
  assert.equal(
    await page.evaluate(() => window.audios.filter((a) => !a.paused).length),
    2,
    "Both decks play during the transition",
  );
  await title(foot(page), "Queue").click();
  await dialog(page).getByText("Sleep timer").click();
  await button(page, "End of track").click();
  await dialog(page).getByLabel("Seek").fill("11");
  await title(dialog(page), "Play").waitFor();
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("avren-guest")).listens.length,
    ),
    2,
  );
  await close(page);
  assert.equal(await page.locator("iframe, video").count(), 0);
}

async function fullSpotify(page) {
  await page.route("**/api/playlist", (r) =>
    r.fulfill({
      json: {
        source: spotify,
        name: "Long",
        credits: Array(100).fill(credits[0]),
        missing: [],
        truncated: true,
      },
    }),
  );
  await page.route("**/api/match", (r) => {
    const rows = r.request().postDataJSON();
    return r.fulfill({
      json: rows.map(({ spotifyTrack }) => {
        const track = {
          ...songs[0],
          title: "Song " + Number(spotifyTrack),
          id: spotifyTrack.slice(-11),
        };
        return { credit: track, matched: true, choices: [track] };
      }),
    });
  });
  await button(page, "Import playlist").click();
  await page.getByLabel("Playlist link or ID").fill(spotify);
  await button(page, "Preview playlist").click();
  await dialog(page)
    .getByText("Spotify shared only a preview", { exact: false })
    .waitFor();
  await page
    .getByLabel("Spotify track links")
    .fill(
      Array.from(
        { length: 222 },
        (_, i) =>
          "https://open.spotify.com/track/" + String(i + 1).padStart(22, "0"),
      ).join("\n"),
    );
  await button(page, "Match pasted songs").click();
  await dialog(page).getByText("222 songs ready", { exact: false }).waitFor();
  await button(page, "Save playlist").click();
  await page.getByLabel("Song range").selectOption("2");
  await page.locator("main").getByText("Song 222", { exact: true }).click();
  await foot(page).getByText("Song 222", { exact: true }).waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await foot(page).getByText("Song 222", { exact: true }).waitFor();
  await title(foot(page), "Queue").click();
  assert.equal(
    await dialog(page).locator(".pager small").innerText(),
    "of 222",
  );
  await close(page);
}

async function local(page, log) {
  const before = log.length;
  await button(page, "Local files").click();
  await page
    .locator('main input[type="file"]')
    .setInputFiles({
      name: "Artist - Local.wav",
      mimeType: "audio/wav",
      buffer: audio,
    });
  await page.locator("main .track-info").click();
  await bar(page).getByText("0:01").waitFor({ state: "attached" });
  await title(foot(page), "Pause").click();
  await title(foot(page), "Open player").click();
  await button(dialog(page), "Lyrics").click();
  assert.equal(await button(page, "Find lyrics").count(), 0);
  assert(
    !log.slice(before).some((url) => /audio|lyrics|search|control/.test(url)),
  );
  await close(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await foot(page).getByText("Local", { exact: true }).waitFor();
  assert.equal(await page.locator("main .track-row time").innerText(), "0:12");
}

async function signIn(p, register) {
  await button(p, "Sign in").click();
  if (register) await button(p, "Create an account").click();
  await p.getByLabel("Username").fill("listener");
  await p.getByLabel("Password").fill("test listener pass");
  await dialog(p).locator(".primary").click();
  await title(p, "Account settings").waitFor();
  await title(p, "Devices").click();
  await dialog(p).getByText("This device", { exact: false }).waitFor();
  await close(p);
}

async function devices(browser, url) {
  const { page: a } = await client(browser, url);
  const { page: b } = await client(browser, url);
  await signIn(a, true);
  await signIn(b, false);
  await button(a, "Search").click();
  await a.getByLabel("Search music").fill("Echo");
  await a.locator("main .track-info").nth(1).click();
  await bar(a).getByText("0:01").waitFor();
  await foot(b).getByText("Second", { exact: true }).waitFor();
  await title(foot(b), "Pause").click();
  await title(foot(a), "Play").waitFor();
  await title(b, "Devices").click();
  await dialog(b).getByText("This device", { exact: false }).click();
  await foot(b).getByText("The Echoes", { exact: true }).waitFor();
  await title(foot(b), "Play").click();
  await foot(b).getByLabel("Seek").fill("5");
  await bar(b).getByText("0:06").waitFor();
  await title(foot(b), "Pause").click();
  const info = await b.evaluate(
    async () => await (await fetch("/api/me")).json(),
  );
  assert.equal(info.library.listens.length, 1);
  await title(foot(a), "Next").click();
  await foot(b).getByText("Third", { exact: true }).waitFor();
}

async function run() {
  await initialize();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROME_BIN,
      channel: process.env.CHROME_BIN ? undefined : "chrome",
    });
    const desktop = await client(browser, url);
    await playlist(desktop.page);
    await playback(desktop.page, desktop.log);
    console.log(
      "Import, correction, folders, playback recovery, queue, lyrics, crossfade and sleep passed.",
    );
    const large = await client(browser, url);
    await fullSpotify(large.page);
    console.log(
      "Limited Spotify preview, paste all, 222-song save and restore passed.",
    );
    const mobile = await client(browser, url, 390);
    await local(mobile.page, mobile.log);
    console.log(
      "Mobile local import, metadata, privacy and paused restore passed.",
    );
    await devices(browser, url);
    console.log(
      "Two-browser control, transfer, seek and listening history passed.",
    );
    assert.deepEqual(failures, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
    db.close();
    rmSync(dir, { force: true, recursive: true });
  }
}
run().catch((e) => {
  console.error(e, failures);
  process.exitCode = 1;
});
