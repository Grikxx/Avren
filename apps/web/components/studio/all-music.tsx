import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Play, Shuffle } from "lucide-react";
import { artistRecordings, type ArtistPage, type ReleaseInfo } from "@/lib/artist-directory";
import type { Playlist, Track } from "@/lib/catalog";
import { api } from "@/lib/api";
import { getEntityRawId, hasLocalMetaBridge } from "@/lib/device-meta";
import { useStudio } from "@/lib/studio";
import { SongList, useSongReadiness } from "./browse";
import { CoverImage } from "./artwork";

// Respect the standalone resolver’s playlist limit across navigations. Bridge
// reads, saved releases and cache hits never consume a request.
const requests: number[] = [];
function reserveRequest() {
  const now = Date.now();
  while (requests.length && requests[0]! <= now - 60_000) requests.shift();
  if (requests.length >= 12) return false;
  requests.push(now);
  return true;
}

function constrained() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!connection?.saveData || /2g/.test(connection?.effectiveType ?? "");
}

async function releaseTracks(release: ReleaseInfo, signal: AbortSignal) {
  const { id, title, kind } = release;
  const providerId = release.providerId ?? getEntityRawId(id);
  if (!navigator.onLine) return [];
  signal.throwIfAborted();
  if (!hasLocalMetaBridge() && !reserveRequest()) return [];
  const result = await api<Playlist>("playlist", { source: id, name: title, kind, providerId }, signal);
  return result.tracks;
}

export function AllMusic({ artist, id }: { artist: ArtistPage; id: string }) {
  const { music, navigate, directory, library } = useStudio();
  const [query, setQuery] = useState("");
  const [limit, expand] = useState(() => constrained() ? 0 : 8);
  const readiness = useSongReadiness();
  const [revision, retry] = useState(0);
  const [loaded, update] = useState<Record<string, Track[]>>({});
  const albums = artist.albums;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const pending = albums.slice(0, limit);
    async function worker() {
      while (!signal.aborted && pending.length) {
        const release = pending.shift()!;
        const saved = library.playlists.find(p => p.source === release.id && p.kind && p.tracks.length);
        const cached = directory.getRelease(release.id) ?? saved?.tracks;
        const rows = cached ?? await releaseTracks(release, AbortSignal.any([signal, AbortSignal.timeout(15000)])).catch(() => []);
        if (signal.aborted) return;
        const tracks = rows?.map(t => ({ ...t, album: t.album || release.title })) ?? [];
        if (!cached) directory.saveRelease(release.id, tracks);
        update(old => ({ ...old, [release.id]: tracks }));
      }
    }
    void worker();
    void worker();
    return () => controller.abort();
  }, [albums, directory, limit, library.playlists, revision]);

  const { main, versions } = useMemo(() =>
    artistRecordings(artist, loaded, directory, id, query, readiness),
    [artist, loaded, directory, id, query, readiness]);
  const completed = albums.slice(0, limit).filter(a => loaded[a.id]);
  const missing = completed.filter(a => !loaded[a.id]?.length).length;
  const busy = completed.length < Math.min(limit, albums.length);
  return <section className="artist-music">
    <button className="text-btn artist-return" onClick={() => navigate("artist-" + id)}><ArrowLeft size={16}/> Artist profile</button>
    <div className="collection-head artist-head">
      <CoverImage entity={"artist:" + id} url={artist.coverUrl} size={512}/>
      <div>
        <small>{artist.name}</small>
        <h1>All music</h1>
        <div className="collection-actions">
          <button className="primary" disabled={!main.length} onClick={() => music.play(main[0]!, main, false, false)}><Play/> Play all</button>
          <button className="secondary" disabled={!main.length} onClick={() => music.shufflePlay(main)}><Shuffle/> Shuffle</button>
        </div>
      </div>
    </div>
    <input type="search" placeholder="Search songs and releases" aria-label="Search artist music"
      value={query} onChange={e => setQuery(e.target.value)}/>
    <div className="section-title"><h2>{main.length} {main.length === 1 ? "song" : "songs"}</h2>
      <span role="status">{busy ? "Loading releases…" : albums.length
        ? (completed.length - missing) + " of " + albums.length + " releases loaded"
        : "Available songs"}</span>
    </div>
    {(artist.partial || artist.degraded) && <p className="catalog-note">Some releases may be missing from this catalog.</p>}
    {!busy && limit < albums.length && <button className="secondary" onClick={() => expand(n => n + 8)}>{limit ? "Load more releases" : "Load releases"}</button>}
    {!busy && !!missing && <button className="text-btn" onClick={() => { update(old => Object.fromEntries(Object.entries(old).filter(([, rows]) => rows.length))); retry(n => n + 1); }}>Retry unavailable releases ({missing})</button>}
    <SongList list={main}/>
    {!!versions.length && <details className="song-versions"><summary>Other versions ({versions.length})</summary><SongList list={versions}/></details>}
    {!main.length && !busy && <p role="status">{query ? "No matching songs in loaded releases." : "No songs available yet."}</p>}
  </section>;
}
