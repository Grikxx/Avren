// Fast keyless Deezer metadata mesh (~554ms measured): ISRC, BPM, rank, 1000px art, related artists.
// Audio playback NEVER uses Deezer (keyless returns 30s previews only).
import { cleanText } from "./jiosaavn";
import { isHealthy, recordFailure, recordSuccess } from "./provider-health";

export type DeezerMeta = {
  deezerId: string;
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  duration: number;
  isrc?: string;
  bpm?: number;
  rank?: number;
  coverUrl?: string;
};

export type DeezerArtist = { id: string; name: string; coverUrl?: string };

const trackCache = new Map<string, { expires: number; data: DeezerMeta | null }>();
const relatedCache = new Map<string, { expires: number; data: DeezerArtist[] }>();
const TTL = 24 * 60 * 60_000;

export async function lookupDeezerTrack(
  query: { title: string; artist: string },
  signal?: AbortSignal,
): Promise<DeezerMeta | undefined> {
  const key = `${cleanText(query.artist)}|${cleanText(query.title)}`;
  if (!key || key === "|" || !isHealthy("deezer")) return;
  const cached = trackCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data ?? undefined;

  const t0 = Date.now();
  const q = `artist:"${cleanText(query.artist.split(",")[0] || query.artist)}" track:"${cleanText(query.title)}"`;
  const url = new URL("https://api.deezer.com/search");
  url.searchParams.set("q", q);
  url.searchParams.set("limit", "2");
  const deadline = AbortSignal.timeout(3000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Avren/2.1" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) {
      recordFailure("deezer");
      return;
    }
    const json = (await res.json()) as {
      data?: {
        id?: number;
        title?: string;
        duration?: number;
        rank?: number;
        artist?: { id?: number; name?: string };
        album?: { title?: string; cover_xl?: string; cover_big?: string };
      }[];
    };
    recordSuccess("deezer", Date.now() - t0);
    const hit = json.data?.[0];
    if (!hit?.id || !hit.title) {
      if (trackCache.size >= 512) trackCache.delete(trackCache.keys().next().value!);
      trackCache.set(key, { expires: Date.now() + TTL, data: null });
      return;
    }
    // Fetch full track details for ISRC + BPM when available
    const detail = await fetch(`https://api.deezer.com/track/${hit.id}`, {
      headers: { "User-Agent": "Avren/2.1" },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(2500)]) : AbortSignal.timeout(2500),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null) as { isrc?: string; bpm?: number } | null;

    const meta: DeezerMeta = {
      deezerId: String(hit.id),
      title: hit.title,
      artist: hit.artist?.name || query.artist,
      artistId: hit.artist?.id ? String(hit.artist.id) : undefined,
      album: hit.album?.title,
      duration: Number(hit.duration) || 0,
      isrc: detail?.isrc || undefined,
      bpm: detail?.bpm && detail.bpm >= 40 && detail.bpm <= 240 ? Number(detail.bpm) : undefined,
      rank: Number(hit.rank) || 0,
      coverUrl: hit.album?.cover_xl || hit.album?.cover_big,
    };
    if (trackCache.size >= 512) trackCache.delete(trackCache.keys().next().value!);
    trackCache.set(key, { expires: Date.now() + TTL, data: meta });
    return meta;
  } catch {
    if (!signal?.aborted) recordFailure("deezer");
    return;
  }
}

export async function deezerRelatedArtists(artistName: string, signal?: AbortSignal): Promise<DeezerArtist[]> {
  const key = cleanText(artistName);
  if (!key || !isHealthy("deezer")) return [];
  const cached = relatedCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;

  try {
    const searchUrl = new URL("https://api.deezer.com/search/artist");
    searchUrl.searchParams.set("q", artistName.trim().slice(0, 80));
    searchUrl.searchParams.set("limit", "1");
    const deadline = AbortSignal.timeout(3000);
    const sRes = await fetch(searchUrl, {
      headers: { "User-Agent": "Avren/2.1" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!sRes.ok) return [];
    const sData = (await sRes.json()) as { data?: { id?: number }[] };
    const artistId = sData.data?.[0]?.id;
    if (!artistId) return [];

    const rRes = await fetch(`https://api.deezer.com/artist/${artistId}/related?limit=12`, {
      headers: { "User-Agent": "Avren/2.1" },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000),
    });
    if (!rRes.ok) return [];
    const rData = (await rRes.json()) as { data?: { id?: number; name?: string; picture_big?: string }[] };
    const out = (rData.data ?? [])
      .filter((a) => a?.id && a?.name)
      .map((a) => ({ id: String(a.id), name: a.name!, coverUrl: a.picture_big }));
    if (relatedCache.size >= 256) relatedCache.delete(relatedCache.keys().next().value!);
    relatedCache.set(key, { expires: Date.now() + TTL, data: out });
    return out;
  } catch {
    return [];
  }
}
