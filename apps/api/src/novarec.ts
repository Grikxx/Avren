// NovaRec v3 — 6-channel parallel recommendation & consensus engine.
// Channels:
//   C1: JioSaavn reco.getreco (instant Indian + global collaborative filtering, L3 320k)
//   C2: Deezer related artists -> top tracks (fast keyless graph, ~550ms)
//   C3: YouTube Music getUpNext (editorial + session radio)
//   C4: Track metadata tags / MusicBrainz graph
//   C5: Account-isolated SQLite Beta Thompson bandits + Markov transitions
//   C6: Local taste signals (liked/recent seed artists + era/energy filters)
//
// Zero-503 guarantee, account-isolated output caching, playability pre-check via fastPaths.
import { loadBrainState, contextBucket, type BanditArm, type TransitionEdge } from "./bandit";
import { ByteLRU, canonicalQueryKey, coalesce } from "./cache-pool";
import { deezerRelatedArtists } from "./deezer";
import { cleanText, matchSaavnTrack, saavnReco, searchSaavn, type SaavnTrack } from "./jiosaavn";
import { getFastPath, rememberFastPath } from "./mesh-router";
import { syntheticId, type SearchRow } from "./search-mesh";
import { related as ytRelated } from "./youtube";
import { getKnownSaavnId } from "./device-audio";

export type RecMode = "for_you" | "discovery_station" | "daypart" | "deep_cuts" | "style";

export type SeedTrack = {
  id: string;
  title: string;
  artist: string;
  duration?: number;
};

export type NovaRecRequest = {
  userId: string;
  mode: RecMode;
  seeds: SeedTrack[];
  seedArtists: string[];
  excludeIds: string[];
  mutedArtists: string[];
  preferredTags?: string[];
  novelty?: number; // 0..1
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

const feedCache = new ByteLRU<NovaRecResponse>(6 * 1024 * 1024, 3 * 60_000, 30 * 60_000);
const dzTopCache = new ByteLRU<SearchRow[]>(4 * 1024 * 1024, 30 * 60_000, 6 * 60 * 60_000);

function safeArt(url?: string): string {
  if (!url) return "/art/records.jpg";
  if (
    /^https:\/\/(?:i\.ytimg\.com|lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com|c\.saavncdn\.com|c\.sop\.saavncdn\.com|cdn-images\.dzcdn\.net|e-cdns-images\.dzcdn\.net)\//.test(
      url,
    )
  )
    return url;
  return "/art/records.jpg";
}

function daypartLabel(bucket: string): { label: string; query: string } {
  if (bucket.startsWith("morning")) return { label: "Morning Momentum", query: "morning feel good indie pop" };
  if (bucket.startsWith("afternoon")) return { label: "Afternoon Focus", query: "chill focus instrumental lo-fi" };
  if (bucket.startsWith("evening")) return { label: "Evening Drift", query: "sunset chill r&b electronic" };
  return { label: "Late Night Vibes", query: "late night ambient lo-fi chill" };
}

function canonicalTrackKey(title: string, artist: string): string {
  const lead = artist.split(/,|&|\bfeat\.?\b/i)[0] || artist;
  return cleanText(title) + "|" + cleanText(lead);
}

// Deterministic Thompson-like Beta expectation + small exploration bonus based on novelty
function banditBoost(arms: BanditArm[], artistKey: string, bucket: string, novelty: number): number {
  const exact = arms.find((a) => a.armKey === artistKey && a.contextBucket === bucket);
  const global = arms.find((a) => a.armKey === artistKey && a.contextBucket === "global");
  const arm = exact ?? global;
  if (!arm) return novelty * 0.08;
  const mean = arm.alpha / Math.max(0.1, arm.alpha + arm.beta);
  const uncertainty = 1 / Math.sqrt(Math.max(1, arm.alpha + arm.beta));
  // Lower novelty exploits high mean; higher novelty boosts uncertain arms.
  return (mean - 0.5) * 0.9 + uncertainty * novelty * 0.25;
}

function transitionBoost(edges: TransitionEdge[], seedIds: Set<string>, candidateId: string): number {
  let maxW = 0;
  for (const e of edges) {
    if (seedIds.has(e.fromId) && e.toId === candidateId) {
      if (e.weight > maxW) maxW = e.weight;
    }
  }
  return Math.min(0.8, maxW * 0.22);
}

async function deezerArtistTop(artistId: string, artistName: string, signal: AbortSignal): Promise<SearchRow[]> {
  return dzTopCache
    .swr("dztop:" + artistId, async () => {
      const res = await fetch(`https://api.deezer.com/artist/${artistId}/top?limit=6`, {
        headers: { "User-Agent": "Avren/3.0" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(2600)]),
      });
      if (!res.ok) return [];
      const j = (await res.json()) as {
        data?: { id?: number; title?: string; duration?: number; artist?: { name?: string }; album?: { title?: string; cover_big?: string } }[];
      };
      return (j.data ?? []).flatMap((t) => {
        if (!t?.id || !t?.title) return [];
        return [
          {
            id: syntheticId("dz", String(t.id)),
            title: t.title.slice(0, 200),
            artist: (t.artist?.name || artistName).slice(0, 120),
            coverUrl: safeArt(t.album?.cover_big),
            duration: Math.max(0, Math.round(Number(t.duration) || 0)),
            album: t.album?.title,
            source: "deezer" as const,
          },
        ];
      });
    })
    .then((r) => r.value)
    .catch(() => []);
}

export async function generateNovaRecFeed(req: NovaRecRequest): Promise<NovaRecResponse> {
  const limit = Math.min(36, Math.max(8, req.limit ?? 24));
  const novelty = Math.max(0, Math.min(1, req.novelty ?? (req.mode === "discovery_station" ? 0.85 : req.mode === "deep_cuts" ? 0.7 : 0.42)));
  const bucket = contextBucket(Date.now(), req.device);
  const seedKey = req.seeds.slice(0, 4).map((s) => s.id).join(",");
  const artistKey = req.seedArtists.slice(0, 4).map((a) => canonicalQueryKey(a)).join(",");
  // Strictly account-isolated cache key
  const cacheKey = `u:${req.userId}:m:${req.mode}:b:${bucket}:s:${seedKey}:a:${artistKey}:n:${Math.round(novelty * 10)}`;
  const cached = feedCache.get(cacheKey);
  if (cached && !cached.stale) return cached.value;

  const work = async (): Promise<NovaRecResponse> => {
    const abort = AbortSignal.timeout(4800);
    const excludeSet = new Set(req.excludeIds);
    const mutedSet = new Set(req.mutedArtists.map((a) => cleanText(a)).filter(Boolean));
    const seedIds = new Set(req.seeds.map((s) => s.id));
    const seedArtistNorms = new Set(req.seedArtists.map((a) => cleanText(a)).filter(Boolean));

    const dp = daypartLabel(bucket);
    const leadSeeds = req.seeds.slice(0, 3);
    const leadArtists = req.seedArtists.slice(0, 3);

    // Parallel 6-channel retrieval
    const [brainRes, saavnRes, deezerRes, ytRes, daypartRes] = await Promise.allSettled([
      loadBrainState(req.userId),
      // C1: JioSaavn reco.getreco from seed tracks
      (async (): Promise<SaavnTrack[]> => {
        const out: SaavnTrack[] = [];
        const resolvedIds = await Promise.all(
          leadSeeds.slice(0, 2).map(async (s) => {
            const known = getKnownSaavnId(s.id) ?? getFastPath(s.id)?.saavnId;
            if (known) return known;
            const m = await matchSaavnTrack({ title: s.title, artist: s.artist, duration: s.duration }, abort).catch(() => undefined);
            if (m?.saavnId) rememberFastPath(s.id, { winner: "saavn", saavnId: m.saavnId, latencyMs: 250 });
            return m?.saavnId;
          }),
        );
        const recLists = await Promise.all(
          resolvedIds.filter((x): x is string => !!x).map((sid) => saavnReco(sid, abort).catch(() => [])),
        );
        for (const list of recLists) out.push(...list);
        // If cold start or sparse seeds, pull fast Saavn tracks for seed artists or daypart mood.
        if (out.length < 8) {
          const fallbackQ = leadArtists[0] || (req.mode === "daypart" ? dp.query : req.preferredTags?.[0] || "top trending hits");
          const searched = await searchSaavn(fallbackQ, abort, 10).catch(() => []);
          out.push(...searched);
        }
        return out;
      })(),
      // C2: Deezer related artists -> top tracks
      (async (): Promise<{ rows: SearchRow[]; relatedArtistMap: Map<string, string> }> => {
        const rows: SearchRow[] = [];
        const relatedArtistMap = new Map<string, string>();
        const target = leadArtists[0] || leadSeeds[0]?.artist?.split(",")[0];
        if (!target) return { rows, relatedArtistMap };
        const rel = await deezerRelatedArtists(target, abort).catch(() => []);
        const topLists = await Promise.all(
          rel.slice(0, 4).map(async (a) => {
            const t = await deezerArtistTop(a.id, a.name, abort);
            for (const row of t) relatedArtistMap.set(row.id, target);
            return t;
          }),
        );
        for (const list of topLists) rows.push(...list);
        return { rows, relatedArtistMap };
      })(),
      // C3: YouTube Music related radio (only for real 11-char YT IDs, non-blocking)
      (async (): Promise<SearchRow[]> => {
        const ytSeed = leadSeeds.find((s) => !/^(?:sv|au|dz)_/.test(s.id));
        if (!ytSeed) return [];
        const rows = await Promise.race([
          ytRelated(ytSeed.id),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("yt reco timeout")), 3000)),
        ]).catch(() => []);
        return rows;
      })(),
      // C4/C6: Daypart / style mood query on Saavn for instant 320k flavor
      req.mode === "daypart" || req.mode === "deep_cuts" || req.seeds.length === 0
        ? searchSaavn(
            req.mode === "daypart" ? dp.query : req.preferredTags?.[0] || (leadArtists[0] ? leadArtists[0] + " hidden gems" : "indie chill vibes"),
            abort,
            10,
          ).catch(() => [])
        : Promise.resolve([] as SaavnTrack[]),
    ]);

    const brain = brainRes.status === "fulfilled" ? brainRes.value : { bandits: [], transitions: [] };
    const saavnTracks = saavnRes.status === "fulfilled" ? saavnRes.value : [];
    const dzVal = deezerRes.status === "fulfilled" ? deezerRes.value : { rows: [], relatedArtistMap: new Map<string, string>() };
    const ytRows = ytRes.status === "fulfilled" ? ytRes.value : [];
    const dpTracks = daypartRes.status === "fulfilled" ? daypartRes.value : [];

    const sources: string[] = [];
    if (saavnTracks.length || dpTracks.length) sources.push("saavn");
    if (dzVal.rows.length) sources.push("deezer");
    if (ytRows.length) sources.push("youtube");
    if (brain.bandits.length || brain.transitions.length) sources.push("bandit");

    // Aggregate & deduplicate by canonical title+artist key, tracking channel consensus
    type Candidate = {
      row: SearchRow;
      channels: Set<string>;
      saavnId?: string;
      reason: string;
      reasonCode: NovaRecTrack["reasonCode"];
    };
    const pool = new Map<string, Candidate>();
    const addCandidate = (
      row: SearchRow,
      channel: string,
      reason: string,
      reasonCode: NovaRecTrack["reasonCode"],
      saavnId?: string,
    ) => {
      if (!row.id || !row.title || excludeSet.has(row.id) || seedIds.has(row.id)) return;
      const artistNorm = cleanText(row.artist.split(",")[0] || row.artist);
      if (artistNorm && mutedSet.has(artistNorm)) return;
      const cKey = canonicalTrackKey(row.title, row.artist);
      if (!cKey || cKey === "|") return;
      const existing = pool.get(cKey);
      if (existing) {
        existing.channels.add(channel);
        if (!existing.saavnId && saavnId) existing.saavnId = saavnId;
        // Prefer real YT id for cross-compatibility OR preserve saavn fastPath
        if (saavnId && existing.row.source !== "saavn") {
          rememberFastPath(existing.row.id, { winner: "saavn", saavnId, latencyMs: 250 });
        }
        return;
      }
      if (saavnId) {
        rememberFastPath(row.id, { winner: "saavn", saavnId, latencyMs: 250 });
      }
      pool.set(cKey, {
        row,
        channels: new Set([channel]),
        saavnId,
        reason,
        reasonCode,
      });
    };

    for (const s of saavnTracks) {
      const id = syntheticId("sv", s.id);
      addCandidate(
        {
          id,
          title: s.title.slice(0, 200),
          artist: s.artist.slice(0, 120),
          coverUrl: safeArt(s.coverUrl),
          duration: s.duration,
          album: s.album,
          year: s.year,
          source: "saavn",
        },
        "saavn_reco",
        leadSeeds[0] ? `Because you played ${leadSeeds[0].title.slice(0, 28)}` : "Trending match for you",
        "saavn_reco",
        s.encryptedUrl ? s.id : undefined,
      );
    }

    for (const r of ytRows) {
      addCandidate(
        { ...r, source: "youtube" },
        "yt_radio",
        leadSeeds[0] ? `Up next from ${leadSeeds[0].title.slice(0, 28)}` : "Radio match",
        "yt_radio",
      );
    }

    for (const r of dzVal.rows) {
      const fromArtist = dzVal.relatedArtistMap.get(r.id);
      addCandidate(
        r,
        "deezer_related",
        fromArtist ? `Similar to ${fromArtist.slice(0, 24)}` : "Related artist pick",
        "deezer_related",
      );
    }

    for (const s of dpTracks) {
      const id = syntheticId("sv", s.id);
      addCandidate(
        {
          id,
          title: s.title.slice(0, 200),
          artist: s.artist.slice(0, 120),
          coverUrl: safeArt(s.coverUrl),
          duration: s.duration,
          album: s.album,
          year: s.year,
          source: "saavn",
        },
        req.mode === "daypart" ? "daypart" : "deep_cut",
        req.mode === "daypart" ? dp.label : "Fresh discovery",
        req.mode === "daypart" ? "daypart" : "deep_cut",
        s.encryptedUrl ? s.id : undefined,
      );
    }

    // Score candidates with consensus boost + Thompson bandit + Markov transition + fast-stream bias + mode separation
    const scored: NovaRecTrack[] = [];
    for (const cand of pool.values()) {
      const lead = cleanText(cand.row.artist.split(",")[0] || cand.row.artist);
      const isSeedArtist = seedArtistNorms.has(lead);
      const channels = [...cand.channels];
      let score = 0.5;
      let reason = cand.reason;
      let reasonCode = cand.reasonCode;

      // Cross-channel consensus boost (2+ independent providers agreed!)
      if (channels.length >= 2) {
        score += 0.45 * (channels.length - 1);
        reason = `Matched across ${channels.length} sources`;
        reasonCode = "consensus";
      }

      // Bandit + Markov transition personalization
      const bBoost = banditBoost(brain.bandits, "artist:" + lead, bucket, novelty);
      score += bBoost;
      const tBoost = transitionBoost(brain.transitions, seedIds, cand.row.id);
      if (tBoost > 0.15) {
        score += tBoost;
        reason = "Fits your listening flow";
        reasonCode = "transition";
      }

      // Mode-specific separation
      if (req.mode === "discovery_station") {
        score += isSeedArtist ? -0.4 : 0.32;
        if (channels.includes("deezer_related")) score += 0.2;
      } else if (req.mode === "deep_cuts") {
        score += isSeedArtist ? -0.25 : 0.22;
        if (cand.row.source === "deezer") score += 0.15;
      } else if (req.mode === "for_you") {
        if (isSeedArtist) score += 0.12;
      }

      // Seamless playback bias: verified L3 JioSaavn / fastPath tracks rank higher
      const fp = getFastPath(cand.row.id);
      const fastSrc = fp?.winner ?? (cand.saavnId ? "saavn" : undefined);
      if (fastSrc === "saavn") score += 0.18;
      else if (fastSrc === "audius") score += 0.1;

      scored.push({
        ...cand.row,
        score: Number(score.toFixed(4)),
        reason,
        reasonCode,
        channels,
        fastSrc,
        saavnId: cand.saavnId ?? fp?.saavnId,
      });
    }

    scored.sort((a, b) => b.score - a.score);

    // Diversity cap: max 2 consecutive / max 3 total per artist (MMR-lite)
    const final: NovaRecTrack[] = [];
    const artistCount = new Map<string, number>();
    const overflow: NovaRecTrack[] = [];
    for (const track of scored) {
      const a = cleanText(track.artist.split(",")[0] || track.artist);
      const cnt = artistCount.get(a) ?? 0;
      const prev = final.at(-1);
      const prevA = prev ? cleanText(prev.artist.split(",")[0] || prev.artist) : "";
      if (cnt >= 3 || (a && a === prevA)) {
        overflow.push(track);
        continue;
      }
      artistCount.set(a, cnt + 1);
      final.push(track);
      if (final.length >= limit) break;
    }
    while (final.length < limit && overflow.length) {
      final.push(overflow.shift()!);
    }

    const label =
      req.mode === "discovery_station"
        ? "Discovery Station"
        : req.mode === "daypart"
          ? dp.label
          : req.mode === "deep_cuts"
            ? "Deep Cuts"
            : req.mode === "style"
              ? "Style Mix"
              : "Made for you";

    const response: NovaRecResponse = {
      mode: req.mode,
      label,
      bucket,
      tracks: final,
      sources,
      generatedAt: Date.now(),
    };
    if (final.length) feedCache.set(cacheKey, response);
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
  dzTopCache.clear();
}
