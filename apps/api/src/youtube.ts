import { z } from "zod";
import { HttpError, videoId } from "./db";

const image = (id: string) => "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg";
async function metadata(address: string) {
  const url = new URL("https://www.youtube.com/oembed");
  url.searchParams.set("url", address);
  url.searchParams.set("format", "json");
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!res.ok)
    throw new HttpError(404, "YouTube could not find a song at this link.");
  const data = z
    .object({ title: z.string(), author_name: z.string() })
    .parse(await res.json());
  return data;
}
export async function byId(id: string) {
  const data = await metadata(
    "https://www.youtube.com/watch?v=" + videoId.parse(id),
  );
  return [
    {
      id,
      title: data.title.slice(0, 200),
      artist: data.author_name.slice(0, 120),
      coverUrl: image(id),
      duration: 0,
    },
  ];
}

export const sourceId = z.string().regex(/^[\w-]{10,90}$/);
export const category = z.enum(["song", "album", "artist", "playlist"]);
type Kind = z.infer<typeof category>;
type Client = import("youtubei.js").Innertube;
let shared: Promise<Client> | undefined;
let expires = 0;
// Search and playlist metadata share an anonymous session.
async function client() {
  if (!shared || expires < Date.now()) {
    expires = Date.now() + 30 * 60 * 1000;
    shared = import("youtubei.js")
      .then(({ Innertube, Log }) => {
        Log.setLevel(Log.Level.ERROR);
        return Innertube.create({
          retrieve_player: false,
          fetch: (input, init) =>
            fetch(input, { ...init, signal: AbortSignal.timeout(12000) }),
        });
      })
      .catch((error) => {
        shared = undefined;
        throw error;
      });
  }
  return shared;
}
function song(id: string, title: string, artist: string, duration = 0) {
  return {
    id,
    title: title.trim().slice(0, 200),
    artist: artist.trim().slice(0, 120) || "YouTube Music",
    coverUrl: image(id),
    duration: Number.isFinite(duration) ? Math.max(0, Math.floor(duration)) : 0,
  };
}
type BasicSong = ReturnType<typeof song> & {
  album?: string;
  artistId?: string;
  albumId?: string;
};
type MusicItem = InstanceType<
  typeof import("youtubei.js").YTNodes.MusicResponsiveListItem
>;
function musicSong(item: MusicItem, artist?: string): BasicSong {
  const artistId = item.artists?.[0]?.channel_id;
  const albumId = item.album?.id;
  return {
    ...song(
      item.id ?? "",
      item.title ?? "",
      item.artists?.map((a) => a.name).join(", ") || artist || "",
      item.duration?.seconds,
    ),
    artistId: artistId && /^UC[\w-]{22}$/.test(artistId) ? artistId : undefined,
    album: item.album?.name?.slice(0, 200),
    albumId: albumId && /^MPRE[\w-]{6,86}$/.test(albumId) ? albumId : undefined,
  };
}
function artwork(url?: string) {
  return url &&
    /^https:\/\/(?:lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com|i\.ytimg\.com)\//.test(
      url,
    )
    ? url
    : "/art/records.jpg";
}

export async function artistPage(id: string) {
  const { YTNodes } = await import("youtubei.js");
  const result = await (await client()).music.getArtist(id);
  const header = result.header;
  const name = header?.title?.text;
  if (!name) throw new HttpError(404, "Artist unavailable.");
  const tracks: BasicSong[] = [];
  const albums: {
    id: string;
    title: string;
    coverUrl: string;
    year?: string;
  }[] = [];
  for (const section of result.sections)
    for (const item of section.contents) {
      if (
        item instanceof YTNodes.MusicResponsiveListItem &&
        item.id &&
        videoId.safeParse(item.id).success &&
        item.title
      ) {
        tracks.push({ ...musicSong(item, name), artistId: id });
      }
      if (
        item instanceof YTNodes.MusicTwoRowItem &&
        item.id?.startsWith("MPRE") &&
        item.title.text
      ) {
        albums.push({
          id: item.id,
          title: item.title.text,
          coverUrl: artwork(item.thumbnail.at(-1)?.url),
          year: item.year,
        });
      }
    }
  return {
    name,
    description:
      header && "description" in header
        ? header.description?.text?.slice(0, 600)
        : "",
    tracks: Array.from(new Map(tracks.map((t) => [t.id, t])).values()),
    albums: Array.from(new Map(albums.map((t) => [t.id, t])).values()),
  };
}
export async function search(query: string, kind: Kind = "song") {
  const yt = await client();
  const results = await yt.music.search(query, { type: kind });
  const shelves = {
    song: results.songs,
    artist: results.artists,
    album: results.albums,
    playlist: results.playlists,
  };
  const shelf =
    shelves[kind] ?? results.contents?.find((s) => s.type === "MusicShelf");
  const items = shelf && "contents" in shelf ? shelf.contents : [];
  const { YTNodes } = await import("youtubei.js");
  const rows = [];
  for (const item of items ?? []) {
    if (!(item instanceof YTNodes.MusicResponsiveListItem)) continue;
    const title = item.title || item.name;
    if (!item.id || !title) continue;
    const artist =
      item.artists?.map((a) => a.name).join(", ") ||
      item.authors?.map((a) => a.name).join(", ") ||
      item.author?.name ||
      "YouTube Music";
    if (kind === "song") {
      if (videoId.safeParse(item.id).success)
        rows.push(musicSong(item, artist));
    } else {
      const cover = item.thumbnails.at(-1)?.url ?? "";
      const id = kind === "playlist" ? item.id.replace(/^VL/, "") : item.id;
      rows.push({
        title,
        artist,
        id,
        coverUrl: artwork(cover),
      });
    }
  }
  return rows.slice(0, 30);
}

// Cache anonymous, single-song results only. No library or user IDs enter this cache.
function cachedLookup<T>(read: (id: string) => Promise<T[]>) {
  const cache = new Map<string, { expires: number; rows: Promise<T[]> }>();
  return (id: string) => {
    const cached = cache.get(id);
    if (cached && cached.expires > Date.now()) return cached.rows;
    const rows = read(id).catch(() => {
      if (cache.get(id)?.rows === rows) cache.delete(id);
      throw new HttpError(502, "Related music is temporarily unavailable.");
    });
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(id, { expires: Date.now() + 30 * 60_000, rows });
    return rows;
  };
}

export const related = cachedLookup(relatedSongs);
export const discover = cachedLookup(relatedCollections);

type CollectionItem = {
  kind: "artist" | "album" | "playlist";
  id: string;
  title: string;
  subtitle: string;
  coverUrl: string;
};

// Only keep entities the artist, album and public playlist views can open.
// Radio buttons, videos and arbitrary navigation endpoints are excluded.
export function collectionId(kind: string, value: string) {
  if (kind === "artist" && /^UC[\w-]{22}$/.test(value)) return value;
  if (kind === "album" && /^MPRE[\w-]{6,86}$/.test(value)) return value;
  if (kind === "playlist") {
    const id = value.replace(/^VL/, "");
    if (/^(?:PL|RDCLAK5uy_)[\w-]+$/.test(id) && sourceId.safeParse(id).success)
      return id;
  }
}

async function relatedCollections(id: string) {
  const { YTNodes } = await import("youtubei.js");
  const page = await (await client()).music.getRelated(id);
  const rows: CollectionItem[] = [];
  if (!(page instanceof YTNodes.SectionList)) return rows;
  const seen = new Set<string>();
  for (const shelf of page.contents) {
    if (!(shelf instanceof YTNodes.MusicCarouselShelf)) continue;
    for (const item of shelf.contents) {
      if (!(item instanceof YTNodes.MusicTwoRowItem)) continue;
      const kind = item.item_type;
      if (kind !== "artist" && kind !== "album" && kind !== "playlist")
        continue;
      const id = collectionId(kind, item.id || "");
      const title = item.title.text?.trim().slice(0, 150);
      if (!id || !title || seen.has(id)) continue;
      if (kind === "album" && /^(single|ep)\b/i.test(item.subtitle.text || ""))
        continue;
      const subtitle =
        kind === "album"
          ? item.artists?.map((a) => a.name).join(", ") ||
            shelf.header?.title.text
          : kind === "playlist"
            ? item.author?.name || item.subtitle.text?.split(" • ")[1]
            : "";
      rows.push({
        kind,
        id,
        title,
        subtitle: subtitle?.trim().slice(0, 100) || "",
        coverUrl: artwork(item.thumbnail.at(-1)?.url),
      });
      seen.add(id);
    }
  }
  // Mix playlists dedicated to the artist with broader collections containing
  // this recording. The latter often have generic names and little context.
  const artist = rows.find((row) => row.kind === "album")?.subtitle;
  if (artist && artist.length > 1) {
    const lists = await search(artist, "playlist").catch(() => []);
    let added = 0;
    for (const item of lists) {
      const id = collectionId("playlist", item.id);
      if (
        !id ||
        seen.has(id) ||
        !item.title.toLowerCase().includes(artist.toLowerCase())
      )
        continue;
      rows.unshift({
        kind: "playlist",
        id,
        title: item.title.slice(0, 150),
        subtitle: item.artist.slice(0, 100),
        coverUrl: item.coverUrl,
      });
      seen.add(id);
      if (++added === 2) break;
    }
  }
  return rows.slice(0, 60);
}

async function relatedSongs(id: string) {
  const { YTNodes } = await import("youtubei.js");
  const { music } = await client();
  let page = await music.getUpNext(id);
  const result: BasicSong[] = [];
  const seen = new Set([id]);
  // A shared music video can produce a list of video edits with long intros.
  // Prefer the album recording as the starting point when the credits match.
  const first = page.contents[0];
  if (
    first instanceof YTNodes.PlaylistPanelVideo &&
    first.video_id === id &&
    first.endpoint?.payload.watchEndpointMusicSupportedConfigs
      ?.watchEndpointMusicConfig?.musicVideoType === "MUSIC_VIDEO_TYPE_OMV"
  ) {
    const clean = (value: string) =>
      value
        .replace(/\s*[[(]official (?:music )?(?:audio|video)[\])]/gi, "")
        .replace(/\s+feat\.\s+.*$/i, "")
        .trim()
        .toLowerCase();
    const title = clean(first.title.text ?? "");
    const artist = first.artists?.[0]?.name || first.author;
    if (title && artist) {
      const songs = await search(title + " " + artist).catch(() => []);
      const recording = songs.find(
        (t) =>
          t.id !== id &&
          "albumId" in t &&
          t.albumId &&
          clean(t.title) === title &&
          clean(t.artist.split(", ")[0]) === clean(artist),
      );
      if (recording) {
        seen.add(recording.id);
        page = await music.getUpNext(recording.id).catch(() => page);
      }
    }
  }
  for (const item of page.contents) {
    if (
      !(item instanceof YTNodes.PlaylistPanelVideo) ||
      !videoId.safeParse(item.video_id).success ||
      seen.has(item.video_id) ||
      !item.title.text?.trim() ||
      !item.duration?.seconds ||
      item.duration.seconds > 1200
    )
      continue;
    const artist = item.artists?.map((a) => a.name).join(", ") || item.author;
    if (!artist) continue;
    const entry: BasicSong = song(
      item.video_id,
      item.title.text,
      artist,
      item.duration.seconds,
    );
    const channel = item.artists?.[0]?.channel_id;
    if (channel && /^UC[\w-]{22}$/.test(channel)) entry.artistId = channel;
    if (item.album?.id && /^MPRE[\w-]{6,86}$/.test(item.album.id))
      entry.albumId = item.album.id;
    entry.album = item.album?.name?.slice(0, 200);
    result.push(entry);
    seen.add(entry.id);
    if (result.length === 40) break;
  }
  return result;
}

export async function youtubeLyrics(id: string) {
  try {
    const shelf = await (await client()).music.getLyrics(id);
    const text = shelf?.description?.text?.trim();
    if (text && text.length <= 40000) {
      const credit = shelf?.footer?.text
        ?.replace(/^Source:\s*/i, "")
        .slice(0, 100);
      return {
        text,
        source: credit ? "YouTube Music · " + credit : "YouTube Music",
      };
    }
  } catch {
    // A lyrics tab may be absent even when playback is available.
  }
  throw new HttpError(404, "No lyrics available for this recording.");
}

export function summarize(
  source: string,
  name: string,
  entries: BasicSong[],
  truncated: boolean,
) {
  const unique = new Map<string, BasicSong>();
  const missing: string[] = [];
  for (const item of entries) {
    if (
      !videoId.safeParse(item.id).success ||
      !item.title ||
      /^\[?(?:deleted|private) video\]?$/i.test(item.title)
    ) {
      missing.push(item.id || "Unavailable track");
    } else if (!unique.has(item.id)) unique.set(item.id, item);
  }
  if (!unique.size)
    throw new HttpError(404, "No public songs found in this playlist.");
  return {
    source,
    name: name.trim().slice(0, 50) || "YouTube playlist",
    tracks: Array.from(unique.values()),
    missing,
    duplicates: entries.length - unique.size - missing.length,
    truncated,
  };
}

// A page can have fewer than 100 tracks and still point to another page.
// Treat repeated pages as an upstream error instead of saving a partial playlist.
export async function collectPages<P>(
  initial: P,
  read: (page: P) => BasicSong[],
  more: (page: P) => boolean,
  next: (page: P) => Promise<P>,
  signal?: AbortSignal,
) {
  const items: BasicSong[] = [];
  const seen = new Set<string>();
  let current = initial;
  while (true) {
    signal?.throwIfAborted();
    const rows = read(current);
    const key = rows.map((t) => t.id).join(",");
    if (seen.has(key) && more(current))
      throw new HttpError(
        502,
        "Playlist pagination stopped. Please try again.",
      );
    seen.add(key);
    items.push(...rows);
    if (!more(current)) return items;
    current = await next(current);
  }
}

export async function playlist(source: string, signal?: AbortSignal) {
  const yt = await client();
  if (source.startsWith("MPRE")) {
    const album = await yt.music.getAlbum(source);
    const header = album.header;
    const label =
      header && "strapline_text_one" in header
        ? header.strapline_text_one
        : undefined;
    const author = header && "author" in header ? header.author : undefined;
    const run = label?.runs?.[0];
    const channel =
      run && "endpoint" in run
        ? run.endpoint?.payload?.browseId
        : author?.channel_id;
    const songs = album.contents.map((t) => {
      const entry = musicSong(t, label?.text || author?.name);
      if (
        !entry.artistId &&
        !t.artists?.length &&
        typeof channel === "string" &&
        /^UC[\w-]{22}$/.test(channel)
      )
        entry.artistId = channel;
      return {
        ...entry,
        album: header?.title?.text?.slice(0, 200),
        albumId: source,
      };
    });
    return summarize(
      source,
      album.header?.title?.text ?? "Album",
      songs,
      false,
    );
  }
  const { YTNodes } = await import("youtubei.js");
  let page;
  try {
    page = await yt.getPlaylist(source);
    if (!page.items.length) throw new Error();
  } catch {
    // Some YouTube Music collections only expose a Music shelf.
    const music = await yt.music.getPlaylist(source);
    const name =
      music.header && "title" in music.header
        ? music.header.title?.text
        : undefined;
    const entries = await collectPages(
      music,
      (p) =>
        p.items.flatMap((item) =>
          item instanceof YTNodes.MusicResponsiveListItem
            ? [musicSong(item)]
            : [],
        ),
      (p) => p.has_continuation,
      (p) => p.getContinuation(),
      signal,
    );
    return summarize(source, name || "YouTube Music", entries, false);
  }
  const name = page.info.title ?? "YouTube playlist";
  const entries = await collectPages(
    page,
    (p) => {
      const songs: BasicSong[] = [];
      for (const item of p.items) {
        if (item instanceof YTNodes.LockupView) {
          const author =
            item.metadata?.metadata?.metadata_rows[0]?.metadata_parts?.[0]?.text
              ?.text;
          songs.push(
            song(
              item.content_id ?? "",
              item.metadata?.title?.text ?? "",
              author ?? "",
              item.duration.seconds,
            ),
          );
        } else if (item instanceof YTNodes.PlaylistVideo) {
          songs.push(
            song(
              item.id,
              item.is_playable === false ? "" : (item.title.text ?? ""),
              item.author?.name ?? "",
              item.duration.seconds,
            ),
          );
        }
      }
      return songs;
    },
    (p) => p.has_continuation,
    (p) => p.getContinuation(),
    signal,
  );
  return summarize(source, name, entries, false);
}
