// Instant offline fuzzy search (<1ms) over user's likes, history, and playlists.
// Supports accent-insensitive matching, multi-word out-of-order tokens, and
// edit distance <= 1 (handles typos like "weknd" -> "Weeknd", "blidning" -> "Blinding").
import type { Library, Playlist, Track } from "./catalog";

export function normalizeQuery(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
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
  if (!queryNorm || !textNorm) return 0;
  if (textNorm === queryNorm) return 1.0;
  if (textNorm.startsWith(queryNorm)) return 0.92;
  if (textNorm.includes(queryNorm)) return 0.8;

  const qTokens = queryNorm.split(" ").filter(Boolean);
  const tTokens = textNorm.split(" ").filter(Boolean);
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

export function fuzzySearchLibrary(library: Library, rawQuery: string, exactId?: string) {
  const nq = normalizeQuery(rawQuery);
  if (!nq && !exactId) return { songs: [] as Track[], playlists: [] as Playlist[], suggestions: [] as string[] };

  const uniqueTracks = new Map<string, Track>();
  for (const t of [...library.likes, ...library.history, ...library.playlists.flatMap((p) => p.tracks)]) {
    if (!uniqueTracks.has(t.id)) uniqueTracks.set(t.id, t);
  }

  const scoredSongs: { track: Track; score: number }[] = [];
  for (const t of uniqueTracks.values()) {
    if (exactId && t.id === exactId) {
      scoredSongs.push({ track: t, score: 1.5 });
      continue;
    }
    const titleScore = fuzzyTokenScore(nq, normalizeQuery(t.title));
    const artistScore = fuzzyTokenScore(nq, normalizeQuery(t.artist));
    const combinedScore = fuzzyTokenScore(nq, normalizeQuery(t.title + " " + t.artist));
    const score = Math.max(titleScore * 1.1, artistScore * 0.95, combinedScore);
    if (score >= 0.55) scoredSongs.push({ track: t, score });
  }
  scoredSongs.sort((a, b) => b.score - a.score);

  const scoredPlaylists = library.playlists
    .map((p) => ({ p, score: fuzzyTokenScore(nq, normalizeQuery(p.name)) }))
    .filter((x) => x.score >= 0.55)
    .sort((a, b) => b.score - a.score);

  const suggestSet = new Set<string>();
  for (const s of scoredSongs.slice(0, 4)) {
    suggestSet.add(s.track.title);
    if (normalizeQuery(s.track.artist).includes(nq)) suggestSet.add(s.track.artist);
  }

  return {
    songs: scoredSongs.slice(0, 12).map((x) => x.track),
    playlists: scoredPlaylists.slice(0, 6).map((x) => x.p),
    suggestions: [...suggestSet].slice(0, 4),
  };
}
