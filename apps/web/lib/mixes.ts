import { groupSongs, withoutExcluded } from "./recordings";
import { api } from "./api";
import { tracks, type ArtistCredit, type Library, type Track } from "./catalog";
import { cleanCredits, mainArtist, normalized, songArtists } from "./credits";
import { clientSyntheticId, hasLocalMetaBridge, parseSaavnItem, saavnCall } from "./device-meta";
import { registerCanonicalCover } from "./canonical";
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

export function recording(t: Track) {
  return canonical(mainArtist(t.artist)) + "/" + normalized(cleanCredits(t).title);
}

// A collaboration can be in more than one bucket. Emit it only once and
// continue down that artist's list, keeping the other credits' turns intact.
export function interleave(artists: ArtistCredit[], pool: Track[], exclude: Track[] = []) {
  const used = new Set(exclude.flatMap(t => [t.id, recording(t)]));
  const recordings = groupSongs(pool);
  const groups = artists.map(a => recordings.filter(t => matchesArtist(t, a)).reverse());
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
  Pop: /\bpop\b/i, "R&B": /\br\s*(?:&|n|and)\s*b\b/i, "Hip hop": /\b(hip[ -]?hop|rap|trap)\b/i,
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

async function saavnArtistSongs(name: string, signal: AbortSignal): Promise<Track[]> {
  if (!hasLocalMetaBridge() || name.trim().length < 2) return [];
  const res = await saavnCall<{ results?: Parameters<typeof parseSaavnItem>[0][] }>({
    __call: "search.getResults",
    api_version: "4",
    ctx: "web64",
    q: name.trim().slice(0, 80),
    p: "1",
    n: "18",
  }, signal);
  return (res?.results ?? []).flatMap((raw): Track[] => {
    const item = parseSaavnItem(raw);
    if (!item?.encUrl) return [];
    registerCanonicalCover(item.title, item.artist, item.coverUrl, 2, {
      saavnId: item.id,
      encUrl: item.encUrl,
      lang: item.language,
      playCount: item.playCount,
    });
    return [{
      id: clientSyntheticId("sv", item.id),
      title: item.title,
      artist: item.artist,
      artists: item.artists,
      artistId: item.artists?.[0]?.id,
      album: item.album,
      duration: item.duration,
      coverUrl: item.coverUrl,
      source: "saavn",
    }];
  });
}

async function searchSongs(name: string, signal: AbortSignal) {
  if (name.length < 2) return [];
  // Prefer on-device JioSaavn first so Start Station causes 0 Render server load.
  const local = await saavnArtistSongs(name, signal).catch(() => []);
  if (local.length >= 6) return local;
  const remote = await api<Track[]>("search", { query: name, kind: "song" }, signal).catch(() => []);
  return [...local, ...remote];
}
async function artistSongs(artist: ArtistCredit, signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const local = await saavnArtistSongs(artist.name, deadline).catch(() => []);
  const matchedLocal = local.filter(t => matchesArtist(t, artist));
  if (matchedLocal.length >= 8) return matchedLocal;
  // Artist pages disambiguate names when on-device results are sparse.
  const [page, hits] = await Promise.all([
    artist.id ? api<{ tracks: Track[] }>("artist", {id:artist.id}, deadline).catch(() => null) : null,
    searchSongs(artist.name.length === 1 ? artist.name + " songs" : artist.name, deadline),
  ]);
  return [...matchedLocal, ...page?.tracks ?? [], ...hits].filter(t => matchesArtist(t, artist));
}
export const nearby = ({ id, title, artist }: Track, signal: AbortSignal) =>
  api<Track[]>("related", hasLocalMetaBridge() ? { id, title, artist } : { id }, signal).catch(() => []);

export async function buildMix(request: MixRequest, library: Library, candidates: Track[], signal: AbortSignal) {
  const profile = taste(library);
  const fallback = [...candidates, ...profile.familiar.values(), ...tracks];
  const rotation = Math.floor(Math.random() * 1e6);
  if (request.mode === "style") {
    const { seed } = request;
    const localClues = library.playlists.filter(p => p.tracks.some(t => t.id === seed.id)).map(p => p.name);
    const [related, shelves] = await Promise.all([
      nearby(seed, AbortSignal.any([signal, AbortSignal.timeout(5500)])),
      hasLocalMetaBridge() ? [] : api<CollectionPick[]>("discover", { id: seed.id },
        AbortSignal.any([signal, AbortSignal.timeout(2900)])).catch(() => []),
    ]);
    const clues = [...localClues, ...shelves.filter(s => s.kind === "playlist").map(s => s.title)];
    const style = songStyle(seed, clues);
    const tags = [...style.moods, ...style.genres];
    const matches = (t: Track) => {
      const other = songStyle(t);
      return [...other.moods, ...other.genres].filter(tag => tags.includes(tag)).length;
    };
    const local = tags.length ? fallback.filter(t => style.genres.length
      ? songStyle(t).genres.some(tag => style.genres.includes(tag))
      : !!matches(t)) : [];
    const lead = mixArtists(seed)[0];
    const otherArtist = (t: Track) => !lead || !matchesArtist(t, lead);
    const fresh = (t: Track) => t.id !== seed.id && recording(t) !== recording(seed);
    const diverse = new Set(related.filter(t => fresh(t) && otherArtist(t)).map(t => canonical(mainArtist(t.artist))));
    // A provider can return an entire album by the seed artist. Add style
    // matches in that case, and expand a different recording if untagged.
    const similar = related.find(fresh);
    const query = [style.moods[0], style.genres[0]].filter(Boolean).join(" ");
    const extra = diverse.size >= 4 ? [] : query
      ? await searchSongs(query + " songs", signal)
      : similar && related.length > 1 ? await nearby(similar, signal) : [];
    const ranked = recommend(library, local, {
      profile, rotation, related: [{ seed: seed.id, songs: related },
        { seed: seed.id, songs: extra, indirect: true }],
    }).filter(fresh);
    const provider = new Set([...related,...extra].map(t=>t.id));
    const score = new Map(ranked.map((t,i) => [t.id,
      matches(t) * 4 + Number(otherArtist(t)) * 8 + Number(provider.has(t.id)) * 6 - i]));
    return ranked.sort((a, b) => score.get(b.id)! - score.get(a.id)!).slice(0, 40);
  }
  const station = request.mode === "station";
  const artists = station ? [request.artist] : mixArtists(request.seed);
  const results: Track[][] = [];
  // Limit concurrent requests for unusually long collaboration credits.
  for (let i = 0; i < artists.length && !signal.aborted; i += 3) {
    results.push(...await Promise.all(artists.slice(i, i + 3).map(a => artistSongs(a, signal))));
  }
  const seed = station ? undefined : request.seed;
  const catalog = station ? request.songs ?? [] : [];
  const related = seed && results.some(group => !group.some(t => recording(t) !== recording(seed)))
    ? await nearby(seed, signal) : [];
  const pool = [...results.flat(), ...related, ...catalog, ...fallback];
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
  const [related, songs] = await Promise.all([nearby(current, signal), releases().catch(() => [])]);
  return [...related, ...songs];
}

export function extendStation(artist: ArtistCredit, order: Track[], current: string, pool: Track[], library: Library) {
  const index = order.findIndex(t => t.id === current);
  if (index < 0 || index < order.length - 4) return;
  const eligible = withoutExcluded(groupSongs(pool), [...(library.hidden ?? []), ...order]).filter(t => matchesArtist(t, artist));
  const ranked = recommend(library, eligible, {rotation: Math.floor(Math.random() * 1e6)});
  const retained = order.slice(Math.max(0, index - 24));
  const more = interleave([artist], ranked, retained).slice(0, 14);
  if (more.length) return [...retained, ...more];
}
