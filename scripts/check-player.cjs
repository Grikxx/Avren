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
const { readPlaylistGrid } = require("../apps/api/dist/spotify-public.js");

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
const bridge = "http://127.0.0.1:47643/__avren/";
const localReply = (route, json) => route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*" } });
const saavn = (route, title, artist = "The Echoes", duration = 12) => localReply(route, {
  results: [{ id: "test-" + title, title, primary_artists: artist, duration, encrypted_media_url: "fixturemetadata12345" }],
});
function youtubePage(name, tracks, continuation) {
  const contents = tracks.map(({id, title, artist, video}) => ({
    musicResponsiveListItemRenderer: {
      playlistItemData: {videoId: id},
      flexColumns: [
        {musicResponsiveListItemFlexColumnRenderer: {text: {runs: [{text: title,
          navigationEndpoint: {watchEndpoint:{videoId:id,watchEndpointMusicSupportedConfigs:{
            watchEndpointMusicConfig:{musicVideoType: video ? "MUSIC_VIDEO_TYPE_OMV" : "MUSIC_VIDEO_TYPE_ATV"},
          }}}}]}}},
        {musicResponsiveListItemFlexColumnRenderer: {text: {runs: [{text: artist,
          navigationEndpoint: {browseEndpoint:{browseId:"UC"+"x".repeat(22)}}}]}}},
      ],
    },
  }));
  return { contents: { sectionListRenderer: { contents: [
    {musicResponsiveHeaderRenderer:{title:{runs:[{text:name}]}}},
    {musicPlaylistShelfRenderer:{contents, continuations:continuation ? [{nextContinuationData:{continuation}}] : []}},
  ] } } };
}
const title = (page, value) => page.getByTitle(value, { exact: true });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const close = (page) => title(page, "Close").click();
const foot = (page) => page.locator("footer");
const dialog = (page) => page.locator("dialog:not(.app-dialog)");
const bar = (page) => foot(page).locator(".timeline time").first();

function unifiedSearch(r, results=songs, extra={}) {
  return r.fulfill({json:{query:r.request().postDataJSON()?.query,songs:results,topResult:results[0],
    artists:[],eps:[],albums:[],playlists:[],podcasts:[],sources:[],suggestions:[],degraded:false,...extra}});
}
let profile = 0;
async function client(browser, url, width = 1280, serviceWorkers = "block", signedOut = false) {
  const page = await browser.newPage({
    viewport: { width, height: 840 },
    serviceWorkers,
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
  await page.route(bridge + "spotify/**", (r) =>
    localReply(r, {
        source: spotify,
        name: "River",
        credits,
        missing: [],
        truncated: false,
    }),
  );
  await page.route(bridge + "meta/**", r => localReply(r, {}));
  await page.route(bridge + "meta/saavn?*", r => {
    const title = new URL(r.request().url()).searchParams.get("q").split(" The Echoes")[0];
    return saavn(r, title, title === "Third" ? "Echoes" : "The Echoes");
  });
  await page.route(bridge + "meta/youtube/browse?*", r => localReply(r, youtubePage("Coast", songs)));
  await page.route("**/api/lyrics", (r) =>
    r.fulfill({
      json: [
        {
          id: 8,
          trackName: "First",
          artistName: "The Echoes",
          duration: 12,
          synced: true,
          wordSync: true,
          instrumental: false,
          text: "[00:00.00]<00:00.00>One <00:04.00>more\n[00:06.00] Two",
        },
      ],
    }),
  );
  await page.route("**/api/lyrics/youtube", (r) =>
    r.request().postDataJSON().id === songs[1].id
      ? r.fulfill({
          json: { text: "Plain line\nAnother line", source: "YouTube Music" },
        })
      : r.fulfill({ status: 404, json: { error: "Unavailable" } }),
  );
  await page.route("**/api/related", (r) =>
    r.fulfill({
      json: [
        { ...songs[0], id: "01234567893", title: "Fourth" },
        { ...songs[0], id: "01234567894", title: "Fourth (Official Audio)" },
        songs[1],
      ],
    }),
  );
  await page.route("**/api/search", (r) => r.fulfill({ json: songs }));
  await page.route("**/api/search/all", (r) => unifiedSearch(r));
  await page.route("**/api/search/suggest**", r=>r.fulfill({json:{suggestions:[]}}));
  await page.route("**/api/segments/**", r=>r.fulfill({json:{segments:[]}}));
  await page.route("**/api/recommend/**", r=>r.fulfill({json:{tracks:[]}}));
  await page.route("**/api/views/**", (r) => r.fulfill({ json: { views: 78123 } }));
  await page.route("**/api/quality/**", (r) =>
    r.fulfill({
      json: {
        flac: false,
        rates: {
          saver: { rate: 48, ext: "m4a" },
          normal: { rate: 70, ext: "webm" },
          high: { rate: 128, ext: "m4a" },
          best: { rate: 150, ext: "webm" },
        },
      },
    }),
  );
  await page.route("**/api/audio/**", (r) => {
    const url = r.request().url();
    if (url.endsWith(songs[0].id) || (new URL(url).searchParams.get("title") === "First" && !url.includes("refresh=1")))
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
  await page.getByRole("heading", {name:"Sign in to Avren"}).waitFor();
  assert.equal(await page.locator(".workspace, footer, .side").count(), 0);
  if (!signedOut) {
    await signIn(page, true, "profile_" + ++profile, false);
    await button(page, "Import playlist").waitFor();
  }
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
  await button(page,"Refresh from Spotify").waitFor();
  await title(dialog(page),"Download all").waitFor();
  await button(page,"Edit details").click();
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
  assert(log.some(url => url.includes("/api/audio/") && new URL(url).searchParams.get("refresh")==="1"));
  await title(foot(page), "Pause").click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await foot(page).getByText("First", { exact: true }).waitFor();
  assert.notEqual(await bar(page).innerText(), "0:00");
  await title(foot(page), "Play").click();
  await bar(page).getByText("0:02").waitFor();
  await title(foot(page), "Pause").click();
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("avren-library-" + localStorage.getItem("avren-local-owner"))).listens.length,
    ),
    1,
  );
  await title(foot(page), "Queue").click();
  assert(!log.some((url) => url.includes("/api/lyrics")));
  await button(dialog(page), "Lyrics").click();
  await dialog(page).getByText("LRCLIB", { exact: true }).waitFor();
  const active = dialog(page).locator(".lyric-lines [aria-current]");
  assert.equal(await active.locator(".upcoming").innerText(), "more");
  await active.hover();
  await page.mouse.wheel(0, 200);
  await button(page, "Follow lyrics").click();
  await button(page, "Back to queue").click();
  await button(dialog(page), "Lyrics").click();
  await dialog(page).getByText("LRCLIB", { exact: true }).waitFor();
  assert.equal(log.filter((url) => url.includes("/api/lyrics")).length, 1);
  await button(page, "Edit lyrics").click();
  await button(page, "Find lyrics").click();
  await dialog(page).locator(".import-songs button").first().click();
  await page.getByLabel("Offset (s)").fill("1");
  await button(page, "Save").click();
  await button(page, "Two").click();
  assert.equal(await bar(page).innerText(), "0:05");
  assert.equal(await active.innerText(), "Two");
  await close(page);
  await title(foot(page), "Queue").click();
  await button(dialog(page), "Lyrics").click();
  await dialog(page).getByText("On this device", { exact: true }).waitFor();
  assert.equal(await active.innerText(), "Two");
  assert.equal(log.filter((url) => url.includes("/api/lyrics")).length, 2);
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
  assert.deepEqual(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("avren-library-" + localStorage.getItem("avren-local-owner"))).listens.map(
        (t) => t.feedback,
      ),
    ),
    ["completed", "completed"],
  );
  await close(page);
  assert.equal(await page.locator("iframe, video").count(), 0);
}

async function publicGrid(browser) {
  const page = await browser.newPage();
  await page.setContent(
    '<div data-testid="playlist-tracklist" aria-rowcount="224"></div><div data-testid="tracklist-row">More like this</div>',
  );
  await page.evaluate(() => {
    const grid = document.querySelector("[aria-rowcount]");
    function draw(from) {
      grid.replaceChildren();
      for (let i = from; i <= Math.min(223, from + 48); i++) {
        const row = document.createElement("div");
        row.dataset.testid = "tracklist-row";
        row.setAttribute("aria-rowindex", String(i + 1));
        row.innerHTML =
          i === 120
            ? "Unavailable"
            : '<a href="/track/' +
              i +
              '">Song ' +
              i +
              '</a><a href="/artist/A">Echo</a><a href="/artist/B">Lake</a><div role="gridcell">2:15</div>';
        row.scrollIntoView = () => draw(i - 5);
        grid.append(row);
      }
    }
    draw(1);
  });
  const signal = new AbortController().signal;
  const result = await readPlaylistGrid(page, 100, signal);
  assert.equal(result.credits.length, 222);
  assert.equal(result.missing.length, 1);
  assert.equal(result.credits[119].title, "Song 121");
  assert.deepEqual(result.credits.at(-1), {
    title: "Song 223",
    artist: "Echo, Lake",
    duration: 135,
  });
  await assert.rejects(readPlaylistGrid(page, 300, signal));
  await assert.rejects(readPlaylistGrid(page, 100, AbortSignal.abort()), {
    name: "AbortError",
  });
  await page.close();
}

async function singleLink(page) {
  const list = Array.from({ length: 222 }, (_, i) => ({
    ...credits[0],
    title: "Song " + (i + 1),
  }));
  let requests = 0;
  await page.route(bridge + "spotify/**", (r) => {
    assert.equal(r.request().url(), bridge + "spotify/playlist/" + spotify.split(":")[2]);
    requests++;
    return localReply(r, {source:spotify, name:"Ocean", credits:list, missing:[], truncated:false});
  });
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const matched = [];
  await page.route(bridge + "meta/saavn?*", async r => {
    await wait;
    const n = Number(new URL(r.request().url()).searchParams.get("q").split(" ")[1]);
    const retry = matched.length >= list.length;
    matched.push(n);
    return saavn(r, "Song " + n, !retry && [9,101].includes(n) ? "Echoes" : "The Echoes");
  });
  await button(page, "Import playlist").click();
  await page
    .getByLabel("Playlist link or ID")
    .fill(
      "https://open.spotify.com/playlist/" +
        spotify.split(":")[2] +
        "?si=example",
    );
  await button(page, "Preview playlist").click();
  await dialog(page).getByText("Matching on device… 0/222").waitFor();
  await close(page);
  await button(page, "Home").click();
  release();
  await button(page, "Library").first().click();
  await button(page, "Review Ocean").click();
  await dialog(page)
    .getByText("220 songs ready · 2 awaiting a match")
    .waitFor();
  const ninth = dialog(page).locator(".match-entry").nth(8);
  await ninth.locator("summary").click();
  await ninth.locator(".track-info").first().click();
  await button(page, "Save playlist").click();
  await title(page, "Playlist options").click();
  await button(page, "Match 1 remaining song").waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem("avren-library-" + localStorage.getItem("avren-local-owner"))).playlists[0],
    );
  const first = await saved();
  assert.equal(first.tracks.length, 221);
  assert.equal(first.unmatched[0].index, 100);
  await title(page, "Playlist options").click();
  await button(page, "Match 1 remaining song").click();
  await dialog(page).getByText("222 songs ready").waitFor();
  await button(page, "Replace playlist").click();
  await page.locator(".app-dialog-ok").click();
  await dialog(page).waitFor({ state: "hidden" });
  await page.reload({ waitUntil: "domcontentloaded" });
  const all = await saved();
  assert.equal(requests, 1);
  assert.equal(matched.pop(), 101);
  assert.deepEqual(matched.sort((a,b) => a-b), list.map((_,i) => i+1));
  assert.deepEqual(
    all.tracks.map((t) => t.title),
    list.map((t) => t.title),
  );
  assert.equal(all.unmatched, undefined);
}

async function youtubeImport(browser, url) {
  const {page,log} = await client(browser,url);
  const name = "profile_" + profile;
  const second = await client(browser,url,1280,"block",true);
  await signIn(second.page,false,name,false);
  const calls = [];
  const raw = {...songs[0],title:"OutStation - Dilhaara (Official Music Video) | New Song 2026",artist:"Studio Channel",video:true};
  await page.route(bridge + "meta/youtube/browse?*", r => {
    const data = JSON.parse(new URL(r.request().url()).searchParams.get("body"));
    calls.push(data.continuation || data.browseId);
    return localReply(r, data.continuation
      ? youtubePage("My playlist", [songs[1]])
      : youtubePage("My playlist", [raw], "next-1"));
  });
  await page.route(bridge + "meta/saavn?*", r => {
    const q = new URL(r.request().url()).searchParams.get("q");
    if (q === "Dilhaara OutStation") return saavn(r,"Dilhaara","Outstation",149);
    return saavn(r,"Second");
  });
  await button(page,"Import playlist").click();
  await page.getByLabel("Playlist link or ID").fill("https://music.youtube.com/playlist?list=PLBCF2DAC6FFB574DE");
  await button(page,"Preview playlist").click();
  await dialog(page).getByText("2 songs ready").waitFor();
  await button(page,"Save playlist").click();
  await page.getByRole("heading",{name:"My playlist",exact:true}).waitFor();
  await second.page.getByText("My playlist",{exact:true}).first().waitFor();
  await second.page.getByText("My playlist",{exact:true}).first().click();
  await second.page.locator("main").getByText("Dilhaara",{exact:true}).first().waitFor();
  const list = (await (await second.page.request.get(url + "/api/me")).json()).library.playlists[0];
  assert.deepEqual(list.tracks.map(t => t.title), ["Dilhaara","Second"]);
  assert.equal(list.tracks[0].duration,149);
  assert.match(list.tracks[0].id,/^sv_/);
  assert(!JSON.stringify(list).includes("fixturemetadata"));
  assert.deepEqual(calls,["VLPLBCF2DAC6FFB574DE","next-1"]);
  assert.equal(log.filter(s => s.endsWith("/api/library")).length,1);
  assert(!log.some(s=>/\/api\/(playlist|match|search)\b/.test(s)));
  await second.page.close();
  await page.close();
}

async function fullSpotify(page) {
  await page.route(bridge + "spotify/**", r => localReply(r, {
    source: spotify, name:"Long", credits: Array(100).fill(credits[0]), missing:[], truncated:true,
  }));
  await page.route(bridge + "meta/track/*", r => {
    const n = Number(r.request().url().split("/").pop());
    const entity = {title: "Song " + n, artists:[{name: "The Echoes"}], duration:12000};
    return r.fulfill({headers:{"Access-Control-Allow-Origin":"*"}, body:
      '<script id="__NEXT_DATA__">' + JSON.stringify({props:{pageProps:{state:{data:{entity}}}}}) + '</script>'});
  });
  await button(page, "Import playlist").click();
  await page.getByLabel("Playlist link or ID").fill(spotify);
  await button(page, "Preview playlist").click();
  await dialog(page)
    .getByText("Spotify shared only a preview", { exact: false })
    .waitFor();
  await dialog(page)
    .getByText("Import a file or individual track links")
    .click();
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
  await page.locator("main .continuous").waitFor();
  assert.equal(await page.getByLabel("Song range").count(),0);
  await page.locator("main").evaluate(el=>el.scrollTop=el.scrollHeight);
  await page.locator("main").getByText("Song 222", { exact: true }).click();
  await foot(page).getByText("Song 222", { exact: true }).waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await foot(page).getByText("Song 222", { exact: true }).waitFor();
  await title(foot(page), "Queue").click();
  await dialog(page).getByText("222 songs",{exact:false}).waitFor();
  await dialog(page).locator(".panel").evaluate(el=>el.scrollTop=el.scrollHeight);
  await dialog(page).getByText("Song 222",{exact:true}).last().waitFor();
  await close(page);
}

async function local(page, log) {
  const before = log.length;
  await button(page, "Local files").click();
  await page.locator('main input[type="file"]').setInputFiles({
    name: "Artist - Local.wav",
    mimeType: "audio/wav",
    buffer: audio,
  });
  await page.locator("main .track-info").click();
  await bar(page).getByText("0:01").waitFor({ state: "attached" });
  await title(foot(page), "Pause").click();
  await title(foot(page), "Open player").click();
  await button(dialog(page), "Lyrics").click();
  await button(page, "Import LRC").click();
  assert.equal(await button(page, "Find lyrics").count(), 0);
  await dialog(page)
    .locator('input[type="file"]')
    .setInputFiles({
      name: "local.lrc",
      mimeType: "text/plain",
      buffer: Buffer.from("[00:01.00] Local lyrics\n[00:07.00] Seek here"),
    });
  await button(page, "Save").click();
  await button(page, "Seek here").click();
  assert.equal(await bar(page).innerText(), "0:07");
  assert(
    !log.slice(before).some((url) => /audio|lyrics|search|control/.test(url)),
  );
  await close(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await foot(page).getByText("Local", { exact: true }).waitFor();
  assert.equal(await page.locator("main .track-row time").innerText(), "0:12");
  await title(foot(page), "Open player").click();
  await button(dialog(page), "Lyrics").click();
  await dialog(page).getByText("On this device", { exact: true }).waitFor();
  await button(page, "Seek here").waitFor();
  await close(page);
}

async function suggestions(page, log) {
  await button(page, "Search").click();
  await page.getByLabel("Search music").fill("Echo");
  await title(page.locator("main"), "Like").nth(1).click();
  await title(page.locator("main .song-list").first(), "Unlike").waitFor();
  await button(page, "Home").click();
  assert.equal(await page.locator(".mix-filters").count(), 0);
  const lookups = () => log.filter(url => url.endsWith("/related")).length;
  assert.equal(lookups(), 0, "No background related calls on Home");
  await button(page, "Suggestions").click();
  await page.getByText("Inspired by The Echoes").waitFor();
  assert.equal(
    await page.locator("main .track-row b").first().innerText(),
    "Fourth",
  );
  assert.equal(await page.getByText("Fourth (Official Audio)").count(), 0);
  assert.equal(lookups(),1,"Load a single seed after opening Suggestions");
  await button(page, "The Echoes mix").click();
  await page.getByRole("heading", { name: "The Echoes mix" }).waitFor();
  await page.getByText("Inspired by The Echoes").waitFor();
  assert.equal(
    await page.locator("main .track-row b").first().innerText(),
    "Fourth",
  );
  const count = lookups();
  await button(page, "Home").click();
  await button(page, "Suggestions").click();
  await page.getByRole("heading", { name: "The Echoes mix" }).waitFor();
  assert.equal(lookups(), count, "Revisiting Suggestions must keep the selected mix");
  await button(page, "Discovery").click();
  await page.getByRole("heading", { name: "Discovery" }).waitFor();
  await page.getByText("Fresh picks · Inspired by The Echoes").waitFor();
  assert.equal(
    await page.locator("main").getByText("Second", { exact: true }).count(),
    0,
  );
  assert(!log.some((url) => url.includes("/audio/")));
  for (const name of ["Gym", "Morning", "Afternoon", "Night"]) {
    await button(page, name).click();
    await page.getByRole("heading", {name:name+" mix", exact:true}).waitFor();
    assert.equal(await button(page, name).getAttribute("aria-pressed"), "true");
    await page.locator("main .track-row").first().waitFor();
  }
  assert(!log.some(url=>url.includes("/audio/")), "Browsing moods must not play anything");
  await button(page, "Discovery").click();
  await page.getByText("Inspired by The Echoes", {exact:false}).waitFor();
  const play = page.getByRole("switch", { name: "Play suggestions" });
  await play.click();
  await foot(page).getByText("Fourth", { exact: true }).waitFor();
  await bar(page).getByText("0:01").waitFor();
  await title(foot(page), "Next").click();
  await foot(page)
    .getByText("Fourth", { exact: true })
    .waitFor({ state: "hidden" });
  await bar(page).getByText("0:01").waitFor();
  await play.click();
  await button(page, "Replay").click();
  await page.getByRole("heading", { name: "On repeat" }).waitFor();
  assert.equal(
    await page.locator("main").getByText("Fourth", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("avren-library-" + localStorage.getItem("avren-local-owner"))).listens[1]?.feedback,
    ),
    "skipped",
  );
  // The recommendation endpoint supplies the ranked mix in one request.
  // Do not fan out into more related-song lookups for every candidate.
  const discoveries = [
    { ...songs[0], id:"00000000091", artist:"Shore", title:"Bay" },
    { ...songs[0], id:"00000000092", artist:"Lake", title:"Dawn" },
    { ...songs[0], id:"00000000093", artist:"Rain", title:"Current" },
  ];
  let requests = 0;
  await page.route("**/api/recommend/feed",r=>{
    requests++;
    return r.fulfill({json:{tracks:[...discoveries,discoveries[0],songs[1]]}});
  });
  await button(page, "Discovery").click();
  await button(page, "Refresh").click();
  await page.locator("main").getByText("Current", { exact: true }).waitFor();
  assert.equal(requests,1);
  const titles = await page.locator("main .track-row b").allInnerTexts();
  for (const name of ["Bay","Dawn","Current"])
    assert.equal(titles.filter(t=>t===name).length,1);
  assert(!titles.includes("Second") && !titles.includes("Fourth"));
  await page.route("**/api/recommend/feed",r=>r.abort());
  await page.route("**/api/related", (r) => r.abort());
  await page.route("**/api/search", (r) => r.abort());
  await button(page, "For you").click();
  await button(page, "Refresh").click();
  await page
    .getByText("Showing picks from this device.", { exact: false })
    .waitFor();
  await page.locator("main .track-row").first().waitFor();
  assert.equal(await play.getAttribute("aria-checked"), "false");
}

async function artistCatalog(browser, url) {
  const {page} = await client(browser, url);
  const artist = "The Glass Horizon";
  const id = "sv_1234abcd", alias = "UC" + "z".repeat(22), related = "dz_6789abcd";
  const albums = Array.from({length:10}, (_, i) => ({
    id: "MPREb_00000" + i, title: "Volume " + (i + 1), year: String(2010 + i),
    kind: ["album", "ep", "single"][i % 3], coverUrl: "/art/rush.jpg",
  }));
  const single = {...songs[1], artist, artistId:alias, album:"Debut", title:"Daybreak"};
  const alternate = {...single, title:"Daybreak (Live)", id:"77777777771"};
  const portrait = "/art/short.jpg";
  const profile = {name:artist, aliases:[id,alias], coverUrl:portrait, tracks:[single, alternate], albums,
    relatedArtists:[{id:related,name:"Nearby",coverUrl:"/art/sos.jpg"}]};
  const counts = new Map();
  let concurrent = 0, peak = 0;
  await page.route("**/api/search/all", r => unifiedSearch(r, [single], {
    artists:[{title:artist,kind:"artist",id,coverUrl:portrait}],
  }));
  await page.route("**/api/artist", r => {
    const request = r.request().postDataJSON();
    assert([id,related].includes(request.id));
    return r.fulfill({ json:request.id === related ? {name:"Nearby", tracks:[], albums:[],
      relatedArtists:[{id:alias, name:artist, coverUrl:portrait}]} : profile });
  });
  await page.route("**/api/playlist", async r => {
    const source = r.request().postDataJSON().source;
    const index = albums.findIndex(x => x.id === source);
    assert(index >= 0);
    counts.set(source, (counts.get(source) || 0) + 1);
    peak = Math.max(peak, ++concurrent);
    await new Promise(resolve => setTimeout(resolve, 30));
    concurrent--;
    if (index === 2 && counts.get(source) === 1)
      return r.fulfill({status:503,json:{error:"Try again"}});
    const tracks = [
      {...single, id:index % 2 ? single.id : "sv_9999aaaa", album:albums[index].title},
      {...single, id:"5555555555"+index, title:"Piece " + index},
      {...single, id:"4444444444"+index, title:"Unrelated", artistId:related, artist:"Nearby"},
    ];
    return r.fulfill({json:{source, name:albums[index].title, tracks}});
  });
  const main = page.locator("main");
  const heading = name => main.getByRole("heading",{name,exact:true}).waitFor();
  const music = main.locator(".artist-music");
  const status = text => music.getByText(text,{exact:true}).waitFor();
  const checkProfile = async () => {
    await heading(artist);
    assert.equal(new URL(page.url()).hash, "#artist-" + id);
    assert.equal(await main.locator(".artist-head img").first().getAttribute("src"),portrait);
    assert.equal(await main.locator(".release-grid button").count(), 10);
  };
  await button(page, "Search").click();
  await page.getByLabel("Search music").fill(artist);
  await main.locator(".h-card.artist").getByText(artist).click();
  await checkProfile();
  await button(main,"Follow").click();
  await button(main,"Unfollow").waitFor();
  for (const [name,n] of [["EPs",3],["Singles",3],["Albums",4],["All",10]]) {
    await button(main.locator(".discography").first(),name).click();
    assert.equal(await main.locator(".release-grid button").count(),n);
  }
  await main.locator(".h-card.artist").getByText("Nearby").click();
  await heading("Nearby");
  await main.locator(".h-card.artist").getByText(artist).click();
  await checkProfile();
  await button(main,"All music").click();
  await status("7 of 10 releases loaded");
  assert.equal(counts.size,8);
  assert(peak <= 2);
  await button(music,"Retry unavailable releases (1)").click();
  await status("8 of 10 releases loaded");
  await button(music,"Load more releases").click();
  await status("10 of 10 releases loaded");
  assert.equal([...counts.values()].reduce((a,b) => a+b), 11);
  await heading("11 songs");
  assert.equal(await music.getByText("Unrelated").count(), 0);
  await music.locator("summary").click();
  await music.getByText("Daybreak (Live)",{exact:true}).waitFor();
  const input = music.getByLabel("Search artist music");
  await input.fill("Volume 10");
  await heading("2 songs");
  await music.getByText("Daybreak",{exact:true}).waitFor();
  await input.clear();
  await music.locator(".artist-links button").first().click();
  await checkProfile();
  await button(page, "Library").click();
  await main.locator(".library-shortcuts").getByText("Followed artists").click();
  await title(page, "View "+artist).click();
  await checkProfile();
  await button(main, "All music").click();
  await status("8 of 10 releases loaded");
  await title(page, "Go back").click();
  await checkProfile();
  await page.goto(url + "/#artist-all-" + id);
  await page.reload({waitUntil:"domcontentloaded"});
  await status("8 of 10 releases loaded");
  assert(await page.evaluate(() => window.audios.every(a => a.paused)));
  await input.fill("Piece 2");
  await heading("1 song");
  await button(music, "Play all").click();
  await foot(page).getByText("Piece 2", {exact:true}).waitFor();
  await page.waitForFunction(() => window.audios.some(a => a.currentTime > .05 && !a.paused));
  await input.clear();
  await button(music, "Shuffle").click();
  await page.waitForFunction(() => window.audios.some(a => !a.paused));
  await page.close();
}

async function collections(page, log) {
  const artistId = "UC" + "C".repeat(22);
  const albumId = "MPREb_4U7yfKKFZLv";
  const playlistId = "PLBCF2DAC6FFB574DE";
  const entries = [
    { kind: "artist", title: "Azure", id: artistId },
    { kind: "album", title: "Tides", id: albumId },
    { kind: "playlist", title: "Coast", id: playlistId },
  ].map((row) => ({ ...row, coverUrl: songs[0].coverUrl, subtitle: "Echo" }));
  await page.route("**/api/search", (r) => {
    const { kind } = r.request().postDataJSON();
    return r.fulfill({ json: entries.filter(row => row.kind === kind) });
  });
  await page.route("**/api/artist", (r) => {
    assert.equal(r.request().postDataJSON().id, artistId);
    return r.fulfill({ json: { name: "Azure", tracks: songs, albums: [] } });
  });
  await page.route("**/api/playlist", (r) => {
    const { source } = r.request().postDataJSON();
    assert([albumId, playlistId].includes(source));
    return r.fulfill({
      json: {
        name: source === albumId ? "Tides" : "Coast",
        source,
        tracks: songs,
        missing: [],
        truncated: false,
      },
    });
  });
  // The single-page Suggestions feed leaves collection browsing to Search.
  const options = page.locator("main .search-results .track-info");
  async function openCollection({ kind, title }) {
    await button(page, "Search").click();
    await button(page.locator("main"), kind[0].toUpperCase() + kind.slice(1) + "s").click();
    await page.getByLabel("Search music").fill(title);
    await options.getByText(title, { exact: true }).waitFor();
    assert.equal(await options.count(), 1);
    assert.equal(
      await page
        .locator("main")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
      0,
    );
    assert(!log.some((url) => url.includes("/audio/")));
    await options.click();
  }
  await openCollection(entries[2]);
  await dialog(page).getByText("3 songs ready").waitFor();
  assert.equal(await page.getByLabel("Playlist name").inputValue(), "Coast");
  await button(page, "Save playlist").click();
  await page.getByRole("heading", { name: "Coast", exact: true }).waitFor();
  await openCollection(entries[1]);
  await page.getByRole("heading", { name: "Tides", exact: true }).waitFor();
  await button(page, "Save album").click();
  await title(page, "Playlist options").waitFor();
  await openCollection(entries[0]);
  await page.getByRole("heading", { name: "Azure", exact: true }).waitFor();
  await button(page, "Follow").click();
  await button(page, "Unfollow").waitFor();
  await button(page, "Library").click();
  await page.locator(".library-shortcuts").getByText("Followed artists").click();
  await title(page,"View Azure").waitFor();
  await page.reload({waitUntil:"domcontentloaded"});
  await title(page,"View Azure").click();
  await button(page,"Unfollow").waitFor();
  await button(page, "Library").click();
  await page.locator("main .collections").getByText("Coast").waitFor();
  await page.locator(".library-shortcuts").getByText("Albums").click();
  await page.locator("main .collections").getByText("Tides").waitFor();
  await button(page, "Suggestions").click();
  assert.equal(await page.locator(".mix-tabs").count(), 0);
  assert(!log.some(url => url.endsWith("/discover")));
  await page.locator("main .track-row").first().waitFor();
}

async function lyricsFallback(page, log) {
  await button(page, "Settings").click();
  await page.getByRole("switch", { name: "Pause history" }).click();
  await close(page);
  await button(page, "Search").click();
  await page.getByLabel("Search music").fill("Echo");
  await page.locator("main .song-art").nth(1).click();
  await title(foot(page), "Queue").click();
  await button(dialog(page), "Lyrics").click();
  await dialog(page).getByText("Plain line", { exact: true }).waitFor();
  assert.equal(await dialog(page).locator(".lyric-lines button").count(), 0);
  await title(dialog(page), "Next").click();
  await button(page, "Choose a version").click();
  await dialog(page).locator(".import-songs button").first().waitFor();
  assert.equal(await page.getByLabel("Lyrics text").inputValue(), "");
  assert.equal(log.filter((url) => url.endsWith("/lyrics/youtube")).length, 2);
  assert.equal(
    await page.evaluate(() => localStorage.getItem("avren-lyric-cache-" + localStorage.getItem("avren-local-owner"))),
    null,
  );
  assert.equal(
    await page.evaluate(() => localStorage.getItem("avren-guest")),
    null,
  );
  await close(page);
  await title(foot(page), "Pause").click();
}

async function signIn(p, register, name = "listener", devices = true) {
  if (register) await button(p, "Create an account").click();
  await p.getByLabel("Username").fill(name);
  await p.getByLabel("Password").fill("test listener pass");
  const submit = p.locator(".signin .primary");
  const response = p.waitForResponse(r=>r.url().endsWith(register ? "/api/register" : "/api/login"));
  await submit.click();
  const result = await response;
  if (result.status() === 429) {
    await p.waitForTimeout((Number(result.headers()["retry-after"]) + 1) * 1000);
    await submit.click();
  } else assert.equal(result.status(), 200);
  await p.locator(".workspace").waitFor();
  if (!devices) return;
  await title(p, "Account settings").waitFor();
  await title(p, "Devices").click();
  await dialog(p).getByText("This device", { exact: false }).waitFor();
  await close(p);
}

async function devices(browser, url) {
  const { page: a } = await client(browser, url, 1280, "block", true);
  const { page: b } = await client(browser, url, 1280, "block", true);
  await signIn(a, true);
  const playlist = {id:"list-1711025390163",name:"Transfer list",tracks:songs};
  const seed = await a.request.post(url+"/api/library", {
    headers: {"X-Avren":"1"}, data:{playlists:[playlist]},
  });
  assert.equal(seed.status(),200);
  await a.reload({waitUntil:"domcontentloaded"});
  await signIn(b, false);
  await a.locator("main").getByText(playlist.name,{exact:true}).click();
  await a.locator("main .thumbnail").nth(1).click();
  await bar(a).getByText("0:01").waitFor();
  await foot(b).getByText("Second", { exact: true }).waitFor();
  const positions = await foot(b)
    .getByLabel("Seek")
    .evaluate(async (el) => {
      const values = [];
      for (let i = 0; i < 5; i++) {
        values.push(Number(el.value));
        await new Promise((resolve) => setTimeout(resolve, 190));
      }
      return values;
    });
  assert(
    positions[4] - positions[0] > 0.4 && new Set(positions).size >= 4,
    "Remote position advances between server reports",
  );
  // Move a running song to a cold player whose decoder cannot open the
  // streaming resource. A complete read from byte zero still works.
  const unableToStream = r => r.request().resourceType() === "media"
    ? r.fulfill({status:502,json:{error:"Stream interrupted"}}) : r.fallback();
  const stream = "**/api/audio/" + songs[1].id + "**";
  await b.route(stream, unableToStream);
  await title(b, "Devices").click();
  await dialog(b).getByText("This device").click();
  await b.waitForFunction(at => window.audios.some(el =>
    !el.paused && !el.seeking && el.currentTime > at + .15), positions[4]);
  await a.waitForFunction(() => window.audios.every(el => el.paused));
  assert.equal(await b.locator(".recovery").count(), 0);
  await b.unroute(stream, unableToStream);
  await title(b, "Devices").click();
  await dialog(b).locator(".action").filter({hasNotText:"This device"}).filter({hasText:"·"}).click();
  await a.waitForFunction(at => window.audios.some(el =>
    !el.paused && !el.seeking && el.currentTime > at + .3), positions[4]);
  await b.waitForFunction(() => window.audios.every(el => el.paused));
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
  // Hold the next listen until the user has already skipped to another track.
  let release;
  const delayed = new Promise((resolve) => {
    release = resolve;
  });
  await b.route(
    "**/api/library",
    async (r) => {
      await delayed;
      await r.continue();
    },
    { times: 1 },
  );
  await title(foot(a), "Next").click();
  await foot(b).getByText("Third", { exact: true }).waitFor();
  await bar(b).getByText("0:01").waitFor();
  await title(foot(b), "Next").click();
  await foot(b).getByText("First", { exact: true }).waitFor();
  await bar(b).getByText("0:01").waitFor();
  release();
  await b.waitForFunction(
    async () => {
      const { library } = await (await fetch("/api/me")).json();
      return (
        library.listens.length === 3 &&
        library.listens[1].feedback === "skipped"
      );
    },
    null,
    { polling: 200, timeout: 4500 },
  );
  const {library} = await (await b.request.get(url+"/api/me")).json();
  assert(library.listens.every(e=>e.origin?.id===playlist.id),"Playlist retained across player transfers and skips");
  await title(foot(b), "Pause").click();
}

async function sharedStatsAndStations(host, guest) {
  await button(foot(host),"Song mixes and stations").click();
  await dialog(host).getByText("Start station").click();
  await dialog(host).getByText("The Echoes station").waitFor();
  await dialog(host).getByText("Fourth", {exact:true}).waitFor();
  await button(dialog(host),"Listen together").click();
  await button(host,"Start a Jam").click();
  await dialog(host).getByText("Invite",{exact:true}).click();
  await guest.locator(".jam-button:visible").click();
  await button(guest,"Join Jam").click();
  await dialog(guest).getByText("The Echoes station").waitFor();
  await button(guest,"Open shared queue").click();
  await button(host,"Open shared queue").click();
  await host.locator(".queue-row").first().waitFor();
  assert.deepEqual(await guest.locator(".queue-row b").allInnerTexts(),await host.locator(".queue-row b").allInnerTexts());
  await close(guest);
  await close(host);
  const initial = await foot(host).locator(".song-hit").innerText();
  await title(foot(guest),"Next").click();
  await foot(host).getByText(initial,{exact:true}).waitFor({state:"hidden"});
  const next = await foot(host).locator(".song-hit").innerText();
  await foot(guest).getByText(next,{exact:true}).waitFor();
  await title(foot(host),"Pause").click();
  await title(host,"Open Jam").click();
  await button(host,"End Jam").click();
  await close(host);
  await title(foot(host),"Queue").click();
  await button(dialog(host),"End station").click();
  await dialog(host).getByText("The Echoes station").waitFor({state:"hidden"});
  await close(host);
  for (const page of [host,guest]) {
    await button(page,"Stats").click();
    await button(page,"Compare").click();
    await page.getByText("Listening trends").waitFor();
    await button(page,"Friends").click();
  }
  await button(host,"Invite @guest_avren").click();
  await button(guest,"Accept comparison").click();
  await host.getByText("Last 30 days · UTC").waitFor();
  await guest.getByText("Last 30 days · UTC").waitFor();
  await button(guest,"Stop sharing with @host_avren").click();
  await host.getByText("Last 30 days · UTC").waitFor({state:"hidden"});
  await button(host,"Challenges").click();
  await button(guest,"Challenges").click();
  await button(host,"Invite @guest_avren").click();
  await button(guest,"Accept challenge").click();
  await button(host,"Leave challenge").waitFor();
  await guest.locator(".match-score").waitFor();
  await title(foot(host),"Next").click();
  await bar(host).getByText("0:01").waitFor();
  await title(foot(host),"Pause").click();
  await button(guest,"Refresh scores").click();
  await guest.locator(".duel-result").getByText("@host_avren leads by 1").waitFor();
  assert.equal(await guest.locator("main").evaluate(el=>el.scrollWidth-el.clientWidth),0);
  await button(guest,"Leave challenge").click();
  await guest.locator(".app-dialog-ok").click();
  await host.locator(".match-score").waitFor({state:"hidden"});
  await button(host,"Chat").click();
}

async function newMixes(browser,url) {
  const {page} = await client(browser,url,390);
  await page.route(bridge+"meta/saavn?*",r=>localReply(r,{results:[]}));
  const second = {...songs[1],artist:"The Echoes, Lake",artists:[{name:"The Echoes"},{name:"Lake"}]};
  const lake = {...songs[0],artist:"Lake",title:"Tides",id:"01234567897"};
  const ep={id:"MPREb_123456",kind:"ep",title:"Fresh EP",artist:"Lake",coverUrl:songs[1].coverUrl};
  const show={id:"MPSPPL12345678901234567890",kind:"podcast",title:"Fresh podcast",artist:"Echo",coverUrl:songs[0].coverUrl};
  await page.route("**/api/discover",r=>r.fulfill({json:[]}));
  await page.route("**/api/search/all",r=>unifiedSearch(r,[songs[0],second,songs[2]]));
  await page.route("**/api/search",r=>{
    const {kind,query} = r.request().postDataJSON();
    return r.fulfill({json:kind==="ep"?[ep]:kind==="podcast"?[show]:query==="Lake"?[lake]:[songs[0],second,songs[2]]});
  });
  await page.route("**/api/playlist",r=>{
    const item = r.request().postDataJSON().source===ep.id ? ep : show;
    return r.fulfill({json:{name:item.title,kind:item.kind,source:item.id,tracks:songs}});
  });
  await button(page,"Suggestions").click();
  await title(page,"Mood and genre").click();
  await button(page,"Rock").click();
  await page.getByRole("heading",{name:"Rock mix"}).waitFor();
  assert.equal(await page.locator(".style-popup:visible").count(),0);
  for(const [label,item] of [["EPs",ep],["Podcasts",show]]) {
    await button(page,"Search").click();
    await button(page.locator("main"),label).click();
    await page.getByLabel("Search music").fill(item.title);
    await page.locator(".search-results").getByText(item.title).click();
    await page.getByRole("heading",{name:item.title}).waitFor();
  }
  await button(page,"Search").click();
  await page.getByLabel("Search music").fill("Echo");
  await page.locator("main .song-art").nth(1).click();
  await bar(page).getByText("0:01").waitFor({state:"attached"});
  await button(foot(page),"Song mixes and stations").click();
  await dialog(page).getByText("Artist mix",{exact:true}).click();
  await page.locator(".mix-mode").first().waitFor({state:"hidden"});
  await button(page,"Open play queue").click();
  const names = await dialog(page).locator(".queue-row .artist-links").allInnerTexts();
  assert.deepEqual(names,["The Echoes","Lake","The Echoes"]);
  await close(page);
  await page.route("**/api/related", r => r.fulfill({json:[{...songs[0],title:"Fourth",id:"01234567893"}]}));
  await button(foot(page),"Song mixes and stations").click();
  await dialog(page).getByText("Mood & genre mix").click();
  await foot(page).getByText("Fourth",{exact:true}).waitFor();
  await page.close();
}

async function friendsAndJam(browser, url) {
  const { page: host } = await client(browser, url, 1280, "block", true);
  const { page: guest } = await client(browser, url, 1280, "block", true);
  await signIn(host, true, "host_avren");
  await signIn(guest, true, "guest_avren");
  await guest.setViewportSize({ width: 390, height: 844 });
  await button(host, "Chat").click();
  await button(guest, "Chat").click();
  await button(host, "Add friend").click();
  assert.equal(await host.locator(".contacts .avatar").count(), 0);
  await host.getByLabel("Friend username").fill("guest_avren");
  await button(host, "Find friend").click();
  await button(host, "Send request").click();
  await title(guest, "Accept host_avren").click();
  await guest.locator(".contacts .avatar").click();
  await host.locator(".contacts .avatar").click();
  await host.getByLabel("Message", { exact: true }).fill("Hi!");
  await title(host, "Send").click();
  await guest.getByText("Hi!", { exact: true }).waitFor();
  await button(host, "Search").click();
  await host.getByLabel("Search music").fill("Echo");
  await host.locator("main .song-art").nth(1).click();
  await bar(host).getByText("0:01").waitFor();
  await title(foot(host), "Queue").click();
  await button(host, "Jam with friends").click();
  await button(host, "Start a Jam").click();
  await dialog(host).getByText("Invite", { exact: true }).click();
  await title(guest, "All chats").click();
  await guest.locator(".jam-button:visible").click();
  await button(guest, "Join Jam").click();
  await button(guest, "Leave Jam").waitFor();
  await close(guest);
  await close(host);
  await guest.waitForFunction(() =>
    window.audios.some((a) => !a.paused && a.currentTime > 0.4),
  );
  const time = (page) =>
    page.evaluate(() => window.audios.find((a) => !a.paused)?.currentTime);
  assert(
    Math.abs((await time(host)) - (await time(guest))) < 0.8,
    "Two audible players aligned",
  );
  // The guest should go quiet even while the command is awaiting a response.
  // A single failed authentication check must not log a valid listener out.
  let answerPause;
  const paused = new Promise(resolve => { answerPause = resolve; });
  await guest.route("**/api/jam", async route => {
    await paused;
    await route.fulfill({ status: 401, json: { error: "Please sign in again." } });
  }, { times: 1 });
  await title(foot(guest), "Pause").click();
  await guest.waitForFunction(() => window.audios.every(a => a.paused), null, { timeout: 1500 });
  answerPause();
  await title(foot(host), "Play").waitFor();
  await title(foot(guest), "Play").waitFor();
  await title(foot(guest), "Next").click();
  for (const page of [host, guest]) {
    await foot(page).getByText("Third", { exact: true }).waitFor();
    await page.waitForFunction(() =>
      window.audios.some((a) => !a.paused && a.currentTime > 0.3),
    );
  }
  await title(foot(host), "Pause").click();
  await title(foot(guest), "Play").waitFor();
  await title(foot(host), "Queue").click();
  await title(host, "Share queue").click();
  await button(host, "Create link").click();
  const link = await host.getByLabel("Share link").inputValue();
  const outside = await client(browser, url, 1280, "block", true);
  await outside.page.goto(link);
  await signIn(outside.page, true, "shared_avren", false);
  await button(outside.page, "Save to library").waitFor();
  await button(host, "Send to a friend").click();
  await host.locator(".contacts .avatar").click();
  await title(host, "Send").click();
  await guest.locator(".contacts .avatar").click();
  await guest.locator(".shared-music").click();
  await button(guest, "Save to library").click();
  await title(guest, "Playlist options").waitFor();
  assert.equal(await guest.locator("main .track-row").count(), 3);
  await button(guest, "Chat").click();
  await guest.locator(".jam-button:visible").click();
  await button(guest, "Leave Jam").click();
  await button(guest, "Start a Jam").waitFor();
  await close(guest);
  await guest.waitForFunction(() => window.audios.every(a => a.paused));
  await button(host.locator("main"), "In a Jam").click();
  await button(host, "End Jam").click();
  await button(host, "Start a Jam").waitFor();
  await close(host);
  await button(guest, "Chat").click();
  await button(guest, "Jam with friends").waitFor();
  await sharedStatsAndStations(host,guest);
  await button(guest,"Chat").click();
  await guest.locator(".contacts .avatar").click();
  await button(guest, "Remove friend").click();
  await guest.locator(".app-dialog-ok").click();
  await guest.getByText("Search by username.", { exact: false }).waitFor();
  await host.getByText("Search by username.", { exact: false }).waitFor();
  await guest.close();
  await host.close();
  await outside.page.close();
}

async function automaticQuality(browser, url) {
  const { page, log } = await client(browser, url);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "connection", {
      value: { effectiveType: "3g", saveData: false },
    }),
  );
  const long = tone(45);
  await page.route("**/api/audio/**", (r) =>
    r.fulfill({ contentType: "audio/wav", body: long }),
  );
  await button(page, "Search").click();
  await page.getByLabel("Search music").fill("Echo");
  await page.locator("main .song-art").nth(1).click();
  await page.waitForFunction(() =>
    window.audios.some(
      (a) => !a.paused && a.src.startsWith("blob:") && a.currentTime > 1.1,
    ),
  );
  assert.equal(
    await page.evaluate(() => window.audios.filter((a) => !a.paused).length),
    1,
  );
  const paths = log.filter((path) => path.includes("/api/audio/"));
  assert.equal(new URL(paths[0]).searchParams.get("format"), "normal");
  assert(paths.slice(1).some(p=>new URL(p).pathname.endsWith(songs[1].id) && !new URL(p).searchParams.has("format")));
  await page.close();
}

async function downloads(browser, url) {
  const { page, log } = await client(browser, url, 1280, "allow", true);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await signIn(page, true, "offline_avren");
  await button(page, "Settings").click();
  await button(page, "Sound settings").click();
  for (const [name, option] of [
    ["Streaming quality", "Normal"],
    ["Download quality", "Highest available"],
  ]) {
    const selector = page.locator(".quality-controls details").filter({ hasText: name });
    await selector.locator("summary").click();
    const choice = selector.getByRole("radio", { name: option });
    await choice.check();
    assert(await choice.isChecked());
    await selector.locator("summary").getByText(option).waitFor();
  }
  await close(page);
  await button(page, "Search").click();
  await page.getByLabel("Search music").fill("Echo");
  await page.locator("main .song-art").nth(1).click();
  await bar(page).getByText("0:01").waitFor();
  assert(log.some((path) => path.includes(songs[1].id + "?format=normal")));
  assert(
    log.some((path) => path.includes(songs[2].id + "?format=normal")),
    "Preloaded next track",
  );
  await title(foot(page), "Pause").click();
  await title(page, "Options for Second").first().click();
  await title(page, "Download song").click();
  await page.getByText("Saved to Downloads").waitFor();
  assert(log.some((path) => path.includes(songs[1].id + "?format=best")));
  await button(page, "Library").click();
  await button(page.locator("main"), "Downloads").click();
  await page.locator(".download-row").getByText("Second").waitFor();
  await page.locator("button").filter({ hasText: "Cache ·" }).click();
  await page.locator(".download-row").getByText("Third").waitFor();
  await button(page, "Clear cache").click();
  await page.getByText("No cached audio yet.").waitFor();
  await page.context().setOffline(true);
  log.length = 0;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".download-row").getByText("Second").waitFor();
  await button(page, "Play all").click();
  await page.waitForFunction(() =>
    window.audios.some(
      (a) => a.src.startsWith("blob:") && !a.paused && a.currentTime > 0.4,
    ),
  );
  assert(!log.some((url) => url.includes("/api/audio/")));
  await title(foot(page), "Pause").click();
  await page.context().setOffline(false);
  await title(page, "Account settings").waitFor();
  await title(page, "Account settings").click();
  await button(page, "Sign out").click();
  await page.getByRole("heading", {name:"Sign in to Avren"}).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("avren-local-owner")), null);
  await page.context().setOffline(true);
  await page.reload({waitUntil:"domcontentloaded"});
  await page.getByRole("heading", {name:"Sign in to Avren"}).waitFor();
  assert.equal(await page.locator(".workspace, footer").count(), 0);
  await page.close();
}

async function studio(browser, url) {
  const { page } = await client(browser, url);
  const main = page.locator("main");
  const rows = main.locator(".track-row");
  const heading = (name) => main.getByRole("heading", {name, exact:true}).waitFor();
  const now = (name) => foot(page).getByText(name, { exact:true }).waitFor();
  const lead = "UC" + "a".repeat(22);
  const guest = "UC" + "b".repeat(22);
  const other = "UC" + "c".repeat(22);
  const list = "list-1711025390163";
  const tracks = [
    songs[0],
    {...songs[1], artists:[{name:"The Echoes",id:lead},{name:"River",id:guest}],playCount:"1.7M plays"},
    {...songs[2], artist:"The Echoes, Lake", artistId:lead},
    {...songs[1],title:"Fourth",id:"01234567894",duration:4},
  ];
  const ep = { title:"Short set", kind:"ep", id:"MPREb_123456", coverUrl:songs[1].coverUrl, year:"2025" };
  const podcast = { title:"Radio hour", kind:"podcast", id:"MPSPPL12345678901234567890", coverUrl:songs[1].coverUrl };
  await page.route("**/api/search/all",r=>unifiedSearch(r,songs,{eps:[ep],podcasts:[podcast],
    artists:[{id:lead,title:"The Echoes"},{id:other,title:"Lake"}]}));
  await page.route("**/api/artist",r=>{
    const {id}=r.request().postDataJSON();
    return r.fulfill({json:{
      name:id===guest?"River":id===other?"Lake":"The Echoes",tracks:songs,
      albums:[ep,{...ep,title:"New album",id:"MPREb_9999999",kind:"album"}],
    }});
  });
  await page.route("**/api/search",r=>{
    const {kind}=r.request().postDataJSON();
    return r.fulfill({json:kind==="artist"?[{id:lead,title:"The Echoes"},{id:other,title:"Lake"}]:
      kind==="ep"?[ep]:kind==="podcast"?[podcast]:songs});
  });
  await page.route("**/api/playlist",r=>{
    const item=r.request().postDataJSON().source===ep.id?ep:podcast;
    return r.fulfill({json:{name:item.title,kind:item.kind,source:item.id,tracks:songs}});
  });
  const seeded = await page.request.post(url+"/api/library", {
    headers: {"X-Avren":"1"}, data: {
    likes:[],history:[],playlists:[{id:list,name:"Late hours",tracks}],
    listens:[{...tracks[0],at:Date.now()}],
  }});
  assert.equal(seeded.status(),200);
  await page.reload({waitUntil:"domcontentloaded"});
  await main.getByText("Late hours", {exact:true}).click();
  await heading("Late hours");
  const cover = main.locator(".playlist-art img");
  assert.match(await cover.getAttribute("src"), /^data:image\/svg\+xml,/);
  assert(await page.locator("img").evaluateAll(images=>images.every(img=>!img.draggable)));
  await rows.nth(1).getByText("1.7M plays").waitFor();
  await rows.nth(1).locator(".thumbnail").click();
  await now("Second");
  await bar(page).getByText("0:01").waitFor();
  await rows.nth(3).locator(".song-hit").click();
  await now("Fourth");
  await title(foot(page),"Previous").click();
  await now("Second");
  await foot(page).getByLabel("Seek").fill("5");
  await bar(page).getByText("0:05").waitFor();
  await title(foot(page),"Next").click();
  await now("Fourth");
  await title(foot(page),"Pause").click();
  await page.reload({waitUntil:"domcontentloaded"});
  await now("Fourth");
  await title(foot(page),"Previous").click();
  await now("Second");
  await rows.nth(1).getByText("River",{exact:true}).click();
  await heading("River");
  await button(main.locator(".discography"),"EPs").click();
  assert.equal(await main.locator(".release-grid button").count(),1);
  await title(page,"Go back").click();
  await page.setViewportSize({width:390,height:820});
  await rows.nth(2).getByText("Lake",{exact:true}).click();
  await heading("Lake");
  await now("Second");
  await title(page,"Go back").click();
  await button(main,"Select").click();
  await main.getByLabel("Select First").check();
  await main.getByLabel("Select Second").check();
  await main.getByLabel("Filter songs").fill("First");
  await button(main,"Remove").click();
  await page.locator(".app-dialog-ok").click();
  await button(main,"Select").waitFor();
  await main.getByLabel("Filter songs").clear();
  await rows.getByText("Second",{exact:true}).waitFor();
  assert.equal(await rows.count(),3);
  for(const item of [ep,podcast]) {
    const label=item===ep?"EP":"podcast";
    await button(page,"Search").click();
    await button(main,item===ep?"EPs":"Podcasts").click();
    await page.getByLabel("Search music").fill(item.title);
    await main.locator(".search-signal").waitFor();
    assert(!/Searching .*YouTube/i.test(await main.innerText()));
    await main.locator(".search-results").getByText(item.title).click();
    await heading(item.title);
    await button(main,"Save "+label).click();
    await title(page,"Playlist options").waitFor();
    await button(page,"Library").click();
    await main.locator(".library-shortcuts").getByText(item===ep?"EPs":"Podcasts").click();
    await main.locator(".artwork-grid").getByText(item.title).waitFor();
  }
  await button(page,"Home").click();
  const recentCover = main.locator(".home-recent [title='Late hours'] .playlist-art");
  await recentCover.waitFor();
  await recentCover.locator("img").first().evaluate(img => img.decode());
  assert(await recentCover.evaluate(el => {
    const img = el.querySelector("img");
    return img.complete && img.naturalWidth > 0 && getComputedStyle(el).opacity === "1" &&
      img.clientWidth === el.parentElement.clientWidth && img.clientHeight === el.parentElement.clientHeight;
  }), "A recent playlist cover fills its tile before hover");
  assert.equal(await page.locator(".tabs .lucide-house").evaluate(el=>getComputedStyle(el).fill),"none");
  await title(page,"Settings").click();
  await dialog(page).locator(".customize-link").click();
  await button(dialog(page),"Iris").click();
  await button(dialog(page),"Player").click();
  await button(dialog(page),"Floating").click();
  await button(dialog(page),"Sleeve").click();
  await button(dialog(page),"Library").click();
  await button(dialog(page),"Roomy").click();
  await button(dialog(page),"Done").click();
  await page.reload({waitUntil:"domcontentloaded"});
  await page.locator(".avren.Iris.player-floating.artwork-sleeve.density-roomy").waitFor();
  await button(page,"Library").click();
  await button(main,"Stats").click();
  await main.getByText("Recorded plays").waitFor();
  const recap = page.getByRole("dialog",{name:"Listening recap"});
  await button(main,"Listening recap").click();
  await recap.locator(".recap-stack").waitFor();
  await page.keyboard.press("ArrowRight");
  await recap.getByText("Your top song").waitFor();
  await page.keyboard.press("ArrowLeft");
  await recap.locator(".recap-stack").waitFor();
  await page.keyboard.press("Escape");
  await recap.waitFor({state:"hidden"});
  await button(main,"Hours").click();
  await main.locator(".stat-line").first().waitFor();
  await button(main,"Custom").click();
  await main.getByLabel("End date").fill("2000-01-01");
  await main.getByText("No plays in this period").waitFor();
  await button(main,"Listening recap").click();
  await button(recap,"See all time").click();
  await recap.locator(".recap-stack").waitFor();
  await button(recap,"Close recap").click();
  await recap.waitFor({state:"hidden"});
  assert.equal(await main.getByLabel("End date").inputValue(),"2000-01-01");
  await button(main,"All time").click();
  await main.getByText("Listening patterns").waitFor();
  await button(main,"Songs").click();
  await button(main,"Time").click();
  await main.locator(".stat-line").first().waitFor();
  assert.equal(await main.evaluate(el => el.scrollWidth - el.clientWidth), 0);
  await title(page,"Settings").click();
  await dialog(page).locator(".customize-link").click();
  await button(dialog(page),"Reset layout & style").click();
  await button(dialog(page),"Done").click();
  await page.locator(".avren.Iris.player-classic.artwork-vinyl.density-standard").waitFor();
  await page.close();
}

async function localLossless(browser,url) {
  const {page} = await client(browser,url);
  await button(page,"Search").click();
  await page.getByLabel("Search music").fill("Echo");
  await page.locator("main .song-art").nth(1).click();
  await bar(page).getByText("0:01").waitFor();
  await title(foot(page),"Pause").click();
  await button(page,"Settings").click();
  await button(page,"Sound settings").click();
  const file=dialog(page).locator(".flac-file input");
  await file.setInputFiles({name:"incorrect.flac",mimeType:"audio/flac",buffer:audio});
  await dialog(page).getByText("Choose an original .flac file.").waitFor();
  await file.setInputFiles({name:"second.flac",mimeType:"audio/flac",buffer:require("./test-flac.cjs")});
  await page.locator(".app-dialog-ok").click();
  await dialog(page).getByText("An original FLAC is saved on this device.").waitFor();
  await dialog(page).locator(".quality-controls summary").first().click();
  await dialog(page).getByRole("radio",{name:"Lossless · FLAC"}).first().check();
  await close(page);
  await title(foot(page),"Play").click();
  await page.waitForFunction(()=>window.audios.some(a=>a.src.startsWith("blob:") && a.duration===4 && !a.paused));
  await page.close();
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
    });
    if (process.argv.includes("--devices")) {
      await devices(browser, url);
      assert.deepEqual(failures, []);
      console.log("Playing and paused device transfers passed.");
      return;
    }
    if (process.argv.includes("--imports")) {
      await youtubeImport(browser,url);
      console.log("On-device YouTube pagination, studio replacement and cross-session sync passed.");
      const linked = await client(browser, url);
      await singleLink(linked.page);
      assert(!linked.log.some(s=>/\/api\/(playlist|match|search)\b/.test(s)));
      console.log("On-device 222-song Spotify import, order and retry passed.");
      const large = await client(browser,url);
      await fullSpotify(large.page);
      console.log("Partial import warning, individual credits and restore passed.");
      assert.deepEqual(failures, []);
      return;
    }
    await artistCatalog(browser,url);
    console.log("Unified artist navigation, release filtering, All music, retry, reload and playback passed.");
    if (process.argv.includes("--artists")) {
      assert.deepEqual(failures, []);
      return;
    }
    await newMixes(browser,url);
    console.log("Mood picker, EP and podcast discovery, multi-artist and song-style mixes passed.");
    await studio(browser, url);
    console.log("Play history, artwork, artist links, filters, EPs, podcasts, stats and layout settings passed.");
    await localLossless(browser, url);
    console.log("Verified FLAC file attachment and local playback.");
    await friendsAndJam(browser, url);
    console.log(
      "Username requests, Chat, two-player Jam, controls, private sharing and external links passed.",
    );
    await automaticQuality(browser, url);
    console.log(
      "Automatic quality switched up from the initial stream on a simulated 3G connection.",
    );
    await downloads(browser, url);
    console.log(
      "Quality settings, preloading, cache clearing, offline reload, playback and account isolation passed.",
    );
    const desktop = await client(browser, url);
    await playlist(desktop.page);
    await playback(desktop.page, desktop.log);
    console.log(
      "Import, correction, folders, playback recovery, queue, lyrics, crossfade and sleep passed.",
    );
    const mix = await client(browser, url);
    await suggestions(mix.page, mix.log);
    const picks = await client(browser, url, 390);
    await collections(picks.page, picks.log);
    console.log(
      "Artists, albums and playlists opened from Search, followed and saved on mobile.",
    );
    const fallback = await client(browser, url);
    await lyricsFallback(fallback.page, fallback.log);
    console.log(
      "Suggestions, skip feedback, lyric fallback and private listening passed.",
    );
    await publicGrid(browser);
    const linked = await client(browser, url);
    await singleLink(linked.page);
    console.log(
      "Public grid, one-link 222-song import, background matching and ordered retry passed.",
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
