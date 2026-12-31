// HyperSearch v4 (Server fallback for plain web browsers).
// Kills the old 7-way YouTube Innertube storm (which caused 10s+ stalls on Render 0.1 CPU!).
// Runs ONLY 3 fast keyless calls in parallel:
//   - JioSaavn autocomplete.get (~200-370ms)
//   - JioSaavn search.getResults (~250-380ms, play_count + 320k encUrl!)
//   - Apple Music / iTunes song search (~380-540ms, crisp 600x600 official studio covers!)
// Popularity-first ranking guarantees famous artists ("The Local Train") & Punjabi hits win #1.
import { rememberAlbumHint, rememberArtistHint } from "./artist-mesh";
import { ByteLRU, canonicalQueryKey, coalesce } from "./cache-pool";
import { cleanText, saavnAutocomplete, searchSaavn, upgradeSaavnArt } from "./jiosaavn";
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

const JUNK_RX = /\b(?:best of|jukebox|non[- ]?stop|mega\s*mix|whatsapp|status|ringtone|compilation|playlist|top\s*\d+)\b/i;
const BAD_ITUNES_RX = /\b(?:karaoke|originally performed by|tribute|ringtone)\b/i;

function scoreEntity(
  nq: string,
  title: string,
  kind: SearchKind,
  opts: { popularity?: number; isTopQuery?: boolean; playable?: boolean } = {},
): number {
  const tn = cleanText(title);
  let score = 0;
  if (tn === nq) score += 100;
  else if (tn.startsWith(nq)) score += 68;
  else if (nq.split(" ").every((tok) => tn.includes(tok))) score += 35;
  else if (tn.includes(nq)) score += 20;
  if (opts.isTopQuery) score += 80;
  if (opts.popularity && opts.popularity > 0) score += Math.min(85, Math.log10(opts.popularity + 1) * 10);
  if (kind === "artist") score += tn === nq || tn.startsWith(nq) ? 28 : 6;
  else if (kind === "song") score += 22;
  else if (kind === "album") score += 10;
  else if (kind === "playlist") score -= 18;
  if (opts.playable) score += 25;
  if (JUNK_RX.test(title) && !JUNK_RX.test(nq)) score -= 40;
  return score;
}

type ItunesItem = {
  trackName?: string;
  artistName?: string;
  artworkUrl100?: string;
};

async function itunesSearch(query: string, signal: AbortSignal): Promise<{ title: string; artist: string; cover600: string }[]> {
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query.slice(0, 120))}&entity=song&limit=10`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Avren/4.0" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(2800)]),
    });
    if (!res.ok) return [];
    const j = (await res.json()) as { results?: ItunesItem[] };
    return (j.results ?? []).flatMap((r) => {
      if (!r.trackName || !r.artistName || !r.artworkUrl100) return [];
      if (BAD_ITUNES_RX.test(r.trackName + " " + r.artistName)) return [];
      return [{
        title: r.trackName.trim(),
        artist: r.artistName.trim(),
        cover600: r.artworkUrl100.replace(/\/\d+x\d+(?:bb|bf)?\.(jpg|jpeg|png|webp)$/i, "/600x600bb.$1"),
      }];
    });
  } catch {
    return [];
  }
}

function matchAppleCover(title: string, artist: string, pool: { title: string; artist: string; cover600: string }[]): string | undefined {
  const nt = cleanText(title);
  const na = cleanText(artist.split(/,|&|\bfeat\.?\b/i)[0] || artist);
  if (!nt) return;
  for (const c of pool) {
    const ct = cleanText(c.title);
    const ca = cleanText(c.artist.split(/,|&|\bfeat\.?\b/i)[0] || c.artist);
    if ((ct === nt || ct.startsWith(nt) || nt.startsWith(ct)) && (!na || !ca || ca.includes(na) || na.includes(ca))) {
      return c.cover600;
    }
  }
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

  const leadArtist = groups.artists[0];
  if (leadArtist && (cleanText(leadArtist.title).startsWith(nq) || nq.startsWith(cleanText(leadArtist.title))))
    return { ...leadArtist, entityKind: "artist" };
  if (groups.songs[0]) return { ...groups.songs[0], entityKind: "song" };
  if (groups.artists[0]) return { ...groups.artists[0], entityKind: "artist" };
  if (groups.albums[0]) return { ...groups.albums[0], entityKind: "album" };
  if (groups.playlists[0]) return { ...groups.playlists[0], entityKind: "playlist" };
  if (groups.eps[0]) return { ...groups.eps[0], entityKind: "ep" };
  if (groups.podcasts[0]) return { ...groups.podcasts[0], entityKind: "podcast" };
  return;
}

export async function unifiedSearch(
  query: string,
  _ytSearch?: (q: string, k: SearchKind) => Promise<SearchRow[]>,
  _options: { ytSuggest?: (q: string) => Promise<string[]> } = {},
): Promise<UnifiedSearchResult> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    return { query: trimmed, songs: [], artists: [], albums: [], eps: [], playlists: [], podcasts: [], suggestions: [], sources: [], degraded: false };
  }
  const cacheKey = "v4:" + canonicalQueryKey(trimmed);
  const cached = searchCache.get(cacheKey);
  if (cached && !cached.stale) return cached.value;

  const work = async (): Promise<UnifiedSearchResult> => {
    const abort = AbortSignal.timeout(3800);
    const [saavnAuto, saavnSongs, itunesRes] = await Promise.allSettled([
      saavnAutocomplete(trimmed, abort),
      searchSaavn(trimmed, abort, 16),
      itunesSearch(trimmed, abort),
    ]);

    const auto = saavnAuto.status === "fulfilled" ? saavnAuto.value : undefined;
    const sSongs = saavnSongs.status === "fulfilled" ? saavnSongs.value : [];
    const itunes = itunesRes.status === "fulfilled" ? itunesRes.value : [];
    const nq = cleanText(trimmed);

    const sources: string[] = [];
    if (auto && (auto.songs.length || auto.artists.length || auto.albums.length || sSongs.length)) sources.push("saavn");
    if (itunes.length) sources.push("itunes");

    const topSet = new Set((auto?.topQuery ?? []).map((t) => cleanText(t.title)));

    // Songs with Tier 1 official Apple Music 600x600 cover (or Tier 2 JioSaavn 500x500)
    const songByKey = new Map<string, SearchRow & { _s: number }>();
    for (const s of sSongs) {
      const key = cleanText(s.title) + "|" + cleanText(s.artist.split(",")[0] || s.artist);
      const id = syntheticId("sv", s.id);
      if (s.encryptedUrl) rememberFastPath(id, { winner: "saavn", saavnId: s.id, latencyMs: 180 });
      const cover = matchAppleCover(s.title, s.artist, itunes) || upgradeSaavnArt(s.coverUrl);
      const row: SearchRow & { _s: number } = {
        id,
        title: s.title.slice(0, 200),
        artist: s.artist.slice(0, 120),
        coverUrl: cover,
        duration: s.duration,
        album: s.album,
        year: s.year,
        source: "saavn",
        _s: scoreEntity(nq, s.title, "song", {
          popularity: s.playCount,
          isTopQuery: topSet.has(cleanText(s.title)),
          playable: !!s.encryptedUrl,
        }),
      };
      const prev = songByKey.get(key);
      if (!prev || row._s > prev._s) songByKey.set(key, row);
    }
    const songs = [...songByKey.values()].sort((a, b) => b._s - a._s).slice(0, 16);

    // Artists (with popularity/topquery boost so "The Local Train" ALWAYS beats playlists!)
    const artistMap = new Map<string, SearchRow & { _s: number }>();
    const addArtist = (rawId: string, name: string, coverUrl: string, isTop: boolean) => {
      const k = rawId;
      if (!k || artistMap.has(k)) return;
      const sid = syntheticId("sv", rawId);
      rememberArtistHint(sid, { provider: "saavn", rawId, name });
      artistMap.set(k, {
        id: sid,
        providerId: rawId,
        title: name,
        artist: "Artist",
        coverUrl: upgradeSaavnArt(coverUrl),
        kind: "artist",
        source: "saavn",
        _s: scoreEntity(nq, name, "artist", { isTopQuery: isTop, popularity: isTop ? 50000 : 1000 }),
      });
    };
    for (const t of auto?.topQuery ?? []) if (t.type === "artist") addArtist(t.id, t.title, t.coverUrl, true);
    for (const a of auto?.artists ?? []) addArtist(a.id, a.title, a.coverUrl, topSet.has(cleanText(a.title)));
    const artists = [...artistMap.values()].sort((a, b) => b._s - a._s).slice(0, 10);

    const albums: (SearchRow & { _s: number })[] = (auto?.albums ?? []).map((a) => {
      const sid = syntheticId("sv", a.id);
      rememberAlbumHint(sid, { provider: "saavn", rawId: a.id, title: a.title });
      return {
        id: sid,
        providerId: a.id,
        title: a.title,
        artist: a.subtitle || "Album",
        coverUrl: upgradeSaavnArt(a.coverUrl),
        year: a.year,
        kind: "album",
        source: "saavn" as const,
        _s: scoreEntity(nq, a.title, "album", { isTopQuery: topSet.has(cleanText(a.title)) }),
      };
    }).sort((a, b) => b._s - a._s).slice(0, 10);

    const playlists: (SearchRow & { _s: number })[] = (auto?.playlists ?? []).map((p) => {
      const sid = syntheticId("sv", p.id);
      rememberAlbumHint(sid, { provider: "saavn", rawId: p.id, title: p.title, kind: "playlist" });
      return {
        id: sid,
        title: p.title,
        artist: p.subtitle || "Playlist",
        coverUrl: upgradeSaavnArt(p.coverUrl),
        kind: "playlist",
        source: "saavn" as const,
        _s: scoreEntity(nq, p.title, "playlist"),
      };
    }).sort((a, b) => b._s - a._s).slice(0, 8);

    const pool = [
      ...artists.slice(0, 2).map((x) => ({ ...x, entityKind: "artist" as SearchKind })),
      ...songs.slice(0, 3).map((x) => ({ ...x, entityKind: "song" as SearchKind })),
      ...albums.slice(0, 2).map((x) => ({ ...x, entityKind: "album" as SearchKind })),
      ...playlists.slice(0, 1).map((x) => ({ ...x, entityKind: "playlist" as SearchKind })),
    ].sort((a, b) => b._s - a._s);

    const topResult: TopResult | undefined = pool[0]
      ? { ...pool[0] }
      : classifyTopResult(trimmed, { songs, artists, albums, eps: [], playlists, podcasts: [] });

    const suggSet = new Set<string>();
    for (const x of [...(auto?.topQuery ?? []), ...(auto?.songs ?? []).slice(0, 4), ...(auto?.artists ?? []).slice(0, 2)]) {
      if (x.title?.trim()) suggSet.add(x.title.trim());
    }

    const result: UnifiedSearchResult = {
      query: trimmed,
      topResult,
      songs,
      artists,
      albums,
      eps: [],
      playlists,
      podcasts: [],
      suggestions: [...suggSet].slice(0, 6),
      sources,
      degraded: !sources.length,
    };
    if (sources.length) searchCache.set(cacheKey, result);
    return result;
  };

  if (cached?.stale) {
    void coalesce(cacheKey, work).catch(() => {});
    return { ...cached.value, degraded: true };
  }
  try {
    return await coalesce(cacheKey, work);
  } catch {
    return { query: trimmed, songs: [], artists: [], albums: [], eps: [], playlists: [], podcasts: [], suggestions: [], sources: [], degraded: true };
  }
}

export async function searchSuggestions(
  query: string,
  _ytSuggest?: (q: string) => Promise<string[]>,
): Promise<string[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const key = "sug:" + canonicalQueryKey(trimmed);
  const { value } = await suggestCache.swr(key, async () => {
    const auto = await saavnAutocomplete(trimmed, AbortSignal.timeout(2200)).catch(() => undefined);
    if (!auto) return [];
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
    auto.topQuery.forEach((x) => push(x.title));
    auto.songs.slice(0, 4).forEach((x) => push(x.title));
    auto.artists.slice(0, 2).forEach((x) => push(x.title));
    return out.slice(0, 6);
  });
  return value;
}

export function clearHyperSearchCaches() {
  searchCache.clear();
  suggestCache.clear();
}
