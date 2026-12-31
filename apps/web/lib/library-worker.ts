import type { Library, Track } from "./catalog";
import { fuzzySearchLibrary, prepareLibrary } from "./fuzzy-search";
import { sourcesOf } from "./recordings";

// Keep only searchable fields in this worker. Return IDs so the UI still uses
// the original tracks, credits, playback candidates and complete playlists.
export type SearchFields = Pick<Track, "id" | "title" | "artist" | "artistId" | "duration" | "requestedVideo">;
export type SearchInput =
  | { tracks: SearchFields[]; playlists: { id: string; name: string }[] }
  | { query: string; request: number };
export type SearchOutput = {
  request: number;
  groups: string[][];
  playlists: string[];
  suggestions: string[];
};

let library: Library;
self.onmessage = ({ data }: MessageEvent<SearchInput>) => {
  if ("tracks" in data) {
    library = {
      likes: data.tracks.map(t => ({ ...t, coverUrl: "" })),
      playlists: data.playlists.map(p => ({ ...p, tracks: [] })),
      history: [],
    };
    prepareLibrary(library);
    return;
  }
  const matches = fuzzySearchLibrary(library, data.query);
  self.postMessage({
    request: data.request,
    groups: matches.songs.map(t => [t.id, ...sourcesOf(t).filter(s => s.id !== t.id).map(s => s.id)]),
    playlists: matches.playlists.map(p => p.id),
    suggestions: matches.suggestions,
  } satisfies SearchOutput);
};
