import test from "node:test";
import assert from "node:assert/strict";
import { clearHyperSearchCaches, unifiedSearch } from "../src/hypersearch";
import { saavnReco } from "../src/jiosaavn";
import { splitVideoTitle } from "../../web/lib/studio-cleaner";
import { canonicalKey, cleanStudioTitle, matchesEdition, upgradeAppleArt } from "../../web/lib/canonical";

test("canonicalKey & cleanStudioTitle strip YouTube junk while preserving editions", () => {
  assert.equal(cleanStudioTitle("Choo Lo (Official Music Video) | The Local Train"), "Choo Lo | The Local Train");
  assert.equal(canonicalKey("Choo Lo (Official Video)", "The Local Train - Topic"), "choo lo|the local train");
  assert.equal(matchesEdition("Softly", "Softly (Remix)"), false);
  assert.equal(matchesEdition("Softly", "Softly (Official Audio)"), true);
  assert.equal(
    upgradeAppleArt("https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg", 600),
    "https://is1-ssl.mzstatic.com/image/thumb/x/600x600bb.jpg",
  );
});

test("splitVideoTitle extracts clean artist and song title from label channels", () => {
  assert.deepEqual(
    splitVideoTitle("The Local Train - Choo Lo (Official Video)", "T-Series"),
    { title: "Choo Lo", artist: "The Local Train" },
  );
  assert.deepEqual(
    splitVideoTitle("Softly (Official Music Video)", "Karan Aujla - Topic"),
    { title: "Softly", artist: "Karan Aujla" },
  );
});

test("saavnReco unwraps nested v1 data[pid] object properly", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        "6f34n5wM": [
          {
            id: "K2w2PvME",
            song: "Aaoge Tum Kabhi",
            primary_artists: "The Local Train",
            album: "Aalas Ka Pedh",
            duration: "313",
            image: "https://c.saavncdn.com/111/Aalas-Ka-Pedh-150x150.jpg",
            encrypted_media_url: "ENC",
            play_count: 10457196,
            language: "hindi",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  try {
    const picks = await saavnReco("6f34n5wM");
    assert.equal(picks.length, 1);
    assert.equal(picks[0]?.title, "Aaoge Tum Kabhi");
    assert.equal(picks[0]?.playCount, 10457196);
    assert.equal(picks[0]?.language, "hindi");
  } finally {
    globalThis.fetch = orig;
  }
});

test("HyperSearch v4 ranks famous artist 'The Local Train' above playlists as Top Result", async () => {
  clearHyperSearchCaches();
  const orig = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("autocomplete.get")) {
      return new Response(
        JSON.stringify({
          topquery: { data: [{ id: "1350398", title: "The Local Train", type: "artist", image: "https://c.saavncdn.com/artists/TLT_50x50.jpg", ctr: 228 }] },
          artists: { data: [{ id: "1350398", title: "The Local Train", image: "https://c.saavncdn.com/artists/TLT_50x50.jpg" }] },
          playlists: { data: [{ id: "p1", title: "The Local Train Best Of Playlist", image: "https://c.saavncdn.com/p/50x50.jpg" }] },
          albums: { data: [] },
          songs: { data: [] },
        }),
        { status: 200 },
      );
    }
    if (url.includes("search.getResults")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: "6f34n5wM",
              title: "Choo Lo",
              play_count: "32388561",
              image: "https://c.saavncdn.com/111/Aalas-150x150.jpg",
              more_info: { duration: "233", encrypted_media_url: "ENC", artistMap: { primary_artists: [{ name: "The Local Train" }] } },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes("itunes.apple.com")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              trackName: "Choo Lo",
              artistName: "The Local Train",
              artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/Music116/100x100bb.jpg",
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const res = await unifiedSearch("the local train");
    assert.equal(res.topResult?.entityKind, "artist");
    assert.equal(res.topResult?.title, "The Local Train");
    assert.equal(res.songs[0]?.title, "Choo Lo");
    assert.equal(
      res.songs[0]?.coverUrl,
      "https://is1-ssl.mzstatic.com/image/thumb/Music116/600x600bb.jpg",
    );
  } finally {
    globalThis.fetch = orig;
  }
});
