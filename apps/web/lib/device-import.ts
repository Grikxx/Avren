import { devicePath, nativeBridge } from "./music-runtime";
import { ownsRelease } from "../../api/src/artist-catalog";
import type { ArtistPage } from "./artist-directory";
import type { UnifiedRow } from "./search-client";
import { cleanArtistName, leadArtistNorm, matchesEdition, normalizeText } from "./canonical";

import type { Track, Playlist } from "./catalog";
import type { Credit } from "./playlist-data";

export type ImportCredit = Credit & { video?: boolean; song?: Track };
export type ImportSource = {
  source: string;
  name: string;
  credits: ImportCredit[];
  kind?: Playlist["kind"];
  missing: string[];
  truncated: boolean;
};

export async function deviceRequest(path: string, signal: AbortSignal, timeout = 6000) {
  // Never route a missing bridge through /api. The web player can use the
  // signed-in desktop companion on loopback just like device playback.
  const response = await fetch(devicePath(path), {
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    credentials: "omit",
    cache: "no-store",
  }).catch(error => {
    signal.throwIfAborted();
    if (!nativeBridge()) throw new Error("Open Avren desktop and sign in on this computer to load music.");
    throw error;
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "Could not read music metadata on this device. Check your connection and retry.");
  }
  return response;
}

export async function spotifyCredit(id: string, signal: AbortSignal): Promise<Credit> {
  if (!/^[a-zA-Z0-9]{22}$/.test(id)) throw new Error("Invalid Spotify track.");
  const html = await (await deviceRequest("meta/track/" + id, signal)).text();
  const raw = html.match(/<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  const track = raw && JSON.parse(raw)?.props?.pageProps?.state?.data?.entity;
  const artist = track?.artists?.map((a: { name: string }) => a.name).join(", ");
  if (!track?.title || !artist) throw new Error("Spotify track unavailable.");
  return { spotifyTrack: id, title: track.title.slice(0, 150), artist: artist.slice(0, 100), duration: Math.round(track.duration / 1000) || 0 };
}

type MusicItem = InstanceType<typeof import("youtubei.js/web.bundle").YTNodes.MusicResponsiveListItem>;

function track(id: string, title: string, artist: string, duration?: number): Track {
  return {
    id, title: title.trim().slice(0, 200), artist: artist.trim().slice(0, 120) || "YouTube Music",
    duration: Math.round(duration || 0), coverUrl: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
    source: "youtube",
  };
}

function musicTrack(item: MusicItem, artist = "") {
  const first = item.flex_columns[0]?.title.runs?.[0];
  const overlay = item.overlay && "content" in item.overlay ? (item.overlay.content as { endpoint?: { payload?: { videoId?: string } } }) : undefined;
  const id = item.id ||
    (first && "endpoint" in first ? first.endpoint?.payload?.videoId : undefined) ||
    item.endpoint?.payload?.videoId ||
    overlay?.endpoint?.payload?.videoId;
  const credits = (item.artists?.length ? item.artists : item.authors)?.map(a => ({
    name: a.name, id: a.channel_id && /^UC[\w-]{22}$/.test(a.channel_id) ? a.channel_id : undefined,
  }));
  const names = credits?.map(a => a.name).join(", ");
  const song = track(typeof id === "string" ? id : "", item.title || item.flex_columns[0]?.title.text || "",
    names || item.author?.name || artist || item.flex_columns[1]?.title.text || "", item.duration?.seconds);
  const cover = item.thumbnails?.find(t => t.width === t.height && /^https:\/\/lh3\.googleusercontent\.com\/[\w.~%=&?+/-]+$/.test(t.url));
  if (cover) song.coverUrl = cover.url;
  if (credits?.length) {
    song.artists = credits;
    song.artistId = credits[0]?.id;
  }
  if (item.album?.name) song.album = item.album.name.slice(0, 200);
  if (/^MPRE[\w-]{6,86}$/.test(item.album?.id || "")) song.albumId = item.album?.id;
  return song;
}

async function youtube(signal: AbortSignal) {
  const { Innertube, Log, YTNodes } = await import("youtubei.js/web.bundle");
  Log.setLevel(Log.Level.ERROR);
  const yt = await Innertube.create({
    retrieve_player: false, generate_session_locally: true, retrieve_innertube_config: false,
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const method = url.pathname.match(/\/youtubei\/v1\/(browse|search|next)$/)?.[1];
      if (!method || typeof init?.body !== "string") throw new Error("Unsupported YouTube metadata request.");
      return deviceRequest("meta/youtube/" + method + "?body=" + encodeURIComponent(init.body), signal, 15000);
    },
  });
  return { yt, YTNodes };
}

function art(url?: string) {
  return url && /^https:\/\/(?:lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com|i\.ytimg\.com)\//.test(url)
    ? url : "/art/records.jpg";
}
function releaseKind(label = "") {
  return /^EP\b/i.test(label) ? "ep" : /^Single\b/i.test(label) ? "single" : "album";
}

export async function deviceChannel(id: string, signal: AbortSignal): Promise<ArtistPage> {
  if (!/^UC[\w-]{22}$/.test(id)) throw new Error("Invalid artist ID.");
  const { yt, YTNodes } = await youtube(signal);
  const result = await yt.music.getArtist(id);
  const header = result.header;
  const name = header?.title?.text;
  if (!name) throw new Error("Artist unavailable on this device.");
  const tracks: Track[] = [];
  const albums: ArtistPage["albums"] = [];
  for (const section of result.sections) {
    const label = ("header" in section ? section.header?.title.text : section.title.text) ?? "";
    for (const item of section.contents) {
      if (item instanceof YTNodes.MusicResponsiveListItem) {
        const song = musicTrack(item, name);
        if (!song.artists && song.artist === name) song.artistId = id;
        if (/^[\w-]{11}$/.test(song.id) && song.title) tracks.push(song);
      } else if (item instanceof YTNodes.MusicTwoRowItem && item.id?.startsWith("MPRE") && item.title.text) {
        if (/appears? on|featured on|features|collaborations|compilations/i.test(label)) continue;
        const owner = item.artists?.[0];
        if (owner ? !ownsRelease(id, name, { id: owner.channel_id, name: owner.name })
          : !/^(?:albums?|singles?|eps?|releases?|latest release)\b/i.test(label)) continue;
        albums.push({ id: item.id, title: item.title.text, kind: releaseKind(item.subtitle.text),
          coverUrl: art(item.thumbnail.at(-1)?.url), year: item.year });
      }
    }
  }
  const images = header && "thumbnail" in header
    ? Array.isArray(header.thumbnail) ? header.thumbnail : header.thumbnail?.contents : undefined;
  return { name, tracks, albums, coverUrl: art(images?.at(-1)?.url),
    aliases: [id], partial: true, description: header && "description" in header ? header.description?.text?.slice(0, 600) : undefined };
}

export async function deviceCategory(query: string, kind: string, signal: AbortSignal): Promise<UnifiedRow[]> {
  if (kind === "song") return deviceImporter(signal).songs(query);
  const { yt, YTNodes } = await youtube(signal);
  const type = kind === "artist" || kind === "playlist" ? kind : "album";
  const result = kind === "podcast" ? await yt.music.search(query) : await yt.music.search(query, { type });
  const page = kind === "podcast" && result.filters.includes("Podcasts") ? await result.applyFilter("Podcasts") : result;
  const rows: UnifiedRow[] = [];
  for (const shelf of page.contents ?? []) {
    for (const item of shelf.contents ?? []) {
      if (!(item instanceof YTNodes.MusicResponsiveListItem) || !item.id) continue;
      const title = item.title || item.name;
      if (!title) continue;
      const id = kind === "playlist" ? item.id.replace(/^VL/, "") : item.id;
      const release = releaseKind(item.flex_columns[1]?.title.text);
      if (kind === "podcast" ? !/^MPSPPL[\w-]{6,84}$/.test(id)
        : type === "artist" ? !/^UC[\w-]{22}$/.test(id)
        : type === "playlist" ? !/^[\w-]{10,90}$/.test(id)
        : !id.startsWith("MPRE") || (kind === "ep") !== (release === "ep")) continue;
      rows.push({ id, title, artist: item.artists?.map(a => a.name).join(", ") || item.author?.name || "YouTube Music",
        kind: kind === "podcast" ? "podcast" : type === "album" ? release : type,
        duration: 0, coverUrl: art(item.thumbnails.at(-1)?.url), year: item.year, source: "youtube" });
    }
  }
  return rows;
}

export async function deviceRelated(id: string, signal: AbortSignal) {
  const { yt, YTNodes } = await youtube(signal);
  const page = await yt.music.getUpNext(id);
  const seen = new Set([id]);
  const songs: Track[] = [];
  for (const item of page.contents) {
    if (!(item instanceof YTNodes.PlaylistPanelVideo) || !/^[\w-]{11}$/.test(item.video_id) ||
        seen.has(item.video_id) || !item.title.text || !item.duration?.seconds || item.duration.seconds > 1200) continue;
    const artist = item.artists?.map(a => a.name).join(", ") || item.author;
    if (!artist) continue;
    const song = track(item.video_id, item.title.text, artist, item.duration.seconds);
    song.artists = item.artists?.map(a => ({ name: a.name, id: a.channel_id }));
    song.artistId = song.artists?.[0]?.id;
    song.album = item.album?.name;
    song.albumId = item.album?.id;
    songs.push(song);
    seen.add(song.id);
  }
  return songs;
}

export async function deviceVideoLyrics(id: string, signal: AbortSignal) {
  const { yt } = await youtube(signal);
  const shelf = await yt.music.getLyrics(id);
  const text = shelf?.description?.text?.trim();
  if (!text || text.length > 40000) throw new Error("No lyrics available for this recording.");
  const credit = shelf?.footer?.text?.replace(/^Source:\s*/i, "").slice(0, 100);
  return { text, source: credit ? "YouTube Music · " + credit : "YouTube Music" };
}

// A Music listing can outlive the recording it points to. Only consider
// another upload from the same artist, with the same edition and runtime.
// This lookup is for playback recovery only. It never edits search results.
export async function playbackVideo(song: Track, signal: AbortSignal) {
  const artist = cleanArtistName(song.artists?.[0]?.name || song.artist).split(/,\s*/)[0]!;
  const lead = leadArtistNorm(artist);
  if (!lead || /^(unknown|youtube music|various artists)$/.test(lead) ||
      !Number.isFinite(song.duration) || song.duration < 10) return;
  const titleKey = (title: string) =>
    normalizeText(title).replace(/\bvol(?:ume)?\s*(?=\d+\b)/g, "vol ");
  const title = titleKey(song.title);
  if (!title) return;
  const { yt, YTNodes } = await youtube(signal);
  const result = await yt.music.search(song.title + " " + artist, { type: "video" });
  const shelf = result.videos || result.contents?.find(s => s.type === "MusicShelf");
  if (!shelf || !("contents" in shelf)) return;
  for (const item of shelf.contents ?? []) {
    if (!(item instanceof YTNodes.MusicResponsiveListItem) || item.item_type !== "video") continue;
    const candidate = musicTrack(item);
    if (candidate.id === song.id || !/^[\w-]{11}$/.test(candidate.id) ||
        leadArtistNorm(candidate.artist) !== lead ||
        Math.abs(candidate.duration - song.duration) > 6 ||
        !matchesEdition(song.title, candidate.title) ||
        /\b(?:reaction|reacts|tutorial|parody|teaser|trailer)\b/i.test(candidate.title)) continue;
    // Official titles often include an artist prefix or credits after a pipe.
    const video = titleKey(candidate.title.split("|")[0]!);
    if (video === title || video === lead + " " + title) return candidate.id;
  }
}

// Share an anonymous, metadata-only session across every song in one import.
export function deviceImporter(signal: AbortSignal) {
  let session: ReturnType<typeof youtube> | undefined;
  const client = () => session ??= youtube(signal);
  async function songs(query: string) {
    const { yt, YTNodes } = await client();
    const result = await yt.music.search(query, { type: "song" });
    const shelf = result.songs || result.contents?.find(s => s.type === "MusicShelf");
    if (!shelf || !("contents" in shelf)) return [];
    return (shelf.contents ?? []).flatMap(item => {
      if (!(item instanceof YTNodes.MusicResponsiveListItem) || item.item_type === "video") return [];
      const song = musicTrack(item);
      return /^[\w-]{11}$/.test(song.id) && song.title ? [song] : [];
    });
  }

  async function read(source: string): Promise<ImportSource> {
    const spotify = source.match(/^spotify:(album|playlist):([A-Za-z0-9]{22})$/);
    if (spotify) {
      const response = await deviceRequest("spotify/" + spotify[1] + "/" + spotify[2], signal, 130000);
      const result: ImportSource = await response.json();
      if (result.source !== source || !result.credits?.length) throw new Error("Could not read this Spotify playlist.");
      return result;
    }
    if (!/^[\w-]{10,90}$/.test(source)) throw new Error("Invalid playlist link.");
    const { yt, YTNodes } = await client();
    const list: ImportSource = { source, name: "YouTube Music", credits: [], missing: [], truncated: false };
    const pages = new Set<string>();
    function append(items: { song: Track; video: boolean }[]) {
      signal.throwIfAborted();
      const key = items.map(row => row.song.id).join(",");
      if (!items.length || pages.has(key)) throw new Error("YouTube stopped returning new songs. Please retry.");
      pages.add(key);
      for (const { song, video } of items) {
        if (!/^[\w-]{11}$/.test(song.id) || !song.title || /^\[?(deleted|private) video\]?$/i.test(song.title))
          list.missing.push(song.id || "Unavailable track");
        else list.credits.push({ title: song.title, artist: song.artist, duration: song.duration, video, song });
      }
    }
    if (source.startsWith("MPRE")) {
      const album = await yt.music.getAlbum(source);
      const header = album.header;
      list.name = header?.title?.text || "Album";
      const artist = header && "strapline_text_one" in header ? header.strapline_text_one?.text : undefined;
      const label = header?.subtitle?.text || "";
      if (/^EP\b/i.test(label)) list.kind = "ep";
      if (/^Single\b/i.test(label)) list.kind = "single";
      const rows = album.contents.map(item => ({ song: musicTrack(item, artist), video: item.item_type === "video" }));
      if (rows.some(r => /^[\w-]{11}$/.test(r.song.id) && r.song.title)) {
        append(rows);
      } else {
        const listId = typeof album.url === "string" ? album.url.match(/[?&]list=([\w-]{10,90})/)?.[1] : undefined;
        if (listId) {
          const musicList = await yt.music.getPlaylist(listId).catch(() => undefined);
          const listRows = (musicList?.items ?? []).flatMap(item =>
            item instanceof YTNodes.MusicResponsiveListItem ? [{ song: musicTrack(item, artist), video: item.item_type === "video" }] : []);
          if (listRows.some(r => /^[\w-]{11}$/.test(r.song.id) && r.song.title)) append(listRows);
        }
      }
    } else {
      const id = source.replace(/^MPSP(?=PL)|^VL/, "");
      if (source.startsWith("MPSPPL")) list.kind = "podcast";
      let music = await yt.music.getPlaylist(id).catch(() => undefined);
      signal.throwIfAborted();
      // YouTube Music can return a shelf of unavailable placeholders for a
      // regular YouTube playlist. In that case use its public video listing.
      if (music?.items.some(item => item instanceof YTNodes.MusicResponsiveListItem && musicTrack(item).id)) {
        const header = music.header;
        list.name = (header && "title" in header && header.title?.text) || list.name;
        for (;;) {
          append(music.items.flatMap(item => item instanceof YTNodes.MusicResponsiveListItem
            ? [{ song: musicTrack(item), video: item.item_type !== "song" }] : []));
          if (!music.has_continuation) break;
          music = await music.getContinuation();
        }
      } else {
        let page = await yt.getPlaylist(id);
        list.name = page.info.title || "YouTube playlist";
        for (;;) {
          append(page.items.flatMap(item => {
            if (item instanceof YTNodes.PlaylistVideo)
              return [{ song: track(item.id, item.is_playable === false ? "" : item.title.text || "", item.author?.name || "", item.duration.seconds), video: true }];
            if (item instanceof YTNodes.LockupView) {
              const info = item.metadata;
              return [{ song: track(item.content_id || "", info?.title?.text || "", info?.metadata?.metadata_rows[0]?.metadata_parts?.[0]?.text?.text || "", item.duration.seconds), video: true }];
            }
            return [];
          }));
          if (!page.has_continuation) break;
          page = await page.getContinuation();
        }
      }
    }
    list.name = list.name.trim().slice(0, 50);
    return list;
  }
  return { read, songs };
}
