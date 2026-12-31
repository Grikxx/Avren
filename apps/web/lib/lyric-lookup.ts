import { api, message } from "./api";
import { browserBridge, dataSaver, mediaPath } from "./audio-cache";
import type { Track } from "./catalog";
import { hasLocalMetaBridge } from "./device-meta";
import { lyricQuery, matchLyrics, rankLyrics, type Match } from "./lyrics";

export type LyricSheet = {
  text: string;
  source?: string;
  notice?: string;
  alternatives?: Match[];
};

type Cached = {
  id: string;
  duration: number;
  text: string;
  source: string;
  expires: number;
};
type LyricTrack = Pick<Track, "id" | "artist" | "title" | "duration">;

// This small, per-listener cache is separate from permanent manual overrides.
function recent(key: string): Cached[] {
  try {
    const rows: Cached[] = JSON.parse(localStorage.getItem(key) || "[]");
    return rows.filter(
      (r) => typeof r.text === "string" && r.expires > Date.now(),
    );
  } catch {
    return [];
  }
}

export function cachedLyrics(track: LyricTrack, owner: string) {
  return recent("avren-lyric-cache-" + owner).find(
    (r) =>
      r.id === track.id &&
      (!track.duration ||
        !r.duration ||
        Math.abs(r.duration - track.duration) <= 4),
  );
}

function cacheSheet(owner: string, track: LyricTrack, sheet: { text: string; source: string }, duration = track.duration) {
  const key = "avren-lyric-cache-" + owner;
  try {
    const row = { id: track.id, duration, ...sheet, expires: Date.now() + 7 * 86400000 };
    const rows = [row, ...recent(key).filter(r => r.id !== track.id)].slice(0, 24);
    let size = 0;
    localStorage.setItem(key, JSON.stringify(rows.filter(r => (size += r.text.length) <= 120000)));
  } catch {
    // Storage is optional. Keep showing the retrieved lyrics.
  }
}

export function canPreloadLyrics() {
  return hasLocalMetaBridge() || browserBridge();
}

// Only use the on-device metadata bridge in the background. A miss must
// never trigger the Avren API or its YouTube fallback until Lyrics opens.
export async function preloadLyrics(track: LyricTrack, owner: string, signal: AbortSignal): Promise<LyricSheet | undefined> {
  if (!canPreloadLyrics() || !navigator.onLine || dataSaver() ||
      !/^[\w-]{11}$/.test(track.id) || localStorage.getItem("lyrics-" + owner + "-" + track.id) ||
      cachedLyrics(track, owner)) return;
  const { title, artist } = lyricQuery(track);
  const query = new URLSearchParams({ track_name: title, artist_name: artist });
  const response = await fetch(mediaPath("meta/lyrics") + "?" + query, { signal, redirect: "error" });
  if (!response.ok) return;
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) return;
  const matches: Match[] = rows.slice(0, 20).flatMap(row => {
    if (typeof row?.trackName !== "string" || typeof row.artistName !== "string" ||
        (row.duration != null && (!Number.isFinite(row.duration) || row.duration < 0))) return [];
    const synced = typeof row.syncedLyrics === "string" && row.syncedLyrics.trim();
    const text = synced || (typeof row.plainLyrics === "string" && row.plainLyrics.trim());
    if (!text || text.length > 40000) return [];
    return [{ id: row.id, trackName: row.trackName, artistName: row.artistName, duration: row.duration,
      synced: !!synced, wordSync: !!(row.hasWordSync && row.lyricsfile), instrumental: !!row.instrumental, text }];
  });
  const exact = matchLyrics(matches, track);
  // Keep the foreground parser for enhanced word timings.
  if (!exact || exact.wordSync || exact.instrumental) return;
  signal.throwIfAborted();
  const sheet = { text: exact.text, source: "LRCLIB" };
  cacheSheet(owner, track, sheet, exact.duration || track.duration);
  return sheet;
}

export async function loadLyrics(
  track: LyricTrack,
  owner: string,
  incognito: boolean,
  signal: AbortSignal,
): Promise<LyricSheet> {
  if (!/^[\w-]{11}$/.test(track.id)) return { text: "" };
  signal.throwIfAborted();
  const cached = cachedLyrics(track, owner);
  if (cached) return cached;
  function keep(sheet: { text: string; source: string }, duration = track.duration) {
    signal.throwIfAborted();
    if (!incognito) cacheSheet(owner, track, sheet, duration);
    return sheet;
  }
  let matches: Match[] = [];
  let notice = "No lyrics found for this recording.";
  try {
    matches = await api<Match[]>("lyrics", lyricQuery(track), signal);
    const exact = matchLyrics(matches, track);
    if (exact?.instrumental)
      return { text: "", source: "LRCLIB", notice: "Instrumental" };
    if (exact)
      return keep(
        { text: exact.text, source: "LRCLIB" },
        exact.duration || track.duration,
      );
    if (matches.length) notice = "Choose a version to match this recording.";
  } catch (error) {
    signal.throwIfAborted();
    notice = message(error);
  }
  // The exact song ID can still have plain lyrics when timings are unavailable.
  try {
    signal.throwIfAborted();
    return keep(
      await api<{ text: string; source: string }>(
        "lyrics/youtube",
        { id: track.id },
        signal,
      ),
    );
  } catch {
    signal.throwIfAborted();
    return {
      text: "",
      notice,
      alternatives: rankLyrics(matches, track.duration),
    };
  }
}
