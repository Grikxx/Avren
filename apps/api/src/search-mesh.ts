// Architecture 4 Multi-Provider Search Mesh:
// Runs JioSaavn + Deezer + YouTube Music in parallel with Promise.allSettled.
// Never returns 503 if YouTube fails or gets blocked on cloud/datacenter IPs!
import { createHash } from "node:crypto";
import { rememberAlbumHint, rememberArtistHint } from "./artist-mesh";
import { cleanText, matchesCandidate, searchSaavn } from "./jiosaavn";
import { rememberFastPath } from "./mesh-router";
import { HttpError } from "./http-error";

export type SearchKind = "song" | "album" | "artist" | "playlist" | "ep" | "podcast";

export type SearchRow = {
  providerId?: string;
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  duration?: number;
  album?: string;
  kind?: string;
  year?: string;
  artistId?: string;
  artists?: { name: string; id?: string }[];
  albumId?: string;
  playCount?: string;
  source?: "youtube" | "saavn" | "deezer";
};

// Generates a valid deterministic 11-char ID matching /^[A-Za-z0-9_-]{11}$/
// so non-YouTube fallback tracks stay 100% compatible with Avren's DB, sync,
// queues, likes, sharing, and playback schemas.
export function syntheticId(prefix: "sv" | "au" | "dz", rawId: string): string {
  const hash = createHash("sha256").update(prefix + ":" + rawId).digest("base64url").slice(0, 8);
  return `${prefix}_${hash}`;
}

export function isSyntheticId(id: string): boolean {
  return /^(?:sv|au|dz|lc|ar)_[\w-]{8}$/.test(id);
}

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

async function searchDeezer(query: string, kind: SearchKind, signal?: AbortSignal): Promise<SearchRow[]> {
  if (kind === "podcast" || kind === "ep") return [];
  const path =
    kind === "artist"
      ? "search/artist"
      : kind === "album"
        ? "search/album"
        : kind === "playlist"
          ? "search/playlist"
          : "search";
  const url = new URL("https://api.deezer.com/" + path);
  url.searchParams.set("q", query.trim().slice(0, 120));
  url.searchParams.set("limit", "15");
  const deadline = AbortSignal.timeout(3500);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Avren/2.2" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: {
        id?: number;
        title?: string;
        name?: string;
        duration?: number;
        artist?: { name?: string };
        user?: { name?: string };
        album?: { title?: string; cover_big?: string; cover_xl?: string };
        cover_big?: string;
        picture_big?: string;
      }[];
    };
    return (data.data ?? []).flatMap((item) => {
      const title = (item.title || item.name || "").trim();
      if (!item.id || !title) return [];
      const artist = item.artist?.name || item.user?.name || (kind === "artist" ? title : "Deezer");
      const cover = item.album?.cover_big || item.cover_big || item.picture_big;
      const sid = syntheticId("dz", String(item.id));
      if (kind === "album") rememberAlbumHint(sid, { provider: "deezer", rawId: String(item.id), title });
      if (kind === "artist") rememberArtistHint(sid, { provider: "deezer", rawId: String(item.id), name: title });
      return [
        {
          id: sid,
          providerId: String(item.id),
          title: title.slice(0, 200),
          artist: artist.slice(0, 120),
          coverUrl: safeArt(cover),
          ...(kind === "song" ? { duration: Math.max(0, Math.round(Number(item.duration) || 0)), album: item.album?.title } : { kind }),
          source: "deezer" as const,
        },
      ];
    });
  } catch {
    return [];
  }
}

export async function searchMesh(
  query: string,
  kind: SearchKind,
  ytSearch: (q: string, k: SearchKind) => Promise<SearchRow[]>,
  options: { saavn?: typeof searchSaavn; deezer?: typeof searchDeezer } = {},
): Promise<SearchRow[]> {
  const runSaavn = options.saavn ?? searchSaavn;
  const runDeezer = options.deezer ?? searchDeezer;

  // Fire all 3 independent providers in parallel; none can crash the others.
  const [ytSettled, saavnSettled, deezerSettled] = await Promise.allSettled([
    ytSearch(query, kind),
    kind === "song" ? runSaavn(query, AbortSignal.timeout(3000), 15) : Promise.resolve([]),
    kind === "song" || kind === "artist" || kind === "album" || kind === "playlist"
      ? runDeezer(query, kind, AbortSignal.timeout(3000))
      : Promise.resolve([]),
  ]);

  const ytRows = ytSettled.status === "fulfilled" ? ytSettled.value : [];
  const saavnHits = saavnSettled.status === "fulfilled" ? saavnSettled.value : [];
  const deezerRows = deezerSettled.status === "fulfilled" ? deezerSettled.value : [];

  if (!ytRows.length && !saavnHits.length && !deezerRows.length) {
    if (ytSettled.status === "rejected" && saavnSettled.status === "rejected" && deezerSettled.status === "rejected") {
      throw new HttpError(502, "Music search is temporarily unavailable. Please try again.");
    }
    return [];
  }

  // Case 1: YouTube succeeded — fuse, cross-map fastPath IDs, float JioSaavn hits to top.
  if (ytRows.length) {
    if (kind !== "song" || !saavnHits.length) return ytRows;
    const fastSet = new Set<string>();
    const matchedSaavn = new Set<string>();
    for (const row of ytRows) {
      for (const s of saavnHits) {
        if (!s.encryptedUrl) continue;
        if (matchesCandidate({ title: row.title, artist: row.artist, duration: row.duration }, s) >= 0.72) {
          rememberFastPath(row.id, { winner: "saavn", saavnId: s.id, latencyMs: 250 });
          fastSet.add(row.id);
          matchedSaavn.add(s.id);
          break;
        }
      }
    }
    const fastYt = ytRows.filter((r) => fastSet.has(r.id));
    const restYt = ytRows.filter((r) => !fastSet.has(r.id));
    return [...fastYt, ...restYt];
  }

  // Case 2: YouTube is down/blocked (e.g. datacenter IP 403/503) —
  // return instant playable JioSaavn (+ Deezer fill) with ZERO errors!
  const merged: SearchRow[] = [];
  const seen = new Set<string>();
  const addUnique = (row: SearchRow) => {
    const key = cleanText(row.artist) + "|" + cleanText(row.title);
    if (!key || seen.has(key)) return;
    seen.add(key);
    merged.push(row);
  };

  for (const s of saavnHits) {
    const id = syntheticId("sv", s.id);
    if (s.encryptedUrl) rememberFastPath(id, { winner: "saavn", saavnId: s.id, latencyMs: 250 });
    addUnique({
      id,
      title: s.title.slice(0, 200),
      artist: s.artist.slice(0, 120),
      coverUrl: safeArt(s.coverUrl),
      duration: s.duration,
      album: s.album,
      year: s.year,
      source: "saavn",
    });
  }

  for (const d of deezerRows) addUnique(d);
  return merged.slice(0, 24);
}
