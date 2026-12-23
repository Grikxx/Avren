// HyperSearch — single-shot unified search & instant autocomplete.
// Fuses JioSaavn autocomplete.get (~250ms) + YouTube Music + Deezer with:
//   - Byte-bounded LRU SWR cache (12 MB cap)
//   - Single-flight request coalescing
//   - Canonical token-sorted query keys
//   - Smart Top Result intent classification (artist / album / ep / song / playlist / podcast)
//   - Zero-503 guarantee (always serves partial or stale data gracefully)
import { rememberArtistHint } from "./artist-mesh";
import { ByteLRU, canonicalQueryKey, coalesce } from "./cache-pool";
import { cleanText, matchesCandidate, saavnAutocomplete, searchSaavn, upgradeSaavnArt } from "./jiosaavn";
import { rememberFastPath } from "./mesh-router";
import { syntheticId, type SearchKind, type SearchRow } from "./search-mesh";

export type TopResult = SearchRow & { entityKind: SearchKind };

export type UnifiedSearchResult = {
  query: string;
  topResult?: TopResult;
  songs: SearchRow[];
  artists: SearchRow[];
  albums: SearchRow[];
  eps: SearchRow[];
  playlists: SearchRow[];
  podcasts: SearchRow[];
  suggestions: string[];
  sources: string[];
  degraded: boolean;
};

const searchCache = new ByteLRU<UnifiedSearchResult>(12 * 1024 * 1024, 5 * 60_000, 60 * 60_000);
const suggestCache = new ByteLRU<string[]>(2 * 1024 * 1024, 10 * 60_000, 60 * 60_000);

function safeCover(url?: string): string {
  if (!url) return "/art/records.jpg";
  const normalized = url.includes("saavncdn.com") ? upgradeSaavnArt(url) : url;
  if (
    /^https:\/\/(?:i\.ytimg\.com|lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com|c\.saavncdn\.com|c\.sop\.saavncdn\.com|cdn-images\.dzcdn\.net|e-cdns-images\.dzcdn\.net)\//.test(
      normalized,
    )
  )
    return normalized;
  return "/art/records.jpg";
}

function dedupRows(rows: SearchRow[], limit: number): SearchRow[] {
  const byKey = new Map<string, SearchRow>();
  const seenIds = new Set<string>();
  const out: SearchRow[] = [];
  for (const r of rows) {
    const k = cleanText(r.title) + "|" + cleanText(r.artist || "");
    if (!k) continue;
    const prev = byKey.get(k);
    if (prev) {
      // Upgrade generic placeholder cover with a real HTTPS image from another source
      if (prev.coverUrl === "/art/records.jpg" && r.coverUrl && r.coverUrl !== "/art/records.jpg") {
        prev.coverUrl = r.coverUrl;
      }
      continue;
    }
    if (seenIds.has(r.id)) continue;
    seenIds.add(r.id);
    const copy = { ...r };
    byKey.set(k, copy);
    out.push(copy);
    if (out.length >= limit) break;
  }
  return out;
}

export function classifyTopResult(
  query: string,
  groups: {
    songs: SearchRow[];
    artists: SearchRow[];
    albums: SearchRow[];
    eps: SearchRow[];
    playlists: SearchRow[];
    podcasts: SearchRow[];
  },
): TopResult | undefined {
  const nq = cleanText(query);
  if (!nq) return;
  const exactArtist = groups.artists.find((a) => cleanText(a.title) === nq);
  if (exactArtist) return { ...exactArtist, entityKind: "artist" };
  const exactAlbum = groups.albums.find((a) => cleanText(a.title) === nq);
  if (exactAlbum) return { ...exactAlbum, entityKind: "album" };
  const exactEp = groups.eps.find((a) => cleanText(a.title) === nq);
  if (exactEp) return { ...exactEp, entityKind: "ep" };
  const exactSong = groups.songs.find((s) => cleanText(s.title) === nq);
  if (exactSong) return { ...exactSong, entityKind: "song" };

  // Prefix / contains intent fallback
  const leadArtist = groups.artists[0];
  if (leadArtist && (cleanText(leadArtist.title).startsWith(nq) || nq.startsWith(cleanText(leadArtist.title))))
    return { ...leadArtist, entityKind: "artist" };
  const leadAlbum = groups.albums[0];
  if (leadAlbum && cleanText(leadAlbum.title).includes(nq) && nq.length >= 5)
    return { ...leadAlbum, entityKind: "album" };
  if (groups.songs[0]) return { ...groups.songs[0], entityKind: "song" };
  if (groups.artists[0]) return { ...groups.artists[0], entityKind: "artist" };
  if (groups.albums[0]) return { ...groups.albums[0], entityKind: "album" };
  if (groups.playlists[0]) return { ...groups.playlists[0], entityKind: "playlist" };
  if (groups.eps[0]) return { ...groups.eps[0], entityKind: "ep" };
  if (groups.podcasts[0]) return { ...groups.podcasts[0], entityKind: "podcast" };
  return;
}

async function deezerAll(query: string, signal: AbortSignal) {
  const q = encodeURIComponent(query.trim().slice(0, 120));
  const get = async (path: string) => {
    const res = await fetch(`https://api.deezer.com/${path}?q=${q}&limit=8`, {
      headers: { "User-Agent": "Avren/3.0" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    });
    if (!res.ok) return [];
    const j = (await res.json()) as {
      data?: {
        id?: number;
        title?: string;
        name?: string;
        duration?: number;
        artist?: { name?: string };
        user?: { name?: string };
        album?: { title?: string; cover_big?: string };
        cover_big?: string;
        picture_big?: string;
      }[];
    };
    return j.data ?? [];
  };
  const [tracks, artists, albums, playlists] = await Promise.allSettled([
    get("search"),
    get("search/artist"),
    get("search/album"),
    get("search/playlist"),
  ]);
  const mapRow = (
    items: PromiseSettledResult<Awaited<ReturnType<typeof get>>>,
    kind: SearchKind,
  ): SearchRow[] => {
    if (items.status !== "fulfilled") return [];
    return items.value.flatMap((item) => {
      const title = (item.title || item.name || "").trim();
      if (!item.id || !title) return [];
      const sid = syntheticId("dz", String(item.id));
      if (kind === "artist") rememberArtistHint(sid, { provider: "deezer", rawId: String(item.id), name: title });
      return [
        {
          id: sid,
          title: title.slice(0, 200),
          artist: (item.artist?.name || item.user?.name || (kind === "artist" ? title : "Deezer")).slice(0, 120),
          coverUrl: safeCover(item.album?.cover_big || item.cover_big || item.picture_big),
          ...(kind === "song" ? { duration: Math.max(0, Math.round(Number(item.duration) || 0)), album: item.album?.title } : { kind }),
          source: "deezer" as const,
        },
      ];
    });
  };
  return {
    songs: mapRow(tracks, "song"),
    artists: mapRow(artists, "artist"),
    albums: mapRow(albums, "album"),
    playlists: mapRow(playlists, "playlist"),
  };
}

export async function unifiedSearch(
  query: string,
  ytSearch: (q: string, k: SearchKind) => Promise<SearchRow[]>,
  options: { ytSuggest?: (q: string) => Promise<string[]> } = {},
): Promise<UnifiedSearchResult> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    return { query: trimmed, songs: [], artists: [], albums: [], eps: [], playlists: [], podcasts: [], suggestions: [], sources: [], degraded: false };
  }
  const cacheKey = "all:" + canonicalQueryKey(trimmed);
  const cached = searchCache.get(cacheKey);
  if (cached && !cached.stale) return cached.value;

  const work = async (): Promise<UnifiedSearchResult> => {
    const abort = AbortSignal.timeout(4500);
    const [saavnAuto, saavnSongs, dz, ytSongs, ytArtists, ytAlbums, ytEps, ytPlaylists, ytPodcasts, ytSugg] =
      await Promise.allSettled([
        saavnAutocomplete(trimmed, abort),
        searchSaavn(trimmed, abort, 12),
        deezerAll(trimmed, abort),
        ytSearch(trimmed, "song"),
        ytSearch(trimmed, "artist"),
        ytSearch(trimmed, "album"),
        ytSearch(trimmed, "ep"),
        ytSearch(trimmed, "playlist"),
        ytSearch(trimmed, "podcast"),
        options.ytSuggest ? options.ytSuggest(trimmed) : Promise.resolve([]),
      ]);

    const sources: string[] = [];
    const auto = saavnAuto.status === "fulfilled" ? saavnAuto.value : undefined;
    const sSongs = saavnSongs.status === "fulfilled" ? saavnSongs.value : [];
    const dzVal = dz.status === "fulfilled" ? dz.value : undefined;
    const ySongs = ytSongs.status === "fulfilled" ? ytSongs.value : [];
    const yArtists = ytArtists.status === "fulfilled" ? ytArtists.value : [];
    const yAlbums = ytAlbums.status === "fulfilled" ? ytAlbums.value : [];
    const yEps = ytEps.status === "fulfilled" ? ytEps.value : [];
    const yPlaylists = ytPlaylists.status === "fulfilled" ? ytPlaylists.value : [];
    const yPodcasts = ytPodcasts.status === "fulfilled" ? ytPodcasts.value : [];

    if (auto && (auto.songs.length || auto.artists.length || auto.albums.length || sSongs.length)) sources.push("saavn");
    if (dzVal && (dzVal.songs.length || dzVal.artists.length || dzVal.albums.length)) sources.push("deezer");
    if (ySongs.length || yArtists.length || yAlbums.length || yPlaylists.length) sources.push("youtube");

    // Cross-map YouTube songs -> JioSaavn fastPaths so tapping plays L3 320k in ~150ms!
    let mergedSongs: SearchRow[] = [];
    if (ySongs.length) {
      const fastSet = new Set<string>();
      for (const row of ySongs) {
        for (const s of sSongs) {
          if (!s.encryptedUrl) continue;
          if (matchesCandidate({ title: row.title, artist: row.artist, duration: row.duration }, s) >= 0.72) {
            rememberFastPath(row.id, { winner: "saavn", saavnId: s.id, latencyMs: 250 });
            fastSet.add(row.id);
            break;
          }
        }
      }
      mergedSongs = [...ySongs.filter((r) => fastSet.has(r.id)), ...ySongs.filter((r) => !fastSet.has(r.id))];
    }
    // Always fill with JioSaavn playable 320k tracks if YouTube is sparse/blocked!
    for (const s of sSongs) {
      const id = syntheticId("sv", s.id);
      if (s.encryptedUrl) rememberFastPath(id, { winner: "saavn", saavnId: s.id, latencyMs: 250 });
      mergedSongs.push({
        id,
        title: s.title.slice(0, 200),
        artist: s.artist.slice(0, 120),
        coverUrl: safeCover(s.coverUrl),
        duration: s.duration,
        album: s.album,
        year: s.year,
        source: "saavn",
      });
    }
    if (dzVal) mergedSongs.push(...dzVal.songs);

    const saavnArtists: SearchRow[] = (auto?.artists ?? []).map((a) => {
      const sid = syntheticId("sv", a.id);
      rememberArtistHint(sid, { provider: "saavn", rawId: a.id, name: a.title });
      return {
        id: sid,
        title: a.title,
        artist: a.subtitle || "Artist",
        coverUrl: safeCover(a.coverUrl),
        kind: "artist",
        source: "saavn",
      };
    });
    const saavnAlbums: SearchRow[] = (auto?.albums ?? []).map((a) => ({
      id: syntheticId("sv", a.id),
      title: a.title,
      artist: a.subtitle || "Album",
      coverUrl: safeCover(a.coverUrl),
      year: a.year,
      kind: "album",
      source: "saavn",
    }));
    const saavnPlaylists: SearchRow[] = (auto?.playlists ?? []).map((p) => ({
      id: syntheticId("sv", p.id),
      title: p.title,
      artist: p.subtitle || "Playlist",
      coverUrl: safeCover(p.coverUrl),
      kind: "playlist",
      source: "saavn",
    }));

    // Prefer real navigable entities with real photos (Deezer 500x500 artist portraits
    // beat JioSaavn's default placeholder icon when YouTube is absent or blocked).
    const songs = dedupRows(mergedSongs, 16);
    const artists = dedupRows([...yArtists, ...(dzVal?.artists ?? []), ...saavnArtists], 10);
    const albums = dedupRows([...yAlbums, ...saavnAlbums, ...(dzVal?.albums ?? [])], 12);
    const eps = dedupRows(yEps, 10);
    const playlists = dedupRows([...yPlaylists, ...saavnPlaylists, ...(dzVal?.playlists ?? [])], 10);
    const podcasts = dedupRows(yPodcasts, 8);

    const suggestionPool = new Set<string>();
    for (const s of ytSugg.status === "fulfilled" ? ytSugg.value : []) {
      if (s?.trim()) suggestionPool.add(s.trim());
    }
    for (const item of [...(auto?.topQuery ?? []), ...(auto?.songs ?? []).slice(0, 3), ...(auto?.artists ?? []).slice(0, 2)]) {
      if (item.title?.trim()) suggestionPool.add(item.title.trim());
    }

    const result: UnifiedSearchResult = {
      query: trimmed,
      topResult: classifyTopResult(trimmed, { songs, artists, albums, eps, playlists, podcasts }),
      songs,
      artists,
      albums,
      eps,
      playlists,
      podcasts,
      suggestions: [...suggestionPool].slice(0, 6),
      sources,
      degraded: !sources.includes("youtube") && sources.length > 0,
    };
    if (sources.length) searchCache.set(cacheKey, result);
    return result;
  };

  if (cached?.stale) {
    void coalesce("all:" + cacheKey, work).catch(() => {});
    return { ...cached.value, degraded: true };
  }
  try {
    return await coalesce("all:" + cacheKey, work);
  } catch {
    return { query: trimmed, songs: [], artists: [], albums: [], eps: [], playlists: [], podcasts: [], suggestions: [], sources: [], degraded: true };
  }
}

export async function searchSuggestions(
  query: string,
  ytSuggest?: (q: string) => Promise<string[]>,
): Promise<string[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const key = "sug:" + canonicalQueryKey(trimmed);
  const { value } = await suggestCache.swr(key, async () => {
    const abort = AbortSignal.timeout(2200);
    const [auto, yt] = await Promise.allSettled([
      saavnAutocomplete(trimmed, abort),
      ytSuggest ? ytSuggest(trimmed) : Promise.resolve([]),
    ]);
    const seen = new Set<string>();
    const out: string[] = [];
    const push = (val?: string) => {
      const s = val?.trim();
      if (!s) return;
      const norm = cleanText(s);
      if (!norm || seen.has(norm)) return;
      seen.add(norm);
      out.push(s.slice(0, 80));
    };
    if (yt.status === "fulfilled") yt.value.forEach(push);
    if (auto.status === "fulfilled") {
      auto.value.topQuery.forEach((x) => push(x.title));
      auto.value.songs.slice(0, 4).forEach((x) => push(x.title));
      auto.value.artists.slice(0, 2).forEach((x) => push(x.title));
    }
    return out.slice(0, 6);
  });
  return value;
}

export function clearHyperSearchCaches() {
  searchCache.clear();
  suggestCache.clear();
}
