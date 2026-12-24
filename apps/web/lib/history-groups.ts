import type { Library, PlayOrigin, Playlist, Track } from "./catalog";

export type RecentGroup = {
  type: "collection";
  origin: PlayOrigin;
  tracks: Track[];
  at: number;
  playlist?: Playlist;
};

export type RecentSingle = {
  type: "track";
  track: Track;
  at: number;
};

export type RecentItem = RecentGroup | RecentSingle;

// Group listens from playlists, albums, EPs, singles and podcasts into one
// entry with the played songs nested underneath. Standalone songs remain loose.
export function buildRecentGroups(library: Library): RecentItem[] {
  const trackById = new Map<string, Track>();
  for (const t of library.history) trackById.set(t.id, t);
  for (const t of library.likes) if (!trackById.has(t.id)) trackById.set(t.id, t);
  for (const p of library.playlists) {
    for (const t of p.tracks) if (!trackById.has(t.id)) trackById.set(t.id, t);
  }
  const playlistById = new Map(library.playlists.map((p) => [p.id, p]));

  const items: RecentItem[] = [];
  const groups = new Map<string, RecentGroup>();
  const groupedTracks = new Set<string>();
  const seenSingles = new Set<string>();
  const seenAny = new Set<string>();

  const listens = [...(library.listens ?? [])].sort((a, b) => b.at - a.at);
  for (const l of listens) {
    const track = trackById.get(l.id);
    if (!track) continue;
    if (l.origin?.id && l.origin.name) {
      const key = l.origin.id;
      let group = groups.get(key);
      if (!group) {
        const playlist = playlistById.get(key);
        group = {
          type: "collection",
          origin: playlist
            ? { ...l.origin, name: playlist.name, source: playlist.source ?? l.origin.source }
            : l.origin,
          tracks: [],
          at: l.at,
          playlist,
        };
        groups.set(key, group);
        items.push(group);
      }
      if (!group.tracks.some((t) => t.id === track.id)) {
        group.tracks.push(track);
      }
      groupedTracks.add(track.id);
      seenAny.add(track.id);
    } else if (!seenAny.has(track.id) && !seenSingles.has(track.id)) {
      seenSingles.add(track.id);
      seenAny.add(track.id);
      items.push({ type: "track", track, at: l.at });
    }
  }

  // Keep legacy history tracks that have no Listen entry yet.
  for (const t of library.history) {
    if (seenAny.has(t.id) || groupedTracks.has(t.id)) continue;
    seenAny.add(t.id);
    items.push({ type: "track", track: t, at: 0 });
  }

  return items;
}
