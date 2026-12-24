// Shared client-side metadata callers using the on-device proxy on Desktop/Android
// (0ms Render hop, $0 Render bandwidth). Zero external dependencies.
import { decodeHtmlEntities, upgradeAppleArt, normalizeText, matchesEdition } from "./canonical";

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
