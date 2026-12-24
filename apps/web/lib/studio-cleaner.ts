import type { Track } from "./catalog";
import type { Credit } from "./playlist-data";
import {
  canonicalKey, cleanArtistName, cleanStudioTitle, decodeHtmlEntities,
  getCanonicalEntry, leadArtistNorm, matchesEdition, normalizeText, registerCanonicalCover,
} from "./canonical";
import { clientSyntheticId, parseSaavnItem, type ClientSaavnTrack } from "./device-meta";
import { deviceImporter, deviceRequest, spotifyCredit, type ImportCredit } from "./device-import";

export type MatchEntry = {
  credit: Credit;
  options: Track[];
  selected?: Track;
  skipped?: boolean;
  failed?: boolean;
};

const label = /\b(?:t-series|sony\s*music|zee\s*music|yrf|saregama|vevo|speed\s*records|desi\s*melodies|white\s*hill|geet\s*mp3|tips|records|entertainment|channel|youtube music|unknown)\b/i;
const promo = /\b(?:official|video|lyrics?|lyrical|visuali[sz]er|4k|hd|audio|new song|latest|out now)\b/i;
const firstArtist = (s: string) => s.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*/i)[0]?.trim() || s;
const compact = (s: string) => normalizeText(s).replace(/\s/g, "");
function sameArtist(a: string, b: string) {
  const name = compact(firstArtist(a));
  return !!name && b.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b|\bwith\b|;)\s*/i).some(value => compact(value) === name);
}

export function splitVideoTitle(rawTitle: string, rawArtist: string) {
  const channel = cleanArtistName(rawArtist).replace(/\s+official(?:\s+music)?$/i, "").trim();
  const [head, ...parts] = decodeHtmlEntities(rawTitle).split(/\s*[|｜]\s*/);
  const clean = (s: string) => cleanStudioTitle(s)
    .replace(/\s*[-–—:]?\s*\b(?:official\s+(?:music\s+)?(?:video|audio|lyric(?:s)?(?:\s+video)?|visualizer|mv)|full\s+(?:video|song)|lyrical\s+video|music\s+video|video\s+song)\b.*$/i, "")
    .replace(/\s*[[(]\s*[\])]\s*/g, " ").replace(/\s+[-–—]\s*$/, "").trim();
  let title = clean(head || "") || cleanStudioTitle(rawTitle) || rawTitle.trim();
  let artist = channel;
  // Prefer a spaced separator so a hyphen in an artist's name survives.
  const dash = title.match(/^(.+?)(?:\s+[-–—:]\s+|[–—])(.+)$/);
  if (dash && !/^(?:remix|live|acoustic|instrumental|remaster|slowed|sped up|cover|demo|unplugged)\b/i.test(dash[2]!)) {
    const left = dash[1]!.trim(), right = dash[2]!.trim();
    if (sameArtist(right, channel) || label.test(left)) {
      title = label.test(left) ? right : left;
      artist = label.test(left) ? channel : right;
    } else if (!promo.test(right)) {
      title = right;
      artist = left;
    }
  } else if ((!channel || label.test(channel)) && parts[0] && !promo.test(parts[0]) && !label.test(parts[0])) {
    artist = cleanArtistName(parts[0]);
  }
  // A qualifier after a pipe still describes a different recording.
  for (const part of parts) {
    if (!matchesEdition(title, title + " " + part) && part.length < 55) title += " " + clean(part);
  }
  return { title: title.trim(), artist: artist || rawArtist.trim() || "Unknown" };
}

function overlap(a: string, b: string) {
  const one = new Set(a.split(" ")), two = new Set(b.split(" "));
  return [...one].filter(t => two.has(t)).length / Math.max(one.size, two.size);
}

function score(q: Credit, item: Track, video: boolean) {
  if (!matchesEdition(q.title, item.title)) return 0;
  const a = normalizeText(q.title), b = normalizeText(item.title);
  if (!a || !b || !sameArtist(q.artist, item.artist)) return 0;
  const exact = a === b;
  const spelling = (s: string) => s.replace(/([aeiou])\1+/g, "$1");
  const t = exact ? 1 : a.length >= 5 && spelling(a) === spelling(b) ? 0.95 : overlap(a, b);
  if (t < 0.8) return 0;
  const timed = q.duration > 10 && item.duration > 10;
  const delta = timed ? Math.abs(q.duration - item.duration) : 0;
  // Intros and credits are common in official videos. Only loosen the timing
  // gate with a strong title, artist and edition match. Spotify stays strict.
  if (delta > (video && t >= 0.95 ? Math.min(100, Math.max(40, q.duration * 0.4)) : 10)) return 0;
  return t * 0.8 + (timed ? 0.15 / (1 + delta / 12) : 0.06)
    + (leadArtistNorm(q.artist) === leadArtistNorm(item.artist) ? 0.05 : 0);
}

function saavnTrack(item: ClientSaavnTrack): Track {
  return {
    id: clientSyntheticId("sv", item.id), title: item.title.slice(0, 200), artist: item.artist.slice(0, 120),
    album: item.album?.slice(0, 200), duration: item.duration, coverUrl: item.coverUrl, source: "saavn",
  };
}
type AudiusItem = {
  id: string; title: string; user?: { name?: string; handle?: string }; duration: number; is_streamable?: boolean;
};
type ArchiveItem = { identifier: string; title: string; creator?: string | string[] };

export function createMatcher(
  local: Track[],
  signal: AbortSignal,
  youtube = deviceImporter(signal),
) {
  const index = new Map<string, Track[]>();
  for (const item of local) {
    const key = normalizeText(item.title);
    const list = index.get(key) || [];
    list.push(item);
    index.set(key, list);
  }
  const cached = new Map<string, Promise<MatchEntry>>();
  const saavnItems = new WeakMap<Track, ClientSaavnTrack>();
  const queryFor = (q: Credit) => [q.title, firstArtist(q.artist)].join(" ").trim().slice(0, 140);
  async function searchSaavn(query: string) {
    const qs = new URLSearchParams({
      __call: "search.getResults", _format: "json", _marker: "0", api_version: "4", ctx: "web64",
      p: "1", n: "10", q: query,
    });
    const res = await deviceRequest("meta/saavn?" + qs, signal);
    const data: { results?: Parameters<typeof parseSaavnItem>[0][] } = await res.json();
    return (data.results ?? []).flatMap(row => {
      const item = parseSaavnItem(row);
      if (!item?.encUrl || !item.artist || !item.title) return [];
      const song = saavnTrack(item);
      saavnItems.set(song, item);
      return [song];
    });
  }
  function remember(song: Track) {
    const item = saavnItems.get(song);
    if (!item) return;
    registerCanonicalCover(song.title, song.artist, song.coverUrl, 2, {
      saavnId: item.id, encUrl: item.encUrl, lang: item.language, playCount: item.playCount,
    });
  }
  async function audius(query: string): Promise<Track[]> {
    const res = await deviceRequest("meta/audius?" + new URLSearchParams({ query, app_name: "avren", limit: "8" }), signal, 4000);
    const data: { data?: AudiusItem[] } = await res.json();
    return (data.data ?? []).flatMap(t => {
      const artist = t.user?.name || t.user?.handle;
      if (!artist || !t.title || !/^[a-zA-Z0-9]{4,20}$/.test(t.id) || t.is_streamable === false) return [];
      return [{ id: clientSyntheticId("au", t.id), title: t.title.slice(0, 200), artist: artist.slice(0, 120),
        duration: Math.max(0, Math.round(t.duration || 0)), coverUrl: "/art/records.jpg" }];
    });
  }
  async function archive(credit: Credit): Promise<Track[]> {
    const qs = new URLSearchParams({
      q: "mediatype:audio AND title:(" + normalizeText(credit.title) + ") AND creator:(" + leadArtistNorm(credit.artist) + ")",
      rows: "4", output: "json",
    });
    for (const key of ["identifier", "creator", "title"]) qs.append("fl[]", key);
    const res = await deviceRequest("meta/archive?" + qs, signal, 4000);
    const data: { response?: { docs?: ArchiveItem[] } } = await res.json();
    return (data.response?.docs ?? []).flatMap(row => {
      const artist = Array.isArray(row.creator) ? row.creator.join(", ") : row.creator;
      if (!artist || !row.title || !row.identifier) return [];
      return [{ id: clientSyntheticId("ar", row.identifier), title: row.title.slice(0, 200),
        artist: artist.slice(0, 120), duration: credit.duration, coverUrl: "/art/records.jpg" }];
    });
  }

  async function match(credit: Credit, input: ImportCredit, video: boolean): Promise<MatchEntry> {
    const options = new Map<string, Track>();
    const query = queryFor(credit);
    const title = credit.title.slice(0, 140);
    const stored = getCanonicalEntry(credit.title, credit.artist);
    const available = index.get(normalizeText(credit.title)) ?? [];
    const stages: (() => Promise<Track[]>)[] = [
      async () => available,
      async () => stored?.saavnId && stored.encUrl ? [{
        id: clientSyntheticId("sv", stored.saavnId), title: credit.title, artist: credit.artist,
        coverUrl: stored.coverUrl || "/art/records.jpg", duration: credit.duration, source: "saavn",
      }] : [],
      () => searchSaavn(query),
    ];
    if (video && query !== title) stages.push(() => searchSaavn(title));
    stages.push(() => audius(query));
    // Archive is a desktop resolver. Android has no corresponding audio stage.
    if (typeof navigator === "undefined" || !navigator.userAgent.includes("AvrenPlayback/")) stages.push(() => archive(credit));
    if (input.song && !video) stages.push(async () => [input.song!]);
    stages.push(() => youtube.songs(query));
    let failed = false;
    for (const stage of stages) {
      signal.throwIfAborted();
      const rows = await stage().catch(() => { failed = true; return []; });
      signal.throwIfAborted();
      let best: Track | undefined, highest = 0;
      for (const row of rows) {
        if (video && input.song?.id === row.id) continue;
        const rank = score(credit, row, video);
        if (rank > highest) { best = row; highest = rank; }
        if (matchesEdition(credit.title, row.title) && normalizeText(row.title) === normalizeText(credit.title)) options.set(row.id, row);
      }
      if (best) {
        remember(best);
        return { credit, options: [best], selected: best };
      }
    }
    return { credit, options: [...options.values()].slice(0, 5), failed: !options.size && failed };
  }

  async function resolve(input: ImportCredit) {
    let raw = input;
    if (raw.spotifyTrack && raw.title === raw.spotifyTrack) raw = await spotifyCredit(raw.spotifyTrack, signal);
    const video = !!raw.video || promo.test(raw.title) && /[([]|\s[-–—|]\s/.test(raw.title);
    const clean = video ? splitVideoTitle(raw.title, raw.artist)
      : { title: cleanStudioTitle(raw.title) || raw.title, artist: cleanArtistName(raw.artist) || raw.artist };
    const credit: Credit = { title: clean.title.slice(0, 150), artist: clean.artist.slice(0, 100),
      duration: raw.duration, spotifyTrack: raw.spotifyTrack };
    const key = [canonicalKey(credit.title, credit.artist), credit.duration, video].join("|");
    let pending = cached.get(key);
    if (!pending) {
      pending = match(credit, raw, video);
      cached.set(key, pending);
    }
    return { ...await pending, credit };
  }

  async function search(query: string) {
    const hits = await searchSaavn(query).catch(() => []);
    signal.throwIfAborted();
    if (hits.length) {
      hits.forEach(remember);
      return hits;
    }
    return youtube.songs(query);
  }

  async function batch(credits: ImportCredit[], progress: (done: number) => void) {
    const rows: MatchEntry[] = new Array(credits.length);
    let cursor = 0, done = 0;
    const worker = async () => {
      while (cursor < credits.length) {
        signal.throwIfAborted();
        const i = cursor++, credit = credits[i]!;
        rows[i] = await resolve(credit).catch(() => ({ credit, options: [], failed: true }));
        signal.throwIfAborted();
        if (++done % 4 === 0 || done === credits.length) progress(done);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, credits.length) }, worker));
    return rows;
  }
  return { batch, search };
}
