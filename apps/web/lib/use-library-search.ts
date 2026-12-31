import { useEffect, useMemo, useRef, useState } from "react";
import type { Library, Track } from "./catalog";
import { fuzzySearchLibrary, libraryTracks } from "./fuzzy-search";
import { groupSongs } from "./recordings";
import type { SearchInput, SearchOutput } from "./library-worker";

export type LocalMatches = ReturnType<typeof fuzzySearchLibrary>;
const empty: LocalMatches = { songs: [], playlists: [], suggestions: [] };

// This hook lives above the query-keyed results. A worker belongs to one
// immutable library and listening session, never to an individual keystroke.
export function useLibrarySearch(library: Library, downloads: Track[], query: string, exactId?: string) {
  const snapshot = useMemo(() => {
    const count = library.likes.length + library.history.length + downloads.length +
      library.playlists.reduce((n, list) => n + list.tracks.length, 0);
    if (count < 2000 || typeof Worker === "undefined") return;
    const tracks = new Map(libraryTracks(library));
    for (const track of downloads) if (!tracks.has(track.id)) tracks.set(track.id, track);
    return { tracks, playlists: library.playlists };
  }, [library, downloads]);
  const worker = useRef<Worker | null>(null);
  const request = useRef(0);
  const [failed, setFailed] = useState<typeof snapshot>();
  const [reply, setReply] = useState<{ snapshot: typeof snapshot; query: string; matches: LocalMatches }>();

  useEffect(() => {
    if (!snapshot) return;
    let active = true;
    try {
      const thread = new Worker(new URL("./library-worker.ts", import.meta.url), { name: "avren-library" });
      worker.current = thread;
      thread.onerror = event => {
        event.preventDefault();
        if (active) setFailed(snapshot);
      };
      thread.onmessageerror = () => { if (active) setFailed(snapshot); };
      thread.postMessage({
        tracks: Array.from(snapshot.tracks.values(), ({ id, title, artist, artistId, duration, requestedVideo }) =>
          ({ id, title, artist, artistId, duration, requestedVideo })),
        playlists: snapshot.playlists.map(({ id, name }) => ({ id, name })),
      } satisfies SearchInput);
    } catch {
      setFailed(snapshot);
    }
    return () => {
      active = false;
      worker.current?.terminate();
      worker.current = null;
    };
  }, [snapshot]);

  const useIndex = !!snapshot && failed !== snapshot && !exactId;
  useEffect(() => {
    const thread = worker.current;
    if (!thread || !snapshot || !useIndex || !query.trim()) return;
    const id = ++request.current;
    thread.onmessage = ({ data }: MessageEvent<SearchOutput>) => {
      if (data.request !== id) return;
      const songs = data.groups.flatMap(ids => groupSongs(ids.map(key => snapshot.tracks.get(key)!)));
      const playlists = data.playlists.map(key => snapshot.playlists.find(p => p.id === key)!);
      setReply({ snapshot, query, matches: { songs, playlists, suggestions: data.suggestions } });
    };
    thread.postMessage({ query, request: id } satisfies SearchInput);
    return () => { thread.onmessage = null; };
  }, [query, snapshot, useIndex]);

  return useMemo(() => {
    if (!useIndex) return fuzzySearchLibrary(library, query, exactId, downloads);
    return reply?.snapshot === snapshot && reply?.query === query ? reply.matches : empty;
  }, [useIndex, snapshot, reply, query, library, exactId, downloads]);
}
