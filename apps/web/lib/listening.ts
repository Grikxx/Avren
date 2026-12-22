import type { Library, Listen, Track } from "./catalog";
export function ranked(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export function topSongs(events: Listen[], library: Library) {
  const catalog = new Map(
    [
      ...library.playlists.flatMap((p) => p.tracks),
      ...library.likes,
      ...library.history,
    ].map((t) => [t.id, t]),
  );
  const details = new Map(events.map((t) => [t.id, t]));
  return ranked(events.map((t) => t.id)).map(([id, count]) => {
    const { title, artist } = details.get(id)!;
    const track: Track = catalog.get(id) ?? {
      id,
      title,
      artist,
      duration: 0,
      coverUrl: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
    };
    return { track, count };
  });
}
export function localDay(when: number) {
  const date = new Date(when);
  return new Date(when - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}
