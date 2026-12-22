import type { Library, Listen, Track } from "./catalog";
import { cleanCredits, mainArtist, normalized } from "./credits";

// Mood filters for the bundled catalog.
const tags: Record<string, string> = {
  fHI8X4OXluQ: "synth pop upbeat",
  XXYlFuWEuKI: "pop synth mellow",
  "JZjAg6fK-BQ": "rap rnb",
  VafTMsrnSTU: "pop dance upbeat",
  "2SUwOgmvzK4": "psychedelic alternative rock",
  pFptt7Cargc: "psychedelic dance rock",
  "2g5xkLqIElU": "psychedelic pop dance",
  uzS3WG6__G4: "rnb mellow soul",
  LDY_XyxBu8A: "rnb mellow soul",
  "6ONRf7h3Mdk": "rap trap upbeat",
  V9PVRfjEBTI: "pop alternative mellow",
  "l08Zw-RY__Q": "alternative mellow",
  e_AZJzYe7CU: "synth alternative",
  "5GJWxDKyk3A": "alternative rock",
  H5v3kku4y6Q: "pop synth upbeat",
  "eVli-tstM5E": "pop dance upbeat",
  bpOSxM0rNPM: "alternative rock",
};
export function moods(t: Track) {
  return tags[t.id]?.split(" ") ?? [];
}

type Song = Pick<Track, "id" | "artist" | "title">;
type Seed = { id: string; artist: string; name: string; weight: number };
export type Related = { seed: string; songs: Track[]; indirect?: boolean };

const day = 86_400_000;
export function rotationFor(now: number, weekly: boolean) {
  const date = new Date(now);
  const today = Math.floor((now - date.getTimezoneOffset() * 60_000) / day);
  // The Unix epoch began on a Thursday. Start a fresh discovery list on Mondays.
  return weekly ? Math.floor((today + 3) / 7) : today;
}

function identity(t: Song) {
  const { title, artist } = cleanCredits(t);
  const name = normalized(mainArtist(artist)) || artist;
  return { name, key: name + "/" + (normalized(title) || title) };
}

// Learn whether this listener tends to finish first plays or replays. A
// symmetric Beta prior keeps a handful of skips from swinging the whole mix.
function replayShare(listens: Listen[], now: number) {
  const first = { completed: 3, total: 6 };
  const repeat = { completed: 3, total: 6 };
  const heard = new Set<string>();
  for (let i = listens.length - 1; i >= 0; i--) {
    const event = listens[i]!;
    const { key } = identity(event);
    const group = heard.has(key) || heard.has(event.id) ? repeat : first;
    heard.add(key);
    heard.add(event.id);
    if (!event.feedback) continue;
    const weight = Math.exp(-Math.max(0, now - event.at) / (30 * day));
    if (event.feedback === "completed") group.completed += weight;
    group.total += weight;
  }
  const difference =
    repeat.completed / repeat.total - first.completed / first.total;
  return Math.max(0.2, Math.min(0.6, 1 / 3 + difference * 0.4));
}

export function taste(library: Library, now = Date.now()) {
  const artists = new Map<string, number>();
  const styles = new Map<string, number>();
  const known = new Set<string>();
  const hidden = new Set<string>();
  const recent = new Set<string>();
  const negative = new Set<string>();
  const seeds = new Map<string, Seed>();
  const familiar = new Map<string, Track>();
  const recordings = new Map<string, number>();
  const contexts = new Map<string, Map<number, number>>();
  const totals = new Map<string, number>();
  let contextId = 0;
  function add(map: Map<string, number>, key: string, weight: number) {
    map.set(key, (map.get(key) ?? 0) + weight);
  }
  // Each playlist or listening session is a dimension in an artist's sparse
  // vector. Large lists give weaker evidence that two artists go together.
  function context(names: Set<string>, weight: number) {
    if (names.size < 2) return;
    const strength = weight * Math.min(1, 8 / names.size);
    for (const name of names) {
      const vector = contexts.get(name) ?? new Map<number, number>();
      vector.set(contextId, Math.sqrt(strength));
      contexts.set(name, vector);
      add(totals, name, strength);
    }
    contextId++;
  }
  function mark(set: Set<string>, song: Song, key = identity(song).key) {
    set.add(song.id);
    set.add(key);
  }
  for (const t of library.hidden ?? []) {
    const { name, key } = identity(t);
    mark(hidden, t, key);
    add(artists, name, -3);
  }
  function signal(t: Song, weight: number, { name, key } = identity(t)) {
    mark(known, t, key);
    if (hidden.has(t.id) || hidden.has(key)) return;
    add(artists, name, weight);
    add(recordings, key, weight);
    for (const style of tags[t.id]?.split(" ") ?? [])
      add(styles, style, weight);
    if (
      weight <= 0 ||
      negative.has(key) ||
      negative.has(t.id) ||
      !/^[\w-]{11}$/.test(t.id)
    )
      return;
    const seed = seeds.get(t.id);
    if (seed) seed.weight += weight;
    else seeds.set(t.id, { id: t.id, artist: t.artist, name, weight });
    return name;
  }

  // History is distinct, while listens include repeats. Count each play once.
  const seen = new Set<string>();
  let session = new Set<string>();
  let previous = 0;
  let started = 0;
  for (const t of library.listens ?? []) {
    const age = Math.max(0, now - t.at) / day;
    const song = identity(t);
    const { key } = song;
    if (
      !previous ||
      previous - t.at > 30 * 60_000 ||
      started - t.at > 2 * 3600_000
    ) {
      context(session, Math.exp(-Math.max(0, now - started) / (60 * day)));
      session = new Set();
      started = t.at;
    }
    previous = t.at;
    if (
      !seen.has(key) &&
      !seen.has(t.id) &&
      t.feedback === "skipped" &&
      age < 14
    )
      mark(negative, t, key);
    mark(seen, t, key);
    const weight =
      t.feedback === "skipped" ? -3 : t.feedback === "completed" ? 3 : 0.7;
    const name = signal(
      t,
      weight * (0.65 * Math.exp(-age / 60) + 0.35 * Math.exp(-age / 3)),
      song,
    );
    if (name) session.add(name);
  }
  context(session, Math.exp(-Math.max(0, now - started) / (60 * day)));
  library.history.forEach((t, i) => {
    familiar.set(t.id, t);
    if (i < 10) mark(recent, t);
    if (!seen.has(t.id) && !seen.has(identity(t).key))
      signal(t, Math.exp(-i / 12));
  });
  for (const t of library.likes) {
    familiar.set(t.id, t);
    signal(t, 4);
  }
  for (const artist of library.artists ?? []) {
    const key = identity({ id: "", artist, title: "" }).name;
    add(artists, key, 6);
    // A follow can be the first interaction, before any songs were played.
    if (artist.trim().length >= 2)
      seeds.set("artist/" + key, { id: "", artist, name: key, weight: 4 });
  }
  for (const p of library.playlists) {
    // Prevent a single large import from overwhelming deliberate choices.
    const weight =
      (p.pinned ? 2 : 1) * Math.min(0.8, 12 / Math.max(1, p.tracks.length));
    const members = new Set<string>();
    for (const t of p.tracks) {
      const name = signal(t, weight);
      if (name) members.add(name);
      if (!familiar.has(t.id)) familiar.set(t.id, t);
    }
    context(members, p.pinned ? 2 : 1);
  }
  // Smoothed cosine similarity makes repeated co-listening stronger evidence
  // than sharing one long compilation. Nothing is pooled across accounts.
  function affinity(a: string, b: string) {
    if (a === b) return 1;
    let left = contexts.get(a);
    let right = contexts.get(b);
    if (!left || !right) return 0;
    if (left.size > right.size) [left, right] = [right, left];
    let dot = 0;
    for (const [id, value] of left) dot += value * (right.get(id) ?? 0);
    return dot / Math.sqrt((0.5 + totals.get(a)!) * (0.5 + totals.get(b)!));
  }
  return {
    seeds,
    artists,
    styles,
    recent,
    known,
    hidden,
    negative,
    recordings,
    familiar,
    affinity,
    replayShare: replayShare(library.listens ?? [], now),
  };
}

type Profile = ReturnType<typeof taste>;

// Stable variation within a day, including for people with many tied likes.
export function jitter(key: string, rotation: number) {
  let n = rotation;
  for (let i = 0; i < key.length; i++)
    n = Math.imul(n ^ key.charCodeAt(i), 16777619);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function artistSeeds(profile: Profile, rotation: number) {
  const best = new Map<string, Seed>();
  for (const seed of profile.seeds.values()) {
    const { name } = seed;
    const attraction = profile.artists.get(name) ?? 0;
    if (attraction <= 0) continue;
    const weight =
      (Math.log1p(seed.weight) + 0.5 * Math.log1p(attraction)) *
      (0.65 + jitter(seed.id || name, rotation));
    if (weight > (best.get(name)?.weight ?? 0))
      best.set(name, { ...seed, weight });
  }
  return [...best.values()].sort((a, b) => b.weight - a.weight);
}

export function mixSeeds(profile: Profile, rotation: number, focus = "") {
  const candidates = artistSeeds(profile, rotation);
  if (!focus) return candidates.slice(0, 3);
  const main = candidates.find((s) => s.name === focus);
  if (!main) return [];
  const companions = candidates
    .filter((s) => s !== main)
    .map((s) => ({
      seed: s,
      score: profile.affinity(focus, s.name) * Math.log1p(s.weight),
    }))
    .filter((s) => s.score > 0.1)
    .sort((a, b) => b.score - a.score);
  return [main, ...companions.slice(0, 2).map((s) => s.seed)];
}

export function replay(listens: Listen[], profile: Profile, now: number) {
  return listens.filter((t) => {
    const { key } = identity(t);
    return (
      t.at > now - 30 * 86400000 &&
      t.feedback !== "skipped" &&
      !profile.hidden.has(t.id) &&
      !profile.hidden.has(key) &&
      !profile.negative.has(t.id) &&
      !profile.negative.has(key)
    );
  });
}

// Explore two different new artists from the listener's highest ranked
// discoveries. Only expand once, and never start another lookup for a skip.
export function explore(
  library: Library,
  profile: Profile,
  related: Related[],
  rotation: number,
) {
  const newArtists = new Set<string>();
  const next: Track[] = [];
  const choices = recommend(library, [], {
    profile,
    related,
    rotation,
    discover: true,
    personalized: true,
  });
  for (const track of choices) {
    const { name } = identity(track);
    if (profile.artists.has(name) || newArtists.has(name)) continue;
    newArtists.add(name);
    next.push(track);
    if (next.length === 2) break;
  }
  return next;
}

export function recommend(
  library: Library,
  catalog: Track[],
  {
    profile = taste(library),
    related = [] as Related[],
    discover = false,
    rotation = 0,
    personalized = false,
    focus = "",
  } = {},
) {
  const {
    artists,
    styles,
    recent,
    known,
    hidden,
    negative,
    familiar,
    recordings,
    affinity,
  } = profile;
  const anchors = new Set(
    related.flatMap(({ seed }) => {
      const source = profile.seeds.get(seed);
      return source ? [source.name] : [];
    }),
  );
  if (focus) anchors.add(focus);
  const links = new Map<string, number>();
  function connection(name: string) {
    if (!links.has(name)) {
      let strongest = 0;
      for (const anchor of anchors)
        strongest = Math.max(strongest, affinity(anchor, name));
      links.set(name, strongest);
    }
    return links.get(name)!;
  }
  const pool = new Map<
    string,
    { track: Track; artist: string; relevance: number; seen: boolean }
  >();
  const ids = new Map<string, string>();
  function candidate(
    track: Track,
    relevance: number,
    encountered?: Set<string>,
  ) {
    const { name, key: credits } = identity(track);
    const key = ids.get(track.id) ?? credits;
    if (encountered?.has(key)) return;
    encountered?.add(key);
    const inSet = (set: Set<string>) => set.has(key) || set.has(track.id);
    const seen = inSet(known);
    if (inSet(hidden) || inSet(negative) || (discover && seen)) return;
    ids.set(track.id, key);
    const current = pool.get(key);
    if (current) current.relevance += relevance;
    else pool.set(key, { track, artist: name, relevance, seen });
  }
  // Fuse rankings from independent songs. Agreement across seeds is stronger
  // evidence than one high placement, but repeated versions count only once.
  for (const [index, group] of related.entries()) {
    const encountered = new Set<string>();
    const source = profile.seeds.get(group.seed);
    const weight = group.indirect
      ? 0.8
      : focus
        ? index === 0
          ? 2.6
          : 1
        : 1 + Math.tanh((source?.weight ?? 0) / 5);
    group.songs.forEach((song, i) => {
      if (song.id !== group.seed)
        candidate(song, weight * (1 + 0.65 / (1 + i / 10)), encountered);
    });
  }
  const hasNeighbors = related.some((group) => group.songs.length);
  for (const track of catalog) candidate(track, 0);
  if (personalized && !discover) {
    for (const track of familiar.values()) candidate(track, 0);
  }
  if (!rotation && !artists.size && !related.length)
    return Array.from(pool.values(), ({ track }) => track);

  const ranked = [...pool.entries()].flatMap(
    ([key, { track, artist, relevance, seen }]) => {
      const preference = Math.tanh((artists.get(artist) ?? 0) / 6);
      const link = connection(artist);
      if (personalized && !relevance) {
        if (focus && !link) return [];
        // Do not pad personalized lists with unrelated chart songs.
        if (hasNeighbors && !seen && preference <= 0 && !link) return [];
      }
      const style = moods(track).reduce(
        (sum, tag) => sum + Math.tanh((styles.get(tag) ?? 0) / 8),
        0,
      );
      const repeat = recent.has(key) || recent.has(track.id);
      const favorite = Math.tanh((recordings.get(key) ?? 0) / 5);
      const score =
        2.5 * Math.log1p(relevance) +
        3 * preference +
        0.42 * style +
        (focus ? 3 * affinity(focus, artist) : 1.5 * link) +
        (discover && !artists.has(artist) ? 2 : 0) +
        (personalized ? favorite * 2.5 : 0) -
        (repeat ? 5 : seen ? 1.2 : 0) +
        jitter(key, rotation) * 1.25;
      return [{ track, artist, score, seen, repeat }];
    },
  );
  // Interleave favorites with new discoveries. The daily mix favors discovery
  // at the start and avoids playing one artist back to back where possible.
  const counts = new Map<string, number>();
  const result: Track[] = [];
  let previous = "";
  while (ranked.length && result.length < 30) {
    let winner = 0;
    let highest = -Infinity;
    const familiarSlot =
      Math.round((result.length + 1) * profile.replayShare) >
      Math.round(result.length * profile.replayShare);
    ranked.forEach(({ artist, score, seen, repeat }, i) => {
      const blend =
        personalized && !discover && seen === familiarSlot && !(seen && repeat)
          ? 4
          : 0;
      const value =
        score +
        blend -
        (counts.get(artist) ?? 0) * (artist === focus ? 0.6 : 1.6) -
        (artist === previous ? 8 : 0) +
        (previous ? affinity(previous, artist) : 0);
      if (value > highest) {
        highest = value;
        winner = i;
      }
    });
    const { track, artist } = ranked.splice(winner, 1)[0]!;
    result.push(track);
    counts.set(artist, (counts.get(artist) ?? 0) + 1);
    previous = artist;
  }
  // Preserve the opening mix's cross-artist transitions, then append the rest
  // by relevance in one sort. Greedy pairing of the whole library is quadratic.
  for(const {track} of ranked.sort((a,b)=>b.score-a.score)) result.push(track);
  return result;
}
