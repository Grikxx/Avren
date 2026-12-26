import { z } from "zod";
import { artworkUrl, HttpError, videoId } from "./db";
import { matchesCandidate, searchSaavn } from "./jiosaavn";
import { rememberFastPath } from "./mesh-router";
import { ownsRelease } from "./artist-catalog";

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
export const category = z.enum(["song", "album", "artist", "playlist", "ep", "podcast"]);
type Kind = z.infer<typeof category>;
type Client = import("youtubei.js").Innertube;
let shared: Promise<Client> | undefined;
let expires = 0;
function resetClient(failed?: Promise<Client>) {
  if (!failed || shared === failed) {
    shared = undefined;
    expires = 0;
  }
}
// Search and playlist metadata share an anonymous session.
async function client() {
  if (!shared || expires < Date.now()) {
    expires = Date.now() + 2 * 60 * 60 * 1000;
    const next = import("youtubei.js")
      .then(async ({ Innertube, Log, UniversalCache }) => {
        Log.setLevel(Log.Level.ERROR);
        const location = process.env.AVREN_YT_LOCATION?.trim() || undefined;
        const lang = process.env.AVREN_YT_LANG?.trim() || undefined;
        const timedFetch = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
          fetch(input, { ...init, signal: AbortSignal.timeout(12000) });
        try {
          return await Innertube.create({
            retrieve_player: false,
            generate_session_locally: true,
            cache: new UniversalCache(false),
            ...(location ? { location } : {}),
            ...(lang ? { lang } : {}),
            fetch: timedFetch,
          });
        } catch (err) {
          console.warn("Innertube local session failed, falling back:", err instanceof Error ? err.message : err);
          return await Innertube.create({
            retrieve_player: false,
            fetch: timedFetch,
          });
        }
      })
      .catch((error) => {
        resetClient(next);
        throw error;
      });
    shared = next;
  }
  return shared;
}
async function withClient<T>(work: (yt: Client) => Promise<T>): Promise<T> {
  const first = client();
  try {
    return await work(await first);
  } catch (error) {
    // Only rebuild the shared session when it may be stale; avoid churning
    // on ordinary 4xx/HttpError responses.
    if (error instanceof HttpError && error.status < 500) throw error;
    resetClient(first);
    const fresh = client();
    try {
      return await work(await fresh);
    } catch {
      resetClient(fresh);
      throw error;
    }
  }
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
  playCount?: string;
  album?: string;
  artistId?: string;
  artists?: { name: string; id?: string }[];
  albumId?: string;
};
type MusicItem = InstanceType<
  typeof import("youtubei.js").YTNodes.MusicResponsiveListItem
>;
export function artistCredits(credits: MusicItem["artists"]) {
  const artists = credits?.map(({ name, channel_id }) => ({
    name: name.trim().slice(0, 120),
    id: channel_id && /^UC[\w-]{22}$/.test(channel_id) ? channel_id : undefined,
  })).filter((artist) => artist.name);
  return artists?.length ? { artists, artistId: artists[0]?.id } : {};
}
export function releaseType(label = "") {
  if (/^EP\b/i.test(label)) return "ep";
  if (/^Single\b/i.test(label)) return "single";
  return "album";
}

export function publicCount(columns: (string | undefined)[]) {
  return columns.flatMap((c) => c?.split(/\s*[•·]\s*/) ?? [])
    .map((s) => s.trim().replace(/\s+/g, " "))
    .find((s) => s.length <= 32 && /^[\d.,]+[KMBT]? (?:plays?|views?)$/i.test(s));
}

// Some Music layouts expose the video and credit IDs only on the text runs.
function musicId(item: MusicItem) {
  const first = item.flex_columns[0]?.title.runs?.[0];
  const overlay = item.overlay && "content" in item.overlay ? (item.overlay.content as { endpoint?: { payload?: { videoId?: string } } }) : undefined;
  return (
    item.id ||
    (first && "endpoint" in first ? first.endpoint?.payload?.videoId as string : undefined) ||
    (item.endpoint?.payload?.videoId as string | undefined) ||
    overlay?.endpoint?.payload?.videoId
  );
}
function musicSong(item: MusicItem, artist?: string): BasicSong {
  const id = musicId(item) ?? "";
  const runs = item.flex_columns.slice(1).flatMap(c => c.title.runs ?? []);
  const linked = runs.flatMap(run => {
    const channel_id = "endpoint" in run && run.endpoint?.payload?.browseId;
    return typeof channel_id === "string" ? [{ name: run.text, channel_id }] : [];
  });
  const credits = artistCredits(item.artists?.length ? item.artists : item.authors?.length ? item.authors : linked.filter(r=>r.channel_id.startsWith("UC")));
  const release = linked.find(r => r.channel_id.startsWith("MPRE"));
  const albumId = item.album?.id ?? release?.channel_id;
  const clock = runs.map(r=>r.text).find(t=>/^\d+:\d\d(?::\d\d)?$/.test(t));
  const cover = item.thumbnails.find((t) => t.width === t.height && artworkUrl.safeParse(t.url).success);
  return {
    ...song(
      id,
      item.title ?? "",
      credits.artists?.map((a) => a.name).join(", ") || artist || "",
      item.duration?.seconds ?? clock?.split(":").reduce((t, n) => t * 60 + Number(n), 0),
    ),
    playCount: publicCount([item.views, ...item.flex_columns.slice(1).map(c=>c.title.text)]),
    coverUrl: cover?.url ?? image(id),
    ...credits,
    album: (item.album?.name ?? release?.name)?.slice(0, 200),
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
    kind: ReturnType<typeof releaseType>;
  }[] = [];
  for (const section of result.sections) {
    const shelf = ("header" in section ? section.header?.title.text : section.title.text) ?? "";
    for (const item of section.contents) {
      if (
        item instanceof YTNodes.MusicResponsiveListItem &&
        videoId.safeParse(musicId(item)).success &&
        item.title
      ) {
        const track = musicSong(item, name);
        if (!track.artists && track.artist === name) track.artistId = id;
        tracks.push(track);
      }
      if (
        item instanceof YTNodes.MusicTwoRowItem &&
        item.id?.startsWith("MPRE") &&
        item.title.text
      ) {
        // Guest shelves also contain album cards, often without any artist credits.
        const first = item.artists?.[0];
        if (/appears? on|featured on|features|collaborations|compilations/i.test(shelf)) continue;
        if (first ? !ownsRelease(id, name, {id:first.channel_id, name:first.name})
          : !/^(?:albums?|singles?|eps?|releases?|latest release)\b/i.test(shelf)) continue;
        albums.push({
          id: item.id,
          title: item.title.text,
          coverUrl: artwork(item.thumbnail.at(-1)?.url),
          year: item.year ?? item.subtitle.text?.match(/\b(?:19|20)\d{2}\b/)?.[0],
          kind: releaseType(item.subtitle.text),
        });
      }
    }
  }
  return {
    name,
    coverUrl: header && "thumbnail" in header ? artwork((Array.isArray(header.thumbnail)
      ? header.thumbnail : header.thumbnail?.contents)?.at(-1)?.url) : undefined,
    description:
      header && "description" in header
        ? header.description?.text?.slice(0, 600)
        : "",
    tracks: Array.from(new Map(tracks.map((t) => [t.id, t])).values()),
    albums: Array.from(new Map(albums.map((t) => [t.id, t])).values()),
  };
}
type CatalogItem = { title: string; artist: string; id: string; coverUrl: string; kind?: string; year?: string };
export async function search(query: string, kind: Kind = "song"): Promise<(CatalogItem | BasicSong)[]> {
  return withClient(async (yt) => {
    if (kind === "podcast") {
      const initial = await yt.music.search(query);
      const shows = initial.filters.includes("Podcasts") ? await initial.applyFilter("Podcasts") : initial;
      const { YTNodes } = await import("youtubei.js");
      return (shows.contents ?? []).flatMap(shelf => (shelf.contents ?? []).flatMap(item =>
        item instanceof YTNodes.MusicResponsiveListItem && item.item_type === "podcast_show" &&
        item.id && /^MPSPPL[\w-]{6,84}$/.test(item.id) && item.title ? [{
          id: item.id, kind, title: item.title, artist: item.flex_columns[1]?.title.text ?? "Podcast",
          coverUrl: artwork(item.thumbnails[0]?.url),
        }] : []));
    }
    const saavnSearch =
      kind === "song" && process.env.NODE_ENV !== "test"
        ? searchSaavn(query, AbortSignal.timeout(2500), 8).catch(() => [])
        : Promise.resolve([]);
    const type = kind === "ep" ? "album" : kind;
    const results = await yt.music.search(query, { type });
    const shelves = {
      song: results.songs,
      artist: results.artists,
      album: results.albums,
      playlist: results.playlists,
    };
    const shelf =
      shelves[type] ?? results.contents?.find((s) => s.type === "MusicShelf");
    const items = shelf && "contents" in shelf ? shelf.contents : [];
    const { YTNodes } = await import("youtubei.js");
    const rows = [];
    for (const item of items ?? []) {
      if (!(item instanceof YTNodes.MusicResponsiveListItem)) continue;
      const title = item.title || item.name;
      if (!title) continue;
      const artist =
        item.artists?.map((a) => a.name).join(", ") ||
        item.authors?.map((a) => a.name).join(", ") ||
        item.author?.name ||
        "YouTube Music";
      if (kind === "song") {
        if (videoId.safeParse(musicId(item)).success)
          rows.push(musicSong(item, artist));
      } else if(item.id) {
        const release = releaseType(item.flex_columns[1]?.title.text);
        if ((kind === "ep" && release !== "ep") || (kind === "album" && release === "ep")) continue;
        const cover = item.thumbnails[0]?.url ?? "";
        const id = kind === "playlist" ? item.id.replace(/^VL/, "") : item.id;
        rows.push({
          title,
          artist,
          id,
          coverUrl: artwork(cover),
          kind: type === "album" ? release : kind,
          year: item.year,
        });
      }
    }
    if (kind === "song") {
      // Never let parallel fast-path matching stall search past 1.2s.
      const saavnHits = await Promise.race([
        saavnSearch,
        new Promise<Awaited<typeof saavnSearch>>((resolve) => setTimeout(() => resolve([]), 1200)),
      ]);
      if (saavnHits.length && rows.length) {
        const fastSet = new Set<string>();
        for (const r of rows as BasicSong[]) {
          for (const s of saavnHits) {
            if (!s.encryptedUrl) continue;
            if (matchesCandidate({ title: r.title, artist: r.artist, duration: r.duration }, s) >= 0.72) {
              rememberFastPath(r.id, { winner: "saavn", saavnId: s.id, latencyMs: 250 });
              fastSet.add(r.id);
              break;
            }
          }
        }
        // Keep fast-pipeline matches near the top while preserving relative YT order.
        if (fastSet.size) {
          const fast = rows.filter((r) => fastSet.has(r.id));
          const rest = rows.filter((r) => !fastSet.has(r.id));
          return [...fast, ...rest];
        }
      }
    }
    return rows;
  });
}

// Cache anonymous, single-song results only. No library or user IDs enter this cache.
function cachedLookup<T>(read: (id: string) => Promise<T>, limit = 512, ttl = 45 * 60_000) {
  const cache = new Map<string, { expires: number; rows: Promise<T> }>();
  return (id: string) => {
    const cached = cache.get(id);
    if (cached && cached.expires > Date.now()) {
      cache.delete(id);
      cache.set(id, cached);
      return cached.rows;
    }
    const rows = read(id).catch(() => {
      if (cache.get(id)?.rows === rows) cache.delete(id);
      throw new HttpError(502, "Related music is temporarily unavailable.");
    });
    if (cache.size >= limit) cache.delete(cache.keys().next().value!);
    cache.set(id, { expires: Date.now() + ttl, rows });
    return rows;
  };
}

export const publicViews = cachedLookup(async (id: string) => {
  const { view_count } = (await (await client()).getBasicInfo(id)).basic_info;
  return { views: Number.isSafeInteger(view_count) ? view_count : undefined };
});
export async function searchSuggestions(query: string): Promise<string[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  try {
    const yt = await client();
    const sections = await Promise.race([
      yt.music.getSearchSuggestions(trimmed),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("suggest timeout")), 2200)),
    ]);
    const out: string[] = [];
    for (const sec of sections ?? []) {
      const contents = "contents" in sec && Array.isArray(sec.contents) ? sec.contents : [];
      for (const item of contents) {
        const text =
          ("suggestion" in item && item.suggestion && typeof item.suggestion === "object" && "text" in item.suggestion
            ? String((item.suggestion as { text?: unknown }).text ?? "")
            : "") ||
          ("title" in item && item.title && typeof item.title === "object" && "text" in item.title
            ? String((item.title as { text?: unknown }).text ?? "")
            : "");
        if (text.trim()) out.push(text.trim().slice(0, 80));
        if (out.length >= 6) return out;
      }
    }
    return out;
  } catch {
    return [];
  }
}
export const related = cachedLookup(relatedSongs);
export const discover = cachedLookup(relatedCollections);

type CollectionItem = {
  kind: "artist" | "album" | "ep" | "playlist";
  id: string;
  title: string;
  subtitle: string;
  coverUrl: string;
};

// Only keep entities the artist, album and public playlist views can open.
// Radio buttons, videos and arbitrary navigation endpoints are excluded.
export function collectionId(kind: string, value: string) {
  if (kind === "artist" && /^UC[\w-]{22}$/.test(value)) return value;
  if ((kind === "album" || kind === "ep") && /^MPRE[\w-]{6,86}$/.test(value)) return value;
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
      const release = releaseType(item.subtitle.text);
      if (kind === "album" && release === "single") continue;
      const subtitle =
        kind === "album"
          ? item.artists?.map((a) => a.name).join(", ") ||
            shelf.header?.title.text
          : kind === "playlist"
            ? item.author?.name || item.subtitle.text?.split(" • ")[1]
            : "";
      rows.push({
        kind: kind === "album" && release === "ep" ? "ep" : kind,
        id,
        title,
        subtitle: subtitle?.trim().slice(0, 100) || "",
        coverUrl: artwork(item.thumbnail[0]?.url),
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
  // Prefer the album recording only when the initial list is thin, avoiding
  // an unnecessary extra round-trip on every related lookup.
  const first = page.contents[0];
  if (
    page.contents.length < 12 &&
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
    Object.assign(entry, artistCredits(item.artists));
    if (item.album?.id && /^MPRE[\w-]{6,86}$/.test(item.album.id))
      entry.albumId = item.album.id;
    entry.album = item.album?.name?.slice(0, 200);
    result.push(entry);
    seen.add(entry.id);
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
  const tracks = Array.from(unique.values());
  return {
    source,
    name: name.trim().slice(0, 50) || "YouTube playlist",
    tracks,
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
    const kind = releaseType(header?.subtitle?.text);
    const title = header?.title?.text ?? "Album";
    const valid = songs.filter((s) => videoId.safeParse(s.id).success && s.title && !/^\[?(?:deleted|private) video\]?$/i.test(s.title));
    if (valid.length) {
      return {
        ...summarize(source, title, songs, false),
        kind: kind === "album" ? undefined : kind,
      };
    }
    // Some datacenter responses leave album.contents without video IDs; fall back to the backing OLAK playlist.
    const urlList = typeof album.url === "string" ? album.url.match(/[?&]list=([\w-]{10,90})/)?.[1] : undefined;
    const playBtn = header && "buttons" in header && Array.isArray(header.buttons)
      ? header.buttons.find((b) => b && typeof b === "object" && "endpoint" in b && b.endpoint?.payload?.playlistId)
      : undefined;
    const btnList = playBtn && "endpoint" in playBtn ? (playBtn.endpoint?.payload?.playlistId as string | undefined) : undefined;
    const listId = urlList || btnList;
    if (listId && /^[\w-]{10,90}$/.test(listId)) {
      const musicList = await yt.music.getPlaylist(listId).catch(() => undefined);
      if (musicList?.items?.length) {
        const listSongs = musicList.items.flatMap((item) =>
          item instanceof YTNodes.MusicResponsiveListItem ? [{ ...musicSong(item, label?.text || author?.name), album: title.slice(0, 200), albumId: source }] : [],
        );
        if (listSongs.some((s) => videoId.safeParse(s.id).success && s.title)) {
          return { ...summarize(source, title, listSongs, false), kind: kind === "album" ? undefined : kind };
        }
      }
      const ytList = await yt.getPlaylist(listId).catch(() => undefined);
      if (ytList?.items?.length) {
        const listSongs = ytList.items.flatMap((item) => {
          if (item instanceof YTNodes.PlaylistVideo)
            return [{ ...song(item.id, item.is_playable === false ? "" : item.title.text ?? "", item.author?.name ?? label?.text ?? author?.name ?? "", item.duration.seconds), album: title.slice(0, 200), albumId: source }];
          return [];
        });
        if (listSongs.some((s) => videoId.safeParse(s.id).success && s.title)) {
          return { ...summarize(source, title, listSongs, false), kind: kind === "album" ? undefined : kind };
        }
      }
    }
    return {
      ...summarize(source, title, songs, false),
      kind: kind === "album" ? undefined : kind,
    };
  }
  const { YTNodes } = await import("youtubei.js");
  const podcast = /^MPSPPL[\w-]+$/.test(source);
  const playlistId = podcast ? source.slice(4) : source;
  let page;
  try {
    page = await yt.getPlaylist(playlistId);
    if (!page.items.length) throw new Error();
  } catch {
    // Some YouTube Music collections only expose a Music shelf.
    const music = await yt.music.getPlaylist(playlistId);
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
    return { ...summarize(source, name || "YouTube Music", entries, false), kind: podcast ? "podcast" : undefined };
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
  return { ...summarize(source, name, entries, false), kind: podcast ? "podcast" : undefined };
}
