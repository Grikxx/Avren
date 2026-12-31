import type { Playlist, Track } from "./catalog";
import { artistKey, mergeArtist, type ArtistPage } from "./artist-directory";
import { clientSyntheticId, deviceAlbumPage, deviceArtistPage, devicePlaylistPage,
  findSaavnArtistId, getEntityRawId } from "./device-meta";
import { deviceCategory, deviceChannel, deviceImporter, deviceRelated, deviceRequest, deviceVideoLyrics } from "./device-import";
import { deviceDeezerAlbum, deviceDeezerArtist } from "./device-deezer";
import { catalogSignal } from "./catalog-session";
import type { UnifiedSearchResponse } from "./search-client";

type RequestBody = {
  id?: string; name?: string; providerId?: string; kind?: string; source?: string;
  query?: string; title?: string; artist?: string;
};

async function profile({ id = "", name = "", providerId }: RequestBody, signal: AbortSignal) {
  const raw = providerId || getEntityRawId(id);
  const result = id.startsWith("UC") ? await deviceChannel(id, signal)
    : id.startsWith("dz_") ? await deviceDeezerArtist(name, signal, id, raw)
    : await deviceArtistPage(id, name, raw, signal);
  if (!result) throw new Error("Artist unavailable. Try reopening the profile from Search.");
  return result;
}

// Publish the requested profile first. Other catalogs are optional and can
// only extend the profile if the same artist and recording or release agree.
export async function enrichProfile(id: string, page: ArtistPage, request: AbortSignal, publish: (page: ArtistPage) => void) {
  const signal = catalogSignal(AbortSignal.any([request, AbortSignal.timeout(7500)]));
  const { name } = page;
  const candidates: Promise<ArtistPage | undefined>[] = [];
  if (!id.startsWith("dz_")) candidates.push(deviceDeezerArtist(name, signal));
  if (!id.startsWith("sv_")) candidates.push(findSaavnArtistId(name, signal).then(raw =>
    raw ? deviceArtistPage(clientSyntheticId("sv", raw), name, raw, signal) : undefined));
  if (!id.startsWith("UC")) candidates.push(deviceCategory(name, "artist", signal).then(rows => {
    const exact = rows.filter(r => artistKey(r.title) === artistKey(name));
    return exact.length === 1 ? deviceChannel(exact[0]!.id, signal) : undefined;
  }));
  await Promise.allSettled(candidates.map(async lookup => {
    const other = await lookup;
    if (!other || signal.aborted) return;
    const merged = mergeArtist(page, other);
    if (merged !== page) publish(merged);
  }));
}

async function release({ source = "", name, providerId, kind }: RequestBody, signal: AbortSignal): Promise<Playlist> {
  const raw = providerId || getEntityRawId(source);
  if (source.startsWith("dz_")) return deviceDeezerAlbum(source, raw, signal);
  if (source.startsWith("sv_")) {
    const read = kind === "playlist" ? devicePlaylistPage : deviceAlbumPage;
    const list = await read(source, name, raw, signal);
    if (!list) throw new Error("Release unavailable. Reopen the artist to refresh this listing.");
    return list;
  }
  const importer = deviceImporter(signal);
  const list = await importer.read(source);
  let tracks = list.credits.flatMap(c => c.song ? [c.song] : []);
  if (!tracks.length && source.startsWith("spotify:")) {
    const { createMatcher } = await import("./studio-cleaner");
    const matches = await createMatcher([], signal, importer).batch(list.credits, () => {});
    tracks = matches.flatMap(m => m.selected ? [m.selected] : []);
  }
  if (!tracks.length) throw new Error("No songs available in this release.");
  return { id: source, source, name: list.name, kind: list.kind, tracks };
}

async function exactVideo(id: string, signal: AbortSignal): Promise<Track[]> {
  if (!/^[\w-]{11}$/.test(id)) throw new Error("Invalid video ID.");
  const response = await deviceRequest("meta/youtube/info/" + id, signal);
  const info = await response.json();
  if (typeof info?.title !== "string" || !info.title.trim()) throw new Error("Video unavailable.");
  return [{ id, requestedVideo: true, title: info.title.slice(0, 200),
    artist: typeof info.author_name === "string" ? info.author_name.slice(0, 120) : "YouTube",
    coverUrl: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg", duration: 0, source: "youtube" }];
}

async function deeperSearch(query: string, signal: AbortSignal): Promise<UnifiedSearchResponse> {
  const [songs, artists] = await Promise.allSettled([
    deviceCategory(query, "song", signal), deviceCategory(query, "artist", signal),
  ]);
  if (songs.status === "rejected" && artists.status === "rejected") throw songs.reason;
  return { query, songs: songs.status === "fulfilled" ? songs.value : [],
    artists: artists.status === "fulfilled" ? artists.value : [],
    albums: [], eps: [], playlists: [], podcasts: [], sources: ["youtube"], suggestions: [],
    degraded: songs.status === "rejected" || artists.status === "rejected" };
}

// All music requests in the packaged and hosted clients terminate here or
// in the local media bridge. A provider failure is never an account API retry.
export async function deviceMusic(path: string, body: unknown, signal: AbortSignal) {
  const args = (body ?? {}) as RequestBody;
  const { id = "", query = "", kind = "song" } = args;
  if (path === "search") return id ? exactVideo(id, signal) : deviceCategory(query, kind, signal);
  if (path === "search/all") return deeperSearch(query, signal);
  if (path === "artist") return profile(args, signal);
  if (path === "playlist") return release(args, signal);
  if (path === "related" && /^[\w-]{11}$/.test(id)) {
    if (!/^(sv|au|dz|ar|lc)_/.test(id)) return deviceRelated(id, signal);
    if (!args.title || !args.artist) return [];
    const { deviceRecFeed } = await import("./rec-engine");
    const feed = await deviceRecFeed({ mode: "for_you", privateMode: true,
      seeds: [{ title: args.title, artist: args.artist }], seedArtists: [args.artist],
      excludeIds: [id], mutedArtists: [], signal });
    return feed?.tracks ?? [];
  }
  if (path === "lyrics") {
    const params = new URLSearchParams({ track_name: args.title ?? "", artist_name: args.artist ?? "" });
    const response = await deviceRequest("meta/lyrics?" + params, signal);
    const rows = await response.json();
    const { parseLyricRows } = await import("../../api/src/lyric-format");
    return Array.isArray(rows) ? parseLyricRows(rows) : [];
  }
  if (path === "lyrics/youtube" && /^[\w-]{11}$/.test(id) && !/^(sv|au|dz|ar|lc)_/.test(id))
    return deviceVideoLyrics(id, signal);
  if (/^segments\/[\w-]{11}$/.test(path)) {
    const response = await deviceRequest("meta/" + path, signal);
    const rows = await response.json();
    const segments = Array.isArray(rows) ? rows.flatMap(row => {
      const [start, end] = Array.isArray(row?.segment) ? row.segment : [];
      return row?.category === "music_offtopic" && Number.isFinite(start) && start >= 0 &&
        Number.isFinite(end) && end - start >= 1 ? [{ start, end, category: row.category }] : [];
    }) : [];
    return { segments };
  }
  throw new Error("This lookup is unavailable on this device.");
}
