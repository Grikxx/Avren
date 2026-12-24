// Shared client-side metadata callers using the on-device proxy on Desktop/Android
// (0ms Render hop, $0 Render bandwidth). Zero external dependencies.
import {
  decodeHtmlEntities,
  upgradeAppleArt,
  normalizeText,
  matchesEdition,
  registerCanonicalCover,
  registerArtistPortrait,
} from "./canonical";

export function hasLocalMetaBridge(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("AvrenLocal/");
}

export function upgradeSaavnCover(raw = ""): string {
  const s = raw
    .trim()
    .replace(/^http:\/\//i, "https://")
    .replace(/(?:50x50|150x150)(?=\.(?:jpg|jpeg|png|webp))/i, "500x500");
  return s.startsWith("https://c.saavncdn.com/") || s.startsWith("https://c.sop.saavncdn.com/")
    ? s
    : "/art/records.jpg";
}

export type ClientSaavnTrack = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  year?: string;
  duration: number;
  coverUrl: string;
  encUrl?: string;
  playCount?: number;
  language?: string;
};

type RawSaavn = {
  id?: string;
  title?: string;
  song?: string;
  primary_artists?: string;
  singers?: string;
  album?: string;
  duration?: string | number;
  encrypted_media_url?: string;
  play_count?: string | number;
  language?: string;
  year?: string;
  image?: string;
  more_info?: {
    duration?: string | number;
    album?: string;
    encrypted_media_url?: string;
    artistMap?: { primary_artists?: { name?: string }[] };
  };
};

export function parseSaavnItem(raw: RawSaavn): ClientSaavnTrack | undefined {
  const titleRaw = raw?.title || raw?.song || "";
  if (!raw?.id || !titleRaw) return;
  const seenA = new Set<string>();
  const v4Artists = (raw.more_info?.artistMap?.primary_artists ?? [])
    .map((a) => decodeHtmlEntities(a?.name || "").trim())
    .filter((name) => {
      const k = normalizeText(name);
      if (!k || seenA.has(k)) return false;
      seenA.add(k);
      return true;
    });
  const artist =
    v4Artists.join(", ") ||
    decodeHtmlEntities(raw.primary_artists || raw.singers || "").trim() ||
    "Unknown";
  const dur = Math.max(0, Math.round(Number(raw.more_info?.duration ?? raw.duration) || 0));
  const alb = raw.more_info?.album || raw.album;
  const pc = Number(raw.play_count);
  return {
    id: String(raw.id),
    title: decodeHtmlEntities(titleRaw).trim(),
    artist,
    album: alb ? decodeHtmlEntities(alb).trim() : undefined,
    year: raw.year ? String(raw.year) : undefined,
    duration: dur,
    coverUrl: upgradeSaavnCover(String(raw.image || "")),
    encUrl: raw.more_info?.encrypted_media_url || raw.encrypted_media_url || undefined,
    playCount: Number.isFinite(pc) && pc > 0 ? pc : undefined,
    language: raw.language ? String(raw.language).toLowerCase() : undefined,
  };
}

export async function saavnCall<T = unknown>(
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<T | undefined> {
  if (!hasLocalMetaBridge()) return;
  const qs = new URLSearchParams({ _format: "json", _marker: "0", ...params });
  try {
    const res = await fetch("/__avren/meta/saavn?" + qs.toString(), {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4500)]) : AbortSignal.timeout(4500),
      cache: "default",
    });
    if (!res.ok) return;
    return (await res.json()) as T;
  } catch {
    return;
  }
}

export type ClientItunesTrack = {
  trackName: string;
  artistName: string;
  collectionName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  artworkUrl600: string;
};

export async function itunesSongSearch(
  query: string,
  limit = 10,
  signal?: AbortSignal,
): Promise<ClientItunesTrack[]> {
  if (!hasLocalMetaBridge() || !query.trim()) return [];
  const qs = new URLSearchParams({ term: query.trim().slice(0, 120), entity: "song", limit: String(limit) });
  try {
    const res = await fetch("/__avren/meta/itunes?" + qs.toString(), {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3500)]) : AbortSignal.timeout(3500),
      cache: "default",
    });
    if (!res.ok) return [];
    const j = (await res.json()) as {
      results?: {
        trackName?: string;
        artistName?: string;
        collectionName?: string;
        releaseDate?: string;
        trackTimeMillis?: number;
        artworkUrl100?: string;
      }[];
    };
    return (j.results ?? []).flatMap((r) => {
      if (!r.trackName || !r.artistName || !r.artworkUrl100) return [];
      // Reject karaoke / tribute junk covers automatically!
      if (/\b(?:karaoke|originally performed by|tribute|ringtone)\b/i.test(r.trackName + " " + r.artistName)) {
        return [];
      }
      return [{
        trackName: r.trackName.trim(),
        artistName: r.artistName.trim(),
        collectionName: r.collectionName?.trim(),
        releaseDate: r.releaseDate,
        trackTimeMillis: r.trackTimeMillis,
        artworkUrl600: upgradeAppleArt(r.artworkUrl100, 600),
      }];
    });
  } catch {
    return [];
  }
}

// Strict matcher for locking a Tier 1 Apple Music studio cover onto a song.
export function matchItunesCover(
  title: string,
  artist: string,
  pool: ClientItunesTrack[],
): string | undefined {
  const nt = normalizeText(title);
  const na = normalizeText(artist.split(/,|&|\bfeat\.?\b/i)[0] || artist);
  if (!nt) return;
  for (const cand of pool) {
    if (!matchesEdition(title, cand.trackName)) continue;
    const ct = normalizeText(cand.trackName);
    const ca = normalizeText(cand.artistName.split(/,|&|\bfeat\.?\b/i)[0] || cand.artistName);
    const titleOk = ct === nt || ct.startsWith(nt) || nt.startsWith(ct);
    const artistOk = !na || !ca || ca.includes(na) || na.includes(ca);
    if (titleOk && artistOk) return cand.artworkUrl600;
  }
}

// Deterministic 11-char synthetic ID compatible with Avren's videoId regex /^[A-Za-z0-9_-]{11}$/.
// Uses fast Web Crypto-free FNV-1a double hash (sync, works everywhere in <0.01ms).
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function clientSyntheticId(prefix: "sv" | "dz" | "au" | "lc" | "ar", rawId: string): string {
  const s = prefix + ":" + rawId;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  let out = "";
  let v = (BigInt(h1) << 32n) | BigInt(h2);
  for (let i = 0; i < 8; i++) {
    out += B64[Number(v & 63n)];
    v >>= 6n;
  }
  return `${prefix}_${out}`;
}

// Persistent syntheticId -> numeric JioSaavn raw ID map so artists, albums, EPs, and playlists
// always resolve to the exact entity on-device (never guessing index 0 or hitting YouTube with sv_ IDs).
const RAW_IDS_KEY = "avren-raw-ids";
const rawIdsMap = new Map<string, string>();
let rawIdsLoaded = false;
function ensureRawIds() {
  if (rawIdsLoaded || typeof localStorage === "undefined") return;
  rawIdsLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(RAW_IDS_KEY) || "{}") as Record<string, string>;
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "string" && /^\d{1,20}$/.test(v)) rawIdsMap.set(k, v);
    }
  } catch { /* ignore */ }
}
export function rememberEntityRawId(id: string, rawId: string) {
  if (!id || !/^\d{1,20}$/.test(rawId)) return;
  ensureRawIds();
  if (rawIdsMap.size >= 1024) rawIdsMap.delete(rawIdsMap.keys().next().value!);
  rawIdsMap.set(id, rawId);
  try {
    localStorage.setItem(RAW_IDS_KEY, JSON.stringify(Object.fromEntries(rawIdsMap)));
  } catch { /* ignore quota */ }
}
export function getEntityRawId(id: string): string | undefined {
  ensureRawIds();
  return rawIdsMap.get(id);
}

type AutoNode = {
  topquery?: { data?: { id?: string; title?: string; type?: string }[] };
  artists?: { data?: { id?: string; title?: string }[] };
  albums?: { data?: { id?: string; title?: string }[] };
  playlists?: { data?: { id?: string; title?: string }[] };
};

// Strict exact-match JioSaavn artist lookup: checks autocomplete topquery + artists
// (JioSaavn puts the exact #1 artist in topquery, NOT artists.data!) then search.getArtistResults.
export async function findSaavnArtistId(artistName: string, signal?: AbortSignal): Promise<string | undefined> {
  const norm = normalizeText(artistName);
  if (!norm || !hasLocalMetaBridge()) return;
  const auto = await saavnCall<AutoNode>({ __call: "autocomplete.get", cc: "in", query: artistName.trim().slice(0, 100) }, signal);
  for (const x of [...(auto?.topquery?.data ?? []).filter((t) => t.type === "artist"), ...(auto?.artists?.data ?? [])]) {
    if (x.id && normalizeText(decodeHtmlEntities(x.title || "")) === norm) return String(x.id);
  }
  const res = await saavnCall<{ results?: { id?: string; name?: string }[] }>({
    __call: "search.getArtistResults",
    api_version: "4",
    ctx: "web64",
    p: "1",
    n: "8",
    q: artistName.trim().slice(0, 100),
  }, signal);
  const hit = (res?.results ?? []).find((a) => a?.id && normalizeText(decodeHtmlEntities(a.name || "")) === norm);
  return hit?.id ? String(hit.id) : undefined;
}

export async function findSaavnAlbumId(albumTitle: string, signal?: AbortSignal): Promise<string | undefined> {
  const stripped = albumTitle.replace(/\s+\balbum\b$/i, "").trim() || albumTitle.trim();
  const norm = normalizeText(stripped);
  if (!norm || !hasLocalMetaBridge()) return;
  const auto = await saavnCall<AutoNode>({ __call: "autocomplete.get", cc: "in", query: stripped.slice(0, 100) }, signal);
  for (const x of [...(auto?.topquery?.data ?? []).filter((t) => t.type === "album"), ...(auto?.albums?.data ?? [])]) {
    if (x.id && normalizeText(decodeHtmlEntities(x.title || "")) === norm) return String(x.id);
  }
  const res = await saavnCall<{ results?: { id?: string; title?: string }[] }>({
    __call: "search.getAlbumResults",
    api_version: "4",
    ctx: "web64",
    p: "1",
    n: "8",
    q: stripped.slice(0, 100),
  }, signal);
  const hit = (res?.results ?? []).find((a) => a?.id && normalizeText(decodeHtmlEntities(a.title || "")) === norm);
  return hit?.id ? String(hit.id) : undefined;
}

export async function findSaavnPlaylistId(title: string, signal?: AbortSignal): Promise<string | undefined> {
  const norm = normalizeText(title);
  if (!norm || !hasLocalMetaBridge()) return;
  const auto = await saavnCall<AutoNode>({ __call: "autocomplete.get", cc: "in", query: title.trim().slice(0, 100) }, signal);
  for (const x of [...(auto?.topquery?.data ?? []).filter((t) => t.type === "playlist"), ...(auto?.playlists?.data ?? [])]) {
    if (x.id && normalizeText(decodeHtmlEntities(x.title || "")) === norm) return String(x.id);
  }
  const res = await saavnCall<{ results?: { id?: string; title?: string }[] }>({
    __call: "search.getPlaylistResults",
    api_version: "4",
    ctx: "web64",
    p: "1",
    n: "8",
    q: title.trim().slice(0, 100),
  }, signal);
  const hit = (res?.results ?? []).find((p) => p?.id && normalizeText(decodeHtmlEntities(p.title || "")) === norm);
  return hit?.id ? String(hit.id) : undefined;
}

function toClientTrack(s: ClientSaavnTrack, fallbackAlbum?: string) {
  registerCanonicalCover(s.title, s.artist, s.coverUrl, 2, {
    saavnId: s.id,
    encUrl: s.encUrl,
    lang: s.language,
    playCount: s.playCount,
  });
  return {
    id: clientSyntheticId("sv", s.id),
    title: s.title.slice(0, 200),
    artist: s.artist.slice(0, 120),
    coverUrl: s.coverUrl,
    duration: s.duration,
    album: s.album || fallbackAlbum,
    source: "saavn" as const,
  };
}

export async function deviceArtistPage(
  id: string,
  nameHint?: string,
  rawIdOverride?: string,
  signal?: AbortSignal,
) {
  if (!hasLocalMetaBridge()) return;
  const isSv = id.startsWith("sv_");
  let rawId = rawIdOverride || getEntityRawId(id);
  const resolvedByName = !rawId;
  if (!rawId && nameHint && (isSv || !/^UC[\w-]{22}$/.test(id))) {
    rawId = await findSaavnArtistId(nameHint, signal);
  }
  if (!rawId) return;
  const data = await saavnCall<{
    artistId?: string;
    name?: string;
    image?: string;
    bio?: string;
    topSongs?: RawSaavn[] | { songs?: RawSaavn[] };
    topAlbums?:
      | { albumid?: string; id?: string; title?: string; album?: string; name?: string; year?: string; image?: string; imageUrl?: string; numSongs?: number | string }[]
      | { albums?: { albumid?: string; id?: string; title?: string; album?: string; name?: string; year?: string; image?: string; imageUrl?: string; numSongs?: number | string }[] };
    similarArtists?: { id?: string; name?: string; image_url?: string; image?: string }[];
  }>({
    __call: "artist.getArtistPageDetails",
    artistId: rawId,
    n_song: "25",
    n_album: "20",
  }, signal);
  if (!data) return;
  const name = decodeHtmlEntities(data.name || nameHint || "").trim();
  if (resolvedByName && nameHint && name && normalizeText(name) !== normalizeText(nameHint)) return;
  const coverRaw = upgradeSaavnCover(String(data.image || ""));
  const coverUrl = coverRaw !== "/art/records.jpg" ? coverRaw : undefined;
  if (coverUrl && name) registerArtistPortrait(name, coverUrl);
  const rawSongs = Array.isArray(data.topSongs) ? data.topSongs : data.topSongs?.songs ?? [];
  const rawAlbums = Array.isArray(data.topAlbums) ? data.topAlbums : data.topAlbums?.albums ?? [];
  const tracks = rawSongs.flatMap((r) => {
    const p = parseSaavnItem(r);
    return p ? [toClientTrack(p)] : [];
  });
  const albums = rawAlbums.flatMap((a) => {
    const aid = a.albumid || a.id;
    const rawTitle = a.title || a.album || a.name;
    if (!aid || !rawTitle) return [];
    const sid = clientSyntheticId("sv", String(aid));
    rememberEntityRawId(sid, String(aid));
    const count = Number(a.numSongs);
    const kind: "album" | "ep" | "single" =
      Number.isFinite(count) && count > 0
        ? count <= 2
          ? "single"
          : count <= 6
            ? "ep"
            : "album"
        : "album";
    return [{
      id: sid,
      title: decodeHtmlEntities(rawTitle).trim(),
      coverUrl: upgradeSaavnCover(String(a.imageUrl || a.image || "")),
      year: a.year ? String(a.year) : undefined,
      kind,
    }];
  });
  const relatedArtists = (data.similarArtists ?? []).flatMap((a) => {
    if (!a?.id || !a?.name) return [];
    const sid = clientSyntheticId("sv", String(a.id));
    rememberEntityRawId(sid, String(a.id));
    return [{
      id: sid,
      name: decodeHtmlEntities(a.name).trim(),
      coverUrl: upgradeSaavnCover(String(a.image_url || a.image || "")),
      source: "saavn" as const,
    }];
  });
  let description: string | undefined;
  if (typeof data.bio === "string" && data.bio.trim()) {
    try {
      const parsed = JSON.parse(data.bio) as { text?: string }[];
      if (Array.isArray(parsed)) description = parsed.map((p) => p?.text || "").join("\n").trim().slice(0, 600) || undefined;
    } catch {
      description = data.bio.trim().slice(0, 600);
    }
  }
  if (!tracks.length && !albums.length && !name) return;
  return { name: name || "Artist", coverUrl, description, tracks, albums, relatedArtists };
}

export async function deviceAlbumPage(
  id: string,
  titleHint?: string,
  rawIdOverride?: string,
  signal?: AbortSignal,
) {
  if (!hasLocalMetaBridge()) return;
  let rawId = rawIdOverride || getEntityRawId(id);
  if (!rawId && titleHint) rawId = await findSaavnAlbumId(titleHint, signal);
  if (!rawId) return;
  const data = await saavnCall<{
    title?: string;
    name?: string;
    songs?: RawSaavn[];
    list?: RawSaavn[];
  }>({ __call: "content.getAlbumDetails", albumid: rawId }, signal);
  const rawSongs = Array.isArray(data?.songs) ? data!.songs : Array.isArray(data?.list) ? data!.list : [];
  if (!rawSongs.length) return;
  const title = decodeHtmlEntities(data?.title || data?.name || titleHint || "Album").trim();
  const tracks = rawSongs.flatMap((r) => {
    const p = parseSaavnItem(r);
    return p ? [toClientTrack(p, title)] : [];
  });
  if (!tracks.length) return;
  const kind: "single" | "ep" | "album" = tracks.length <= 2 ? "single" : tracks.length <= 6 ? "ep" : "album";
  return { id, name: title, source: id, kind: kind === "album" ? undefined : kind, tracks };
}

export async function devicePlaylistPage(
  id: string,
  titleHint?: string,
  rawIdOverride?: string,
  signal?: AbortSignal,
) {
  if (!hasLocalMetaBridge()) return;
  let rawId = rawIdOverride || getEntityRawId(id);
  if (!rawId && titleHint) rawId = await findSaavnPlaylistId(titleHint, signal);
  if (!rawId) return;
  const data = await saavnCall<{
    listname?: string;
    title?: string;
    songs?: RawSaavn[];
    list?: RawSaavn[];
  }>({ __call: "playlist.getDetails", listid: rawId }, signal);
  const rawSongs = Array.isArray(data?.songs) ? data!.songs : Array.isArray(data?.list) ? data!.list : [];
  if (!rawSongs.length) return;
  const title = decodeHtmlEntities(data?.listname || data?.title || titleHint || "Playlist").trim();
  const tracks = rawSongs.flatMap((r) => {
    const p = parseSaavnItem(r);
    return p ? [toClientTrack(p)] : [];
  });
  if (!tracks.length) return;
  return { id, name: title, source: id, tracks };
}
