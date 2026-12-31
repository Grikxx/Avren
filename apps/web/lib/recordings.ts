import type { AudioCopy, Quality } from "./audio-cache";
import { cleanArtistName, decodeHtmlEntities } from "./canonical";
import type { Track } from "./catalog";

// Keep word order and vowel marks. Remove packaging labels only, never edition names.
function words(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

export function recordingKey(t: Pick<Track, "title" | "artist">) {
  const artist = words(cleanArtistName(t.artist));
  if (!artist || /^(?:various artists|unknown|unknown artist)$/.test(artist)) return "";
  let title = decodeHtmlEntities(t.title)
    .replace(/(?:[[(]|\s+[|–—-]\s+)\s*(?:official\s+)?(?:music\s+)?(?:audio|video|lyrics?|lyric video|visuali[sz]er)(?:\s+(?:hd|4k))?\s*(?:[\])]|$)/gi, " ")
    .trim();
  const split = title.split(/\s+[-–—]\s+/);
  if (split.length > 1 && words(split[0]!) === artist) title = split.slice(1).join(" ");
  const name = words(title);
  return name ? artist + "|" + name : "";
}

type Identity = Pick<Track, "id" | "title" | "artist" | "duration" | "artistId">;
function compatibleDuration(a: number, b: number) {
  return a > 0 && b > 0 && Math.abs(a - b) <= Math.min(4, Math.max(1, Math.min(a, b) * 0.02));
}

// Each group has one fixed anchor. A chain of near matches cannot widen the tolerance.
export class RecordingIndex<T extends Identity> {
  private ids = new Map<string, T>();
  private keys = new Map<string, T[]>();
  find(track: Identity, key = recordingKey(track)) {
    const direct = this.ids.get(track.id);
    if (direct) return direct;
    const candidates = this.keys.get(key)?.filter(row =>
      compatibleDuration(row.duration, track.duration) &&
      !(track.artistId && row.artistId && track.artistId.slice(0, 2) === row.artistId.slice(0, 2) &&
        track.artistId !== row.artistId));
    // A bridge between two distinct recordings is not a verified copy.
    return candidates?.length === 1 ? candidates[0] : undefined;
  }
  add(track: T) {
    const key = recordingKey(track);
    const anchor = this.find(track, key);
    if (anchor) {
      this.ids.set(track.id, anchor);
      return anchor;
    }
    this.ids.set(track.id, track);
    if (key && track.duration > 0) {
      const matches = this.keys.get(key) ?? [];
      matches.push(track);
      this.keys.set(key, matches);
    }
    return track;
  }
}

// Keep alternate IDs in memory only. Queue serialization, likes and device
// transfers continue to use the original library ID and never include local paths.
const alternatives = new WeakMap<Track, readonly Track[]>();
export function sourcesOf(track: Track): readonly Track[] {
  return track.requestedVideo ? [track] : alternatives.get(track) ?? [track];
}

export function usableCopy(info: AudioCopy, quality: Quality, offline = false) {
  if (quality === "flac") return info.quality === "flac";
  return offline || quality === "auto" || info.quality === quality || info.pinned;
}

export type Readiness = {
  prepared?: string;
  cached?: ReadonlySet<string>;
  starts?: ReadonlyMap<string, number>;
};

// Compare measured startup within each readiness tier. With no measurements,
// prefer a direct catalog hint and keep arrival order on ties.
export const directVideo = "saavn,audius,archive,piped";

export function rankSources(rows: readonly Track[], ready: Readiness = {}) {
  function tier(t: Track) {
    if (t.id === ready.prepared) return 0;
    if (ready.cached?.has(t.id) || t.id.startsWith("file:")) return 1;
    return 2;
  }
  const direct = (t: Track) => t.source === "saavn" || t.id.startsWith("sv_");
  return [...rows].sort((a, b) => {
    const priority = tier(a) - tier(b);
    if (priority) return priority;
    const left = ready.starts?.get(a.id);
    const right = ready.starts?.get(b.id);
    if (left !== undefined || right !== undefined) {
      // Unknown sources have no measured advantage. A failed start is
      // recorded as Infinity until a successful retry in this session.
      if (left === right) return 0;
      if (left === Infinity || right === Infinity) return left === Infinity ? 1 : -1;
      return (left ?? Infinity) - (right ?? Infinity);
    }
    return Number(direct(b)) - Number(direct(a));
  });
}

export function groupSongs(rows: readonly Track[], ready: Readiness = {}, anchors: readonly Track[] = []) {
  const index = new RecordingIndex<Track>();
  for (const row of anchors) index.add(row);
  const groups = new Map<Track, Map<string, Track>>();
  for (const row of rows) {
    const key = index.add(row);
    let group = groups.get(key);
    if (!group) {
      group = new Map(sourcesOf(key).map(t => [t.id, t]));
      groups.set(key, group);
    }
    for (const t of sourcesOf(row)) group.set(t.id, t);
  }
  return [...groups].map(([anchor, choices]) => {
    if (choices.size === 1) return anchor;
    if (anchor.requestedVideo) return anchor;
    const ranked = rankSources([...choices.values()], ready);
    const winner = ranked[0]!;
    const cover = ranked.find(t => t.coverUrl && t.coverUrl !== "/art/records.jpg" && !t.id.startsWith("file:"));
    const display = { ...anchor, source: winner.source,
      coverUrl: !anchor.id.startsWith("file:") && cover ? cover.coverUrl : anchor.coverUrl };
    alternatives.set(display, ranked);
    return display;
  });
}

const alternate = /\s+(?:\(|\[|[-–—]\s+)(?:[^()[\]]*\s)?(?:live|remix|acoustic|instrumental|remaster(?:ed)?|sped up|slowed|karaoke|unplugged|demo|radio edit)(?:\s+[^()[\]]*)?[\])]?\s*$/i;

// Only collapse a specifically labelled version when the original by the
// same artist is present. Each version retains its own playback candidates.
export function splitVersions(rows: Track[], query: string) {
  const byKey = new Map(rows.map(t => [recordingKey(t), t]));
  const versions: Track[] = [];
  const main = rows.filter(t => {
    const title = t.title.replace(alternate, "").trim();
    if (!title || title === t.title) return true;
    const key = recordingKey({ ...t, title });
    const original = key && byKey.get(key);
    if (!original || original === t || /\b(live|remix|acoustic|instrumental|remaster(?:ed)?|sped up|slowed|karaoke|unplugged|demo|radio edit)\b/i.test(query)) return true;
    versions.push(t);
    return false;
  });
  return { main, versions };
}

export function searchSongs(
  top: Track | undefined, catalog: Track[], library: Track[], query: string,
  ready: Readiness, exactId?: string,
) {
  const primary = top ? [top, ...catalog] : catalog;
  if (exactId) {
    const exact = [...primary, ...library].flatMap(sourcesOf).find(t => t.id === exactId);
    return { top: undefined, songs: exact ? [{ ...exact, requestedVideo: true as const }] : [], local: [], versions: [] };
  }
  const catalogIds = new Set(primary.map(t => t.id));
  const groups = groupSongs([...primary, ...library], ready, library);
  const { main, versions } = splitVersions(groups, query);
  const remote: Track[] = [], local: Track[] = [];
  let featured: Track | undefined;
  for (const t of main) {
    const choices = sourcesOf(t);
    if (top && choices.some(c => c.id === top.id)) featured = t;
    else if (choices.some(c => catalogIds.has(c.id))) remote.push(t);
    else local.push(t);
  }
  return { top: featured, songs: remote, local, versions };
}


// Rebuild the memory-only choices after a queue round trip. Never write
// provider hints, alternate file IDs or additional rows into the snapshot.
export function reattachSources(queue: Track[], available: readonly Track[]) {
  const index = new RecordingIndex<Track>();
  const matches = new Map<Track, Track[]>();
  for (const t of queue) if (!t.requestedVideo) index.add(t);
  for (const copy of available) {
    const anchor = index.find(copy);
    if (!anchor || copy.requestedVideo) continue;
    const group = matches.get(anchor) ?? [];
    group.push(copy);
    matches.set(anchor, group);
  }
  for (const t of queue) {
    const candidates = matches.get(t);
    if (!candidates) continue;
    const rebuilt = groupSongs([t, ...candidates])[0]!;
    if (sourcesOf(rebuilt).length > 1) alternatives.set(t, sourcesOf(rebuilt));
  }
  return queue;
}

export function withoutExcluded(rows: Track[], exclude: Track[], muted: ReadonlySet<string> = new Set()) {
  const blocked = new RecordingIndex<Track>();
  for (const t of exclude) for (const copy of sourcesOf(t)) blocked.add(copy);
  return rows.filter(t => !sourcesOf(t).some(copy => blocked.find(copy) ||
    copy.artist.split(/,\s*|\s+(?:&|ft\.?|feat\.?|featuring|x)\s+/i)
      .some(name => muted.has(cleanArtistName(name).toLowerCase()))));
}
