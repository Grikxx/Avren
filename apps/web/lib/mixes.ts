import { api } from "./api";
import { tracks, type ArtistCredit, type Library, type Track } from "./catalog";
import { cleanCredits, mainArtist, normalized, songArtists } from "./credits";
import type { CollectionPick } from "./discover";
import { moods, recommend, taste } from "./recommend";

export type MixRequest =
  | { mode: "artist" | "style"; seed: Track }
  | { mode: "station"; artist: ArtistCredit; songs?: Track[] };

const canonical = (name: string) =>
  normalized(name.replace(/(?:\s*-\s*Topic|VEVO)$/i, ""));

// Older links and some Music rows only name the featured artist in the title.
export function mixArtists(track: Track) {
  const credits = new Map<string, ArtistCredit>();
  const featured = track.title.match(/\b(?:feat\.?|featuring|ft\.?)\s+([^\])]+)/i)?.[1];
  for (const credit of [...songArtists(track), ...(featured ? songArtists({artist: featured}) : [])]) {
    const name = credit.name.replace(/(?:\s*-\s*Topic|VEVO)$/i, "").trim();
    const key = canonical(name);
    if (key && name.length <= 120 && !credits.has(key)) credits.set(key, { name, id: credit.id });
  }
  return [...credits.values()];
}

export function matchesArtist(track: Track, artist: ArtistCredit) {
  return mixArtists(track).some(a => artist.id && a.id
    ? artist.id === a.id : canonical(a.name) === canonical(artist.name));
}

function recording(t: Track) {
  return canonical(mainArtist(t.artist)) + "/" + normalized(cleanCredits(t).title);
}

// A collaboration can be in more than one bucket. Emit it only once and
// continue down that artist's list, keeping the other credits' turns intact.
export function interleave(artists: ArtistCredit[], pool: Track[], exclude: Track[] = []) {
  const used = new Set(exclude.flatMap(t => [t.id, recording(t)]));
  const groups = artists.map(a => pool.filter(t => matchesArtist(t, a)).reverse());
  const result: Track[] = [];
  while (groups.some(group => group.length)) {
    for (const group of groups) {
      while (group.length) {
        const t = group.pop()!;
        const key = recording(t);
        if (used.has(t.id) || used.has(key)) continue;
        used.add(t.id);
        used.add(key);
        result.push(t);
        break;
      }
    }
  }
  return result;
}

const genres = {
  Pop: /\bpop\b/i, "R&B": /\br&?b\b/i, "Hip hop": /\b(hip[ -]?hop|rap|trap)\b/i,
  Rock: /\brock\b/i, Electronic: /\b(electro(nic)?|edm|synth|techno|house)\b/i,
  Alternative: /\b(indie|alternative)\b/i, Jazz: /\bjazz\b/i, Soul: /\bsoul\b/i,
  Classical: /\bclassical\b/i, Metal: /\bmetal\b/i, Country: /\bcountry\b/i,
  Reggaeton: /\breggaet[oó]n\b/i, "K-pop": /\bk-pop\b/i, Bollywood: /\bbollywood\b/i,
};
const feelings = {
  Mellow: /\b(chill|soft|mellow|relaxing|lo[ -]?fi|slow|calm|acoustic)\b/i,
  Upbeat: /\b(happy|upbeat|workout|energy|energetic|party)\b/i,
  Dance: /\bdance\b/i, Melancholy: /\b(sad|heartbreak|melancholy)\b/i,
  Romantic: /\b(romantic|love songs)\b/i, Dreamy: /\b(dreamy|psychedelic|ambient)\b/i,
  Focus: /\b(focus|study|instrumental)\b/i,
};

export function songStyle(t: Track, context: string[] = []) {
  const known = moods(t).join(" ");
  // Prefer track tags, then the title/release, then repeated playlist clues.
  function find(rules: Record<string, RegExp>) {
    const entries = Object.entries(rules);
    const tagged = entries.filter(([, re]) => re.test(known));
    const direct = entries.filter(([, re]) => re.test([t.title, t.album].join(" ")));
    if (tagged.length || direct.length) return (tagged.length ? tagged : direct).map(([label]) => label);
    return entries.map(([label, re]) => ({ label, n: context.filter(s => re.test(s)).length }))
      .filter(r => r.n > 0).sort((a, b) => b.n - a.n).slice(0, 1).map(r => r.label);
  }
  return { genres: find(genres), moods: find(feelings) };
}

async function searchSongs(name: string, signal: AbortSignal) {
  return name.length < 2 ? [] : api<Track[]>("search", { query: name, kind: "song" }, signal).catch(() => []);
}
const nearby = (id: string, signal: AbortSignal) =>
  api<Track[]>("related", {id}, signal).catch(() => []);

export async function buildMix(request: MixRequest, library: Library, candidates: Track[], signal: AbortSignal) {
  const profile = taste(library);
  const fallback = [...candidates, ...profile.familiar.values(), ...tracks];
  const rotation = Math.floor(Math.random() * 1e6);
  if (request.mode === "style") {
    const { seed } = request;
    const [related, shelves] = await Promise.all([
      nearby(seed.id, signal),
      api<CollectionPick[]>("discover", { id: seed.id }, signal).catch(() => []),
    ]);
    const clues = shelves.filter(s => s.kind === "playlist").map(s => s.title);
    const style = songStyle(seed, clues);
    const tags = [...style.moods, ...style.genres];
    const matches = (t: Track) => {
      const other = songStyle(t);
      return [...other.moods, ...other.genres].filter(tag => tags.includes(tag)).length;
    };
    const local = tags.length ? fallback.filter(matches) : [];
    // Related recordings are the main source even for music with no labels.
    // Search by style only if the provider has no neighbors for this recording.
    const alternatives = !related.length && tags.length
      ? await searchSongs(tags.join(" ") + " songs", signal) : [];
    const ranked = recommend(library, [...alternatives, ...local], {
      profile, rotation, related: [{ seed: seed.id, songs: related }],
    }).filter(t => t.id !== seed.id && recording(t) !== recording(seed));
    const scores = new Map(ranked.map((t, i) => [t.id, matches(t) * 6 - i]));
    return ranked.sort((a, b) => scores.get(b.id)! - scores.get(a.id)!).slice(0, 40);
  }
  const station = request.mode === "station";
  const artists = station ? [request.artist] : mixArtists(request.seed);
  const results: Track[][] = [];
  // Limit concurrent requests for unusually long collaboration credits.
  for (let i = 0; i < artists.length && !signal.aborted; i += 3) {
    results.push(...await Promise.all(artists.slice(i, i + 3).map(a => searchSongs(a.name, signal))));
  }
  const seed = station ? undefined : request.seed;
  const catalog = station ? request.songs ?? [] : [];
  const pool = [...results.flat(), ...catalog, ...fallback];
  const eligible = pool.filter(t => artists.some(a => matchesArtist(t, a)));
  const ranked = recommend(library, eligible, { profile, rotation });
  return interleave(artists, ranked, seed ? [seed] : []).slice(0, 40);
}

// Expand from both the current song and a release. A finite catalog may
// eventually repeat. Keep a rolling history instead of growing the Jam forever.
export async function stationCandidates(artist: ArtistCredit, current: Track, signal: AbortSignal) {
  const id = artist.id ?? mixArtists(current).find(a => canonical(a.name) === canonical(artist.name))?.id;
  const releases = async () => {
    if (!id) return searchSongs(artist.name, signal);
    const page = await api<{ tracks: Track[]; albums: { id: string; kind?: string }[] }>("artist", {id}, signal);
    const albums = page.albums.filter(a => a.kind !== "single" && a.id !== current.albumId);
    const album = albums[Math.floor(Math.random() * albums.length)];
    if (!album) return page.tracks;
    const list = await api<{tracks: Track[]}>("playlist", {source: album.id}, signal).catch(() => null);
    return [...page.tracks, ...list?.tracks ?? []];
  };
  const [related, songs] = await Promise.all([nearby(current.id, signal), releases().catch(() => [])]);
  return [...related, ...songs];
}

export function extendStation(artist: ArtistCredit, order: Track[], current: string, pool: Track[], library: Library) {
  const index = order.findIndex(t => t.id === current);
  if (index < 0 || index < order.length - 4) return;
  const eligible = pool.filter(t => matchesArtist(t, artist));
  const ranked = recommend(library, eligible, {rotation: Math.floor(Math.random() * 1e6)});
  const retained = order.slice(Math.max(0, index - 24));
  const more = interleave([artist], ranked, retained).slice(0, 14);
  if (more.length) return [...retained, ...more];
}
