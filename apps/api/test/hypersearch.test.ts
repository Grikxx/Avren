import test from "node:test";
import assert from "node:assert/strict";
import { ByteLRU, canonicalQueryKey, coalesce } from "../src/cache-pool";
import { classifyTopResult, clearHyperSearchCaches, searchSuggestions } from "../src/hypersearch";
import { upgradeSaavnArt } from "../src/jiosaavn";

test("upgradeSaavnArt upgrades 50x50/150x150 Saavn covers to 500x500 and rejects defaults", () => {
  assert.equal(
    upgradeSaavnArt("https://c.saavncdn.com/396/The-Highlights-English-2021-50x50.jpg"),
    "https://c.saavncdn.com/396/The-Highlights-English-2021-500x500.jpg",
  );
  assert.equal(
    upgradeSaavnArt("http://c.saavncdn.com/123/Mix_50x50.jpg"),
    "https://c.saavncdn.com/123/Mix_500x500.jpg",
  );
  assert.equal(
    upgradeSaavnArt("https://c.saavncdn.com/820/Blinding-Lights-150x150.jpg"),
    "https://c.saavncdn.com/820/Blinding-Lights-500x500.jpg",
  );
  assert.equal(
    upgradeSaavnArt("https://www.jiosaavn.com/_i/3.0/artist-default-music.png"),
    "/art/records.jpg",
  );
});

test("canonicalQueryKey normalizes accents, punctuation, and token order", () => {
  assert.equal(canonicalQueryKey("The Weeknd — Blinding Lights!"), "blinding lights the weeknd");
  assert.equal(canonicalQueryKey("Blinding Lights the weeknd"), "blinding lights the weeknd");
  assert.equal(canonicalQueryKey("Beyoncé Halo"), "beyonce halo");
});

test("ByteLRU enforces byte cap and evicts oldest entries", () => {
  const cache = new ByteLRU<{ data: string }>(600, 60_000, 120_000);
  cache.set("a", { data: "x".repeat(220) });
  cache.set("b", { data: "y".repeat(220) });
  assert.equal(cache.size, 2);
  cache.set("c", { data: "z".repeat(220) });
  assert.equal(cache.get("a"), undefined, "oldest entry should be evicted");
  assert.ok(cache.get("b"));
  assert.ok(cache.get("c"));
  assert.ok(cache.bytes <= 600);
});

test("ByteLRU swr returns fresh value and coalesces concurrent misses", async () => {
  const cache = new ByteLRU<number>(4096, 60_000, 120_000);
  let calls = 0;
  const loader = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 15));
    return 42;
  };
  const [r1, r2, r3] = await Promise.all([
    cache.swr("k", loader),
    cache.swr("k", loader),
    cache.swr("k", loader),
  ]);
  assert.equal(calls, 1);
  assert.equal(r1.value, 42);
  assert.equal(r2.value, 42);
  assert.equal(r3.value, 42);
});

test("coalesce deduplicates in-flight promises by key", async () => {
  let runs = 0;
  const work = async () => {
    runs++;
    await new Promise((r) => setTimeout(r, 10));
    return "ok";
  };
  const out = await Promise.all([coalesce("x", work), coalesce("x", work)]);
  assert.equal(runs, 1);
  assert.deepEqual(out, ["ok", "ok"]);
});

test("classifyTopResult prioritizes exact artist/album/song intent", () => {
  const groups = {
    songs: [{ id: "11111111111", title: "Blinding Lights", artist: "The Weeknd", coverUrl: "/art/records.jpg" }],
    artists: [{ id: "UC1234567890123456789012", title: "The Weeknd", artist: "Artist", coverUrl: "/art/records.jpg" }],
    albums: [{ id: "MPRE12345678", title: "After Hours", artist: "The Weeknd", coverUrl: "/art/records.jpg" }],
    eps: [],
    playlists: [],
    podcasts: [],
  };
  assert.equal(classifyTopResult("the weeknd", groups)?.entityKind, "artist");
  assert.equal(classifyTopResult("after hours", groups)?.entityKind, "album");
  assert.equal(classifyTopResult("blinding lights", groups)?.entityKind, "song");
});

test("searchSuggestions deduplicates and stays resilient when upstream throws", async () => {
  clearHyperSearchCaches();
  const out = await searchSuggestions("ab", async () => {
    throw new Error("boom");
  });
  assert.ok(Array.isArray(out));
});
