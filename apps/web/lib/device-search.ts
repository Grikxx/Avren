// HyperSearch v4 — On-device-first, <350ms, popularity-ranked unified search.
// Runs JioSaavn (autocomplete + search.getResults) + Apple Music iTunes covers in parallel
// directly on Desktop/Android (0ms Render hop, $0 Render bandwidth, NO 7-way YT blocking!).
import {
  canonicalKey,
  decodeHtmlEntities,
  normalizeText,
  registerArtistPortrait,
  registerCanonicalCover,
} from "./canonical";
import {
  clientSyntheticId,
  hasLocalMetaBridge,
  itunesSongSearch,
  matchItunesCover,
  parseSaavnItem,
  rememberEntityRawId,
  saavnCall,
  upgradeSaavnCover,
} from "./device-meta";
import type { UnifiedRow, UnifiedSearchResponse } from "./search-client";

const JUNK_RX = /\b(?:best of|jukebox|non[- ]?stop|mega\s*mix|whatsapp|status|ringtone|compilation|playlist|top\s*\d+)\b/i;

function scoreEntity(
  queryNorm: string,
  title: string,
  kind: "artist" | "song" | "album" | "playlist",
  opts: { popularity?: number; isTopQuery?: boolean; playable?: boolean } = {},
): number {
  const tn = normalizeText(title);
  let score = 0;
  if (tn === queryNorm) score += 100;
  else if (tn.startsWith(queryNorm)) score += 68;
  else if (queryNorm.split(" ").every((tok) => tn.includes(tok))) score += 35;
  else if (tn.includes(queryNorm)) score += 20;

  if (opts.isTopQuery) score += 80;
  if (opts.popularity && opts.popularity > 0) {
    score += Math.min(85, Math.log10(opts.popularity + 1) * 10);
  }
  if (kind === "artist") score += tn === queryNorm || tn.startsWith(queryNorm) ? 28 : 6;
  else if (kind === "song") score += 22;
  else if (kind === "album") score += 10;
  else if (kind === "playlist") score -= 18;

  if (opts.playable) score += 25;
  if (JUNK_RX.test(title) && !JUNK_RX.test(queryNorm)) score -= 40;
  return score;
}

type SaavnAutoResp = {
  topquery?: { data?: { id?: string; title?: string; type?: string; image?: string; description?: string; ctr?: number; more_info?: { primary_artists?: string; singers?: string; year?: string; duration?: string | number } }[] };
  songs?: { data?: { id?: string; title?: string; image?: string; more_info?: { primary_artists?: string; singers?: string; year?: string; duration?: string | number } }[] };
  albums?: { data?: { id?: string; title?: string; image?: string; more_info?: { music?: string; year?: string } }[] };
  artists?: { data?: { id?: string; title?: string; image?: string; description?: string }[] };
  playlists?: { data?: { id?: string; title?: string; image?: string; more_info?: { username?: string } }[] };
};

export async function deviceUnifiedSearch(
  query: string,
  signal?: AbortSignal,
): Promise<UnifiedSearchResponse | undefined> {
  if (!hasLocalMetaBridge()) return;
  const trimmed = query.trim();
  if (trimmed.length < 2) return;
  const nq = normalizeText(trimmed);

  const albumQuery = trimmed.replace(/\s+\balbum\b$/i, "").trim() || trimmed;
  const [autoRes, searchRes, albumRes, itunesRes] = await Promise.allSettled([
    saavnCall<SaavnAutoResp>({ __call: "autocomplete.get", cc: "in", includeMetaTags: "1", query: trimmed.slice(0, 120) }, signal),
    saavnCall<{ results?: Parameters<typeof parseSaavnItem>[0][] }>({
      __call: "search.getResults",
      api_version: "4",
      ctx: "web64",
      q: trimmed.slice(0, 140),
      p: "1",
      n: "16",
    }, signal),
    saavnCall<{ results?: { id?: string; title?: string; image?: string; year?: string; subtitle?: string; more_info?: { music?: string; year?: string; song_count?: string | number } }[] }>({
      __call: "search.getAlbumResults",
      api_version: "4",
      ctx: "web64",
      q: albumQuery.slice(0, 120),
      p: "1",
      n: "8",
    }, signal),
    itunesSongSearch(trimmed, 10, signal),
  ]);

  const auto = autoRes.status === "fulfilled" ? autoRes.value : undefined;
  const sTracks = (searchRes.status === "fulfilled" ? searchRes.value?.results ?? [] : []).flatMap((r) => {
    const p = parseSaavnItem(r);
    return p ? [p] : [];
  });
  const sAlbums = albumRes.status === "fulfilled" ? albumRes.value?.results ?? [] : [];
  const itunes = itunesRes.status === "fulfilled" ? itunesRes.value : [];

  if (!auto && !sTracks.length && !itunes.length) return;

  const topQueryTitles = new Set((auto?.topquery?.data ?? []).map((t) => normalizeText(decodeHtmlEntities(t.title || ""))));

  // Build canonical songs (register Tier 1 Apple Music cover when strictly matched, else Tier 2 JioSaavn 500x500!)
  const songByKey = new Map<string, UnifiedRow & { _score: number }>();
  for (const s of sTracks) {
    const key = canonicalKey(s.title, s.artist);
    if (!key) continue;
    const appleArt = matchItunesCover(s.title, s.artist, itunes);
    const coverUrl = appleArt || s.coverUrl;
    registerCanonicalCover(
      s.title,
      s.artist,
      coverUrl,
      appleArt ? 1 : 2,
      { saavnId: s.id, encUrl: s.encUrl, lang: s.language, playCount: s.playCount },
    );
    const row: UnifiedRow & { _score: number } = {
      id: clientSyntheticId("sv", s.id),
      title: s.title.slice(0, 200),
      artist: s.artist.slice(0, 120),
      coverUrl,
      duration: s.duration,
      album: s.album,
      source: "saavn",
      entityKind: "song",
      _score: scoreEntity(nq, s.title, "song", {
        popularity: s.playCount,
        isTopQuery: topQueryTitles.has(normalizeText(s.title)),
        playable: !!s.encUrl,
      }),
    };
    const prev = songByKey.get(key);
    if (!prev || row._score > prev._score) songByKey.set(key, row);
  }
  const songs = [...songByKey.values()].sort((a, b) => b._score - a._score).slice(0, 16);

  // Build artists (with real Saavn artist photos registered separately!)
  const artistMap = new Map<string, UnifiedRow & { _score: number }>();
  const addArtist = (rawId: string, rawName: string, rawImg: string, isTop: boolean) => {
    const name = decodeHtmlEntities(rawName).trim();
    if (!rawId || !name) return;
    const key = normalizeText(name);
    if (!key || artistMap.has(key)) return;
    const coverUrl = upgradeSaavnCover(rawImg);
    if (coverUrl !== "/art/records.jpg") registerArtistPortrait(name, coverUrl);
    const sid = clientSyntheticId("sv", rawId);
    rememberEntityRawId(sid, String(rawId));
    artistMap.set(key, {
      id: sid,
      title: name,
      artist: "Artist",
      coverUrl,
      kind: "artist",
      entityKind: "artist",
      duration: 0,
      source: "saavn",
      _score: scoreEntity(nq, name, "artist", { isTopQuery: isTop, popularity: isTop ? 50000 : 1000 }),
    });
  };
  for (const t of auto?.topquery?.data ?? []) {
    if (t.type === "artist" && t.id && t.title) addArtist(t.id, t.title, t.image || "", true);
  }
  for (const a of auto?.artists?.data ?? []) {
    if (a.id && a.title) addArtist(a.id, a.title, a.image || "", topQueryTitles.has(normalizeText(a.title)));
  }
  const artists = [...artistMap.values()].sort((a, b) => b._score - a._score).slice(0, 10);

  // Albums (merge autocomplete + search.getAlbumResults so "karam album" finds KSHMR's KARAM too!) & playlists
  const albumMap = new Map<string, UnifiedRow & { _score: number }>();
  const addAlbum = (rawId: string, rawTitle: string, rawArtist: string, rawImg: string, year?: string) => {
    if (!rawId || !rawTitle) return;
    const title = decodeHtmlEntities(rawTitle).trim();
    const sid = clientSyntheticId("sv", rawId);
    if (albumMap.has(sid)) return;
    rememberEntityRawId(sid, String(rawId));
    albumMap.set(sid, {
      id: sid,
      title,
      artist: decodeHtmlEntities(rawArtist || "Album").trim(),
      coverUrl: upgradeSaavnCover(rawImg || ""),
      year,
      kind: "album" as const,
      entityKind: "album",
      duration: 0,
      source: "saavn" as const,
      _score: scoreEntity(normalizeText(albumQuery), title, "album", { isTopQuery: topQueryTitles.has(normalizeText(title)) }),
    });
  };
  for (const a of auto?.albums?.data ?? []) {
    if (a.id && a.title) addAlbum(a.id, a.title, a.more_info?.music || "Album", a.image || "", a.more_info?.year);
  }
  for (const a of sAlbums) {
    if (a.id && a.title) addAlbum(a.id, a.title, a.more_info?.music || a.subtitle || "Album", a.image || "", a.year || a.more_info?.year);
  }
  const albums = [...albumMap.values()].sort((a, b) => b._score - a._score).slice(0, 12);

  const playlists: (UnifiedRow & { _score: number })[] = (auto?.playlists?.data ?? []).flatMap((p) => {
    if (!p.id || !p.title) return [];
    const title = decodeHtmlEntities(p.title).trim();
    const sid = clientSyntheticId("sv", p.id);
    rememberEntityRawId(sid, String(p.id));
    return [{
      id: sid,
      title,
      artist: decodeHtmlEntities(p.more_info?.username || "Playlist").trim(),
      coverUrl: upgradeSaavnCover(p.image || ""),
      kind: "playlist" as const,
      entityKind: "playlist",
      duration: 0,
      source: "saavn" as const,
      _score: scoreEntity(nq, title, "playlist"),
    }];
  }).sort((a, b) => b._score - a._score).slice(0, 8);

  // Pick single highest-scored Top Result across all entity types (Artist "The Local Train" ALWAYS beats playlists!)
  const candidates = [...artists.slice(0, 2), ...songs.slice(0, 3), ...albums.slice(0, 2), ...playlists.slice(0, 1)];
  candidates.sort((a, b) => b._score - a._score);
  const topResult = candidates[0];

  const suggSet = new Set<string>();
  for (const x of [...(auto?.topquery?.data ?? []), ...(auto?.songs?.data ?? []).slice(0, 4), ...(auto?.artists?.data ?? []).slice(0, 2)]) {
    const t = decodeHtmlEntities(x.title || "").trim();
    if (t) suggSet.add(t);
  }

  return {
    query: trimmed,
    topResult,
    songs,
    artists,
    albums,
    eps: [],
    playlists,
    podcasts: [],
    suggestions: [...suggSet].slice(0, 6),
    sources: ["saavn", ...(itunes.length ? ["itunes"] : [])],
    degraded: false,
  };
}
