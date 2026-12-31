import test from "node:test";
import assert from "node:assert/strict";
import { artistMesh, clearArtistMeshCache, getArtistHint, rememberArtistHint } from "../src/artist-mesh";
import { getFastPath, clearFastPaths } from "../src/mesh-router";
import { syntheticId } from "../src/search-mesh";
import { artistSongs, ownsRelease, saavnReleases } from "../src/artist-catalog";

test("artist releases use primary album credits, while collaborations stay in Songs once", () => {
  const releases = saavnReleases([
    { id:"10", title:"Guest album", primary_artists:"Another artist, Avery", numSongs:12 },
    { id:"11", title:"Guest EP", primary_artists_id:"20, 21", numSongs:4 },
    { id:"12", title:"Solo EP", primary_artists:"Avery", numSongs:4 },
    { id:"13", title:"Lead album", artistMap:{primary_artists:[{id:"21"},{id:"20"}]} },
    { id:"14", title:"Solo EP", primary_artists:"Avery" },
    { albumid:"15", album:"CamelCase album", primaryArtists:"Avery, River", primaryArtistsIds:"21, 20", numSongs:10 },
    { albumid:"16", album:"CamelCase guest", primaryArtists:"River, Avery", primaryArtistsIds:"20, 21", numSongs:10 },
  ], "21", "Avery");
  assert.deepEqual(releases.map(a => a.id ?? a.albumid), ["12","13","15"]);
  assert.equal(ownsRelease("21","Avery",{id:"20",name:"Avery"}),false);
  const tracks = artistSongs([
    { id:"1", title:"After Hours (feat. Avery)", artist:"River", duration:183 },
    { id:"2", title:"After Hours (Official Audio)", artist:"River, Avery", duration:182 },
    { id:"3", title:"After Hours", artist:"Avery & River", duration:181 },
    { id:"4", title:"After Hours (Live)", artist:"River, Avery", duration:183 },
    { id:"5", title:"After Hours (Remix)", artist:"River, Avery", duration:184 },
  ]);
  assert.deepEqual(tracks.map(t => t.id),["1","4","5"]);
});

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
        albums: [{ id: syntheticId("dz", "alb1"), title: "After Hours", coverUrl: "/art/records.jpg", year: "2020", kind: "album" }, { id: syntheticId("dz", "alb2"), title: "Dawn FM", coverUrl: "https://cdn-images.dzcdn.net/df.jpg", year: "2022", kind: "album" }],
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
