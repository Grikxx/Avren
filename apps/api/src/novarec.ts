// NovaRec v4 (Server fallback for plain web browsers).
// Uses fixed JioSaavn WebRadio + Reco v1 (data[pid]) + Artist v1 (similarArtists/topSongs)
// with ZERO YouTube radio stalling!
import { loadBrainState, contextBucket, type BanditArm } from "./bandit";
import { ByteLRU, canonicalQueryKey, coalesce } from "./cache-pool";
import { cleanText, matchSaavnTrack, saavnArtistV1, saavnFindArtistId, saavnReco, saavnWebRadio, searchSaavn, upgradeSaavnArt, type SaavnTrack } from "./jiosaavn";
import { getFastPath, rememberFastPath } from "./mesh-router";
import { syntheticId, type SearchRow } from "./search-mesh";
import { getKnownSaavnId } from "./device-audio";

export type RecMode = "for_you" | "discovery_station" | "daypart" | "deep_cuts" | "style";

export type SeedTrack = { id: string; title: string; artist: string; duration?: number };

export type NovaRecRequest = {
  userId: string;
  mode: RecMode;
  seeds: SeedTrack[];
  seedArtists: string[];
  excludeIds: string[];
  mutedArtists: string[];
  preferredTags?: string[];
  novelty?: number;
  energy?: "low" | "mid" | "high" | "any";
  device?: string;
  limit?: number;
};

export type NovaRecTrack = SearchRow & {
  score: number;
  reason: string;
  reasonCode: "consensus" | "saavn_reco" | "deezer_related" | "yt_radio" | "transition" | "artist_seed" | "daypart" | "deep_cut" | "bandit";
  channels: string[];
  fastSrc?: string;
  saavnId?: string;
};

export type NovaRecResponse = {
  mode: RecMode;
  label: string;
  bucket: string;
  tracks: NovaRecTrack[];
  sources: string[];
  generatedAt: number;
};

const feedCache = new ByteLRU<NovaRecResponse>(6 * 1024 * 1024, 4 * 60_000, 30 * 60_000);

function daypartLabel(bucket: string): { label: string; query: string } {
  if (bucket.startsWith("morning")) return { label: "Morning Momentum", query: "morning feel good hits" };
  if (bucket.startsWith("afternoon")) return { label: "Afternoon Flow", query: "chill focus acoustic indie" };
  if (bucket.startsWith("evening")) return { label: "Evening Drive", query: "sunset chill romantic vibes" };
  return { label: "Late Night Vibes", query: "late night slow chill lofi" };
}

function banditBoost(arms: BanditArm[], artistKey: string, bucket: string, novelty: number): number {
  const arm = arms.find((a) => a.armKey === artistKey && a.contextBucket === bucket)
    ?? arms.find((a) => a.armKey === artistKey && a.contextBucket === "global");
  if (!arm) return novelty * 0.08;
  const mean = arm.alpha / Math.max(0.1, arm.alpha + arm.beta);
  return (mean - 0.5) * 0.8;
}

export async function generateNovaRecFeed(req: NovaRecRequest): Promise<NovaRecResponse> {
  const limit = Math.min(36, Math.max(8, req.limit ?? 24));
  const novelty = Math.max(0, Math.min(1, req.novelty ?? (req.mode === "discovery_station" ? 0.85 : 0.4)));
  const bucket = contextBucket(Date.now(), req.device);
  const seedKey = req.seeds.slice(0, 4).map((s) => s.id).join(",");
  const artistKey = req.seedArtists.slice(0, 4).map((a) => canonicalQueryKey(a)).join(",");
  const cacheKey = JSON.stringify([req.userId, req.mode, bucket, seedKey, artistKey, req.preferredTags,
    req.energy, novelty, limit, req.mutedArtists, req.excludeIds]);
  const cached = feedCache.get(cacheKey);
  if (cached && !cached.stale) return cached.value;

  const work = async (): Promise<NovaRecResponse> => {
    const abort = AbortSignal.timeout(4500);
    const excludeSet = new Set(req.excludeIds);
    const mutedSet = new Set(req.mutedArtists.map((a) => cleanText(a)).filter(Boolean));
    const seedArtistNorms = new Set(req.seedArtists.map((a) => cleanText(a)).filter(Boolean));
    const dp = daypartLabel(bucket);

    const [brainRes, saavnSeedIds] = await Promise.all([
      loadBrainState(req.userId).catch(() => ({ bandits: [], transitions: [] })),
      Promise.all(
        req.seeds.slice(0, 3).map(async (s) => {
          const known = getKnownSaavnId(s.id) ?? getFastPath(s.id)?.saavnId;
          if (known) return known;
          const m = await matchSaavnTrack({ title: s.title, artist: s.artist, duration: s.duration }, abort).catch(() => undefined);
          if (m?.saavnId) rememberFastPath(s.id, { winner: "saavn", saavnId: m.saavnId, latencyMs: 180 });
          return m?.saavnId;
        }),
      ).then((arr) => arr.filter((x): x is string => !!x)),
    ]);

    const leadArtist = req.seedArtists[0] || req.seeds[0]?.artist?.split(",")[0] || "";
    const [radioRes, recoRes, artistRes, moodRes] = await Promise.allSettled([
      saavnWebRadio(saavnSeedIds, 22, abort),
      Promise.all(saavnSeedIds.slice(0, 2).map((sid) => saavnReco(sid, abort))).then((a) => a.flat()),
      (async (): Promise<SaavnTrack[]> => {
        if (!leadArtist) return [];
        const aid = await saavnFindArtistId(leadArtist, abort).catch(() => undefined);
        if (!aid) return [];
        const v1 = await saavnArtistV1(aid, abort);
        return v1?.topSongs?.slice(0, 10) ?? [];
      })(),
      req.mode === "daypart" || req.mode === "style" || !saavnSeedIds.length
        ? searchSaavn(req.mode === "daypart" ? dp.query : req.preferredTags?.[0] || leadArtist || "trending hits", abort, 12)
        : Promise.resolve([] as SaavnTrack[]),
    ]);

    const radio = radioRes.status === "fulfilled" ? radioRes.value : [];
    const reco = recoRes.status === "fulfilled" ? recoRes.value : [];
    const artTracks = artistRes.status === "fulfilled" ? artistRes.value : [];
    const mood = moodRes.status === "fulfilled" ? moodRes.value : [];

    type Cand = { t: SaavnTrack; id: string; channels: Set<string>; reason: string; code: NovaRecTrack["reasonCode"] };
    const pool = new Map<string, Cand>();
    const add = (list: SaavnTrack[], ch: string, reason: string, code: NovaRecTrack["reasonCode"]) => {
      for (const t of list) {
        const id = syntheticId("sv", t.id);
        if (excludeSet.has(id)) continue;
        const aNorm = cleanText(t.artist.split(",")[0] || t.artist);
        if (aNorm && mutedSet.has(aNorm)) continue;
        const k = cleanText(t.title) + "|" + aNorm;
        if (!k || k === "|") continue;
        const prev = pool.get(k);
        if (prev) {
          prev.channels.add(ch);
          continue;
        }
        if (t.encryptedUrl) rememberFastPath(id, { winner: "saavn", saavnId: t.id, latencyMs: 180 });
        pool.set(k, { t, id, channels: new Set([ch]), reason, code });
      }
    };

    add(radio, "webradio", req.seeds[0] ? `Radio from ${req.seeds[0].title.slice(0, 26)}` : "Smart radio pick", "saavn_reco");
    add(reco, "reco", req.seeds[0] ? `Because you played ${req.seeds[0].title.slice(0, 26)}` : "Trending match", "saavn_reco");
    add(artTracks, "artist", leadArtist ? `More from ${leadArtist.slice(0, 24)}` : "Artist pick", "artist_seed");
    add(mood, req.mode === "daypart" ? "daypart" : "mood", req.mode === "daypart" ? dp.label : "Fresh discovery", req.mode === "daypart" ? "daypart" : "deep_cut");

    const scored: NovaRecTrack[] = [];
    for (const c of pool.values()) {
      const aNorm = cleanText(c.t.artist.split(",")[0] || c.t.artist);
      const isSeedArtist = seedArtistNorms.has(aNorm);
      const channels = [...c.channels];
      let score = 0.5 + (channels.length >= 2 ? 0.5 * (channels.length - 1) : 0);
      if (req.mode === "style" && channels.includes("mood")) score += 1.5;
      score += banditBoost(brainRes.bandits, "artist:" + aNorm, bucket, novelty);
      if (req.mode === "discovery_station") score += isSeedArtist ? -0.4 : 0.35;
      else if (req.mode === "deep_cuts") {
        if ((c.t.playCount ?? 0) > 25_000_000) score -= 0.4;
        score += isSeedArtist ? -0.25 : 0.3;
      }
      scored.push({
        id: c.id,
        title: c.t.title.slice(0, 200),
        artist: c.t.artist.slice(0, 120),
        coverUrl: upgradeSaavnArt(c.t.coverUrl),
        duration: c.t.duration,
        album: c.t.album,
        year: c.t.year,
        source: "saavn",
        score: Number(score.toFixed(4)),
        reason: channels.length >= 2 ? `Matched across ${channels.length} sources` : c.reason,
        reasonCode: channels.length >= 2 ? "consensus" : c.code,
        channels,
        fastSrc: c.t.encryptedUrl ? "saavn" : undefined,
        saavnId: c.t.id,
      });
    }

    scored.sort((a, b) => b.score - a.score);
    const out: NovaRecTrack[] = [];
    const counts = new Map<string, number>();
    const overflow: NovaRecTrack[] = [];
    for (const t of scored) {
      const a = cleanText(t.artist.split(",")[0] || t.artist);
      const prevA = out.at(-1) ? cleanText(out.at(-1)!.artist.split(",")[0] || out.at(-1)!.artist) : "";
      if ((a && a === prevA) || (counts.get(a) ?? 0) >= 2) {
        overflow.push(t);
        continue;
      }
      counts.set(a, (counts.get(a) ?? 0) + 1);
      out.push(t);
      if (out.length >= limit) break;
    }
    while (out.length < limit && overflow.length) out.push(overflow.shift()!);

    const sources: string[] = [];
    if (radio.length) sources.push("webradio");
    if (reco.length) sources.push("reco");
    if (artTracks.length) sources.push("artist_v1");
    if (mood.length) sources.push("mood");

    const label =
      req.mode === "discovery_station" ? "Discovery Station"
        : req.mode === "daypart" ? dp.label
          : req.mode === "deep_cuts" ? "Deep Cuts"
            : req.mode === "style" ? "Style Mix"
              : "Made for you";

    const response: NovaRecResponse = { mode: req.mode, label, bucket, tracks: out, sources, generatedAt: Date.now() };
    if (out.length) feedCache.set(cacheKey, response);
    return response;
  };

  if (cached?.stale) {
    void coalesce(cacheKey, work).catch(() => {});
    return cached.value;
  }
  try {
    return await coalesce(cacheKey, work);
  } catch {
    return { mode: req.mode, label: "Made for you", bucket, tracks: [], sources: [], generatedAt: Date.now() };
  }
}

export function clearNovaRecCache() {
  feedCache.clear();
}
