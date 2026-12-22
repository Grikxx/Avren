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
type BasicSong = ReturnType<typeof song>;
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
        rows.push(song(item.id, title, artist, item.duration?.seconds));
    } else {
      const cover = item.thumbnails.at(-1)?.url ?? "";
      const id = kind === "playlist" ? item.id.replace(/^VL/, "") : item.id;
      rows.push({
        title,
        artist,
        id,
        coverUrl:
          /^https:\/\/(?:lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|i\.ytimg\.com)\//.test(
            cover,
          )
            ? cover
            : "/art/records.jpg",
      });
    }
  }
  return rows.slice(0, 30);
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

export async function playlist(source: string) {
  const yt = await client();
  if (source.startsWith("MPRE")) {
    const album = await yt.music.getAlbum(source);
    const songs = album.contents.map((t) =>
      song(
        t.id ?? "",
        t.title ?? "",
        t.artists?.map((a) => a.name).join(", ") ?? "",
        t.duration?.seconds,
      ),
    );
    return summarize(
      source,
      album.header?.title?.text ?? "Album",
      songs.slice(0, 500),
      songs.length > 500,
    );
  }
  const { YTNodes } = await import("youtubei.js");
  let page = await yt.getPlaylist(source);
  const name = page.info.title ?? "YouTube playlist";
  const songs: BasicSong[] = [];
  for (let n = 0; n < 10; n++) {
    for (const item of page.items) {
      if (songs.length >= 500) return summarize(source, name, songs, true);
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
    if (!page.has_continuation || songs.length >= 500 || n === 9) break;
    page = await page.getContinuation();
  }
  return summarize(source, name, songs, page.has_continuation);
}
