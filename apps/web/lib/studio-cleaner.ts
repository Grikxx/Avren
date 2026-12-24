// On-Device YouTube-Video-to-Studio-Song Cleaner & Studio Track Matcher.
// Runs 100% locally on Desktop/Android (0% Render load, $0 Render bandwidth!).
// Strips YouTube junk ("(Official Video) | T-Series", "4K", "VEVO", "- Topic"),
// matches against JioSaavn (320k instant M4A) + iTunes (600x600 official studio cover),
// and locks the encUrl + cover into L2 CanonicalArtworkRegistry.
import type { Track } from "./catalog";
import {
  cleanArtistName,
  cleanStudioTitle,
  matchesEdition,
  normalizeText,
  registerCanonicalCover,
} from "./canonical";
import {
  clientSyntheticId,
  hasLocalMetaBridge,
  itunesSongSearch,
  matchItunesCover,
  parseSaavnItem,
  saavnCall,
  type ClientSaavnTrack,
} from "./device-meta";

export function splitVideoTitle(rawTitle: string, rawArtist: string): { title: string; artist: string } {
  const cleanedArtist = cleanArtistName(rawArtist);
  let title = cleanStudioTitle(rawTitle);
  // Common YouTube video pattern: "Artist - Song Name"
  const dash = title.match(/^([^–—-]+?)\s*[-–—]\s*(.+)$/);
  if (dash && dash[1] && dash[2]) {
    const left = dash[1].trim();
    const right = dash[2].trim();
    // If rawArtist looks like a label/channel ("T-Series", "Speed Records", "VEVO") or matches left
    if (
      /\b(?:t-series|sony\s*music|zee\s*music|yrf|saregama|speed\s*records|desi\s*melodies|white\s*hill|geet\s*mp3|tips|records|music|entertainment|channel|official)\b/i.test(cleanedArtist) ||
      normalizeText(cleanedArtist).includes(normalizeText(left)) ||
      !cleanedArtist
    ) {
      return { title: right, artist: left };
    }
  }
  return { title: title || rawTitle.trim(), artist: cleanedArtist || rawArtist.trim() };
}

function tokenOverlap(a: string, b: string): number {
  const sa = new Set(a.split(" ").filter(Boolean));
  const sb = new Set(b.split(" ").filter(Boolean));
  if (!sa.size || !sb.size) return 0;
  let common = 0;
  for (const t of sa) if (sb.has(t)) common++;
  return common / Math.max(sa.size, sb.size);
}

function matchScore(
  q: { title: string; artist: string; duration?: number },
  cand: ClientSaavnTrack,
): number {
  if (!matchesEdition(q.title, cand.title)) return 0;
  const qt = normalizeText(q.title);
  const ct = normalizeText(cand.title);
  if (!qt || !ct) return 0;
  const tScore = qt === ct ? 1 : tokenOverlap(qt, ct);
  if (tScore < 0.7) return 0;
  const qa = normalizeText(q.artist.split(",")[0] || q.artist);
  const ca = normalizeText(cand.artist.split(",")[0] || cand.artist);
  const aScore = !qa || !ca ? 0.5 : ca.includes(qa) || qa.includes(ca) ? 1 : tokenOverlap(qa, ca);
  if (qa && ca && aScore < 0.5) return 0;
  let dScore = 0.7;
  if (q.duration && q.duration > 15 && cand.duration > 15) {
    const diff = Math.abs(q.duration - cand.duration);
    if (diff > 10) return 0;
    dScore = 1 - diff / 14;
  }
  return tScore * 0.55 + aScore * 0.3 + dScore * 0.15;
}

export async function matchStudioTrackOnDevice(
  raw: { title: string; artist: string; duration?: number },
  signal?: AbortSignal,
): Promise<Track | undefined> {
  if (!hasLocalMetaBridge()) return;
  const clean = splitVideoTitle(raw.title, raw.artist);
  const query = [clean.title, clean.artist.split(",")[0]].filter(Boolean).join(" ").trim();
  if (!query) return;

  const [sRes, itunes] = await Promise.all([
    saavnCall<{ results?: Parameters<typeof parseSaavnItem>[0][] }>({
      __call: "search.getResults",
      api_version: "4",
      ctx: "web64",
      q: query.slice(0, 120),
      p: "1",
      n: "6",
    }, signal),
    itunesSongSearch(query, 4, signal),
  ]);

  const items = (sRes?.results ?? []).flatMap((r) => {
    const p = parseSaavnItem(r);
    return p?.encUrl ? [p] : [];
  });

  let best: { score: number; item: ClientSaavnTrack } | undefined;
  for (const item of items) {
    const sc = matchScore({ ...clean, duration: raw.duration }, item);
    if (sc > (best?.score ?? 0)) best = { score: sc, item };
  }
  if (!best || best.score < 0.68) return;

  const appleArt = matchItunesCover(best.item.title, best.item.artist, itunes);
  const coverUrl = appleArt || best.item.coverUrl;
  registerCanonicalCover(
    best.item.title,
    best.item.artist,
    coverUrl,
    appleArt ? 1 : 2,
    { saavnId: best.item.id, encUrl: best.item.encUrl, lang: best.item.language, playCount: best.item.playCount },
  );

  return {
    id: clientSyntheticId("sv", best.item.id),
    title: best.item.title.slice(0, 200),
    artist: best.item.artist.slice(0, 120),
    album: best.item.album,
    coverUrl,
    duration: best.item.duration,
    source: "saavn",
  };
}

// Upgrades an imported YouTube playlist array on-device (bounded concurrency = 4).
// Keeps any rare video/remix with no studio match untouched so ZERO songs are ever lost.
export async function upgradeYouTubeTracksOnDevice(
  tracks: Track[],
  onProgress?: (done: number, total: number, upgraded: number) => void,
  signal?: AbortSignal,
): Promise<{ tracks: Track[]; upgraded: number }> {
  if (!hasLocalMetaBridge() || !tracks.length) return { tracks, upgraded: 0 };
  const out = [...tracks];
  let upgraded = 0;
  let done = 0;
  const CONCURRENCY = 4;
  let nextIdx = 0;

  const worker = async () => {
    while (nextIdx < tracks.length) {
      if (signal?.aborted) return;
      const i = nextIdx++;
      const orig = tracks[i]!;
      const hit = await matchStudioTrackOnDevice(orig, signal).catch(() => undefined);
      if (hit) {
        out[i] = hit;
        upgraded++;
      }
      done++;
      onProgress?.(done, tracks.length, upgraded);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tracks.length) }, worker));
  return { tracks: out, upgraded };
}
