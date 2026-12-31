import type { Track } from "./catalog";
import { portableTrack } from "./library-sync";
import { moodMixes } from "./moods";
import { rotationFor } from "./recommend";

// Store the final order, not just the inputs to another random ranking.
// A mode owns one slot. A new local day, a change to favorite artists or
// a manual refresh replaces it. Listening to a song does not replace it.
type Snapshot = { slot: string; day: number; tracks: Track[]; fallback: boolean };
const limit = 40;
const cacheKey = (owner: string) => "avren-mixes-v1-" + owner;
const selectionKey = (owner: string) => "avren-mix-choice-" + owner;

export function readMixChoice(owner: string, privateMode: boolean) {
  if (!privateMode && owner) try {
    const value = localStorage.getItem(selectionKey(owner)) ?? "";
    if (moodMixes.some(m => m.id === value) ||
      ["deep_cuts", "discover", "daypart", "pop", "rock", "rnb", "rap", "indie", "jazz", "electronic", "acoustic"].includes(value))
      return value;
  } catch { /* Optional preference. */ }
  return "";
}

export function saveMixChoice(owner: string, privateMode: boolean, value: string) {
  if (!privateMode && owner) try {
    localStorage.setItem(selectionKey(owner), value);
  } catch { /* The in-memory selection still works. */ }
}

function valid(track: Track) {
  return typeof track?.id === "string" && /^[\w-]{11}$/.test(track.id) &&
    typeof track.title === "string" && typeof track.artist === "string" &&
    typeof track.coverUrl === "string" && Number.isFinite(track.duration);
}

export function readMixes(owner: string, privateMode: boolean, now = Date.now()): Snapshot[] {
  if (!privateMode && owner) try {
    const rows: Snapshot[] = JSON.parse(localStorage.getItem(cacheKey(owner)) || "[]");
    const day = rotationFor(now, false);
    if (Array.isArray(rows)) return rows.slice(0, limit).filter(entry =>
      entry?.day === day && typeof entry.slot === "string" && Array.isArray(entry.tracks) &&
      entry.tracks.length > 0 && entry.tracks.length <= 15 && entry.tracks.every(valid));
  } catch { /* Ignore damaged or unavailable storage. */ }
  return [];
}

export function rememberMix(rows: Snapshot[], entry: Snapshot) {
  return [entry, ...rows.filter(row => row.day === entry.day && row.slot !== entry.slot)].slice(0, limit);
}

export function persistMixes(owner: string, privateMode: boolean, rows: Snapshot[]) {
  if (privateMode || !owner) return;
  try {
    const safe = rows.filter(row => row.tracks.every(valid)).map(row => ({
      ...row,
      // Playback candidates and transient provider data stay out of the snapshot.
      tracks: row.tracks.map(track => ({ ...portableTrack(track), source: track.source })),
    }));
    localStorage.setItem(cacheKey(owner), JSON.stringify(safe));
  } catch { /* Storage is optional. Keep the in-memory mix. */ }
}
