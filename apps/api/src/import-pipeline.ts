// Full Architecture 4 pre-mapping pipeline for imported playlists (Spotify & YouTube):
//   L3 JioSaavn (320k M4A) -> L4 Audius (320k MP3) -> L6 Archive.org (FLAC/MP3) -> L9 YouTube
import { matchSaavnTrack } from "./jiosaavn";
import { matchAudiusTrack } from "./audius";
import { matchArchiveTrack } from "./archive";
import { rememberFastPath, type MeshStage } from "./mesh-router";
import { saveTrackMeta } from "./metadata-graph";

export type ImportTrack = { id: string; title: string; artist: string; duration: number };

export async function premapTrackPipeline(
  track: ImportTrack,
  signal?: AbortSignal,
): Promise<MeshStage> {
  const query = { title: track.title, artist: track.artist, duration: track.duration };

  // L3: JioSaavn direct 320kbps M4A
  const saavn = await matchSaavnTrack(
    query,
    signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000),
  ).catch(() => undefined);
  if (saavn) {
    rememberFastPath(track.id, { winner: "saavn", saavnId: saavn.saavnId, latencyMs: 250 });
    void saveTrackMeta(
      {
        id: track.id,
        saavnId: saavn.saavnId,
        year: saavn.track.year ? Number(saavn.track.year) : undefined,
        tags: [],
      },
      track.title,
      track.artist,
      saavn.track.duration || track.duration,
    );
    return "saavn";
  }

  // L4: Audius decentralized 320kbps MP3
  const audius = await matchAudiusTrack(
    query,
    signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000),
  ).catch(() => undefined);
  if (audius) {
    rememberFastPath(track.id, { winner: "audius", audiusId: audius.audiusId, latencyMs: 500 });
    return "audius";
  }

  // L6: Internet Archive full audio (rare/live/classical)
  const archive = await matchArchiveTrack(
    query,
    signal ? AbortSignal.any([signal, AbortSignal.timeout(3500)]) : AbortSignal.timeout(3500),
  ).catch(() => undefined);
  if (archive) {
    rememberFastPath(track.id, { winner: "archive", archiveId: archive.archiveId, latencyMs: 900 });
    return "archive";
  }

  return "youtube";
}

// Background concurrency-bounded pre-mapper for freshly imported playlists.
// Caps at 100 tracks per import so huge playlists never hammer upstreams.
export function warmImportedPlaylist(tracks: ImportTrack[], maxTracks = 100) {
  if (!tracks.length || process.env.NODE_ENV === "test") return;
  const slice = tracks.slice(0, maxTracks);
  void (async () => {
    const concurrency = 3;
    for (let i = 0; i < slice.length; i += concurrency) {
      await Promise.all(slice.slice(i, i + concurrency).map((t) => premapTrackPipeline(t).catch(() => "youtube")));
    }
  })().catch(() => {});
}
