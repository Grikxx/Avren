import type { Library, Track } from "./catalog";
import { mainArtist, normalized } from "./credits";
import { jitter, type taste } from "./recommend";

export type CollectionKind = "artist" | "album" | "playlist" | "ep" | "podcast";
export type CollectionPick = {
  kind: CollectionKind;
  id: string;
  title: string;
  subtitle: string;
  year?: string;
  coverUrl: string;
};
type Source = Pick<Track, "id" | "artist">;
export type Discovery = { source: Source; items: CollectionPick[] };
const artistName = (artist: string) => normalized(mainArtist(artist));

// Start with the listener's seeds, filling open slots from different artists
// in the current mix. A follow alone has no song ID until search resolves it.
export function collectionSources(seeds: Source[], songs: Track[]) {
  const sources = new Map<string, Source>();
  for (const song of [...seeds, ...songs]) {
    const artist = artistName(song.artist);
    if (!song.id || !artist || sources.has(artist)) continue;
    sources.set(artist, { id: song.id, artist: mainArtist(song.artist) });
    if (sources.size === 3) break;
  }
  return [...sources.values()];
}

export function rankCollections(
  kind: CollectionKind,
  library: Library,
  profile: ReturnType<typeof taste>,
  groups: Discovery[],
  songs: Track[],
  rotation: number,
) {
  const followed = new Set((library.artists ?? []).map(artistName));
  const saved = new Set(library.playlists.map((p) => p.source));
  const support = new Map<string, number>();
  for (const [i, t] of songs.entries()) {
    const id =
      kind === "artist" ? t.artistId : kind === "album" ? t.albumId : undefined;
    if (id) support.set(id, (support.get(id) ?? 0) + 1 / (1 + i / 8));
  }
  const choices = new Map<
    string,
    { item: CollectionPick; score: number; topic: string }
  >();
  for (const { source, items } of groups) {
    const origin = artistName(source.artist);
    const weight = 1 + Math.tanh((profile.artists.get(origin) ?? 0) / 8);
    const seen = new Set<string>();
    for (const item of items) {
      if (item.kind !== kind || saved.has(item.id) || seen.has(item.id))
        continue;
      const artist = artistName(kind === "artist" ? item.title : item.subtitle);
      if (
        kind === "artist" &&
        (followed.has(artist) ||
          artist === origin ||
          (profile.artists.get(artist) ?? 0) < 0)
      )
        continue;
      const vote = weight / (1 + seen.size / 8);
      seen.add(item.id);
      const previous = choices.get(item.id);
      if (previous) {
        previous.score += vote;
        continue;
      }
      const relevance =
        kind === "playlist" || kind === "podcast"
          ? Number(origin.length > 2 && normalized(item.title).includes(origin))
          : Math.log1p(support.get(item.id) ?? 0) +
            profile.affinity(origin, artist);
      choices.set(item.id, {
        item:
          kind === "artist"
            ? { ...item, subtitle: "Similar to " + source.artist }
            : item,
        topic: kind === "album" || kind === "ep" || kind === "podcast" ? artist : origin,
        score: vote + relevance + (kind === "ep" && artist === origin ? 2 : 0) + jitter(item.id, rotation) * 0.85,
      });
    }
  }
  // Keep useful artist and release links from the songs if a provider shelf
  // is missing. Album artwork from the catalog takes priority.
  if (kind === "artist" || kind === "album") {
    for (const t of songs) {
      const id = kind === "artist" ? t.artistId : t.albumId;
      const title = kind === "artist" ? mainArtist(t.artist) : t.album;
      const artist = artistName(t.artist);
      if (
        !id ||
        !title ||
        choices.has(id) ||
        saved.has(id) ||
        (kind === "artist" &&
          (followed.has(artist) || profile.artists.has(artist)))
      )
        continue;
      choices.set(id, {
        item: {
          kind,
          id,
          title,
          coverUrl: t.coverUrl,
          subtitle: kind === "artist" ? "From your mix" : t.artist,
        },
        topic: artist,
        score: Math.tanh(support.get(id) ?? 0),
      });
    }
  }
  // Spread albums across artists and playlists across different sources.
  const exposure = new Map<string, number>();
  const unique = new Set<string>();
  const result: CollectionPick[] = [];
  const ranked = [...choices.values()].sort((a, b) => b.score - a.score);
  for (const row of ranked) {
    const count = exposure.get(row.topic) ?? 0;
    row.score -= count * (kind === "album" ? 0.75 : 0.25);
    exposure.set(row.topic, count + 1);
  }
  for (const { item } of ranked.sort((a, b) => b.score - a.score)) {
    const key =
      (normalized(item.title) || item.id) +
      (kind === "album" || kind === "ep" || kind === "podcast" ? "/" + artistName(item.subtitle) : "");
    if (unique.has(key)) continue;
    unique.add(key);
    result.push(item);
  }
  return result;
}
