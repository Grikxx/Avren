// Offline fuzzy search over likes, history, playlists and downloads.
// Supports accent-insensitive matching, multi-word out-of-order tokens, and
// edit distance <= 1 (handles typos like "weknd" -> "Weeknd", "blidning" -> "Blinding").
import type { Library, Playlist, Track } from "./catalog";
import { groupSongs } from "./recordings";

export function normalizeQuery(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function editDistanceAtMost1(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1 || Math.min(la, lb) < 3) return false;
  if (la === lb) {
    let diff = -1;
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        if (diff === -1) diff = i;
        else if (i === diff + 1 && a[diff] === b[i] && a[i] === b[diff]) {
          // single adjacent transposition allowed (Damerau-Levenshtein)
          for (let j = i + 1; j < la; j++) if (a[j] !== b[j]) return false;
          return true;
        } else return false;
      }
    }
    return true;
  }
  const [short, long] = la < lb ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) {
      i++;
      j++;
    } else if (!skipped) {
      skipped = true;
      j++;
    } else return false;
  }
  return true;
}

export function fuzzyTokenScore(queryNorm: string, textNorm: string): number {
  return score(queryNorm, queryNorm.split(" ").filter(Boolean), textNorm, textNorm.split(" ").filter(Boolean));
}

function score(queryNorm: string, qTokens: string[], textNorm: string, tTokens: string[]) {
  if (!queryNorm || !textNorm) return 0;
  if (textNorm === queryNorm) return 1;
  if (textNorm.startsWith(queryNorm)) return 0.92;
  if (textNorm.includes(queryNorm)) return 0.8;
  if (!qTokens.length || !tTokens.length) return 0;

  let hits = 0;
  for (const qt of qTokens) {
    if (tTokens.some((tt) => tt === qt)) {
      hits += 1;
    } else if (tTokens.some((tt) => tt.startsWith(qt))) {
      hits += 0.88;
    } else if (qt.length >= 4 && tTokens.some((tt) => editDistanceAtMost1(qt, tt))) {
      hits += 0.72;
    } else {
      return 0;
    }
  }
  return Math.min(0.9, (hits / qTokens.length) * 0.82);
}

// The library is immutable. Reuse normalized fields and tokens while
// typing, and release them automatically when the listener changes.
type Field = { text: string; tokens: string[] };
type Indexed = { title: Field; artist: Field; both: Field };
const fields = new WeakMap<Track, Indexed>();
const lists = new WeakMap<Library, Map<string, Track>>();
function index(t: Track) {
  const cached = fields.get(t);
  if (cached) return cached;
  const title = normalizeQuery(t.title);
  const artist = normalizeQuery(t.artist);
  const both = (title + " " + artist).trim();
  const field = (text: string) => ({ text, tokens: text.split(" ").filter(Boolean) });
  const row = { title: field(title), artist: field(artist), both: field(both) };
  fields.set(t, row);
  return row;
}

export function libraryTracks(library: Library) {
  const cached = lists.get(library);
  if (cached) return cached;
  const rows = new Map<string, Track>();
  const append = (tracks: Track[]) => {
    for (const t of tracks) if (!rows.has(t.id)) rows.set(t.id, t);
  };
  append(library.likes);
  append(library.history);
  for (const list of library.playlists) append(list.tracks);
  lists.set(library, rows);
  return rows;
}

export function prepareLibrary(library: Library) {
  for (const track of libraryTracks(library).values()) index(track);
}

export function fuzzySearchLibrary(library: Library, rawQuery: string, exactId?: string, downloads: Track[] = []) {
  const nq = normalizeQuery(rawQuery);
  if (!nq && !exactId) return { songs: [] as Track[], playlists: [] as Playlist[], suggestions: [] as string[] };
  const uniqueTracks = libraryTracks(library);
  if (exactId) {
    const track = uniqueTracks.get(exactId) ?? downloads.find(t => t.id === exactId);
    return { songs: track ? [track] : [], playlists: [], suggestions: [] };
  }

  const tokens = nq.split(" ");
  const evaluate = (field: Field) => score(nq, tokens, field.text, field.tokens);
  const scoredSongs: { track: Track; score: number }[] = [];
  function consider(track: Track) {
    const row = index(track);
    const rank = Math.max(evaluate(row.title) * 1.1, evaluate(row.artist) * 0.95, evaluate(row.both));
    if (rank >= 0.55) scoredSongs.push({ track, score: rank });
  }
  for (const t of uniqueTracks.values()) consider(t);
  for (const t of downloads) if (!uniqueTracks.has(t.id)) consider(t);
  scoredSongs.sort((a, b) => b.score - a.score);

  const scoredPlaylists = library.playlists
    .map((p) => ({ p, score: fuzzyTokenScore(nq, normalizeQuery(p.name)) }))
    .filter((x) => x.score >= 0.55)
    .sort((a, b) => b.score - a.score);

  const songs = groupSongs(scoredSongs.map(s => s.track)).slice(0, 12);
  const suggestSet = new Set<string>();
  for (const t of songs.slice(0, 4)) {
    suggestSet.add(t.title);
    if (normalizeQuery(t.artist).includes(nq)) suggestSet.add(t.artist);
  }

  return {
    songs,
    playlists: scoredPlaylists.slice(0, 6).map((x) => x.p),
    suggestions: [...suggestSet].slice(0, 4),
  };
}
