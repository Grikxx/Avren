import type { ArtistPage, ReleaseInfo } from "./artist-directory";
import { artistKey } from "./artist-directory";
import type { Playlist, Track } from "./catalog";
import { deviceRequest } from "./device-import";
import { clientSyntheticId, matchesProviderId, rememberEntityRawId } from "./device-meta";

type Artist = { id: number; name: string; picture_xl?: string; picture_big?: string };
type Album = { id: number; title: string; cover_xl?: string; cover_big?: string;
  release_date?: string; record_type?: string; artist?: Artist };
type Song = { id: number; title: string; duration: number; artist?: Artist; album?: Album; contributors?: Artist[] };
type Listing<T> = { data?: T[]; next?: string; total?: number };

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await deviceRequest("meta/deezer/" + path, signal);
  const result = await response.json();
  signal.throwIfAborted();
  if (!result || result.error) throw new Error("Catalog unavailable on this device.");
  return result;
}

// Never follow an arbitrary URL in the provider's pagination metadata.
async function pages<T extends { id: number }>(path: string, signal: AbortSignal, first?: Listing<T>) {
  const items: T[] = [];
  const seen = new Set<number>();
  let page = first;
  let offset = 0;
  let total = 0;
  while (offset < 500) {
    if (!page) {
      try {
        page = await read<Listing<T>>(path + "?limit=100&index=" + offset, signal);
      } catch (error) {
        signal.throwIfAborted();
        if (!items.length) throw error;
        return { items, partial: true };
      }
    }
    if (Number.isSafeInteger(page.total)) total = Math.max(total, page.total!);
    const rows = page.data;
    if (!Array.isArray(rows)) return { items, partial: true };
    if (!rows.length) return { items, partial: !!offset || !!total || !!page.next };
    const before = items.length;
    for (const row of rows.slice(0, 500 - offset)) {
      if (!row?.id || seen.has(row.id)) continue;
      seen.add(row.id);
      items.push(row);
    }
    offset += rows.length;
    if (before === items.length || offset > 500) return { items, partial: true };
    if (!page.next) return { items, partial: items.length < total };
    page = undefined;
  }
  return { items, partial: true };
}

function art(url?: string) {
  return url && /^https:\/\/(?:cdn-images|e-cdns-images)\.dzcdn\.net\//.test(url) ? url : "/art/records.jpg";
}

function reference(id: number) {
  const raw = String(id);
  const key = clientSyntheticId("dz", raw);
  rememberEntityRawId(key, raw);
  return key;
}

function release(album: Album): ReleaseInfo {
  const kind = album.record_type;
  return { id: reference(album.id), providerId: String(album.id), title: album.title.trim().slice(0, 180),
    year: album.release_date?.slice(0, 4), coverUrl: art(album.cover_xl || album.cover_big),
    kind: kind === "ep" || kind === "single" ? kind : "album" };
}

function songs(rows: Song[], album?: ReleaseInfo): Track[] {
  return rows.flatMap(t => {
    if (!t.id || !t.title || !t.artist?.name) return [];
    const credits = [t.artist, ...(t.contributors ?? []).filter(c => c.id !== t.artist!.id && c.name)];
    const artists = credits.map(c => ({ name: c.name.slice(0, 120), id: c.id ? reference(c.id) : undefined }));
    const info = album ?? (t.album?.id && t.album.title ? release(t.album) : undefined);
    return [{ id: clientSyntheticId("dz", String(t.id)), title: t.title.slice(0, 200),
      artist: artists.map(a => a.name).join(", ").slice(0, 120), artists, artistId: artists[0]?.id,
      album: info?.title, albumId: info?.id, coverUrl: info?.coverUrl || "/art/records.jpg",
      duration: Math.max(0, Number(t.duration) || 0), source: "deezer" as const }];
  });
}

export async function deviceDeezerAlbum(id: string, raw: string | undefined, signal: AbortSignal): Promise<Playlist> {
  if (!raw || !/^\d{1,20}$/.test(raw) || !await matchesProviderId(id, raw))
    throw new Error("Reopen the artist to refresh this album.");
  const album = await read<Album & { tracks?: Listing<Song> }>("album/" + raw, signal);
  if (String(album.id) !== raw || !album.title) throw new Error("Album unavailable.");
  const info = { ...release(album), id };
  const { items, partial } = await pages("album/" + raw + "/tracks", signal, album.tracks);
  const tracks = songs(items, info);
  if (!tracks.length || tracks.length !== items.length || partial) throw new Error("Incomplete album listing. Try again.");
  return { id, source: id, name: info.title, tracks, kind: info.kind, cover: info.coverUrl };
}

export async function deviceDeezerArtist(name: string, signal: AbortSignal, id?: string, raw?: string): Promise<ArtistPage | undefined> {
  if (!raw && name) {
    const result = await read<Listing<Artist>>("search/artist?q=" + encodeURIComponent(name) + "&limit=10", signal);
    const exact = result.data?.filter(a => a.id && a.name && artistKey(a.name) === artistKey(name));
    if (exact?.length === 1) raw = String(exact[0]!.id);
  }
  if (!raw || !/^\d{1,20}$/.test(raw) || (id && !await matchesProviderId(id, raw))) return;
  const path = "artist/" + raw;
  const [artist, top, albums, related] = await Promise.all([
    read<Artist>(path, signal),
    read<Listing<Song>>(path + "/top?limit=50", signal).catch(() => undefined),
    pages<Album>(path + "/albums", signal).catch(() => ({ items: [], partial: true })),
    read<Listing<Artist>>(path + "/related?limit=12", signal).catch(() => undefined),
  ]);
  signal.throwIfAborted();
  if (!artist.name || String(artist.id) !== raw) return;
  return {
    name: artist.name.trim(), coverUrl: art(artist.picture_xl || artist.picture_big),
    aliases: [reference(artist.id), ...(id ? [id] : [])], partial: albums.partial || !top?.data,
    tracks: songs(top?.data ?? []),
    albums: albums.items.filter(a => a.id && a.title && (!a.artist?.id || a.artist.id === artist.id)).map(release),
    relatedArtists: (related?.data ?? []).filter(a => a.id && a.name).map(a => ({
      id: reference(a.id), providerId: String(a.id), name: a.name, coverUrl: art(a.picture_xl || a.picture_big), source: "deezer",
    })),
  };
}
