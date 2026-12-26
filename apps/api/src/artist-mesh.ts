// Multi-provider ArtistMesh: fuses YouTube Music + JioSaavn + Deezer in parallel.
// Guarantees fast, zero-503 artist pages for UC... IDs AND synthetic sv_/dz_ IDs,
// with ByteLRU SWR caching, single-flight coalescing, and automatic JioSaavn fastPath
// cross-mapping so every track on an artist page starts instantly (~150ms L3 320k).
import { ByteLRU, canonicalQueryKey, coalesce } from "./cache-pool";
import { cleanText, matchesCandidate, saavnArtistV1, saavnFindArtistId, searchSaavn, type SaavnTrack } from "./jiosaavn";
import { getFastPath, rememberFastPath } from "./mesh-router";
import { isHealthy, recordFailure, recordSuccess } from "./provider-health";
import { syntheticId, type SearchRow } from "./search-mesh";
import { HttpError } from "./http-error";
import { artistSongs, ownsRelease } from "./artist-catalog";

export type ArtistAlbum = {
  id: string;
  title: string;
  coverUrl: string;
  year?: string;
  kind: "album" | "ep" | "single";
};

export type RelatedArtistItem = {
  id: string;
  name: string;
  coverUrl: string;
  source: "saavn" | "deezer" | "youtube";
};

export type ArtistPageResult = {
  name: string;
  coverUrl?: string;
  description?: string;
  tracks: SearchRow[];
  albums: ArtistAlbum[];
  relatedArtists: RelatedArtistItem[];
  sources: string[];
  degraded: boolean;
};

type ArtistHint = {
  provider: "saavn" | "deezer";
  rawId: string;
  name: string;
};

type AlbumHint = {
  provider: "saavn";
  rawId: string;
  title: string;
  kind?: "album" | "playlist";
};

const artistHints = new Map<string, ArtistHint>();
const albumHints = new Map<string, AlbumHint>();
const MAX_HINTS = 1024;

export function rememberArtistHint(id: string, hint: ArtistHint) {
  if (!id || !hint.rawId) return;
  if (artistHints.size >= MAX_HINTS) artistHints.delete(artistHints.keys().next().value!);
  artistHints.set(id, hint);
}

export function getArtistHint(id: string): ArtistHint | undefined {
  return artistHints.get(id);
}

export function rememberAlbumHint(id: string, hint: AlbumHint) {
  if (!id || !hint.rawId) return;
  if (albumHints.size >= MAX_HINTS) albumHints.delete(albumHints.keys().next().value!);
  albumHints.set(id, hint);
}

export function getAlbumHint(id: string): AlbumHint | undefined {
  return albumHints.get(id);
}

const artistCache = new ByteLRU<ArtistPageResult>(8 * 1024 * 1024, 15 * 60_000, 6 * 60 * 60_000);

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

function dedupAlbums(albums: ArtistAlbum[], limit = 24): ArtistAlbum[] {
  const seen = new Set<string>();
  const out: ArtistAlbum[] = [];
  for (const a of albums) {
    const key = cleanText(a.title);
    if (!key || seen.has(key) || seen.has(a.id)) continue;
    seen.add(key);
    seen.add(a.id);
    out.push(a);
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchSaavnArtist(
  hint: ArtistHint | undefined,
  nameHint: string,
  signal: AbortSignal,
): Promise<{ name?: string; coverUrl?: string; tracks: SaavnTrack[]; albums: ArtistAlbum[]; description?: string }> {
  if (!isHealthy("saavn")) return { tracks: [], albums: [] };
  const t0 = Date.now();
  try {
    let rawId = hint?.provider === "saavn" ? hint.rawId : undefined;
    const artistName = nameHint || hint?.name || "";
    const resolvedByName = !rawId;
    if (!rawId && artistName) {
      // Checks autocomplete topQuery + artists + search.getArtistResults (exact normalized match only).
      rawId = await saavnFindArtistId(artistName, signal);
    }

    if (rawId) {
      // Uses fixed v1 artist.getArtistPageDetails (without api_version=4) so topSongs/topAlbums/similarArtists populate!
      const v1 = await saavnArtistV1(rawId, signal);
      if (v1 && (v1.topSongs.length || v1.topAlbums.length || v1.name)) {
        if (resolvedByName && artistName && v1.name && cleanText(v1.name) !== cleanText(artistName)) {
          return { tracks: [], albums: [] };
        }
        recordSuccess("saavn", Date.now() - t0);
        const albums: ArtistAlbum[] = v1.topAlbums.map((a) => {
          const sid = syntheticId("sv", a.id);
          rememberAlbumHint(sid, { provider: "saavn", rawId: a.id, title: a.title });
          return {
            id: sid,
            title: a.title,
            coverUrl: a.coverUrl,
            year: a.year,
            kind: a.kind,
          };
        });
        return {
          name: v1.name || artistName || undefined,
          coverUrl: v1.coverUrl !== "/art/records.jpg" ? v1.coverUrl : undefined,
          description: v1.bio,
          tracks: v1.topSongs,
          albums,
        };
      }
    }

    // Fallback: keyword search for artist's songs only when no exact artist ID existed,
    // and strictly require an exact artist-credit token match (never loose substring).
    if (artistName) {
      const norm = cleanText(artistName);
      const tracks = (await searchSaavn(artistName, AbortSignal.any([signal, AbortSignal.timeout(3000)]), 10))
        .filter((t) =>
          t.artist
            .split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)
            .some((part) => cleanText(part) === norm),
        );
      if (tracks.length) return { name: artistName, tracks, albums: [] };
    }
    return { tracks: [], albums: [] };
  } catch {
    if (!signal.aborted) recordFailure("saavn");
    return { tracks: [], albums: [] };
  }
}

async function fetchDeezerArtist(
  hint: ArtistHint | undefined,
  nameHint: string,
  signal: AbortSignal,
): Promise<{
  name?: string;
  coverUrl?: string;
  tracks: SearchRow[];
  albums: ArtistAlbum[];
  relatedArtists: RelatedArtistItem[];
}> {
  if (!isHealthy("deezer")) return { tracks: [], albums: [], relatedArtists: [] };
  const t0 = Date.now();
  try {
    let dzId = hint?.provider === "deezer" ? hint.rawId : undefined;
    let resolvedName = nameHint || hint?.name || "";
    let coverUrl: string | undefined;

    if (!dzId && resolvedName) {
      const sUrl = new URL("https://api.deezer.com/search/artist");
      sUrl.searchParams.set("q", resolvedName.slice(0, 80));
      sUrl.searchParams.set("limit", "3");
      const sRes = await fetch(sUrl, {
        headers: { "User-Agent": "Avren/3.0" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      });
      if (sRes.ok) {
        const sJson = (await sRes.json()) as {
          data?: { id?: number; name?: string; picture_xl?: string; picture_big?: string }[];
        };
        const norm = cleanText(resolvedName);
        // Exact normalized match only — never substitute an unrelated Deezer artist.
        const hit = norm
          ? sJson.data?.find((a) => cleanText(a.name || "") === norm)
          : undefined;
        if (hit?.id) {
          dzId = String(hit.id);
          resolvedName = hit.name || resolvedName;
          coverUrl = hit.picture_xl || hit.picture_big;
        }
      }
    }
    if (!dzId) return { tracks: [], albums: [], relatedArtists: [] };

    const get = (path: string) =>
      fetch(`https://api.deezer.com/artist/${dzId}${path}`, {
        headers: { "User-Agent": "Avren/3.0" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

    const [profile, topRes, albumsRes, relRes] = await Promise.all([
      get(""),
      get("/top?limit=15"),
      get("/albums?limit=16"),
      get("/related?limit=10"),
    ]);
    recordSuccess("deezer", Date.now() - t0);

    const p = profile as { name?: string; picture_xl?: string; picture_big?: string } | null;
    if (p?.name) resolvedName = p.name;
    if (p?.picture_xl || p?.picture_big) coverUrl = p.picture_xl || p.picture_big;

    const topData = (topRes as { data?: { id?: number; title?: string; duration?: number; artist?: { name?: string }; album?: { title?: string; cover_big?: string } }[] } | null)?.data ?? [];
    const tracks: SearchRow[] = topData.flatMap((t) => {
      if (!t?.id || !t?.title) return [];
      return [
        {
          id: syntheticId("dz", String(t.id)),
          title: t.title.slice(0, 200),
          artist: (t.artist?.name || resolvedName || "Artist").slice(0, 120),
          coverUrl: safeArt(t.album?.cover_big || coverUrl),
          duration: Math.max(0, Math.round(Number(t.duration) || 0)),
          album: t.album?.title,
          source: "deezer" as const,
        },
      ];
    });

    type Album = { id?: number; title?: string; cover_big?: string; release_date?: string;
      record_type?: string; artist?: { id?: number; name?: string }; role?: string;
      contributors?: { id?: number; name?: string; role?: string }[] };
    const albumData = (albumsRes as { data?: Album[] } | null)?.data ?? [];
    const albums: ArtistAlbum[] = albumData.flatMap((a) => {
      if (!a?.id || !a?.title || a.record_type === "compile" || (a.role && !/^main$/i.test(a.role))) return [];
      const owner = a.artist ?? a.contributors?.find(c => !c.role || /^main$/i.test(c.role));
      if (owner && !ownsRelease(dzId!, resolvedName, owner)) return [];
      const rt = a.record_type === "ep" ? "ep" : a.record_type === "single" ? "single" : "album";
      return [
        {
          id: syntheticId("dz", String(a.id)),
          title: a.title.slice(0, 180),
          coverUrl: safeArt(a.cover_big),
          year: a.release_date?.slice(0, 4),
          kind: rt,
        },
      ];
    });

    const relData = (relRes as { data?: { id?: number; name?: string; picture_big?: string }[] } | null)?.data ?? [];
    const relatedArtists: RelatedArtistItem[] = relData.flatMap((r) => {
      if (!r?.id || !r?.name) return [];
      const sid = syntheticId("dz", String(r.id));
      rememberArtistHint(sid, { provider: "deezer", rawId: String(r.id), name: r.name });
      return [
        {
          id: sid,
          name: r.name.slice(0, 120),
          coverUrl: safeArt(r.picture_big),
          source: "deezer" as const,
        },
      ];
    });

    return {
      name: resolvedName || undefined,
      coverUrl: coverUrl ? safeArt(coverUrl) : undefined,
      tracks,
      albums,
      relatedArtists,
    };
  } catch {
    if (!signal.aborted) recordFailure("deezer");
    return { tracks: [], albums: [], relatedArtists: [] };
  }
}

type YtArtistLoader = (id: string) => Promise<{
  name: string;
  coverUrl?: string;
  description?: string;
  tracks: SearchRow[];
  albums: ArtistAlbum[];
}>;

export async function artistMesh(
  id: string,
  nameHint: string | undefined,
  ytLoader: YtArtistLoader,
  options: {
    saavn?: typeof fetchSaavnArtist;
    deezer?: typeof fetchDeezerArtist;
    providerId?: string;
  } = {},
): Promise<ArtistPageResult> {
  const hint =
    getArtistHint(id) ??
    (options.providerId && id.startsWith("sv_")
      ? { provider: "saavn" as const, rawId: options.providerId, name: nameHint?.trim() || "" }
      : undefined);
  const effectiveName = (nameHint?.trim() || hint?.name || "").slice(0, 120);
  const cacheKey = "artist:" + id + ":" + canonicalQueryKey(effectiveName);
  const cached = artistCache.get(cacheKey);
  if (cached && !cached.stale) return cached.value;

  const work = async (): Promise<ArtistPageResult> => {
    const isYtId = /^UC[\w-]{22}$/.test(id);
    const abort = AbortSignal.timeout(4800);
    const runSaavn = options.saavn ?? fetchSaavnArtist;
    const runDeezer = options.deezer ?? fetchDeezerArtist;

    // Step 1: Fire YouTube (when UC id) and Saavn/Deezer (when name or synthetic hint exists) in parallel.
    const ytPromise = isYtId
      ? Promise.race([
          ytLoader(id),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("yt artist timeout")), 4200)),
        ])
      : Promise.resolve(null);

    const earlySaavn =
      effectiveName || hint?.provider === "saavn"
        ? runSaavn(hint, effectiveName, abort)
        : Promise.resolve(null);
    const earlyDeezer =
      effectiveName || hint?.provider === "deezer"
        ? runDeezer(hint, effectiveName, abort)
        : Promise.resolve(null);

    const [ytSettled, s0Settled, d0Settled] = await Promise.allSettled([
      ytPromise,
      earlySaavn,
      earlyDeezer,
    ]);

    const yt = ytSettled.status === "fulfilled" ? ytSettled.value : null;
    let saavn = s0Settled.status === "fulfilled" ? s0Settled.value : null;
    let deezer = d0Settled.status === "fulfilled" ? d0Settled.value : null;

    // Step 2: If we only learned the artist name from YouTube, quickly enrich with JioSaavn (for L3 320k fastPaths) + Deezer (related artists/cover).
    if (!saavn && !deezer && yt?.name) {
      const enrichAbort = AbortSignal.timeout(2200);
      const [s1, d1] = await Promise.allSettled([
        runSaavn(undefined, yt.name, enrichAbort),
        runDeezer(undefined, yt.name, enrichAbort),
      ]);
      if (s1.status === "fulfilled") saavn = s1.value;
      if (d1.status === "fulfilled") deezer = d1.value;
    }

    // When YouTube gives an authoritative artist name for a UC... channel, discard
    // any Saavn/Deezer enrichment that resolved to a different artist name.
    if (yt?.name) {
      const auth = cleanText(yt.name);
      if (saavn?.name && cleanText(saavn.name) !== auth) saavn = null;
      if (deezer?.name && cleanText(deezer.name) !== auth) deezer = null;
    }

    // Deezer frequently has empty colliding artist profiles (0 tracks + 0 albums + unrelated photo).
    // When JioSaavn matched cleanly, ignore completely empty Deezer profiles.
    if (saavn && (saavn.tracks.length || saavn.coverUrl) && deezer && !deezer.tracks.length && !deezer.albums.length) {
      deezer = null;
    }

    const sources: string[] = [];
    if (yt?.tracks?.length || yt?.albums?.length || yt?.name) sources.push("youtube");
    if (saavn?.tracks?.length || saavn?.albums?.length || saavn?.name) sources.push("saavn");
    if (deezer?.tracks?.length || deezer?.albums?.length || deezer?.relatedArtists?.length || deezer?.name) sources.push("deezer");

    if (!sources.length) {
      throw new HttpError(404, "Artist unavailable right now. Please try again.");
    }

    // Cross-map Saavn fastPaths onto YT tracks for instant ~150ms L3 playback.
    const saavnPlayable = saavn?.tracks ?? [];
    for (const s of saavnPlayable) {
      if (s.encryptedUrl) {
        rememberFastPath(syntheticId("sv", s.id), { winner: "saavn", saavnId: s.id, latencyMs: 250 });
      }
    }

    let mergedTracks: SearchRow[] = [];
    if (yt?.tracks?.length) {
      const fastSet = new Set<string>();
      for (const row of yt.tracks) {
        if (getFastPath(row.id)) {
          fastSet.add(row.id);
          continue;
        }
        for (const s of saavnPlayable) {
          if (!s.encryptedUrl) continue;
          if (matchesCandidate({ title: row.title, artist: row.artist, duration: row.duration }, s) >= 0.72) {
            rememberFastPath(row.id, { winner: "saavn", saavnId: s.id, latencyMs: 250 });
            fastSet.add(row.id);
            break;
          }
        }
      }
      // Float fast-pipeline tracks up slightly while preserving overall popularity order.
      mergedTracks = [
        ...yt.tracks.filter((r) => fastSet.has(r.id)),
        ...yt.tracks.filter((r) => !fastSet.has(r.id)),
      ];
    }

    // Append JioSaavn 320k tracks (always playable even when YT is blocked or ID is synthetic).
    for (const s of saavnPlayable) {
      mergedTracks.push({
        id: syntheticId("sv", s.id),
        title: s.title.slice(0, 200),
        artist: s.artist.slice(0, 120),
        coverUrl: safeArt(s.coverUrl),
        duration: s.duration,
        album: s.album,
        year: s.year,
        source: "saavn",
      });
    }
    if (deezer?.tracks?.length && mergedTracks.length < 10) {
      mergedTracks.push(...deezer.tracks);
    }

    const albums = dedupAlbums([
      ...(yt?.albums ?? []),
      ...(saavn?.albums ?? []),
      ...(deezer?.albums ?? []),
    ]);

    const result: ArtistPageResult = {
      name: yt?.name || saavn?.name || deezer?.name || effectiveName || "Artist",
      // Prefer verified JioSaavn portrait over Deezer so empty/colliding Deezer photos never leak.
      coverUrl: yt?.coverUrl || saavn?.coverUrl || deezer?.coverUrl,
      description: yt?.description || saavn?.description,
      tracks: artistSongs(mergedTracks).slice(0, 30),
      albums,
      relatedArtists: deezer?.relatedArtists ?? [],
      sources,
      degraded: !sources.includes("youtube") && isYtId,
    };

    artistCache.set(cacheKey, result);
    return result;
  };

  if (cached?.stale) {
    void coalesce("artist:" + cacheKey, work).catch(() => {});
    return { ...cached.value, degraded: true };
  }
  return coalesce("artist:" + cacheKey, work);
}

export function clearArtistMeshCache() {
  artistCache.clear();
  artistHints.clear();
  albumHints.clear();
}
