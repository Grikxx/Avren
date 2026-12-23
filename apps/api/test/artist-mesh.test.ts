import test from "node:test";
import assert from "node:assert/strict";
import { artistMesh, clearArtistMeshCache, getArtistHint, rememberArtistHint } from "../src/artist-mesh";
import { getFastPath, clearFastPaths } from "../src/mesh-router";
import { syntheticId } from "../src/search-mesh";

test("rememberArtistHint stores synthetic provider hints for fast artist lookup", () => {
  clearArtistMeshCache();
  const sid = syntheticId("sv", "459320");
  rememberArtistHint(sid, { provider: "saavn", rawId: "459320", name: "Arijit Singh" });
  const hint = getArtistHint(sid);
  assert.equal(hint?.provider, "saavn");
  assert.equal(hint?.rawId, "459320");
  assert.equal(hint?.name, "Arijit Singh");
});

test("artistMesh falls back gracefully to Saavn + Deezer when YouTube fails", async () => {
  clearArtistMeshCache();
  clearFastPaths();
  const ucId = "UC0WP5P-ufpRfjbNrmOWwLBQ";
  const result = await artistMesh(
    ucId,
    "The Weeknd",
    async () => {
      throw new Error("YT blocked 403");
    },
    {
      saavn: async () => ({
        name: "The Weeknd",
        coverUrl: "https://c.saavncdn.com/test.jpg",
        description: "Singer from Toronto",
        tracks: [
          {
            id: "s123",
            title: "Blinding Lights",
            artist: "The Weeknd",
            duration: 200,
            coverUrl: "https://c.saavncdn.com/bl.jpg",
            encryptedUrl: "ENC_URL",
          },
        ],
        albums: [{ id: syntheticId("sv", "alb1"), title: "After Hours", coverUrl: "https://c.saavncdn.com/ah.jpg", year: "2020", kind: "album" }],
      }),
      deezer: async () => ({
        name: "The Weeknd",
        coverUrl: "https://cdn-images.dzcdn.net/wk.jpg",
        tracks: [],
        albums: [{ id: syntheticId("dz", "alb2"), title: "Dawn FM", coverUrl: "https://cdn-images.dzcdn.net/df.jpg", year: "2022", kind: "album" }],
        relatedArtists: [{ id: syntheticId("dz", "rel1"), name: "Bruno Mars", coverUrl: "https://cdn-images.dzcdn.net/bm.jpg", source: "deezer" }],
      }),
    },
  );
  assert.equal(result.name, "The Weeknd");
  assert.equal(result.degraded, true);
  assert.deepEqual(result.sources.sort(), ["deezer", "saavn"]);
  assert.equal(result.tracks.length, 1);
  assert.equal(result.albums.length, 2);
  assert.equal(result.relatedArtists.length, 1);
  assert.equal(result.relatedArtists[0]?.name, "Bruno Mars");
  assert.equal(getFastPath(result.tracks[0]!.id)?.winner, "saavn");
});

test("artistMesh cross-maps JioSaavn fastPaths onto YouTube tracks when both succeed", async () => {
  clearArtistMeshCache();
  clearFastPaths();
  const ucId = "UC0WP5P-ufpRfjbNrmOWwLBR";
  const result = await artistMesh(
    ucId,
    "The Weeknd",
    async () => ({
      name: "The Weeknd",
      coverUrl: "https://lh3.googleusercontent.com/wk",
      tracks: [
        { id: "aaaaaaaaaaa", title: "Obscure Intro", artist: "The Weeknd", duration: 190, coverUrl: "/art/records.jpg" },
        { id: "fHI8X4OXluQ", title: "Blinding Lights", artist: "The Weeknd", duration: 202, coverUrl: "/art/records.jpg" },
      ],
      albums: [],
    }),
    {
      saavn: async () => ({
        name: "The Weeknd",
        tracks: [
          {
            id: "sBlinding",
            title: "Blinding Lights",
            artist: "The Weeknd",
            duration: 200,
            coverUrl: "https://c.saavncdn.com/bl.jpg",
            encryptedUrl: "ENC_URL",
          },
        ],
        albums: [],
      }),
      deezer: async () => ({ tracks: [], albums: [], relatedArtists: [] }),
    },
  );
  assert.equal(result.degraded, false);
  // Fast-path matched track should float to top
  assert.equal(result.tracks[0]?.id, "fHI8X4OXluQ");
  assert.equal(getFastPath("fHI8X4OXluQ")?.saavnId, "sBlinding");
});
