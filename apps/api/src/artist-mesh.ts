// Multi-provider ArtistMesh: fuses YouTube Music + JioSaavn + Deezer in parallel.
// Guarantees fast, zero-503 artist pages for UC... IDs AND synthetic sv_/dz_ IDs,
// with ByteLRU SWR caching, single-flight coalescing, and automatic JioSaavn fastPath
// cross-mapping so every track on an artist page starts instantly (~150ms L3 320k).
import { ByteLRU, canonicalQueryKey, coalesce } from "./cache-pool";
import { cleanText, decodeHtml, matchesCandidate, searchSaavn, type SaavnTrack } from "./jiosaavn";
import { getFastPath, rememberFastPath } from "./mesh-router";
import { isHealthy, recordFailure, recordSuccess } from "./provider-health";
import { syntheticId, type SearchRow } from "./search-mesh";
import { HttpError } from "./http-error";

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

const artistHints = new Map<string, ArtistHint>();
const MAX_HINTS = 1024;

export function rememberArtistHint(id: string, hint: ArtistHint) {
  if (!id || !hint.rawId) return;
  if (artistHints.size >= MAX_HINTS) artistHints.delete(artistHints.keys().next().value!);
  artistHints.set(id, hint);
}

export function getArtistHint(id: string): ArtistHint | undefined {
  return artistHints.get(id);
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

function dedupTracks(tracks: SearchRow[], limit = 30): SearchRow[] {
  const seen = new Set<string>();
  const out: SearchRow[] = [];
  for (const t of tracks) {
    const key = cleanText(t.title) + "|" + cleanText(t.artist);
    if (!key || seen.has(key) || seen.has(t.id)) continue;
    seen.add(key);
    seen.add(t.id);
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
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
    let artistName = nameHint || hint?.name || "";
    if (!rawId && artistName) {
      const findUrl = new URL("https://www.jiosaavn.com/api.php");
      findUrl.searchParams.set("__call", "autocomplete.get");
      findUrl.searchParams.set("_format", "json");
      findUrl.searchParams.set("_marker", "0");
      findUrl.searchParams.set("cc", "in");
      findUrl.searchParams.set("query", artistName.slice(0, 100));
      const fRes = await fetch(findUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      });
      if (fRes.ok) {
        const fJson = (await fRes.json()) as { artists?: { data?: { id?: string; title?: string }[] } };
        const norm = cleanText(artistName);
        const match =
          fJson.artists?.data?.find((a) => cleanText(decodeHtml(a.title || "")) === norm) ??
          fJson.artists?.data?.[0];
        if (match?.id) rawId = String(match.id);
      }
    }

    if (rawId) {
      const url = new URL("https://www.jiosaavn.com/api.php");
      url.searchParams.set("__call", "artist.getArtistPageDetails");
      url.searchParams.set("_format", "json");
      url.searchParams.set("_marker", "0");
      url.searchParams.set("api_version", "4");
      url.searchParams.set("ctx", "web64");
      url.searchParams.set("artistId", rawId);
      url.searchParams.set("n_song", "20");
      url.searchParams.set("n_album", "16");
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          name?: string;
          image?: string;
          bio?: string;
          topSongs?: {
            id?: string;
            title?: string;
            year?: string;
            image?: string;
            more_info?: {
              duration?: string | number;
              album?: string;
              encrypted_media_url?: string;
              artistMap?: { primary_artists?: { name?: string }[] };
            };
          }[];
          topAlbums?: {
            id?: string;
            title?: string;
            year?: string;
            image?: string;
            more_info?: { song_count?: string | number };
          }[];
        };
        recordSuccess("saavn", Date.now() - t0);
        const tracks: SaavnTrack[] = (data.topSongs ?? []).flatMap((s) => {
          if (!s?.id || !s?.title) return [];
          const artists = (s.more_info?.artistMap?.primary_artists ?? [])
            .map((a) => decodeHtml(a?.name || "").trim())
            .filter(Boolean);
          const cover = String(s.image || "").replace("150x150", "500x500");
          return [
            {
              id: String(s.id),
              title: decodeHtml(s.title).trim(),
              artist: artists.join(", ") || decodeHtml(data.name || artistName) || "Unknown",
              album: s.more_info?.album ? decodeHtml(s.more_info.album).trim() : undefined,
              year: s.year ? String(s.year) : undefined,
              duration: Math.max(0, Math.round(Number(s.more_info?.duration) || 0)),
              coverUrl: safeArt(cover),
              encryptedUrl: s.more_info?.encrypted_media_url,
            },
          ];
        });
        const albums: ArtistAlbum[] = (data.topAlbums ?? []).flatMap((a) => {
          if (!a?.id || !a?.title) return [];
          const cnt = Number(a.more_info?.song_count) || 0;
          const kind: ArtistAlbum["kind"] = cnt === 1 ? "single" : cnt >= 2 && cnt <= 6 ? "ep" : "album";
          return [
            {
              id: syntheticId("sv", String(a.id)),
              title: decodeHtml(a.title).trim(),
              coverUrl: safeArt(String(a.image || "").replace("150x150", "500x500")),
              year: a.year ? String(a.year) : undefined,
              kind,
            },
          ];
        });
        let description: string | undefined;
        if (typeof data.bio === "string" && data.bio.trim()) {
          try {
            const parsed = JSON.parse(data.bio) as { text?: string }[];
            if (Array.isArray(parsed)) {
              description = parsed.map((p) => p?.text || "").join("\n").trim().slice(0, 600) || undefined;
            }
          } catch {
            description = data.bio.trim().slice(0, 600);
          }
        }
        if (tracks.length || albums.length || data.name) {
          return {
            name: data.name ? decodeHtml(data.name).trim() : artistName || undefined,
            coverUrl: data.image ? safeArt(data.image.replace("150x150", "500x500")) : undefined,
            description,
            tracks,
            albums,
          };
        }
      }
    }

    // Fallback: keyword search for artist's songs when artistId lookup fails
    if (artistName) {
      const tracks = await searchSaavn(artistName, AbortSignal.any([signal, AbortSignal.timeout(3000)]), 10);
      return { name: artistName, tracks, albums: [] };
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
        const hit =
          sJson.data?.find((a) => cleanText(a.name || "") === norm) ?? sJson.data?.[0];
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

    const albumData = (albumsRes as { data?: { id?: number; title?: string; cover_big?: string; release_date?: string; record_type?: string }[] } | null)?.data ?? [];
    const albums: ArtistAlbum[] = albumData.flatMap((a) => {
      if (!a?.id || !a?.title) return [];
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
  } = {},
): Promise<ArtistPageResult> {
  const hint = getArtistHint(id);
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
      coverUrl: yt?.coverUrl || deezer?.coverUrl || saavn?.coverUrl,
      description: yt?.description || saavn?.description,
      tracks: dedupTracks(mergedTracks, 30),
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
}
