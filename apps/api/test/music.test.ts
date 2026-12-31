import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tracks, lead, emptyLibrary, playlistId } from "../../web/lib/catalog";
import { songArtists } from "../../web/lib/credits";
import { listeningHistory, buildRecentGroups } from "../../web/lib/history-groups";
import { playlistArtwork } from "../../web/lib/playlist-art";
import { curves, filterTracks } from "../../web/lib/media-library";
import {
  parseLyrics,
  stamp,
  rankLyrics,
  matchLyrics,
  lyricQuery,
} from "../../web/lib/lyrics";
import {
  adjacent,
  playOrder,
  playTrail,
  restore,
  snapshot,
  shuffled,
} from "../../web/lib/playback";
import {
  explore,
  mixSeeds,
  recommend,
  replay,
  rotationFor,
  taste,
} from "../../web/lib/recommend";
import { topSongs } from "../../web/lib/listening";
import {
  collectionSources,
  rankCollections,
  type CollectionPick,
} from "../../web/lib/discover";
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
  assert.equal(rankSongs(song, [live]).suggested, false);
  assert.equal(
    rankSongs({ ...song, artist: "Echo Lake" }, [song]).suggested,
    false,
  );
  const master = rankSongs({ ...song, title: "Open Water - 2015 Remaster" }, [
    song,
  ]);
  assert.equal(master.matched, false);
  assert.equal(master.suggested, true);
  assert.equal(
    rankSongs({ ...song, title: "Open Water (Deluxe Collection)" }, [song])
      .matched,
    true,
  );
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

test("automatic lyrics keep distinct recordings separate and prefer word sync", () => {
  const track = {
    ...song,
    title: "Echo – Open Water (Official Audio)",
    artist: "Echo - Topic",
  };
  const match = {
    id: 1,
    artistName: song.artist,
    trackName: song.title,
    duration: 120,
    synced: true,
    instrumental: false,
    text: "[00:01.50] Intro",
  };
  assert.deepEqual(lyricQuery(track), {
    title: song.title,
    artist: song.artist,
  });
  assert.equal(
    lyricQuery({ ...track, title: "Defeat the Tide" }).title,
    "Defeat the Tide",
  );
  assert.equal(
    lyricQuery({ ...track, title: "Open Water (feat. Lake) (Live)" }).title,
    "Open Water (Live)",
  );
  const other = [
    { ...match, trackName: "Open Water (Live)" },
    { ...match, artistName: "Another Echo" },
    { ...match, duration: 132 },
  ];
  assert.equal(matchLyrics(other, track), undefined);
  assert.equal(
    matchLyrics([...other, match], { ...track, duration: 0 }),
    undefined,
  );
  assert.equal(
    matchLyrics([...other, match, { ...match, id: 2, wordSync: true }], track)
      ?.id,
    2,
  );
});

test("provider word times round trip through enhanced LRC, falling back for inconsistent text", async () => {
  const { enhancedLyrics } = await import("../src/lyrics");
  const raw = `lines:
  - text: "Open water"
    start_ms: 1210
    words:
      - {text: "Open ", start_ms: 1210}
      - {text: "water", start_ms: 2500, end_ms: 3220}
  - text: "A plain line"
    start_ms: 61180`;
  const value = enhancedLyrics(raw);
  assert.equal(
    value,
    "[00:01.210]<00:01.210>Open <00:02.500>water<00:03.220>\n[01:01.180]A plain line",
  );
  const lines = parseLyrics(value);
  assert.equal(lines[0]?.text, "Open water");
  assert.equal(lines[0]?.words?.[1]?.at, 2.5);
  assert.equal(lines[1]?.at, 61.18);
  assert.equal(
    enhancedLyrics(raw.replace("Open water", "Another line")),
    undefined,
  );
  assert.equal(enhancedLyrics(raw.replace("2500", "1180")), undefined);
  assert.equal(enhancedLyrics("lines: ["), undefined);
  assert.equal(enhancedLyrics(" ".repeat(400001)), undefined);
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
      {
        id: 6,
        artistName: "Echo",
        trackName: "Water",
        instrumental: false,
        plainLyrics: "Plain fallback",
        hasWordSync: true,
        lyricsfile: "bad data",
      },
    ]);
  };
  const data = await lyrics({ artist: "Echo", title: "Water" });
  assert.equal(data.length, 2);
  assert.equal(data[0]?.instrumental, true);
  assert.equal(data[1]?.text, "Plain fallback");
  assert.equal(data[1]?.wordSync, false);
  await assert.rejects(() =>
    lyrics({ artist: "Echo", title: "Water", file: "secret" }),
  );
});

test("restored queue stays paused with no timer, loop or new listen", () => {
  const origin = { kind: "playlist", id: "list-1234567890123", name: "Late hours" } as const;
  const state = restore(snapshot({ ...start, origin, loop: [1, 2] }))!;
  assert.equal(state.origin?.id, origin.id);
  assert.equal(restore(snapshot({ ...start, origin: { ...origin, name: "" } }))?.origin, null);
  assert.equal(state.playing, false);
  assert.equal(state.counted, true);
  assert.equal(state.position, 23);
  assert.equal(state.sleep, 0);
  assert.equal(state.suggestions, false);
  assert.equal(state.loop, undefined);
  assert.equal(restore("bad json"), undefined);
  assert.equal(restore(snapshot({ ...start, queue: [] })), undefined);
  const track = { ...lead, id: "file:local", coverUrl: "data:large" };
  const raw = snapshot({ ...start, origin, track, queue: [track] });
  assert(!raw.includes("data:large"));
  assert.equal(restore(raw), undefined);
  assert.equal(restore(raw, [track])?.track.title, lead.title);
  assert.equal(restore(raw, [track])?.origin, null);
});

test("fresh shuffle scores multiple permutations while standard keeps a single draw", () => {
  const songs = tracks.slice(0, 3);
  let draw = 0;
  const random = () => draw++ < 2 ? .99 : 0;
  assert.equal(shuffled(songs, undefined, [], random)[0], lead.id);
  draw = 0;
  const order = shuffled([...songs, lead], undefined, [lead], random);
  assert.equal(order.at(-1), lead.id);
  assert.equal(new Set(order).size, 3);
  assert.equal(shuffled(songs, lead.id, [lead])[0], lead.id);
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

test("Previous follows actual picks, skips and repeats, including after queue restore", () => {
  let state = start;
  const pick = (i: number) => {
    const change = { track: tracks[i]!, queue: tracks };
    state = { ...state, ...change, trail: playTrail(state, change) };
  };
  const move = (dir: number, expected: number, ended = false) => {
    const track = adjacent(state, dir, ended)!;
    assert.equal(track.id, tracks[expected]!.id);
    state = { ...state, track, trail: playTrail(state, { track }, dir) };
  };
  pick(7);
  pick(3);
  move(1, 4, true);
  move(-1, 3);
  move(-1, 7);
  state = restore(snapshot(state))!;
  move(1, 3);
  move(1, 4);
  move(-1, 3);
  pick(9);
  move(1, 10);
  move(-1, 9);
  move(-1, 3);
  move(-1, 7);
  move(-1, 0);
  move(-1, 0);
  assert.deepEqual(state.queue, tracks);
});

test("shuffle, repeat, queue edits and playing next respect play history", () => {
  const song = tracks[4]!;
  const change = { track: song, shuffle: true, order: shuffled(tracks, song.id) };
  const playing = { ...start, ...change, trail: playTrail(start, change) };
  assert.equal(adjacent(playing, -1), lead);
  const back = { ...playing, track: lead, trail: playTrail(playing, { track: lead }, -1) };
  assert.equal(adjacent(back, 1, true), song);
  assert.equal(adjacent({ ...back, repeat: 2 }, 1, true), lead);
  assert.equal(adjacent({ ...back, sleep: -1 }, 1, true), undefined);
  const edit = { queue: [lead, tracks[6]!, song], shuffle: false };
  const edited = { ...back, ...edit, trail: playTrail(back, edit) };
  assert.equal(adjacent(edited, 1), tracks[6]);
  assert.deepEqual(playTrail(playing, { queue: [song] }).past, []);
});

test("artist credits keep distinct channel IDs through sync and legacy imports", async () => {
  const { artistCredits } = await import("../src/youtube");
  const { track } = await import("../src/db");
  const a = "UC" + "a".repeat(22);
  const b = "UC" + "b".repeat(22);
  const song = track.parse({
    ...lead,
    artist: "Lake & Sun, Echo",
    ...artistCredits([{ name: "Lake & Sun", channel_id: a }, { name: "Echo", channel_id: b }]),
  });
  assert.equal(song.artistId, a);
  assert.deepEqual(songArtists(song), [{ name: "Lake & Sun", id: a }, { name: "Echo", id: b }]);
  const old = songArtists({ artist: "Lake, Echo", artistId: a });
  assert.equal(old[0]?.id, a);
  assert.equal(old[1]?.name, "Echo");
  assert.equal(old[1]?.id, undefined);
});

test("automatic playlist artwork is deterministic and never embeds a playlist name", () => {
  assert.equal(playlistArtwork(" Night "), playlistArtwork("Night"));
  assert.notEqual(playlistArtwork("Morning"), playlistArtwork("Night"));
  const value = playlistArtwork("<script>alert(1)</script>");
  assert(value.startsWith("data:image/svg+xml,"));
  assert(!decodeURIComponent(value).includes("<script>"));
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

test("mixes combine distinct artists and recordings, suppress recent skips and keep discover new", () => {
  const now = Date.now();
  const [liked, played, skipped, hidden, fresh, other] = tracks;
  const library = {
    ...emptyLibrary,
    likes: [liked!],
    hidden: [hidden!],
    history: [skipped!, played!],
    listens: [
      { ...skipped!, at: now, feedback: "skipped" as const },
      { ...played!, at: now - 1, feedback: "completed" as const },
      { ...hidden!, at: now - 2 },
      { ...liked!, at: now - 31 * 86400000 },
    ],
  };
  const profile = taste(library, now);
  const seeds = mixSeeds(profile, 1);
  assert.deepEqual(
    new Set(seeds.map((s) => s.id)),
    new Set([liked!.id, played!.id]),
  );
  assert.deepEqual(
    replay(library.listens, profile, now).map((t) => t.id),
    [played!.id],
  );
  const related = [
    {
      seed: liked!.id,
      songs: [
        hidden!,
        { ...hidden!, id: "alternate01", title: hidden!.title + " (Lyrics)" },
        skipped!,
        played!,
        other!,
        fresh!,
        {
          ...fresh!,
          id: "alternate02",
          title: fresh!.title + " (Official Video)",
        },
      ],
    },
    { seed: played!.id, songs: [fresh!] },
  ];
  const options = { profile, related, discover: true, rotation: 5 };
  const pool = [
    liked!,
    { ...fresh!, title: "Different title on the same upload" },
  ];
  const mix = recommend(library, pool, options);
  assert.deepEqual(mix, [fresh, other]);
  assert.deepEqual(recommend(library, pool, options), mix);
  assert.deepEqual(recommend(library, [skipped!, hidden!]), []);
  assert.deepEqual(
    recommend(library, [skipped!], {
      profile: taste(library, now + 15 * 86400000),
    }),
    [skipped],
  );
});

test("daily mix rotation is repeatable and caps requests at three different artists", () => {
  const library = { ...emptyLibrary, likes: tracks };
  const profile = taste(library);
  const seeds = mixSeeds(profile, 20);
  assert.deepEqual(seeds, mixSeeds(profile, 20));
  assert.equal(seeds.length, 3);
  assert.equal(new Set(seeds.map((s) => s.artist)).size, 3);
  assert.notDeepEqual(
    mixSeeds(profile, 21).map((s) => s.id),
    seeds.map((s) => s.id),
  );
  const followed = mixSeeds(taste({ ...emptyLibrary, artists: ["Echo"] }), 30);
  assert.equal(followed[0]?.artist, "Echo");
  assert.equal(followed[0]?.id, "");
});

test("Discover changes its rotation on local Mondays, the daily mix at local midnight", () => {
  const midnight = new Date(2026, 11, 21).getTime();
  assert.equal(
    rotationFor(midnight, true),
    rotationFor(midnight - 1, true) + 1,
  );
  assert.equal(
    rotationFor(midnight, true),
    rotationFor(midnight + 86400000, true),
  );
  assert.equal(
    rotationFor(midnight, false),
    rotationFor(midnight - 1, false) + 1,
  );
});

test("mixes learn how much to replay from completion and skip outcomes", () => {
  const now = Date.now();
  function share(prefersRepeats: boolean) {
    const repeated = prefersRepeats
      ? ("completed" as const)
      : ("skipped" as const);
    const first = prefersRepeats
      ? ("skipped" as const)
      : ("completed" as const);
    const listens = [
      ...tracks.map((t) => ({ ...t, at: now, feedback: repeated })),
      ...tracks.map((t) => ({ ...t, at: now - 60000, feedback: first })),
    ];
    return taste({ ...emptyLibrary, listens }, now).replayShare;
  }
  assert.equal(taste(emptyLibrary, now).replayShare, 1 / 3);
  assert(share(true) > 0.5);
  assert(share(false) < 0.25);
});

test("deeper discovery visits at most two different unfamiliar artists, ignoring skips and hidden songs", () => {
  const library = {
    ...emptyLibrary,
    likes: [lead],
    hidden: [tracks[1]!],
    listens: [{ ...tracks[2]!, at: Date.now(), feedback: "skipped" as const }],
  };
  const songs = explore(
    library,
    taste(library),
    [{ seed: lead.id, songs: tracks }],
    20,
  );
  assert.equal(new Set(songs.map((t) => t.artist)).size, 2);
  assert.equal(songs.length, 2);
  assert(
    !songs.some((t) =>
      tracks.slice(0, 3).some((other) => other.artist === t.artist),
    ),
  );
});

test("artist mixes learn from repeated listening sessions even with identical candidate lists", () => {
  const now = Date.now();
  const [anchor, first, second, left, right] = [
    "Echo",
    "Shore",
    "Lake",
    "Shore",
    "Lake",
  ].map((artist, i) => ({
    ...lead,
    artist,
    id: String(i).padStart(11, "0"),
    title: "Track " + i,
  }));
  const make = (companion: typeof lead, separate: typeof lead) => {
    // Identical counts, differing only in who was heard alongside Echo.
    const listens = [
      anchor!,
      companion,
      separate,
      anchor!,
      companion,
      separate,
    ].map((t, i) => ({
      ...t,
      at: now - [0, 1, 60, 120, 121, 180][i]! * 60000,
      feedback: "completed" as const,
    }));
    const library = { ...emptyLibrary, listens };
    const profile = taste(library, now);
    const seeds = mixSeeds(profile, 17, "echo");
    assert.deepEqual(
      seeds.map((s) => s.artist),
      ["Echo", companion.artist],
    );
    const related = [{ seed: anchor!.id, songs: [left!, right!] }];
    const mix = recommend(library, [lead], {
      profile,
      related,
      focus: "echo",
      rotation: 17,
      personalized: true,
    });
    assert.equal(mix.length, 2);
    return mix[0]?.artist;
  };
  assert.equal(make(first!, second!), first!.artist);
  assert.equal(make(second!, first!), second!.artist);
});

test("a recurring pairing outweighs one shared compilation and Discover avoids unrelated filler", () => {
  const songs = Array.from({ length: 100 }, (_, i) => ({
    ...lead,
    id: String(i).padStart(11, "0"),
    artist: "Artist " + i,
    title: "Song " + i,
  }));
  const library = {
    ...emptyLibrary,
    playlists: [
      { id: "1", name: "Compilation", tracks: songs },
      { id: "2", name: "Morning", tracks: songs.slice(0, 2) },
      { id: "3", name: "Weekend", tracks: songs.slice(0, 2) },
    ],
  };
  const profile = taste(library);
  assert(
    profile.affinity("artist0", "artist1") >
      5 * profile.affinity("artist0", "artist99"),
  );
  const fresh = { ...lead, id: "01234567891", title: "Waves", artist: "Echo" };
  const settings = {
    profile,
    rotation: 20,
    personalized: true,
    related: [{ seed: songs[0]!.id, songs: [songs[1]!, fresh] }],
  };
  const mix = recommend(library, [lead], settings);
  assert(mix.some((t) => t.id === fresh.id));
  assert(mix.some((t) => songs.includes(t)));
  assert(!mix.includes(lead));
  assert.deepEqual(
    recommend(library, [lead], { ...settings, discover: true }),
    [fresh],
  );
  assert.deepEqual(
    recommend(library, [lead], {
      ...settings,
      discover: true,
      related: [{ seed: songs[0]!.id, songs: songs.slice(1) }],
    }),
    [],
  );
});

test("related collections accept only supported artist, release and public playlist IDs", async () => {
  const { collectionId } = await import("../src/youtube");
  const channel = "UC" + "A".repeat(22);
  assert.equal(collectionId("artist", channel), channel);
  assert.equal(collectionId("album", "MPREb_4U7yfKKFZLv"), "MPREb_4U7yfKKFZLv");
  assert.equal(
    collectionId("playlist", "VLPLBCF2DAC6FFB574DE"),
    "PLBCF2DAC6FFB574DE",
  );
  assert.equal(collectionId("playlist", "RDAMVM12345678901"), undefined);
  assert.equal(collectionId("playlist", "https://example.com"), undefined);
  assert.equal(collectionId("video", lead.id), undefined);
  assert.equal(collectionId("artist", "MPREb_4U7yfKKFZLv"), undefined);
});

test("artists, albums and playlists combine recommendations from multiple sources and omit saved picks", () => {
  const library = {
    ...emptyLibrary,
    likes: [lead],
    artists: ["Echo"],
    playlists: [
      {
        id: "list-1234567890123",
        name: "Existing",
        source: "saved",
        tracks: [],
      },
    ],
  };
  const profile = taste(library);
  const sources = collectionSources([lead, lead], tracks);
  assert.equal(sources.length, 3);
  assert.equal(new Set(sources.map((t) => t.artist)).size, 3);
  const entry = (
    kind: CollectionPick["kind"],
    title: string,
    id = title,
  ): CollectionPick => ({
    kind,
    title,
    id,
    subtitle: "Lake",
    coverUrl: lead.coverUrl,
  });
  const groups = sources.map((source, i) => ({
    source,
    items: [
      entry("artist", "Echo"),
      entry("artist", "Artist " + i),
      entry("artist", "Shared"),
      entry("artist", "Shared"),
      entry("album", "Saved album", "saved"),
      entry("album", "Album " + i),
      entry("playlist", "Saved playlist", "saved"),
      entry("playlist", "Mix"),
      entry("playlist", "Mix", "copy"),
    ],
  }));
  const ranked = (kind: CollectionPick["kind"]) =>
    rankCollections(kind, library, profile, groups, [], 23);
  assert.equal(ranked("artist")[0]?.title, "Shared");
  assert.equal(ranked("artist").length, 4);
  assert(!ranked("artist").some((t) => t.title === "Echo"));
  assert.equal(ranked("album").length, 3);
  assert.deepEqual(
    ranked("playlist").map((t) => t.title),
    ["Mix"],
  );
  const song = {
    ...lead,
    artistId: "channel",
    artist: "Ocean",
    albumId: "record",
    album: "Waves",
  };
  assert.equal(
    rankCollections("artist", library, profile, [], [song], 10)[0]?.title,
    "Ocean",
  );
  assert.equal(
    rankCollections("album", library, profile, [], [song], 10)[0]?.title,
    "Waves",
  );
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
      assert.equal(new Headers(init?.headers).get("user-agent"), "Avren-Fixture");
      if (String(url) === source.href)
        return Response.redirect("https://two.googlevideo.com/audio");
      return new Response("1234567890", {
        status: 206,
        headers: { "Content-Type": "audio/mp4", "Content-Range": "bytes 10-19/100" },
      });
    },
    "Avren-Fixture",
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

test("retry restores several unresolved songs in order, excluding skipped and duplicate entries", async () => {
  const { splitImport, restoreImport } =
    await import("../../web/lib/playlist-data");
  const [a, b, c, d, e, f] = tracks;
  const selected = (t: typeof lead) => ({ credit: t, selected: t });
  const pending = splitImport([
    { credit: a! },
    selected(b!),
    selected(b!),
    { credit: c! },
    { credit: d! },
    { credit: f!, skipped: true },
    selected(e!),
  ]);
  assert.equal(pending.duplicates, 1);
  assert.deepEqual(
    pending.unmatched.map((t) => t.index),
    [0, 2, 3],
  );
  const retried = restoreImport(
    { id: "test", name: "Ocean", ...pending },
    [a!, c!, d!].map(selected),
    selected,
  );
  assert.deepEqual(splitImport(retried).tracks, [a, b, c, d, e]);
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

test("remote clock follows speed and drift, pauses for stalls and respects seeks", async () => {
  const { reconcile, atTime } = await import("../../web/lib/playback");
  const anchor = reconcile({ ...start, speed: 1.5 }, 100);
  assert.equal(atTime(anchor, 1100), 24.5);
  assert.equal(atTime(reconcile({ ...start, playing: false }, 100), 2000), 23);
  assert.equal(atTime(reconcile({ ...start, buffering: true }, 100), 2000), 23);
  const corrected = reconcile({ ...start, position: 24.3 }, 1100, anchor);
  assert.equal(atTime(corrected, 1100), 24.5);
  assert.equal(atTime(corrected, 2100), 25.3);
  assert.equal(
    atTime(reconcile({ ...start, position: 9 }, 1200, anchor), 1200),
    9,
  );
  assert.equal(atTime(reconcile({ ...start, position: 201 }, 100), 5000), 202);
});
test("quality selects real audio variants and preserves the cache budget", async () => {
  const { selectSource } = await import("../src/audio");
  const { evictable, cacheLimit } = await import("../../web/lib/audio-cache");
  const source = (rate: number, ext: "webm" | "m4a") => ({
    rate,
    ext,
    url: new URL("https://media.invalid"),
  });
  const list = [
    source(130, "m4a"),
    source(156, "webm"),
    source(49, "m4a"),
    source(70, "webm"),
  ];
  assert.deepEqual(
    ["saver", "normal", "high", "best"].map((q) => selectSource(list, q).rate),
    [49, 70, 130, 156],
  );
  assert.throws(() => selectSource([], "high"));
  const rows = tracks
    .slice(0, 3)
    .map((track, i) => ({
      track,
      quality: "high" as const,
      pinned: i === 0,
      used: 10,
      rate: 130,
      hits: i === 1 ? 4 : 1,
      size: cacheLimit / 2,
    }));
  assert.deepEqual(evictable(rows, 200, 100), [tracks[2]!.id]);
  assert.deepEqual(evictable(rows, cacheLimit, 100), [
    tracks[2]!.id,
    tracks[1]!.id,
  ]);
});
test("song history retains each play, timestamp and source even after playlist deletion", () => {
  const a = tracks[0]!, b = tracks[1]!, legacy = tracks[2]!;
  const origin = { id: "list-1234567890123", kind: "playlist" as const, name: "Drive" };
  const library = { ...emptyLibrary, history: [a, b, legacy],
    listens: [{ ...a, at: 1, origin }, { ...a, at: 3, origin }, { ...b, at: 2, origin }] };
  const groups = buildRecentGroups(library);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.type === "collection" && groups[0].plays.length, 3);
  const rows = listeningHistory(library);
  assert.deepEqual(rows.map(row => row.track.id), [a.id, b.id, a.id, legacy.id]);
  assert.deepEqual(rows.map(row => row.at), [3, 2, 1, undefined]);
  assert.equal(rows[1]!.from, "Drive");
  assert.equal(new Set(rows.map(row => row.id)).size, 4);
});
