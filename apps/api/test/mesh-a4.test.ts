import assert from "node:assert/strict";
import { test } from "node:test";
import { isTrustedAudiusUrl } from "../src/audius";
import { isTrustedArchiveUrl } from "../src/archive";
import { clearFastPaths, getFastPath, rememberFastPath, runHedgedRace } from "../src/mesh-router";
import { resetHealth } from "../src/provider-health";

test("trusted host allowlists reject non-HTTPS and spoofing domains", () => {
  assert.equal(isTrustedAudiusUrl("https://api.audius.co/v1/tracks/abc/stream?app_name=avren"), true);
  assert.equal(isTrustedAudiusUrl("https://creatornode.audius.co/tracks/stream"), true);
  assert.equal(isTrustedAudiusUrl("http://api.audius.co/stream"), false);
  assert.equal(isTrustedAudiusUrl("https://audius.co.evil.com/stream"), false);

  assert.equal(isTrustedArchiveUrl("https://archive.org/download/item/track.mp3"), true);
  assert.equal(isTrustedArchiveUrl("https://ia800100.us.archive.org/download/item/track.flac"), true);
  assert.equal(isTrustedArchiveUrl("http://archive.org/download/item/track.mp3"), false);
  assert.equal(isTrustedArchiveUrl("https://archive.org.evil.com/track.mp3"), false);
});

test("hedged race picks first valid winner and aborts slower contenders", async () => {
  resetHealth();
  clearFastPaths();
  let slowAborted = false;
  const result = await runHedgedRace([
    {
      stage: "saavn",
      delayMs: 0,
      run: async (sig) => {
        await new Promise((resolve) => {
          const t = setTimeout(resolve, 400);
          sig.addEventListener("abort", () => {
            slowAborted = true;
            clearTimeout(t);
            resolve(undefined);
          }, { once: true });
        });
        return "slow";
      },
    },
    {
      stage: "audius",
      delayMs: 25,
      run: async () => "fast-audius",
    },
  ]);
  assert.equal(result?.stage, "audius");
  assert.equal(result?.value, "fast-audius");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(slowAborted, true);
});

test("learned fast-path remembers winning stage and preserves provider IDs", () => {
  clearFastPaths();
  rememberFastPath("abcDEF12345", { winner: "saavn", saavnId: "s123", latencyMs: 180 });
  rememberFastPath("abcDEF12345", { winner: "audius", audiusId: "a456", latencyMs: 320 });
  const entry = getFastPath("abcDEF12345");
  assert.equal(entry?.winner, "audius");
  assert.equal(entry?.saavnId, "s123");
  assert.equal(entry?.audiusId, "a456");
  clearFastPaths();
});
