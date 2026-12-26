import type { Library, Playlist, Track, Listen } from "./catalog";

export type ListenEdit = { track: Track; entry: Listen };

export function applyListenEdit(library: Library, { track, entry }: ListenEdit): Library {
  const listens = library.listens ?? [];
  const i = listens.findIndex(l => l.id === entry.id && l.at === entry.at);
  if (i >= 0) {
    const updated = listens.slice();
    updated[i] = entry;
    return { ...library, listens: updated };
  }
  return {
    ...library, listens: [entry, ...listens],
    history: [track, ...library.history.filter(t => t.id !== track.id)],
  };
}

export type PlaylistEdit =
  | { type: "add" | "replace"; item: Playlist }
  | { type: "remove"; id: string };

const artistId = /^(?:UC[\w-]{22}|(?:sv|dz|au)_[\w-]{8})$/;
const albumId = /^(?:MPRE[\w-]{6,86}|(?:sv|dz|au)_[\w-]{8})$/;
const art = /^(?:\/art\/[a-z0-9-]{1,40}\.jpg|https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/(?:hq|mq|sd|maxres)default\.jpg|https:\/\/(?:lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com|c\.saavncdn\.com|c\.sop\.saavncdn\.com|cdn-images\.dzcdn\.net|e-cdns-images\.dzcdn\.net|is1-ssl\.mzstatic\.com)\/[A-Za-z0-9_.~%=&?+/(),!:@-]+)$/;
export const validCover = (url?: string) => !!url && url.length <= 2048 && art.test(url);
const credit = (value: string, limit: number) => value.trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");

// Strip provider-only fields (including lookup hints) and keep display metadata
// within the same bounds for playlists, history and remote queue reports.
export function portableTrack(t: Track): Track {
  return {
    id: t.id,
    title: credit(t.title, 200) || "Untitled",
    artist: credit(t.artist, 120) || "Unknown artist",
    duration: Number.isFinite(t.duration) ? Math.min(864000, Math.max(0, t.duration)) : 0,
    coverUrl: validCover(t.coverUrl) ? t.coverUrl : "/art/records.jpg",
    album: t.album && credit(t.album, 200),
    albumId: albumId.test(t.albumId ?? "") ? t.albumId : undefined,
    artistId: artistId.test(t.artistId ?? "") ? t.artistId : undefined,
    artists: t.artists?.filter(a => a.name?.trim()).map(a => ({
      name: credit(a.name, 120), id: artistId.test(a.id ?? "") ? a.id : undefined,
    })),
    playCount: t.playCount && t.playCount.length <= 32 && /^[\d.,]+[KMBT]? (?:plays?|views?)$/i.test(t.playCount)
      ? t.playCount : undefined,
  };
}

export function portablePlaylist(item: Playlist): Playlist {
  return {
    ...item,
    name: credit(item.name, 120),
    tracks: item.tracks.map(portableTrack),
    unmatched: item.unmatched?.map(c => ({
      ...c, title: credit(c.title, 150) || "Untitled", artist: credit(c.artist, 100) || "Unknown artist",
      duration: Number.isFinite(c.duration) ? Math.max(0, c.duration) : 0,
      spotifyTrack: /^[a-zA-Z0-9]{22}$/.test(c.spotifyTrack ?? "") ? c.spotifyTrack : undefined,
    })),
  };
}

// Retain bulk backup/restore semantics for operations on multiple lists.
export function playlistEdit(before: Playlist[], after: Playlist[]): PlaylistEdit | undefined {
  const first = after[0];
  if (first && after.length === before.length + 1 && before.every((p, i) => p === after[i + 1]))
    return { type: "add", item: portablePlaylist(first) };
  const i = before.findIndex((p, n) => p !== after[n]);
  if (i < 0) return;
  if (after.length === before.length - 1 && after.every((p, n) => n < i || p === before[n + 1]))
    return { type: "remove", id: before[i]!.id };
  if (before.length === after.length && before[i]!.id === after[i]!.id &&
      after.every((p, n) => n === i || p === before[n]))
    return { type: "replace", item: portablePlaylist(after[i]!) };
}

export function applyPlaylistEdit(library: Library, edit: PlaylistEdit): Library {
  const lists = library.playlists;
  if (edit.type === "remove")
    return { ...library, playlists: lists.filter(p => p.id !== edit.id) };
  const item = edit.item;
  const found = lists.some(p => p.id === item.id);
  if (!found && edit.type === "replace") return library;
  return { ...library, playlists: found
    ? lists.map(p => p.id === item.id ? item : p)
    : [item, ...lists] };
}
