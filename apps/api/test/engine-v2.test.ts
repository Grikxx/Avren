import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSaavnSources, decryptMediaUrl, isTrustedSaavnUrl, matchesCandidate } from "../src/jiosaavn";
import { isHealthy, rankProviders, recordFailure, recordSuccess, resetHealth } from "../src/provider-health";
import { computeReward, contextBucket } from "../src/bandit";
import {
  beatMatchRatio,
  camelotDistance,
  equalPowerCurve,
  harmonicFlowSort,
  mmrSelect,
  reciprocalRankFusion,
  sampleBeta,
} from "../../web/lib/taste-brain";
import { analyzePcm, replayGainMultiplier } from "../../web/lib/audio-features";
import { lead, type Track } from "../../web/lib/catalog";

const makeTrack = (id: string, title: string, artist: string): Track => ({
  ...lead,
  id,
  title,
  artist,
});

test("JioSaavn strict matcher accepts clean studio match and rejects qualifier/duration mismatches", () => {
  assert(
    matchesCandidate(
      { title: "Blinding Lights (Official Audio)", artist: "The Weeknd - Topic", duration: 202 },
      { title: "Blinding Lights", artist: "The Weeknd", duration: 200 },
    ) > 0.85,
  );
  // Reject live/remix/cover/slowed mismatches
  assert.equal(
    matchesCandidate(
      { title: "Blinding Lights", artist: "The Weeknd", duration: 200 },
      { title: "Blinding Lights (Live)", artist: "The Weeknd", duration: 200 },
    ),
    0,
  );
  assert.equal(
    matchesCandidate(
      { title: "Blinding Lights", artist: "The Weeknd", duration: 200 },
      { title: "Blinding Lights (Slowed + Reverb)", artist: "The Weeknd", duration: 200 },
    ),
    0,
  );
  // Reject large duration mismatch
  assert.equal(
    matchesCandidate(
      { title: "Blinding Lights", artist: "The Weeknd", duration: 200 },
      { title: "Blinding Lights", artist: "The Weeknd", duration: 245 },
    ),
    0,
  );
  // Security allowlist check
  assert.equal(isTrustedSaavnUrl("https://aac.saavncdn.com/123/song_320.mp4"), true);
  assert.equal(isTrustedSaavnUrl("http://aac.saavncdn.com/123/song_320.mp4"), false);
  assert.equal(isTrustedSaavnUrl("https://saavncdn.com.evil.com/song_320.mp4"), false);
  assert.throws(() => decryptMediaUrl("not-valid-block"));
  assert.equal(typeof buildSaavnSources, "function");
});

test("provider health circuit breaker opens after 3 failures and ranks by EWMA latency", () => {
  resetHealth();
  recordSuccess("fast", 120);
  recordSuccess("slow", 900);
  assert.deepEqual(rankProviders(["slow", "fast"]), ["fast", "slow"]);
  recordFailure("fast", 1000, 60_000);
  recordFailure("fast", 1000, 60_000);
  assert.equal(isHealthy("fast", 1000), true);
  recordFailure("fast", 1000, 60_000);
  assert.equal(isHealthy("fast", 1000), false);
  assert.deepEqual(rankProviders(["slow", "fast"], 1000), ["slow"]);
  assert.equal(isHealthy("fast", 70_000), true);
  resetHealth();
});

test("continuous reward and context buckets produce bounded signals", () => {
  assert.equal(computeReward({ feedback: "skipped", seconds: 4, duration: 200 }), -1);
  assert.equal(computeReward({ feedback: "skipped", seconds: 30, duration: 200 }), -0.6);
  assert.equal(computeReward({ feedback: "completed", seconds: 200, duration: 200 }), 0.85);
  assert.equal(computeReward({ liked: true }), 1);
  assert.equal(computeReward({ hidden: true }), -1);
  const b = contextBucket(new Date(2026, 5, 1, 23, 0).getTime(), "android");
  assert.equal(b, "night:weekday:android");
});

test("Taste Brain RRF boosts multi-source consensus and MMR diversifies artists", () => {
  const a1 = makeTrack("00000000001", "Song 1", "Alpha");
  const a2 = makeTrack("00000000002", "Song 2", "Alpha");
  const b1 = makeTrack("00000000003", "Song 3", "Beta");
  const c1 = makeTrack("00000000004", "Song 4", "Gamma");
  const fused = reciprocalRankFusion([
    { tracks: [a1, a2, b1], label: "YT" },
    { tracks: [b1, c1], label: "Saavn" },
  ]);
  assert.equal(fused[0]?.track.id, b1.id);
  assert.deepEqual(fused[0]?.sources.sort(), ["Saavn", "YT"]);
  const diverse = mmrSelect(
    [
      { track: a1, score: 10 },
      { track: a2, score: 9.8 },
      { track: c1, score: 8.5 },
    ],
    3,
    0.7,
  );
  assert.equal(diverse[0]?.track.id, a1.id);
  assert.equal(diverse[1]?.track.id, c1.id);
});

test("Thompson Sampling Beta sampler converges and stays strictly within [0, 1]", () => {
  let seed = 42;
  const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let hiSum = 0;
  let loSum = 0;
  for (let i = 0; i < 200; i++) {
    const hi = sampleBeta(20, 2, rng);
    const lo = sampleBeta(2, 20, rng);
    assert(hi >= 0 && hi <= 1);
    assert(lo >= 0 && lo <= 1);
    hiSum += hi;
    loSum += lo;
  }
  assert(hiSum / 200 > 0.8);
  assert(loSum / 200 < 0.2);
});

test("DSP equal-power crossfade preserves power, Camelot distance and beat-match ratio clamp safely", () => {
  const fadeIn = equalPowerCurve(65, "in");
  const fadeOut = equalPowerCurve(65, "out");
  for (let i = 0; i < 65; i++) {
    const power = fadeIn[i]! ** 2 + fadeOut[i]! ** 2;
    assert(Math.abs(power - 1) < 1e-5);
  }
  assert.equal(camelotDistance("8A", "8A"), 0);
  assert.equal(camelotDistance("12A", "1A"), 1);
  assert.equal(camelotDistance("8A", "8B"), 1);
  assert.equal(camelotDistance("1A", "7A"), 6);
  assert(Math.abs(beatMatchRatio(120, 124) - 120 / 124) < 1e-6);
  assert.equal(beatMatchRatio(120, 160), 1);

  const t1 = makeTrack("00000000011", "Slow", "A");
  const t2 = makeTrack("00000000012", "Fast", "B");
  const t3 = makeTrack("00000000013", "Slow Match", "C");
  const meta = new Map([
    [t1.id, { bpm: 90, camelot: "8A", energy: 0.3 }],
    [t2.id, { bpm: 150, camelot: "2B", energy: 0.9 }],
    [t3.id, { bpm: 92, camelot: "9A", energy: 0.35 }],
  ]);
  assert.deepEqual(
    harmonicFlowSort([t1, t2, t3], meta).map((t) => t.id),
    [t1.id, t3.id, t2.id],
  );
});

test("audio analyzer computes loudness, dead-air trim, and bounded ReplayGain", () => {
  const sr = 1000;
  const pcm = new Float32Array(sr * 6);
  for (let i = sr; i < sr * 5; i++) pcm[i] = 0.1 * Math.sin((2 * Math.PI * 2 * i) / sr);
  const feat = analyzePcm(pcm, sr, 6);
  assert(feat.introEnd > 0.5 && feat.introEnd < 1.2);
  assert(feat.outroStart > 4.8 && feat.outroStart < 5.6);
  assert(feat.loudness > -40 && feat.loudness < -10);
  assert(replayGainMultiplier(-40) <= 1.8);
  assert(replayGainMultiplier(0) >= 0.35);
});
