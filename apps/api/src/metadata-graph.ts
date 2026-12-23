// Public, keyless MusicBrainz metadata enricher with 1 req/sec pacing & 7-day cache.
// Never stores or sends any user IDs.
import { one, query } from "./db";
import { cleanText } from "./jiosaavn";

export type TrackMeta = {
  id: string;
  isrc?: string;
  mbid?: string;
  saavnId?: string;
  year?: number;
  tags: string[];
  bpm?: number;
  camelot?: string;
  energy?: number;
  loudness?: number;
};

const TTL = 7 * 24 * 60 * 60_000;
const mem = new Map<string, { expires: number; meta: TrackMeta }>();
let lastMbCall = 0;

async function paceMusicBrainz() {
  const waitMs = Math.max(0, 1050 - (Date.now() - lastMbCall));
  lastMbCall = Date.now() + waitMs;
  if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
}

export async function readCachedMeta(id: string): Promise<TrackMeta | undefined> {
  const cached = mem.get(id);
  if (cached && cached.expires > Date.now()) return cached.meta;
  const row = await one(
    "SELECT id, isrc, mbid, saavn_id, year, bpm, camelot, energy, loudness, tags_json, updated_at FROM track_meta WHERE id=?",
    id,
  ).catch(() => undefined);
  if (!row || Date.now() - Number(row.updated_at) > TTL) return;
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(String(row.tags_json || "[]"));
    if (Array.isArray(parsed)) tags = parsed.filter((t): t is string => typeof t === "string").slice(0, 12);
  } catch { /* ignore */ }
  const meta: TrackMeta = {
    id: String(row.id),
    isrc: row.isrc ? String(row.isrc) : undefined,
    mbid: row.mbid ? String(row.mbid) : undefined,
    saavnId: row.saavn_id ? String(row.saavn_id) : undefined,
    year: row.year != null ? Number(row.year) : undefined,
    bpm: row.bpm != null ? Number(row.bpm) : undefined,
    camelot: row.camelot ? String(row.camelot) : undefined,
    energy: row.energy != null ? Number(row.energy) : undefined,
    loudness: row.loudness != null ? Number(row.loudness) : undefined,
    tags,
  };
  if (mem.size >= 512) mem.delete(mem.keys().next().value!);
  mem.set(id, { expires: Date.now() + 60 * 60_000, meta });
  return meta;
}

export async function saveTrackMeta(meta: TrackMeta, title = "", artist = "", duration = 0) {
  if (mem.size >= 512) mem.delete(mem.keys().next().value!);
  mem.set(meta.id, { expires: Date.now() + 60 * 60_000, meta });
  await query(
    `INSERT INTO track_meta(id, isrc, mbid, saavn_id, title_norm, artist_norm, duration, year, bpm, camelot, energy, loudness, tags_json, updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       isrc=COALESCE(excluded.isrc, track_meta.isrc),
       mbid=COALESCE(excluded.mbid, track_meta.mbid),
       saavn_id=COALESCE(excluded.saavn_id, track_meta.saavn_id),
       year=COALESCE(excluded.year, track_meta.year),
       bpm=COALESCE(excluded.bpm, track_meta.bpm),
       camelot=COALESCE(excluded.camelot, track_meta.camelot),
       energy=COALESCE(excluded.energy, track_meta.energy),
       loudness=COALESCE(excluded.loudness, track_meta.loudness),
       tags_json=CASE WHEN length(excluded.tags_json) > 2 THEN excluded.tags_json ELSE track_meta.tags_json END,
       updated_at=excluded.updated_at`,
    meta.id,
    meta.isrc ?? null,
    meta.mbid ?? null,
    meta.saavnId ?? null,
    cleanText(title) || null,
    cleanText(artist) || null,
    duration > 0 ? Math.round(duration) : null,
    meta.year ?? null,
    meta.bpm ?? null,
    meta.camelot ?? null,
    meta.energy ?? null,
    meta.loudness ?? null,
    JSON.stringify(meta.tags.slice(0, 12)),
    Date.now(),
  ).catch(() => {});
}

export async function enrichTrack(
  id: string,
  title: string,
  artist: string,
  duration = 0,
  signal?: AbortSignal,
): Promise<TrackMeta> {
  const existing = await readCachedMeta(id);
  if (existing && (existing.tags.length > 0 || existing.mbid)) return existing;
  const ct = cleanText(title);
  const ca = cleanText(artist.split(",")[0] || artist);
  if (!ct || !ca) return existing ?? { id, tags: [] };

  try {
    await paceMusicBrainz();
    const url = new URL("https://musicbrainz.org/ws/2/recording/");
    url.searchParams.set("query", `recording:"${ct.replace(/"/g, "")}" AND artist:"${ca.replace(/"/g, "")}"`);
    url.searchParams.set("limit", "2");
    url.searchParams.set("fmt", "json");
    const deadline = AbortSignal.timeout(4000);
    const res = await fetch(url, {
      headers: { "User-Agent": "Avren/2.0 (https://github.com/Grikxx/Avren)" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return existing ?? { id, tags: [] };
    const data = (await res.json()) as {
      recordings?: {
        id?: string;
        score?: number;
        "first-release-date"?: string;
        isrcs?: string[];
        tags?: { name?: string; count?: number }[];
      }[];
    };
    const top = data.recordings?.[0];
    if (!top || (top.score ?? 0) < 75) {
      const empty: TrackMeta = { ...(existing ?? { id, tags: [] }) };
      await saveTrackMeta(empty, title, artist, duration);
      return empty;
    }
    const tags = (top.tags ?? [])
      .filter((t) => t?.name && (t.count ?? 0) >= 0)
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      .map((t) => t.name!.toLowerCase().trim())
      .filter((t) => t.length >= 2 && t.length <= 32)
      .slice(0, 8);
    const yearMatch = top["first-release-date"]?.match(/^(\d{4})/);
    const meta: TrackMeta = {
      ...(existing ?? { id, tags: [] }),
      mbid: top.id ?? existing?.mbid,
      isrc: top.isrcs?.[0] ?? existing?.isrc,
      year: yearMatch ? Number(yearMatch[1]) : existing?.year,
      tags: tags.length ? tags : existing?.tags ?? [],
    };
    await saveTrackMeta(meta, title, artist, duration);
    return meta;
  } catch {
    return existing ?? { id, tags: [] };
  }
}
