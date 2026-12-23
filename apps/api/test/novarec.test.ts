import test from "node:test";
import assert from "node:assert/strict";
import { clearNovaRecCache, generateNovaRecFeed } from "../src/novarec";
import { initialize } from "../src/db";

test("generateNovaRecFeed returns structured zero-error payload even offline", async () => {
  await initialize();
  clearNovaRecCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("network disabled in unit test");
  };
  try {
    const res = await generateNovaRecFeed({
      userId: "test-user-novarec",
      mode: "discovery_station",
      seeds: [],
      seedArtists: ["The Weeknd"],
      excludeIds: [],
      mutedArtists: ["The Weeknd"],
      novelty: 0.8,
      device: "web",
      limit: 12,
    });
    assert.equal(res.mode, "discovery_station");
    assert.equal(res.label, "Discovery Station");
    assert.ok(Array.isArray(res.tracks));
    assert.ok(Array.isArray(res.sources));
    assert.ok(res.bucket.includes("web"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
