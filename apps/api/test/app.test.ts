import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recommend } from "../../web/lib/recommend";
import { tracks, emptyLibrary, playlistId } from "../../web/lib/catalog";

test("accepts YouTube playlist and watch links, but rejects unrelated sites", () => {
  const id = "PLBCF2DAC6FFB574DE";
  assert.equal(
    playlistId("https://music.youtube.com/playlist?list=" + id + "&si=foo"),
    id,
  );
  assert.equal(playlistId("https://youtu.be/fHI8X4OXluQ?list=" + id), id);
  assert.equal(
    playlistId("https://youtube.com.example.org/playlist?list=" + id),
    undefined,
  );
  assert.equal(
    playlistId("https://youtube.com/watch?v=fHI8X4OXluQ"),
    undefined,
  );
});

test("ranking learns preferences and demotes recent plays", () => {
  assert.deepEqual(recommend(emptyLibrary, tracks), tracks);
  const first = recommend({ ...emptyLibrary, likes: [tracks[3]!] }, tracks)[0]!;
  assert.equal(first.artist, "Billie Eilish");
  assert.notEqual(first.id, tracks[3]!.id);
  assert.notEqual(
    recommend({ ...emptyLibrary, history: [tracks[0]!] }, tracks)[0]?.id,
    tracks[0]?.id,
  );
});
test("accounts, playlists, realtime control, moderation and chat", async (t) => {
  process.env.AVREN_DATA_DIR = mkdtempSync(join(tmpdir(), "avren-test-"));
  process.env.NODE_ENV = "test";
  process.env.TURSO_DATABASE_URL = "";
  process.env.TURSO_AUTH_TOKEN = "";
  const { app } = await import("../src/index");
  const { initialize, db, query, one } = await import("../src/db");
  await initialize();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/api/";
  const abort = new AbortController();
  t.after(() => {
    abort.abort();
    server.closeAllConnections();
    server.close();
    db.close();
  });
  async function call(path: string, cookie = "", body?: unknown, status = 200) {
    const r = await fetch(base + path, {
      headers: { cookie, "Content-Type": "application/json", "X-Avren": "1" },
      method: body === undefined ? "GET" : "POST",
      body: JSON.stringify(body),
    });
    const data = (await r.json()) as any;
    assert.equal(
      r.status,
      status,
      path + " " + JSON.stringify(data).slice(0, 140),
    );
    return { data, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" };
  }
  const pass = "test music 2026";
  const credentials = { name: "alice", password: pass };
  assert.equal((await call("me")).data.user, null);
  for (const path of ["admin", "audio/01234567890", "quality/01234567890", "views/01234567890", "live", "shares/invalid"]) {
    await call(path, "", undefined, 401);
  }
  for (const path of ["library", "search", "lyrics", "related", "playlist", "discover", "artist", "match", "validate-library"]) {
    await call(path, "", {}, 401);
  }
  const { cookie: a, data: alice } = await call("register", "", credentials);
  assert(alice.expires > Date.now());
  const { cookie: b } = await call("login", "", credentials);
  const { cookie: c, data: chris } = await call("register", "", {
    ...credentials,
    name: "chris",
  });
  await call("login", "", { ...credentials, password: "wrong-password" }, 401);
  await call("admin", c, undefined, 403);
  assert(
    !(await one("SELECT password FROM users WHERE name='alice'")).password
      ?.toString()
      .includes(pass),
  );
  await call("library", a, { likes: [tracks[4]] });
  assert.equal((await call("me", b)).data.library.likes[0].id, tracks[4]?.id);
  assert.deepEqual((await call("me", c)).data.library.likes, []);
  const listen = {
    id: tracks[0]!.id,
    title: "Song",
    artist: "Artist",
    at: Date.now(),
  };
  await call("library", a, {
    listens: [{ ...listen, feedback: "completed" }, listen],
  });
  assert.equal(
    (await call("me", b)).data.library.listens[0].feedback,
    "completed",
  );
  assert.equal((await call("me", c)).data.library.listens, undefined);
  await call(
    "library",
    a,
    { listens: [{ ...listen, feedback: "invalid" }] },
    400,
  );
  await call(
    "library",
    a,
    { likes: [{ ...tracks[4], coverUrl: "https://bad.invalid/track.jpg" }] },
    400,
  );
  const csrf = await fetch(base + "logout", {
    headers: { cookie: b },
    method: "POST",
  });
  assert.equal(csrf.status, 403);

  const { summarize } = await import("../src/youtube");
  const ids = Array.from({ length: 57 }, (_, i) => String(i).padStart(11, "0"));
  const entries = ids.map((id, i) => ({
    ...tracks[0]!,
    id,
    title: i === 10 ? "[Private video]" : "Song " + i,
  }));
  const imported = summarize(
    "PLBCF2DAC6FFB574DE",
    "Playlist",
    [...entries, entries[0]!],
    false,
  );
  assert.equal(imported.duplicates, 1);
  assert.deepEqual(imported.missing, [ids[10]]);
  assert.deepEqual(
    imported.tracks.map((t) => t.id),
    ids.filter((id) => id !== ids[10]),
  );
  await call("library", b, {
    playlists: [{ ...imported, id: "list-1234567890123" }],
  });
  assert.equal(
    (await call("me", a)).data.library.playlists[0].tracks.length,
    56,
  );
  const long = Array.from({ length: 5200 }, (_, i) => ({
    ...tracks[0]!,
    id: String(i).padStart(11, "0"),
    title: "Track " + i,
    album: "Test collection",
    coverUrl:
      "https://i.ytimg.com/vi/" +
      String(i).padStart(11, "0") +
      "/hqdefault.jpg",
    artist: "Sample musician",
  }));
  const fullList = {
    id: "list-1234567890123",
    name: "Full list",
    tracks: long,
    source: "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M",
    unmatched: [{ index: 101, title: "Waves", artist: "Echo", duration: 246 }],
    folder: "Night",
    pinned: true,
  };
  assert(Buffer.byteLength(JSON.stringify(fullList)) > 768 * 1024);
  await call("library", b, { playlists: [fullList] });
  const restored = (await call("me", a)).data.library.playlists[0];
  assert.equal(restored.tracks.at(-1).title, "Track 5199");
  assert.equal(restored.source, fullList.source);
  assert.equal(restored.folder, "Night");
  assert.deepEqual(restored.unmatched, fullList.unmatched);
  const item = {
    id: "list-1234567890124",
    name: "Imported playlist with a long name from a music service",
    tracks: [{ ...tracks[1], id: "sv_abcdefgh", artistId: "sv_12345678", albumId: "dz_12345678",
      coverUrl: "https://c.saavncdn.com/123/Title-(Deluxe)!-500x500.jpg" }],
  };
  await call("library", a, { playlistEdit: { type: "add", item } });
  await call("library", a, { playlistEdit: { type: "add", item } }, 409);
  await call("library", c, { playlistEdit: { type: "replace", item } }, 409);
  await call("library", a, { playlistEdit: { type: "replace", item: { ...item, name: "Renamed" } } });
  const edited = (await call("me", b)).data.library.playlists;
  assert.equal(edited[0].name, "Renamed");
  assert.equal(edited[0].tracks[0].artistId, "sv_12345678");
  assert.deepEqual(edited[1], restored);
  await call("library", a, { playlistEdit: { type: "remove", id: item.id } });
  assert.deepEqual((await call("me", b)).data.library.playlists, [restored]);
  const listenEdit = { track: item.tracks[0], entry: { ...listen, id: item.tracks[0]!.id, seconds: 0 } };
  for (const seconds of [0, 1, 1, 40]) {
    listenEdit.entry.seconds = seconds;
    const ack = await call("library", a, { listenEdit });
    assert.deepEqual(ack.data, { ok: true });
  }
  const fresh = (await call("me", b)).data.library;
  assert.equal(fresh.history.length, 1);
  assert.equal(fresh.listens.length, 3);
  assert.equal(fresh.listens[0].seconds, 40);
  assert.equal(fresh.playlists[0].tracks.length, 5200);
  await call("library", a, { history: [], listens: [{ ...listen, feedback: "completed" }, listen] });
  await call(
    "library",
    b,
    {
      playlists: [
        {
          ...fullList,
          tracks: [],
          unmatched: [{ ...fullList.unmatched[0], index: -1 }],
        },
      ],
    },
    400,
  );
  assert.equal((await call("me", c)).data.library.playlists.length, 0);
  await call("youtube", a, {}, 404);
  await call("search", a, { kind: "video", query: "test" }, 400);
  await call("related", a, { id: "file:local" }, 400);
  await call("discover", a, { id: "file:local" }, 400);
  await call("lyrics/youtube", a, { id: "file:local" }, 400);
  await call("audio/invalid-id", a, undefined, 400);
  const badRange = await fetch(base + "audio/fHI8X4OXluQ", {
    headers: { cookie: a, range: "bytes=0-3,5-6" },
  });
  assert.equal(badRange.status, 416);
  assert.match(
    badRange.headers.get("content-security-policy") ?? "",
    /frame-src 'none'/,
  );
  assert.equal(
    (await query("PRAGMA table_info(users)")).rows.some(
      (r) => r.name === "api_key",
    ),
    false,
  );

  async function live(cookie: string, device: string, edits = false) {
    const response = await fetch(
      base + "live?device=" + device + "&label=Test" + (edits ? "&patch=2" : ""),
      { headers: { cookie }, signal: abort.signal },
    );
    const stream = response
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let buffer = "";
    return async function event(type: string) {
      while (true) {
        if (!buffer.includes("\n\n")) {
          const part = await stream.read();
          assert(!part.done);
          buffer += part.value;
          continue;
        }
        const idx = buffer.indexOf("\n\n");
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (block.startsWith("event: " + type + "\n"))
          return JSON.parse(block.split("data: ")[1]!);
      }
    };
  }
  const device = "device-one-001",
    second = "device-two-002";
  const here = await live(a, device, true),
    there = await live(b, second),
    other = await live(c, "device-other");
  assert.equal((await there("live")).devices.length, 2);
  assert.equal((await other("live")).devices.length, 1);
  const state = {
    track: tracks[0],
    queue: tracks,
    origin: { kind: "playlist", id: "list-1234567890123", name: "Private list" },
    trail: { past: [tracks[1]!.id], future: [] },
    position: 12,
    playing: true,
    volume: 53,
    speed: 1,
    sleep: 0,
    suggestions: false,
    repeat: 0,
    shuffle: false,
  };
  const sentAt = Date.now();
  await call("control", a, { type: "report", device, state });
  const projected = (await there("live")).playback.position;
  assert(projected >= state.position && projected <= state.position + (Date.now() - sentAt) / 1000);
  let mirror = await here("live");
  while (!mirror.active) mirror = await here("live");
  assert.equal(mirror.active, device);
  assert.equal(mirror.playback, null);
  assert(Buffer.byteLength(JSON.stringify(mirror)) < 256, "Queue must never echo to its sender");
  await call("control", b, {
    type: "control",
    device: second,
    change: { playing: false },
  });
  assert.equal((await here("command")).playing, false);
  await call(
    "control",
    c,
    { type: "control", device: second, change: { playing: false } },
    409,
  );
  await call("control", b, {
    type: "transfer",
    device: second,
    target: second,
    state,
  });
  const transferred = await there("command");
  assert.equal(transferred.track.id, state.track?.id);
  assert.deepEqual(transferred.origin, state.origin);
  assert.deepEqual((await call("contacts", a)).data, []);
  await call("friends/search?name=chris", "", undefined, 401);
  await call("friends/search?name=ch", a, undefined, 400);
  assert.deepEqual((await call("friends/search?name=CHRIS", a)).data, {
    name: "chris",
  });
  await call("friends", a, { action: "request", username: "alice" }, 404);
  await call("messages?with=chris", a, undefined, 403);
  await call("messages", c, { recipient: "alice", text: "no" }, 403);
  const request = { action: "request", username: "chris" };
  await call("friends", a, request);
  await call("friends", a, { ...request, action: "accept" }, 409);
  await call("friends", c, { action: "request", username: "alice" }, 409);
  await call("messages", a, { recipient: "chris", text: "no" }, 403);
  assert.deepEqual((await call("friends", c)).data.received, ["alice"]);
  await call("friends", c, { action: "decline", username: "alice" });
  await call("friends", a, request);
  await call("friends", a, { action: "cancel", username: "chris" });
  await call("friends", a, request);
  const host = { device: second, type: "start" };
  const invite = { device: second, type: "invite", username: "chris" };
  const joinJam = { device: "device-other", type: "join", username: "alice" };
  await call("jam", b, host);
  await call("jam", b, invite, 403);
  const challenge = { action: "invite", username: "chris", metric: "songs" };
  await call("challenges", "", undefined, 401);
  await call("challenges", a, challenge, 403);
  await call("comparisons", a, request, 400);
  await call("comparisons", a, challenge, 403);
  await call("friends", c, { action: "accept", username: "ALICE" });
  await call("challenges", a, { ...challenge, metric: "invalid" }, 400);
  await call("challenges", a, challenge);
  const [pending] = (await call("challenges", c)).data;
  await call("comparisons", a, { action:"invite", username:"chris" });
  const [comparison] = (await call("comparisons", c)).data;
  assert.equal(comparison.status, "received");
  const comparePath = "comparisons/" + comparison.id;
  await call(comparePath, a, undefined, 404);
  await call("comparisons", a, {action:"accept", id:comparison.id},404);
  await call("comparisons", c, {action:"accept", id:comparison.id});
  const {data:report} = await call(comparePath,c);
  assert.equal(report.totals[0].plays,0);
  assert.equal(report.totals[1].songs,1);
  assert.equal(report.totals[1].completed,1);
  assert.equal(report.totals[1].plays,2);
  assert.equal(report.totals[1].timed,0);
  assert(!JSON.stringify(report).includes(listen.id));
  assert.equal((await call(comparePath,b)).data.totals[0].plays,2);
  await call("comparisons", a, {action:"leave",id:comparison.id});
  await call(comparePath,c,undefined,404);
  await call("comparisons", a, {action:"invite",username:"chris"});
  assert.equal(pending.status, "received");
  assert.equal(pending.theirs, null);
  assert.equal(pending.mine, null);
  assert.equal((await call("me", c)).data.challengeInvite, true);
  await call("challenges", a, { action: "accept", id: pending.id }, 404);
  await call("challenges", c, { action: "accept", id: pending.id });
  await call("challenges", c, { ...challenge, username: "alice" }, 409);
  const stamp = Date.now();
  await call("library", c, { listens: [
    { ...tracks[1], at: stamp, seconds: 18.4, source: "station", jam: true },
    { ...tracks[1], at: stamp },
    { ...tracks[2], at: stamp - 86400000 },
    { ...tracks[3], at: stamp + 86400000 },
  ] });
  const [score] = (await call("challenges", b)).data;
  assert.equal(score.status, "active");
  assert.equal(score.mine, 0);
  assert.equal(score.theirs, 1);
  assert(!JSON.stringify(score).includes(tracks[1]!.title));
  await call("challenges", c, {action:"leave",id:score.id});
  assert.deepEqual((await call("challenges", a)).data, []);
  await call("challenges", a, challenge);
  assert.deepEqual((await call("contacts", b)).data, ["chris"]);
  await call("jam", c, joinJam, 403);
  await call("jam", b, invite);
  await call("jam", c, { ...joinJam, device: second }, 409);
  await call("jam", c, joinJam);
  const beat = await other("beat");
  assert.equal(beat.track.id, state.track?.id);
  assert.equal(beat.volume, undefined);
  assert.equal(beat.trail, undefined);
  assert.equal(beat.origin, undefined);
  await call("jam", c, {
    device: "device-other",
    type: "control",
    change: { step: -1 },
  });
  assert.deepEqual(await there("command"), { step: -1 });
  await call("jam", c, {
    device: "device-other",
    type: "control",
    change: { volume: 100, playing: false },
  });
  assert.deepEqual(await there("command"), { playing: false });
  const leaveJam = { device: "device-other", type: "leave" };
  await call("jam", "", leaveJam, 401);
  await call("jam", c, leaveJam);
  assert.equal((await other("jam")).session, null);
  await call("jam", c, leaveJam);
  await call("jam", c, { ...leaveJam, device: "stale-device-001" });
  await call("jam", c, { ...leaveJam, type: "control", change: { playing: false } }, 409);
  await call("jam", b, invite);
  await call("jam", c, joinJam);
  assert.equal((await other("beat")).track.id, state.track?.id);
  await call("messages", a, {
    recipient: "chris",
    text: "🎧",
    track: tracks[0],
    sticker: "fire",
  });
  assert.equal((await other("message")).sticker, "fire");
  assert.equal((await call("messages?with=alice", c)).data[0].text, "🎧");
  const music = { kind: "album", title: "Our album", tracks };
  const {
    data: { attachment },
  } = await call("messages", a, { text: "", recipient: "chris", music });
  await call("shares/" + attachment.id, "", undefined, 401);
  assert.deepEqual((await call("shares/" + attachment.id, c)).data, music);
  const { data: link } = await call("shares", c, music);
  await call("shares/" + link.id, "", undefined, 401);
  assert.deepEqual((await call("shares/" + link.id, a)).data, music);
  await call(
    "shares",
    c,
    { ...music, tracks: [{ ...tracks[0], id: "file:local" }] },
    400,
  );
  await query("UPDATE shares SET expires=0 WHERE id=?", link.id);
  await call("shares/" + link.id, a, undefined, 404);
  await call("friends", a, { action: "remove", username: "chris" });
  assert.deepEqual((await call("challenges", c)).data, []);
  assert.deepEqual((await call("comparisons", c)).data, []);
  await call("shares/" + attachment.id, c, undefined, 403);
  await call("messages?with=alice", c, undefined, 403);
  await call(
    "jam",
    c,
    { device: "device-other", type: "control", change: { playing: true } },
    409,
  );
  await call("jam", b, { device: second, type: "leave" });
  await query("UPDATE users SET admin=1 WHERE id=?", alice.user.id);
  await call("admin", a, { id: chris.user.id, disabled: true });
  await call("contacts", c, undefined, 401);
  await query("UPDATE sessions SET expires=? WHERE user_id=?", Date.now() + 60000, alice.user.id);
  const renewed = await call("me", b);
  assert.equal(renewed.cookie, b);
  assert(renewed.data.expires > Date.now() + 86400000);
  await call("logout", b, { all: true });
  await call("audio/01234567890", b, undefined, 401);
  await call("admin", a, undefined, 401);
});
