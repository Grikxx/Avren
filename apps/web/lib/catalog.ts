export type ArtistCredit = { name: string; id?: string };
export type ReleaseKind = "album" | "ep" | "single" | "podcast";
export const releaseLabel = { album: "Album", ep: "EP", single: "Single", podcast: "Podcast" } as const;
export type SearchCategory = "all" | "song" | "album" | "artist" | "playlist" | "ep" | "podcast";
export type Track = {
  requestedVideo?: true;
  playCount?: string;
  artists?: ArtistCredit[];
  album?: string;
  artistId?: string;
  albumId?: string;
  id: string;
  title: string;
  artist: string;
  coverUrl: string;
  duration: number;
  source?: "youtube" | "saavn" | "deezer";
};
export type Playlist = {
  kind?: ReleaseKind;
  cover?: string;
  source?: string;
  pinned?: boolean;
  folder?: string;
  id: string;
  name: string;
  tracks: Track[];
  unmatched?: (Pick<Track, "title" | "artist" | "duration"> & {
    index: number;
    spotifyTrack?: string;
  })[];
};
export type PlayOrigin = {
  id: string;
  name: string;
  kind: "playlist" | ReleaseKind;
  coverUrl?: string;
  source?: string;
};
export type Listen = {
  id: string;
  artist: string;
  title: string;
  at: number;
  feedback?: "skipped" | "completed";
  seconds?: number;
  source?: "queue" | "suggestions" | "artist" | "style" | "station";
  jam?: boolean;
  origin?: PlayOrigin;
};
export type ArtistProfile = ArtistCredit & { coverUrl?: string };
export type Library = {
  artistProfiles?: ArtistProfile[];
  hidden?: Track[];
  artists?: string[];
  listens?: Listen[];
  likes: Track[];
  history: Track[];
  playlists: Playlist[];
};
export function collectionKind(p: Playlist) {
  if (p.kind) return p.kind;
  if (p.source?.startsWith("MPSPPL")) return "podcast";
  if (p.source?.startsWith("MPRE") || p.source?.startsWith("spotify:album:")) return "album";
  return "playlist";
}
export function isAlbum(p: Playlist) {
  const kind = collectionKind(p);
  return kind === "album" || kind === "single";
}
export function isPlaylist(p: Playlist) {
  return collectionKind(p) === "playlist";
}
export function trackCount(p: Playlist) {
  const label = collectionKind(p) === "podcast" ? "episode" : "song";
  return p.tracks.length + " " + label + (p.tracks.length === 1 ? "" : "s");
}
export const emptyLibrary: Library = { likes: [], history: [], playlists: [] };

function song(
  id: string,
  title: string,
  artist: string,
  cover: string,
  duration: number,
): Track {
  return { id, title, artist, coverUrl: "/art/" + cover + ".jpg", duration };
}

const weeknd = "The Weeknd";
const billie = "Billie Eilish";
const tame = "Tame Impala";
export const lead = song(
  "fHI8X4OXluQ",
  "Blinding Lights",
  weeknd,
  "hours",
  202,
);
export const picks = [
  song("2SUwOgmvzK4", "The Less I Know The Better", tame, "currents", 217),
  song("uzS3WG6__G4", "Pink + White", "Frank Ocean", "blonde", 185),
  song("V9PVRfjEBTI", "BIRDS OF A FEATHER", billie, "hard", 231),
  song("eVli-tstM5E", "Espresso", "Sabrina Carpenter", "short", 201),
  song("6ONRf7h3Mdk", "SICKO MODE", "Travis Scott", "astro", 323),
  song("LDY_XyxBu8A", "Snooze", "SZA", "sos", 285),
  song("H5v3kku4y6Q", "As It Was", "Harry Styles", "house", 166),
  song("JZjAg6fK-BQ", "Reminder", weeknd, "star", 231),
  song("bpOSxM0rNPM", "Do I Wanna Know?", "Arctic Monkeys", "am", 266),
  song("2g5xkLqIElU", "Borderline", tame, "rush", 239),
  song("5GJWxDKyk3A", "Happier Than Ever", billie, "happier", 316),
  song("VafTMsrnSTU", "Sacrifice", weeknd, "dawn", 256),
];
export const tracks = [
  lead,
  ...picks,
  song("XXYlFuWEuKI", "Save Your Tears", weeknd, "hours", 249),
  song("l08Zw-RY__Q", "WILDFLOWER", billie, "hard", 262),
  song("e_AZJzYe7CU", "CHIHIRO", billie, "hard", 304),
  song("pFptt7Cargc", "Let It Happen", tame, "currents", 257),
];
export const spotlights = [
  { name: weeknd, photo: "weeknd" },
  { name: billie, photo: "billie" },
  { name: tame, photo: "tame" },
].map((artist) => ({
  ...artist,
  tracks: tracks.filter((t) => t.artist === artist.name),
}));

export function time(value: number) {
  return (
    Math.floor(value / 60) +
    ":" +
    String(Math.floor(value % 60)).padStart(2, "0")
  );
}
export function lengthLabel(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  if (!hours) return time(seconds);
  return hours + " hr " + Math.floor((seconds % 3600) / 60) + " min";
}

export function videoId(query: string) {
  try {
    const url = new URL(query);
    const host = url.hostname.replace(/^(www|m|music)\./, "");
    const id =
      host === "youtu.be"
        ? url.pathname.slice(1)
        : host === "youtube.com"
          ? (url.searchParams.get("v") ??
            url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/)?.[1])
          : "";
    if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
  } catch {
    /* An ordinary text query */
  }
}

export function playlistId(value: string) {
  const address = value.trim();
  if (/^spotify:(playlist|album):[a-zA-Z0-9]{22}$/.test(address))
    return address;
  if (/^(?:MPRE|PL|OLAK5uy_|UU|RD|FL|LL|VL|TL|PU)[\w-]{8,82}$/.test(address))
    return address;
  try {
    const url = new URL(address);
    if (
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.port
    )
      return;
    if (url.hostname === "open.spotify.com") {
      const match = url.pathname.match(
        /^\/(?:intl-[\w-]+\/)?(?:embed\/|user\/[^/]+\/)?(playlist|album)\/([a-zA-Z0-9]{22})\/?$/,
      );
      if (match) return "spotify:" + match[1] + ":" + match[2];
      return;
    }
    if (!/^((www\.|music\.|m\.)?youtube\.com|youtu\.be)$/.test(url.hostname))
      return;
    const album = url.pathname.match(/^\/browse\/(MPRE[\w-]{6,86})\/?$/)?.[1];
    if (album) return album;
    const id = url.searchParams.get("list");
    if (id && /^[\w-]{10,90}$/.test(id)) return id;
  } catch {
    return;
  }
}
