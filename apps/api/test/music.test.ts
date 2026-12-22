import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tracks, lead, emptyLibrary, playlistId } from "../../web/lib/catalog";
import { curves, filterTracks } from "../../web/lib/media-library";
import { parseLyrics, stamp, rankLyrics } from "../../web/lib/lyrics";
import {
  adjacent,
  playOrder,
  restore,
  snapshot,
  shuffled,
} from "../../web/lib/playback";
import { recommend } from "../../web/lib/recommend";
import { topSongs } from "../../web/lib/listening";
import type { Playback } from "../../web/lib/use-player";

process.env.NODE_ENV = "test";
process.env.AVREN_DATA_DIR = mkdtempSync(join(tmpdir(), "avren-music-"));
process.env.TURSO_DATABASE_URL = "";
process.env.TURSO_AUTH_TOKEN = "";
const spotify = "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M";
const song = { title: "Open Water", artist: "Echo", duration: 120 };
const start: Playback = {
  track: lead,
  queue: tracks,
  position: 23,
  playing: true,
  shuffle: false,
  repeat: 0,
  speed: 1,
  volume: 75,
  sleep: 555,
  suggestions: true,
  counted: true,
};

test("playlist links recognize public Spotify URLs, URIs and Music albums", () => {
  for (const prefix of ["", "intl-in/", "embed/", "user/echo/"]) {
    assert.equal(
      playlistId(
        "https://open.spotify.com/" +
          prefix +
          "playlist/37i9dQZF1DXcBWIGoYBM5M?si=example",
      ),
      spotify,
    );
  }
  assert.equal(playlistId(spotify), spotify);
  assert.equal(
    playlistId("https://music.youtube.com/browse/MPREb_4U7yfKKFZLv"),
    "MPREb_4U7yfKKFZLv",
  );
  for (const host of [
    "open.spotify.com.evil.com",
    "open.spotify.com:8000",
    "evil@open.spotify.com",
  ]) {
    assert.equal(
      playlistId("https://" + host + "/playlist/37i9dQZF1DXcBWIGoYBM5M"),
      undefined,
    );
  }
  assert.equal(playlistId("spotify:playlist:../example"), undefined);
});

test("public Spotify credits exclude previews, non-music and untrusted fields", async () => {
  const { spotifyCredits, rankSongs } = await import("../src/spotify");
  const entity = {
    name: "Tides",
    uri: spotify,
    trackList: [
      { uri: "spotify:episode:1" },
      {
        uri: "spotify:track:2",
        title: song.title,
        subtitle: song.artist,
        duration: 120000,
        audioPreview: "private",
      },
    ],
  };
  const html =
    '<script id="__NEXT_DATA__" type="application/json">' +
    JSON.stringify({ props: { pageProps: { state: { data: { entity } } } } }) +
    "</script>";
  const data = spotifyCredits(html, spotify);
  assert.deepEqual(data.credits, [song]);
  assert.equal(data.missing.length, 1);
  assert.throws(() => spotifyCredits(html, spotify + "x"));
  const other = { ...song, artist: "Water" };
  const live = { ...song, title: "Open Water (Live)" };
  assert.equal(rankSongs(song, [other, live]).matched, false);
  assert.equal(rankSongs(song, [{ ...song, duration: 140 }]).matched, false);
  const best = rankSongs(song, [other, live, { ...song, artist: "ÉCHO" }]);
  assert.equal(best.choices[0]?.artist, "ÉCHO");
  assert.equal(best.matched, true);
});

test("lyrics preserve plain text and sort repeated, offset and word timestamps", () => {
  assert.deepEqual(parseLyrics("One\nTwo"), [
    { at: -1, text: "One" },
    { at: -1, text: "Two" },
  ]);
  const rows = parseLyrics(
    "[ar:Echo]\n[offset:250]\n[00:07.5][00:15.50] Again\n[00:01.250]<00:01.250>Open <00:02.5>water",
  );
  assert.deepEqual(
    rows.map((r) => r.at),
    [1, 7.25, 15.25],
  );
  assert.deepEqual(rows[0]?.words, [
    { at: 1, text: "Open " },
    { at: 2.25, text: "water" },
  ]);
  assert.equal(stamp(59.999), "01:00.00");
  const entry = {
    id: 1,
    artistName: "Echo",
    trackName: "Water",
    text: "",
    synced: false,
    instrumental: false,
    duration: 120,
  };
  const list = rankLyrics(
    [
      { ...entry, id: 2, duration: 142, synced: true },
      entry,
      { ...entry, id: 3, duration: 121, synced: true },
    ],
    120,
  );
  assert.deepEqual(
    list.map((i) => i.id),
    [3, 1, 2],
  );
});

test("lookup sends just two terms and discards malformed records", async (t) => {
  const { lyrics } = await import("../src/lyrics");
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = async (url, init) => {
    assert.deepEqual(Object.fromEntries(new URL(String(url)).searchParams), {
      artist_name: "Echo",
      track_name: "Water",
    });
    assert.match(new Headers(init?.headers).get("User-Agent") || "", /Avren/);
    return Response.json([
      { id: 4, artistName: "Echo", trackName: "Water", instrumental: true },
      { id: 5 },
    ]);
  };
  const data = await lyrics({ artist: "Echo", title: "Water" });
  assert.equal(data.length, 1);
  assert.equal(data[0]?.instrumental, true);
  await assert.rejects(() =>
    lyrics({ artist: "Echo", title: "Water", file: "secret" }),
  );
});

test("restored queue stays paused with no timer, loop or new listen", () => {
  const state = restore(snapshot({ ...start, loop: [1, 2] }))!;
  assert.equal(state.playing, false);
  assert.equal(state.counted, true);
  assert.equal(state.position, 23);
  assert.equal(state.sleep, 0);
  assert.equal(state.suggestions, false);
  assert.equal(state.loop, undefined);
  assert.equal(restore("bad json"), undefined);
  assert.equal(restore(snapshot({ ...start, queue: [] })), undefined);
  const track = { ...lead, id: "file:local", coverUrl: "data:large" };
  const raw = snapshot({ ...start, track, queue: [track] });
  assert(!raw.includes("data:large"));
  assert.equal(restore(raw), undefined);
  assert.equal(restore(raw, [track])?.track.title, lead.title);
});

test("shuffle visits each track once, follows edits and respects repeat and sleep", () => {
  const s = { ...start, shuffle: true, order: shuffled(tracks, lead.id) };
  assert.equal(playOrder(s)[0]?.id, lead.id);
  const order = playOrder(s);
  assert.equal(new Set(order.map((t) => t.id)).size, tracks.length);
  assert.equal(adjacent({ ...s, track: order.at(-1)! }, 1, true), undefined);
  assert.equal(
    adjacent({ ...s, repeat: 1, track: order.at(-1)! }, 1, true)?.id,
    lead.id,
  );
  assert.equal(adjacent({ ...s, repeat: 2 }, 1, true)?.id, lead.id);
  assert.equal(adjacent({ ...s, repeat: 2 }, 1)?.id, order[1]?.id);
  assert.equal(adjacent({ ...s, repeat: 2, sleep: -1 }, 1, true), undefined);
  assert.equal(
    adjacent({ ...s, queue: [lead, tracks[2]!] }, 1)?.id,
    tracks[2]?.id,
  );
});

test("custom EQ import enforces ten finite bands and gain limits", () => {
  const preset = { name: "Soft", eq: new Array(10).fill(3), preamp: -2 };
  assert.deepEqual(curves([preset]), [preset]);
  assert.throws(() => curves([{ ...preset, eq: [0] }]));
  assert.throws(() => curves([{ ...preset, preamp: 99 }]));
  assert.throws(() => curves([{ ...preset, eq: new Array(10).fill(NaN) }]));
});

test("library filtering, hidden recommendations and old replay events", () => {
  const source = tracks.slice(0, 4);
  assert.equal(filterTracks(source, " WEEKND ", "Artist")[0]?.id, lead.id);
  assert.equal(
    filterTracks(source, "", "Reverse order")[0]?.id,
    source.at(-1)?.id,
  );
  assert.equal(source[0]?.id, lead.id);
  assert(
    !recommend({ ...emptyLibrary, hidden: [lead] }, tracks).some(
      (t) => t.id === lead.id,
    ),
  );
  const event = { ...lead, at: 1000 };
  const result = topSongs([event, event], emptyLibrary);
  assert.equal(result[0]?.track.id, lead.id);
  assert.equal(result[0]?.count, 2);
});

test("audio follows trusted redirects with the requested range and rejects mixed media", async () => {
  const { openAudio } = await import("../src/audio");
  const signal = new AbortController().signal;
  const source = new URL("https://one.googlevideo.com/audio");
  const response = await openAudio(
    source,
    "GET",
    "bytes=10-19",
    signal,
    async (url, init) => {
      assert.equal(new Headers(init?.headers).get("range"), "bytes=10-19");
      if (String(url) === source.href)
        return Response.redirect("https://two.googlevideo.com/audio");
      return new Response("1234567890", {
        status: 206,
        headers: { "Content-Type": "audio/mp4" },
      });
    },
  );
  assert.equal(response.status, 206);
  await assert.rejects(() =>
    openAudio(source, "GET", undefined, signal, async () =>
      Response.redirect("https://bad.invalid/"),
    ),
  );
  await assert.rejects(() =>
    openAudio(
      source,
      "GET",
      undefined,
      signal,
      async () =>
        new Response("", { headers: { "Content-Type": "video/mp4" } }),
    ),
  );
});

test("stream retry is bounded and stops on client cancellation or throttling", async () => {
  const { withAudioRetry } = await import("../src/audio");
  const { HttpError } = await import("../src/db");
  const controller = new AbortController();
  let attempts = 0;
  const result = await withAudioRetry(async () => {
    if (++attempts === 1) throw new Error("reset");
    return 206;
  }, controller.signal);
  assert.equal(attempts, 2);
  assert.equal(result, 206);
  attempts = 0;
  await assert.rejects(() =>
    withAudioRetry(async () => {
      attempts++;
      throw new HttpError(429, "busy");
    }, controller.signal),
  );
  assert.equal(attempts, 1);
  controller.abort();
  await assert.rejects(() =>
    withAudioRetry(async () => {
      attempts++;
      throw new Error("reset");
    }, controller.signal),
  );
  assert.equal(attempts, 2);
});
test("Spotify follows the actual page size, including a short page and a missing item", async () => {
  const { spotifyPages } = await import("../src/spotify");
  const pages: number[] = [];
  const playlist = await spotifyPages(
    "37i9dQZF1DXcBWIGoYBM5M",
    "example",
    new AbortController().signal,
    async (url, options) => {
      const target = new URL(String(url));
      assert.equal(target.origin, "https://api.spotify.com");
      assert.equal(
        new Headers(options?.headers).get("authorization"),
        "Bearer example",
      );
      if (!target.pathname.endsWith("/items"))
        return Response.json({ name: "Test playlist" });
      const offset = Number(target.searchParams.get("offset"));
      pages.push(offset);
      const items = Array.from(
        { length: Math.min(75, 264 - offset) },
        (_, i) => ({
          [i % 2 ? "track" : "item"]:
            offset + i === 101
              ? null
              : {
                  type: "track",
                  name: "Track " + (offset + i),
                  artists: [{ name: "Echo" }],
                  duration_ms: 130500,
                },
        }),
      );
      return Response.json({ offset, total: 264, items });
    },
  );
  assert.deepEqual(pages, [0, 75, 150, 225]);
  assert.equal(playlist.credits.length, 263);
  assert.equal(playlist.credits[101]?.title, "Track 102");
  assert.equal(playlist.credits.at(-1)?.title, "Track 263");
  assert.equal(playlist.missing.length, 1);
  assert.equal(playlist.truncated, false);
});

test("full Spotify playlist JSON, pasted links and CSV stay ordered past track 100", async () => {
  const { parsePlaylistFile, pastedTracks, playlistCSV } =
    await import("../../web/lib/playlist-data");
  const entries = Array.from({ length: 1234 }, (_, i) => ({
    ...lead,
    title: 'Song, "number" ' + i,
  }));
  const csv = await parsePlaylistFile("Tides.csv", playlistCSV(entries));
  assert.equal(csv[0]?.credits.length, 1234);
  assert.equal(csv[0]?.credits.at(-1)?.title, entries.at(-1)?.title);
  const items = entries.map((t) => ({
    track: { trackName: t.title, artistName: t.artist },
  }));
  const data = await parsePlaylistFile(
    "Playlist1.json",
    JSON.stringify({ playlists: [{ name: "Waves", items }] }),
  );
  assert.equal(data[0]?.credits.length, entries.length);
  const links = pastedTracks(
    entries
      .map(
        (_, i) =>
          "https://open.spotify.com/track/" +
          String(i).padStart(22, "0") +
          "?si=a",
      )
      .join("\n"),
  );
  assert.equal(links.credits.length, entries.length);
  assert.equal(links.credits.at(-1)?.spotifyTrack, "0000000000000000001233");
});

test("all YouTube continuations, playlist schema and player restore retain the last song", async () => {
  const { collectPages, summarize } = await import("../src/youtube");
  const { library, playback } = await import("../src/db");
  const rows = (page: number) =>
    Array.from({ length: 100 }, (_, i) => ({
      ...lead,
      id: String(page * 100 + i).padStart(11, "0"),
    }));
  const items = await collectPages(
    0,
    rows,
    (p) => p < 24,
    async (p) => p + 1,
  );
  const list = summarize("PLBCF2DAC6FFB574DE", "Long", items, false);
  assert.equal(list.tracks.length, 2500);
  const saved = library.parse({
    ...emptyLibrary,
    playlists: [
      { ...list, id: "list-1234567890123", pinned: true, folder: "Full" },
    ],
  });
  const queue = saved.playlists[0]!.tracks;
  const current = { ...start, queue, track: queue.at(-1)! };
  assert.equal(playback.parse(current).queue.length, 2500);
  const resumed = restore(snapshot(current));
  assert.equal(resumed?.track.id, "00000002499");
  assert.equal(resumed?.queue.length, 2500);
  await assert.rejects(() =>
    collectPages(
      0,
      () => [lead],
      () => true,
      async (p) => p + 1,
    ),
  );
});
