# Offline experiments for Avren 1.0.3

[Audit and results](audit.md) · [Implementation plan](README.md)

These are optional, self-contained reproductions of the audited version. They print observations, including the old failures. The [release gates](README.md#release-gates) define the behavior to assert after implementation.

Run each expanded block separately from the workspace root with the existing dependencies. The renderer experiment needs the local static export at `apps/web/out` and the project's Playwright Chromium. Use a matching export when comparing versions. The snippets use disposable memory or browser contexts. All provider responses are fabricated. No device, credentials or live catalog are needed.

## Baseline checks

The full `npm test` suite passed 74 tests. `npm run test:browser` and `npm run test:android` passed against the existing build outputs. The standalone Java fixture passed all five reconnect paths. Run the Java fixture separately since the Android shell test does not invoke it.

```sh
work=$(rtk mktemp -d)
rtk env AVREN_DATA_DIR="$work/tests" TURSO_DATABASE_URL="" TURSO_AUTH_TOKEN="" NODE_ENV=test npm test
rtk npm run test:browser
rtk npm run test:android
rtk javac -d "$work" packaging/android/AudioBody.java scripts/CheckAudioBody.java
rtk java -cp "$work" app.avren.music.CheckAudioBody
```

## Catalog, transport and CPU cost

<details>
<summary>Run the search, cache, byte-range and ranking probes</summary>

```sh
rtk proxy apps/api/node_modules/.bin/tsx - <<'AVREN_FIXTURE'
// Read-only baseline for the Avren checkout. Run from the workspace root with tsx.
const { resolve } = require("node:path");
const { performance } = require("node:perf_hooks");
const { setTimeout: delay } = require("node:timers/promises");
const web = (name) => require(resolve("apps/web/lib", name + ".ts"));
const api = (name) => require(resolve("apps/api/src", name + ".ts"));

const storage = new Map();
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "AvrenLocal/2" } });
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  },
});
globalThis.fetch = async () => {
  throw Error("Network disabled");
};
const { fuzzySearchLibrary, normalizeQuery } = web("fuzzy-search");
const { recommend, taste } = web("recommend");
const { reciprocalRankFusion, mmrSelect } = web("taste-brain");
const { deviceUnifiedSearch } = web("device-search");
const { clientSyntheticId } = web("device-meta");
const { fetchUnifiedSearch, fetchSuggestions } = web("search-client");
const { deviceRecFeed } = web("rec-engine");
const { syntheticId } = api("search-mesh");
const { openAudio } = api("device-audio");
const query = "Orchid Blue";
const row = {
  id: "ABCD1234",
  title: query,
  primary_artists: "Fixture Artist",
  duration: 200,
  encrypted_media_url: "fixture-only",
};
const song = { results: [row] };
const album = { results: [{ id: "111", title: query }] };
const hints = { songs: { data: [row] } };
const art = {
  results: [
    {
      trackName: query,
      artistName: row.primary_artists,
      artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/example/100x100bb.jpg",
    },
  ],
};
const call = (url) => new URL(url, "https://fixture.invalid").searchParams.get("__call") ?? "art";
function mock(responses) {
  globalThis.fetch = async (url) => {
    const response = responses[call(url)];
    if (!response) throw Error("Fixture unavailable");
    return Response.json(response);
  };
}
async function probe() {
  console.log("Hindi keys", ["दिन", "दीन"].map(normalizeQuery));
  console.log("Device and API IDs", clientSyntheticId("sv", row.id), syntheticId("sv", row.id));
  for (const [label, responses] of [
    ["Album alone", { "search.getAlbumResults": album }],
    ["Cover alone", { art }],
  ]) {
    mock(responses);
    const result = await deviceUnifiedSearch(query);
    console.log(
      label,
      result && {
        albums: result.albums.length,
        songs: result.songs.length,
        sources: result.sources,
        degraded: result.degraded,
      },
    );
  }
  mock({});
  const down = await fetchSuggestions(query);
  mock({ "autocomplete.get": hints });
  console.log(
    "Autocomplete after outage",
    down,
    await fetchSuggestions(query),
    "fresh key",
    await fetchSuggestions("orchid"),
  );
  const t0 = performance.now();
  let songAt;
  globalThis.fetch = async (url) => {
    if (call(url) === "art") await delay(500);
    if (call(url) === "search.getResults") {
      songAt = performance.now() - t0;
      return Response.json(song);
    }
    return Response.json({});
  };
  const result = await fetchUnifiedSearch(query);
  console.log(
    "Song fixture / unified result (ms)",
    songAt.toFixed(1),
    (performance.now() - t0).toFixed(1),
    "songs",
    result.songs.length,
  );
  console.log("Reversed query returned", (await fetchUnifiedSearch("Blue Orchid")).query);
  mock({ "search.getResults": song });
  const args = {
    mode: "for_you",
    seeds: [],
    seedArtists: ["Fixture Artist"],
    excludeIds: [],
    mutedArtists: [],
  };
  const feed = await deviceRecFeed(args);
  const excluded = feed.tracks[0].id;
  const second = await deviceRecFeed({ ...args, excludeIds: [excluded], mutedArtists: args.seedArtists });
  console.log(
    "Excluded ID returned by feed cache",
    second?.tracks.some((t) => t.id === excluded),
  );
  for (const status of [200, 206]) {
    const headers = { "content-type": "audio/mp4" };
    if (status === 206) headers["content-range"] = "bytes 0-3/16";
    try {
      const res = await openAudio(
        new URL("https://fixture.invalid/file"),
        "GET",
        "bytes=8-11",
        new AbortController().signal,
        async () => new Response(new Uint8Array(4), { status, headers }),
      );
      console.log("Nonzero range accepted", res.status, res.headers.get("content-range"));
    } catch {
      console.log("Nonzero range rejected", status);
    }
  }
}
function median(run, n) {
  run();
  const times = [];
  for (let i = 0; i < n; i++) {
    const start = performance.now();
    run();
    times.push(performance.now() - start);
  }
  return +times.sort((a, b) => a - b)[Math.floor(n / 2)].toFixed(1);
}
function benchmark(size) {
  const likes = Array.from({ length: size }, (_, i) => ({
    id: String(i).padStart(11, "0"),
    title: "Night Ride " + i,
    artist: "Artist " + (i % 250),
    duration: 200,
    coverUrl: "/art/records.jpg",
  }));
  const library = { likes, history: [], playlists: [] };
  const rank = () => recommend(library, [], { profile: taste(library), rotation: 7, personalized: true });
  const ranked = rank();
  const fuse = () => reciprocalRankFusion([{ tracks: ranked, weight: 1.5, label: "Profile" }]);
  const fused = fuse();
  const top = fused.slice(0, 120);
  console.log({
    size,
    search: median(() => fuzzySearchLibrary(library, "nigh ride 27"), 21),
    tasteAndRank: median(rank, 5),
    fusion: median(fuse, 5),
    diversity: median(() => mmrSelect(fused, 15, 0.78), 5),
    diversity120: median(() => mmrSelect(top, 15, 0.78), 5),
  });
}
probe()
  .then(() => [500, 2000, 10000].forEach(benchmark))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
AVREN_FIXTURE
```

</details>

## Cancellation and source selection

<details>
<summary>Run the deeper search, immediate retry and wrong artist probes</summary>

```sh
rtk proxy apps/api/node_modules/.bin/tsx - <<'AVREN_FIXTURE'
const { resolve } = require("node:path");
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Android AvrenLocal/2" } });
const { unifiedSearch } = require(resolve("apps/api/src/hypersearch.ts"));
const { fetchUnifiedSearch } = require(resolve("apps/web/lib/search-client.ts"));
const { deviceRecFeed } = require(resolve("apps/web/lib/rec-engine.ts"));
let calls = [];
global.fetch = async (url) => {
  calls.push(new URL(url, "https://test.invalid").hostname);
  return Response.json({ results: [] });
};
(async () => {
  let yt = 0;
  const deep = await unifiedSearch("orchid blue", async () => {
    yt++;
    return [{ id: "abcdefghijk", title: "Test", artist: "Test" }];
  });
  console.log("unifiedSearch", { ytCalls: yt, songs: deep.songs.length, calls });
  let cancelled = new AbortController();
  global.fetch = (url, opt) =>
    new Promise((resolve, reject) => {
      if (opt.signal.aborted) reject(opt.signal.reason);
      else opt.signal.addEventListener("abort", () => reject(opt.signal.reason));
    });
  const first = fetchUnifiedSearch("first call", cancelled.signal);
  cancelled.abort();
  const second = fetchUnifiedSearch("first call", AbortSignal.timeout(5000));
  const statuses = await Promise.allSettled([first, second]);
  console.log(
    "Immediate re-query",
    statuses.map((s) => s.reason?.name),
  );
  let input = [];
  global.fetch = async (url) => {
    const target = new URL(url, "https://test.invalid");
    const endpoint = target.searchParams.get("__call");
    input.push([endpoint, target.searchParams.get("pid"), target.searchParams.get("entity_id")]);
    if (endpoint === "search.getResults")
      return Response.json({
        results: [
          {
            title: "Different version",
            id: "wrong123",
            primary_artists: "Other Artist",
            encrypted_media_url: "stub",
          },
        ],
      });
    return Response.json({});
  };
  await deviceRecFeed({
    mode: "for_you",
    seeds: [{ title: "Intended track", artist: "Requested artist" }],
    seedArtists: [],
    mutedArtists: [],
    excludeIds: [],
  });
  console.log("Wrong seed", input);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
AVREN_FIXTURE
```

</details>

## Renderer fault injection

This fixture uses a test oscillator encoded as mono WAV, two instrumented media elements and the post-mix analyser. It holds a preload, fails a suggested track, compares input gain settings, then simulates a stuck resume. Chromium emulates the mobile client. Nothing here exercises Android notification delivery, physical speaker output or Bluetooth.

<details>
<summary>Run the five isolated renderer cases</summary>

```sh
rtk proxy node - <<'AVREN_FIXTURE'
const root = process.cwd();
const { chromium } = require(root + "/node_modules/playwright-core");
const { readFile } = require("node:fs/promises");
const { resolve, extname } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const owner = "a".repeat(43),
  origin = "https://avren.invalid";
const songs = Array.from({ length: 6 }, (_, i) => ({
  id: "sv_0000000" + i,
  title: "Test " + i,
  artist: "Creator " + i,
  coverUrl: "/art/records.jpg",
  duration: 60,
}));
const types = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".woff2": "font/woff2",
  ".css": "text/css",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};
function wav(peak) {
  const tone = Buffer.alloc(44 + 60 * 16000);
  tone.write("RIFF");
  tone.writeUInt32LE(tone.length - 8, 4);
  tone.write("WAVEfmt ", 8);
  tone.writeUInt32LE(16, 16);
  tone.writeUInt16LE(1, 20);
  tone.writeUInt16LE(1, 22);
  tone.writeUInt32LE(8000, 24);
  tone.writeUInt32LE(16000, 28);
  tone.writeUInt16LE(2, 32);
  tone.writeUInt16LE(16, 34);
  tone.write("data", 36);
  tone.writeUInt32LE(tone.length - 44, 40);
  for (let n = 44; n < tone.length; n += 2) tone.writeInt16LE(Math.round(peak * Math.sin(n * 0.14)), n);
  return tone;
}
async function run(browser, mode, settings) {
  const page = await browser.newPage({
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Chrome/135.0.0.0 Mobile AvrenLocal/2 AvrenPlayback/1",
    viewport: { width: 390, height: 815 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(5500);
  const tone = wav(mode.startsWith("peak") ? 30000 : 1200);
  const attempts = [],
    feedback = [],
    published = [];
  let failId = "";
  let hold, release;
  const waitB = new Promise((resolve) => (hold = resolve));
  const held = new Promise((resolve) => (release = resolve));
  await page.addInitScript((settings) => {
    localStorage.setItem("avren-sound", JSON.stringify(settings));
    window.decks = [];
    window.analyzers = [];
    window.Audio = class extends Audio {
      constructor() {
        super();
        window.decks.push(this);
      }
    };
    window.AudioContext = class extends AudioContext {
      createAnalyser() {
        const a = super.createAnalyser();
        window.analyzers.push(a);
        return a;
      }
    };
  }, settings);
  page.on("pageerror", (err) => console.error("page error", err.message));
  await page.route("**/*", async (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (url.origin !== origin) return r.abort();
    if (p === "/api/me")
      return r.fulfill({
        json: {
          user: { id: owner, name: "Test", admin: false },
          library: { history: songs, likes: [songs[2]], playlists: [] },
          expires: Date.now() + 86400000,
          notice: "",
          registration: true,
        },
      });
    if (p === "/api/recommend/feed") return r.fulfill({ json: { tracks: songs } });
    if (p === "/api/brain/feedback") feedback.push(req.postDataJSON());
    if (p === "/__avren/session")
      published.push(JSON.parse(decodeURIComponent(req.headers()["x-avren-session"])));
    if (p.startsWith("/__avren/audio/")) {
      const id = p.split("/").at(-1);
      const type = req.resourceType();
      const range = req.headers().range;
      attempts.push([id, type, range || "-", id === failId ? "broken" : "good"]);
      if (id === failId) return r.fulfill({ status: 502, json: {} });
      if (mode === "pending" && id === songs[1].id && type === "fetch") {
        hold();
        await held;
      }
      const start = Number(range?.match(/bytes=(\d+)/)?.[1] || 0);
      return r
        .fulfill({
          status: 206,
          contentType: "audio/wav",
          headers: {
            "Accept-Ranges": "bytes",
            "Content-Range": "bytes " + start + "-" + (tone.length - 1) + "/" + tone.length,
          },
          body: tone.subarray(start),
        })
        .catch(() => {});
    }
    if (p.startsWith("/api/") || p.startsWith("/__avren/")) return r.fulfill({ json: {} });
    const path = resolve(root, "apps/web/out", "." + (p === "/" ? "/index.html" : p));
    if (!path.startsWith(resolve(root, "apps/web/out") + "/")) return r.abort();
    const body = await readFile(path).catch(() => null);
    return body ? r.fulfill({ contentType: types[extname(path)] || "text/plain", body }) : r.abort();
  });
  try {
    await page.goto(origin);
    const tap = (name) => page.getByRole("button", { name, exact: true }).first().tap();
    if (mode === "failure") {
      await page.locator(".phone-tabs").getByRole("button", { name: "Discover" }).tap();
      await page.getByRole("switch", { name: "Play suggestions" }).tap();
    } else await tap("Play Test 0");
    await page.waitForFunction(() => window.decks.some((a) => !a.paused && a.currentTime > 0.6));
    if (mode === "pending") {
      await Promise.race([
        waitB,
        delay(3000).then(() => {
          throw Error("No pending preload");
        }),
      ]);
      await tap("Next");
      await delay(420);
      release();
      await delay(250);
      console.log(mode, attempts);
    } else if (mode === "failure") {
      failId = attempts[0][0];
      await page.evaluate(() => {
        const a = window.decks.find((a) => !a.paused);
        a.src = "data:audio/wav;base64,AA==";
        void a.play().catch(() => {});
      });
      await delay(4800);
      console.log(
        mode,
        attempts,
        feedback,
        await page.evaluate(() => localStorage.getItem("avren-fail-quarantine")),
      );
    } else if (mode.startsWith("peak")) {
      const peaks = await page.evaluate(async () => {
        const a = window.analyzers[0],
          pcm = new Float32Array(a.fftSize);
        let peak = 0,
          total = 0,
          over = 0;
        for (let i = 0; i < 15; i++) {
          a.getFloatTimeDomainData(pcm);
          for (const x of pcm) {
            total++;
            peak = Math.max(peak, Math.abs(x));
            if (Math.abs(x) > 1) over++;
          }
          await new Promise((r) => setTimeout(r, 22));
        }
        return { peak, total, over };
      });
      console.log(mode, peaks);
    } else if (mode === "frozen") {
      const send = (action) =>
        page.evaluate(
          (action) => window.dispatchEvent(new CustomEvent("avren-transport", { detail: { action } })),
          action,
        );
      await send("pause");
      await page.locator(".phone-mini").getByRole("button", { name: "Play", exact: true }).waitFor();
      const before = await page.evaluate(() => {
        const a = window.decks.find((a) => a.src);
        a.play = () => new Promise(() => {});
        return a.currentTime;
      });
      await send("play");
      await delay(600);
      console.log(
        mode,
        "after 600ms",
        before,
        await page.evaluate(() => window.decks.map((a) => [a.paused, a.currentTime])),
        published.slice(-1).map((t) => [t.playing, t.buffering]),
      );
      await delay(3000);
      console.log(
        mode,
        "after 3600ms",
        await page.evaluate(() => window.decks.map((a) => [a.paused, a.currentTime])),
        published.slice(-1).map((t) => [t.playing, t.buffering]),
        attempts,
      );
    }
  } catch (e) {
    console.log(
      mode,
      e.message,
      attempts,
      await page
        .locator("body")
        .innerText()
        .then((x) => x.slice(0, 250)),
    );
    process.exitCode = 1;
  } finally {
    release();
    await page.close();
  }
}
(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser, "pending", { cache: true, preload: true });
    const base = { cache: false, preload: false, skipScript: false };
    await run(browser, "failure", base);
    await run(browser, "peak0", { ...base, balance: 1, preamp: 0, headroom: true });
    await run(browser, "peak6", { ...base, balance: 1, preamp: 6, headroom: true });
    await run(browser, "frozen", base);
  } finally {
    await browser.close();
  }
})();
AVREN_FIXTURE
```

</details>
