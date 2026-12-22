import { collectionKind, type Library, type Listen, type Track, type ArtistProfile, spotlights } from "./catalog";
import { normalized } from "./credits";
import { localDay, topSongs } from "./listening";
import { mixArtists, songStyle } from "./mixes";

const day = 86_400_000;
// Work in calendar days, including across daylight saving transitions.
const ordinal = (date: string) => Date.parse(date + "T00:00:00Z") / day;
const iso = (n: number) => new Date(n * day).toISOString().slice(0, 10);
export const hourName = (n: number) => String(n).padStart(2, "0") + ":00";
export const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export type Rank = {
  id: string;
  label: string;
  count: number;
  seconds: number;
  timed: number;
  track?: Track;
  artist?: ArtistProfile;
  album?: string;
  subtitle?: string;
};
export type Period = { days: number; from: string; to: string };
type Totals = Pick<Rank, "count" | "timed" | "seconds">;
const total = (): Totals => ({ count: 0, seconds: 0, timed: 0 });
function add(out: Totals, e: Listen) {
  out.count++;
  if (e.seconds != null) {
    out.seconds += e.seconds;
    out.timed++;
  }
}

export function statistics(library: Library, { days, from, to }: Period, now = Date.now()) {
  const today = ordinal(localDay(now));
  const all = (library.listens ?? []).filter(e => e.at >= 0 && e.at <= now)
    .sort((a, b) => a.at - b.at);
  const first = all.length ? ordinal(localDay(all[0]!.at)) : today;
  const end = days < 0 && to ? Math.min(ordinal(to), today) : today;
  const start = days > 0 ? today - days + 1 : days < 0 && from ? ordinal(from) : Math.min(first, end);
  const span = Math.max(1, end - start + 1);
  // At most 40 interactive columns. A single day expands into hourly detail.
  const hourly = span === 1;
  const stride = span <= 40 ? 1 : span <= 210 ? 7 : Math.ceil(span / 32);
  const timeline = Array.from({length: hourly ? 24 : Math.ceil(span / stride)}, (_, i) => ({
    ...total(), start: hourly ? hourName(i) : iso(start + i * stride),
    end: hourly ? "" : iso(Math.min(end, start + (i + 1) * stride - 1)),
  }));
  const seen = new Set<string>();
  const previous = total();
  const events: Listen[] = [];
  let discoveries = 0;
  for (const e of all) {
    const n = ordinal(localDay(e.at));
    if (n > end) break;
    if (n >= start) {
      events.push(e);
      if (!seen.has(e.id)) discoveries++;
      const i = hourly ? new Date(e.at).getHours() : Math.floor((n - start) / stride);
      add(timeline[i]!, e);
    } else if (n >= start - span) add(previous, e);
    seen.add(e.id);
  }

  const maps = {
    Songs: new Map<string, Rank>(), Artists: new Map<string, Rank>(),
    Albums: new Map<string, Rank>(), Collaborations: new Map<string, Rank>(),
    Genres: new Map<string, Rank>(), Moods: new Map<string, Rank>(),
    Days: new Map<string, Rank>(), Hours: new Map<string, Rank>(),
    Weekdays: new Map<string, Rank>(), Months: new Map<string, Rank>(),
    Sources: new Map<string, Rank>(),
  };
  const sorted = (map: Map<string, Rank>) => [...map.values()].sort((a,b) => b.count - a.count || b.seconds - a.seconds);
  const rows = new Map(topSongs(events, library).map(({track}) => [
    track.id, { track, artists: mixArtists(track), style: songStyle(track) },
  ]));
  const profiles = new Map(library.artistProfiles?.map(p => [normalized(p.name), p]));
  const liked = new Set(library.likes.map(t => t.id));
  const followed = new Set(library.artists?.map(normalized));
  const heatmap = weekdays.map(() => Array.from({length: 24}, total));
  const current = total();
  const sourceNames = {station: "Artist stations", artist: "Artist mixes", style: "Mood & genre mixes", suggestions: "Suggestions", queue: "Other playback"};
  let completed = 0, skipped = 0, favorites = 0, collaborations = 0, weekend = 0, jam = 0, followedPlays = 0;
  let sessions = 0, sessionLength = 0, longestSession = 0, sessionTime = 0, longestSessionTime = 0;
  let lastEnd = 0, repeated = 0, run = 0, longestRun = 0, previousSong = "", genresKnown = 0, moodsKnown = 0;
  let longestPlay: Listen | undefined;
  for (const e of events) {
    const {track, artists, style} = rows.get(e.id)!;
    const date = localDay(e.at);
    const clock = new Date(e.at);
    const weekday = (clock.getDay() + 6) % 7;
    const hour = clock.getHours();
    add(current, e);
    add(heatmap[weekday]![hour]!, e);
    if (e.feedback === "completed") completed++;
    if (e.feedback === "skipped") skipped++;
    if (e.jam) jam++;
    if (weekday >= 5) weekend++;
    if (liked.has(e.id)) favorites++;
    if (artists.some(a => followed.has(normalized(a.name)))) followedPlays++;
    if (style.genres.length) genresKnown++;
    if (style.moods.length) moodsKnown++;
    if (e.seconds && e.seconds > (longestPlay?.seconds ?? 0)) longestPlay = e;

    // A session ends after 30 minutes with no recorded playback.
    if (!sessions || e.at - lastEnd > 30 * 60_000) {
      sessions++;
      sessionLength = 0;
      sessionTime = 0;
      previousSong = "";
    }
    lastEnd = e.at + (e.seconds ?? 0) * 1000;
    sessionTime += e.seconds ?? 0;
    longestSessionTime = Math.max(longestSessionTime, sessionTime);
    longestSession = Math.max(longestSession, ++sessionLength);
    if (previousSong === e.id) { repeated++; run++; } else run = 1;
    longestRun = Math.max(longestRun, run);
    previousSong = e.id;

    const rank = (map: Map<string, Rank>, id: string, label = id, extra: Partial<Rank> = {}) => {
      if (!map.has(id)) map.set(id, { ...total(), id, label, ...extra });
      add(map.get(id)!, e);
    };
    rank(maps.Songs, track.id, track.title, {track});
    for (const a of artists) {
      const key = normalized(a.name);
      const profile = profiles.get(key);
      const photo = spotlights.find(p => p.name === a.name)?.photo;
      rank(maps.Artists, key, a.name, {artist: {
        name: a.name, id: a.id ?? profile?.id,
        coverUrl: profile?.coverUrl || (photo ? "/art/" + photo + ".jpg" : track.coverUrl),
      }});
    }
    if (artists.length > 1) {
      collaborations++;
      rank(maps.Collaborations, artists.map(a => normalized(a.name)).sort().join("/"), artists.map(a => a.name).join(" & "));
    }
    if (track.album) rank(maps.Albums, track.albumId || track.artist + "/" + track.album, track.album,
      {album: track.albumId, subtitle: track.artist, track});
    for (const label of style.genres) rank(maps.Genres, label);
    for (const label of style.moods) rank(maps.Moods, label);
    rank(maps.Weekdays, weekdays[weekday]!);
    rank(maps.Hours, hourName(hour));
    rank(maps.Days, date);
    rank(maps.Months, date.slice(0, 7));
    if (e.source) rank(maps.Sources, sourceNames[e.source]);
  }

  let streak = 0, bestStreak = 0, lastDay = -Infinity;
  for (const date of maps.Days.keys()) {
    const n = ordinal(date);
    streak = n === lastDay + 1 ? streak + 1 : 1;
    bestStreak = Math.max(bestStreak, streak);
    lastDay = n;
  }
  if (lastDay < end - Number(end === today)) streak = 0;
  const rankings = Object.fromEntries(
    Object.entries(maps).map(([name, map]) => [name, sorted(map)]),
  ) as Record<keyof typeof maps, Rank[]>;
  const times = events.flatMap(e => e.seconds == null ? [] : [e.seconds]).sort((a,b) => a - b);
  const median = times.length ? (times[Math.floor(times.length / 2)]! + times[Math.floor((times.length - 1) / 2)]!) / 2 : 0;
  const firstPlay = events[0];
  const lastPlay = events.at(-1);
  return {
    from: iso(start), to: iso(end), span, hourly, timeline, current, previous, heatmap, rankings,
    favorites, followedPlays, collaborations, weekend, jam, genresKnown, moodsKnown, median,
    streak, bestStreak, sessions, longestSession, longestSessionTime, longestPlay, repeated, longestRun,
    firstPlay, lastPlay, discoveries, completed, skipped,
    unfinished: events.length - completed - skipped,
    replays: events.length - discoveries,
    oneOffs: rankings.Songs.filter(t => t.count === 1).length,
    songCount: rows.size, activeDays: maps.Days.size, artistCount: maps.Artists.size,
  };
}
export type Statistics = ReturnType<typeof statistics>;

export function libraryStats(library: Library) {
  const types = { playlist: 0, album: 0, ep: 0, single: 0, podcast: 0 };
  const saved = new Map(library.likes.map(t => [t.id, t]));
  const played = new Set(library.listens?.map(e => e.id));
  let pinned = 0;
  for (const list of library.playlists) {
    types[collectionKind(list)]++;
    if (list.pinned) pinned++;
    for (const t of list.tracks) saved.set(t.id, t);
  }
  const songs = [...saved.values()];
  return {
    ...types, pinned, tracks: saved.size, liked: library.likes.length,
    followed: library.artists?.length ?? 0, hidden: library.hidden?.length ?? 0,
    unplayed: songs.filter(t => !played.has(t.id)).length,
    seconds: songs.reduce((sum, t) => sum + t.duration, 0),
  };
}
