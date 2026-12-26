import type { Library, Track, PlayOrigin, Playlist } from "./catalog";

export type HistoryItem = { id: string; track: Track; at?: number; from?: string; origin?: PlayOrigin };

// The history index has one Track per song. The listening log has one entry
// per play, including repeated tracks and the collection name at that time.
export function listeningHistory(library: Library): HistoryItem[] {
  const tracks = new Map(library.history.map(t => [t.id, t]));
  const plays = [...(library.listens ?? [])].sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  const result: HistoryItem[] = [];
  for (const play of plays) {
    const track = tracks.get(play.id) ?? {
      id: play.id, title: play.title, artist: play.artist, duration: 0, coverUrl: "/art/records.jpg",
    };
    const id = play.id + "/" + play.at;
    if (seen.has(id)) continue;
    seen.add(id);
    seen.add(track.id);
    result.push({ id, track, at: play.at, from: play.origin?.name, origin: play.origin });
  }
  for (const track of library.history) {
    if (!seen.has(track.id)) result.push({ id:track.id, track });
  }
  return result;
}
type Group = { type:"collection"; id:string; origin:PlayOrigin; playlist?:Playlist; tracks:Track[]; plays:HistoryItem[] };
export type RecentItem = Group | { type:"track"; id:string; track:Track; entry:HistoryItem };

export function buildRecentGroups(library: Library, timeline?: HistoryItem[]): RecentItem[] {
  const lists = new Map(library.playlists.map(p=>[p.id,p]));
  const result: RecentItem[] = [];
  const groups = new Map<string, Group>();
  const seen = new Set<string>();
  for (const entry of timeline ?? listeningHistory(library)) {
    const { origin, track } = entry;
    if (!origin) {
      if (timeline || !seen.has(track.id)) result.push({type:"track", id:entry.id, track, entry});
    } else {
      let group = groups.get(origin.id);
      if (!group) {
        const playlist = lists.get(origin.id);
        group = {type:"collection", id:"group/"+origin.id, playlist, tracks:[], plays:[],
          origin:playlist ? { ...origin, name:playlist.name } : origin};
        groups.set(origin.id, group);
        result.push(group);
      }
      group.plays.push(entry);
      const key = group.id + "/" + track.id;
      if (!seen.has(key)) group.tracks.push(track);
      seen.add(key);
    }
    seen.add(track.id);
  }
  return result;
}
