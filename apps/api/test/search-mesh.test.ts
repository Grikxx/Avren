import assert from "node:assert/strict";
import { test } from "node:test";
import { isSyntheticId, searchMesh, syntheticId } from "../src/search-mesh";
import { videoId } from "../src/db";

test("syntheticId produces deterministic valid 11-char IDs compatible with videoId schema", () => {
  const id1 = syntheticId("sv", "fW-Mxsnu");
  const id2 = syntheticId("sv", "fW-Mxsnu");
  const id3 = syntheticId("dz", "98765432");
  assert.equal(id1, id2);
  assert.equal(id1.length, 11);
  assert.equal(videoId.safeParse(id1).success, true);
  assert.equal(videoId.safeParse(id3).success, true);
  assert.equal(isSyntheticId(id1), true);
  assert.equal(isSyntheticId("fHI8X4OXluQ"), false);
});

test("searchMesh never fails when YouTube throws — falls back to JioSaavn and Deezer seamlessly", async () => {
  const rows = await searchMesh(
    "blinding lights",
    "song",
    async () => {
      throw new Error("YouTube blocked datacenter IP");
    },
    {
      saavn: async () => [
        {
          id: "fW-Mxsnu",
          title: "Blinding Lights",
          artist: "The Weeknd",
          duration: 200,
          coverUrl: "https://c.saavncdn.com/123/cover.jpg",
          encryptedUrl: "dummy",
        },
      ],
      deezer: async () => [
        {
          id: syntheticId("dz", "1"),
          title: "Blinding Lights",
          artist: "The Weeknd",
          duration: 200,
          coverUrl: "https://cdn-images.dzcdn.net/images/cover/abc.jpg",
          source: "deezer",
        },
        {
          id: syntheticId("dz", "2"),
          title: "Save Your Tears",
          artist: "The Weeknd",
          duration: 215,
          coverUrl: "https://cdn-images.dzcdn.net/images/cover/def.jpg",
          source: "deezer",
        },
      ],
    },
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.source, "saavn");
  assert.equal(videoId.safeParse(rows[0]?.id).success, true);
  assert.equal(rows[1]?.title, "Save Your Tears");
});

test("searchMesh floats verified JioSaavn matches ahead of YouTube-only rows", async () => {
  const rows = await searchMesh(
    "blinding lights",
    "song",
    async () => [
      { id: "00000000001", title: "Random Cover", artist: "Nobody", coverUrl: "/art/records.jpg", duration: 200 },
      { id: "fHI8X4OXluQ", title: "Blinding Lights", artist: "The Weeknd", coverUrl: "/art/hours.jpg", duration: 202 },
    ],
    {
      saavn: async () => [
        {
          id: "fW-Mxsnu",
          title: "Blinding Lights",
          artist: "The Weeknd",
          duration: 200,
          coverUrl: "https://c.saavncdn.com/123/cover.jpg",
          encryptedUrl: "dummy",
        },
      ],
      deezer: async () => [],
    },
  );
  assert.equal(rows[0]?.id, "fHI8X4OXluQ");
  assert.equal(rows[1]?.id, "00000000001");
});
