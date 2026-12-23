import { z } from "zod";
import { HttpError } from "./db";
import { search } from "./youtube";
import { publicPlaylist } from "./spotify-public";
import { matchSaavnTrack } from "./jiosaavn";
import { saveTrackMeta } from "./metadata-graph";

const spotifyId = z
  .string()
  .regex(/^spotify:(playlist|album):[a-zA-Z0-9]{22}$/);
const unavailable = () =>
  new HttpError(
    404,
    "Spotify didn’t share any songs. Check the link and make sure the playlist is public.",
  );

// Read only the public track credits. Never forward cookies, preview URLs or embed HTML.
function embedData(html: string, source: string) {
  const data =
    /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(
      html,
    )?.[1];
  if (!data) throw unavailable();
  let entity;
  try {
    entity = JSON.parse(data).props.pageProps.state.data.entity;
  } catch {
    throw unavailable();
  }
  if (!entity || entity.uri !== source) throw unavailable();
  return entity;
}

export function spotifyCredits(html: string, source: string) {
  const entity = embedData(html, source);
  if (!Array.isArray(entity.trackList)) throw unavailable();
  const missing: string[] = [];
  const credits = entity.trackList.flatMap((raw: unknown) => {
    const parsed = z
      .object({
        uri: z.string().startsWith("spotify:track:"),
        title: z.string().trim().min(1),
        subtitle: z.string().trim().min(1),
        duration: z.number().nonnegative().nullish(),
      })
      .safeParse(raw);
    if (!parsed.success) {
      missing.push("Unavailable or non-music entry");
      return [];
    }
    const t = parsed.data;
    return [
      {
        title: t.title.slice(0, 150),
        artist: t.subtitle.slice(0, 100),
        duration: Math.round((t.duration ?? 0) / 1000),
      },
    ];
  });
  if (!credits.length) throw unavailable();
  return {
    name: String(entity.name || entity.title || "From Spotify").slice(0, 50),
    source,
    missing,
    credits,
    truncated: entity.trackList.length >= 100,
  };
}
async function embed(type: string, id: string, signal: AbortSignal) {
  const response = await fetch(
    "https://open.spotify.com/embed/" + type + "/" + id,
    {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      headers: { "User-Agent": "Avren/0.1 (+https://github.com/Grikxx/Avren)" },
    },
  );
  if (!response.ok || !response.body) throw unavailable();
  let html = "";
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    html += chunk.value;
    if (html.length > 3_000_000) {
      await reader.cancel();
      throw unavailable();
    }
  }
  return html;
}

const credit = z.object({
  title: z.string().trim().min(1).max(150),
  artist: z.string().trim().min(1).max(100),
  duration: z.number().nonnegative(),
});
type Credit = z.infer<typeof credit>;

// A configured Spotify app can read all accessible public playlist pages.
// Only the server sees the app credentials. Never send them to embed URLs.
const trackItem = z.object({
  name: z.string().trim().min(1),
  type: z.literal("track").optional(),
  artists: z.array(z.object({ name: z.string() })).min(1),
  duration_ms: z.number().nonnegative().optional(),
});
const pageSchema = z.object({
  total: z.int().nonnegative(),
  offset: z.int().nonnegative(),
  items: z.array(
    z
      .object({ item: z.unknown().optional(), track: z.unknown().optional() })
      .nullable(),
  ),
});
export async function spotifyPages(
  id: string,
  token: string,
  signal: AbortSignal,
  request = fetch,
) {
  const headers = { Authorization: "Bearer " + token };
  const market = process.env.SPOTIFY_MARKET || "US";
  async function read(suffix: string) {
    const res = await request(
      "https://api.spotify.com/v1/playlists/" +
        id +
        suffix +
        "&market=" +
        encodeURIComponent(market),
      {
        headers,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      },
    );
    if (!res.ok)
      throw new HttpError(
        res.status === 429 ? 429 : 502,
        "Spotify couldn’t share the full playlist. Please try again later.",
      );
    return res.json();
  }
  const info = z.object({ name: z.string() }).parse(await read("?fields=name"));
  const credits: Credit[] = [];
  const missing: string[] = [];
  let offset = 0;
  for (;;) {
    signal.throwIfAborted();
    const data = pageSchema.parse(
      await read("/items?limit=100&offset=" + offset),
    );
    if (data.offset !== offset || (!data.items.length && offset < data.total))
      throw new HttpError(502, "Spotify returned an incomplete playlist.");
    for (const row of data.items) {
      const parsed = trackItem.safeParse(row?.item ?? row?.track);
      if (!parsed.success) {
        missing.push("Unavailable or non-music entry");
        continue;
      }
      const song = parsed.data;
      credits.push({
        title: song.name.slice(0, 150),
        artist: song.artists
          .map((a) => a.name)
          .join(", ")
          .slice(0, 100),
        duration: Math.round((song.duration_ms || 0) / 1000),
      });
    }
    offset += data.items.length;
    if (offset >= data.total) break;
  }
  if (!credits.length) throw unavailable();
  return {
    name: info.name.slice(0, 50),
    source: "spotify:playlist:" + id,
    credits,
    missing,
    truncated: false,
  };
}

export async function spotify(source: string, signal: AbortSignal) {
  const [, type, id] = spotifyId.parse(source).split(":");
  const { SPOTIFY_CLIENT_ID: app, SPOTIFY_CLIENT_SECRET: secret } = process.env;
  if (type === "playlist" && app && secret) {
    try {
      const response = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        headers: {
          Authorization:
            "Basic " + Buffer.from(app + ":" + secret).toString("base64"),
        },
        body: new URLSearchParams({ grant_type: "client_credentials" }),
      });
      if (response.ok) {
        const { access_token } = z
          .object({ access_token: z.string().min(1) })
          .parse(await response.json());
        return await spotifyPages(id!, access_token, signal);
      }
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof HttpError && e.status === 429) throw e;
      // The public preview is still useful if this app lacks playlist access.
    }
  }
  const preview = spotifyCredits(await embed(type!, id!, signal), source);
  if (type !== "playlist" || !preview.truncated) return preview;
  try {
    const full = await publicPlaylist(
      id!,
      preview.credits.length + preview.missing.length,
      signal,
    );
    if (full.credits.length >= preview.credits.length)
      return { ...preview, ...full, truncated: false };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof HttpError && error.status === 503) throw error;
    // If the public page is unavailable, offer an explicitly labelled preview.
  }
  return preview;
}

async function trackCredit(id: string, signal: AbortSignal) {
  const raw = embedData(
    await embed("track", id, signal),
    "spotify:track:" + id,
  );
  const data = z
    .object({
      title: z.string(),
      artists: z.array(z.object({ name: z.string() })),
      duration: z.number(),
    })
    .parse(raw);
  return credit.parse({
    title: data.title.slice(0, 150),
    artist: data.artists
      .map((a) => a.name)
      .join(", ")
      .slice(0, 100),
    duration: Math.round(data.duration / 1000),
  });
}

function normalize(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/\s*[[(](?:feat\.?|ft\.)\s+[^\])]*[\])]/gi, "")
    .replace(/\s+(?:feat\.?|ft\.)\s+.+$/i, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
// A compilation name can be present on only one service. A shorter query can
// surface the song, but never treat an alternate recording as the original.
function shortTitle(title: string) {
  return (
    title
      .replace(/\s*[[(][^\])]+[\])]/g, "")
      .replace(/\s+[-–—]\s+(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?$/i, "")
      .trim() || title
  );
}
function leadArtist(artist: string) {
  return artist.split(/,\s+|\s+(?:feat\.?|ft\.)\s+/i)[0]!;
}
function version(title: string) {
  return (
    normalize(title)
      .match(
        /\b(live|remix|mix|acoustic|instrumental|cover|karaoke|demo|edit|slowed|sped up|remaster(?:ed)?|extended|reprise|rerecorded|nightcore)\b/g,
      )
      ?.join(" ") || ""
  );
}
function similarity(a: string, b: string) {
  const left = new Set(normalize(a).split(" ").filter(Boolean));
  const right = new Set(normalize(b).split(" ").filter(Boolean));
  const common = [...left].filter((word) => right.has(word)).length;
  return (2 * common) / (left.size + right.size || 1);
}
export function rankSongs<T extends Credit>(credit: Credit, candidates: T[]) {
  const options = candidates
    .map((track) => {
      const title = similarity(credit.title, track.title);
      const artist = similarity(credit.artist, track.artist);
      const sameArtist =
        normalize(leadArtist(credit.artist)) ===
        normalize(leadArtist(track.artist));
      const source = version(credit.title);
      const candidate = version(track.title);
      const sameVersion = source === candidate;
      const sameBase =
        normalize(shortTitle(credit.title)) ===
        normalize(shortTitle(track.title));
      const delta =
        credit.duration && track.duration
          ? Math.abs(credit.duration - track.duration)
          : undefined;
      const duration = delta === undefined ? 0.5 : Math.max(0, 1 - delta / 15);
      const close = delta !== undefined && delta <= 4;
      // A shared first name alone is weak evidence even for identical titles.
      const artistMatch =
        sameArtist ||
        artist >= 0.8 ||
        (artist >= 0.6 &&
          [credit.artist, track.artist].every((a) =>
            normalize(a).includes(" "),
          ));
      const certain =
        sameVersion &&
        ((title === 1 &&
          artistMatch &&
          artist >= 0.65 &&
          (delta === undefined || delta <= 6)) ||
          (sameArtist && sameBase && close));
      // A different master can be offered for review but needs explicit approval.
      const remaster = [source, candidate].every(
        (v) => !v || /^remaster(?:ed)?$/.test(v),
      );
      const suggested =
        (sameVersion &&
          (sameBase || title >= 0.75) &&
          artistMatch &&
          (delta === undefined || delta <= 15)) ||
        (remaster && sameArtist && sameBase && close);
      const score =
        (sameBase ? 1 : title) * 0.5 +
        (sameArtist ? 1 : artist) * 0.35 +
        duration * 0.15;
      return {
        track,
        score,
        certain,
        suggested,
      };
    })
    .sort(
      (a, b) =>
        Number(b.certain) - Number(a.certain) ||
        Number(b.suggested) - Number(a.suggested) ||
        b.score - a.score,
    );
  return {
    choices: options.slice(0, 5).map((o) => o.track),
    matched: options[0]?.certain ?? false,
    suggested: options[0]?.suggested ?? false,
  };
}

// Small interruptible batches keep list order and give the client progress.
let pending = 0;
export async function matchSongs(input: unknown, signal: AbortSignal) {
  const entries = z
    .array(
      z.union([
        credit,
        z.object({ spotifyTrack: z.string().regex(/^[a-zA-Z0-9]{22}$/) }),
      ]),
    )
    .min(1)
    .max(4)
    .parse(input);
  if (pending >= 3)
    throw new HttpError(503, "Song matching is busy. Try again shortly.");
  pending++;
  const results = [];
  try {
    for (let i = 0; i < entries.length; i += 2) {
      signal.throwIfAborted();
      results.push(
        ...(await Promise.all(
          entries.slice(i, i + 2).map(async (entry) => {
            try {
              const song =
                "spotifyTrack" in entry
                  ? await trackCredit(entry.spotifyTrack, signal)
                  : entry;
              signal.throwIfAborted();
              // Prefer JioSaavn first for fast 320kbps resolution & cleaner metadata,
              // keeping the matched YouTube ID as canonical Track.id for sync/sharing.
              const saavnPromise = matchSaavnTrack(
                { title: song.title, artist: song.artist, duration: song.duration },
                AbortSignal.any([signal, AbortSignal.timeout(3500)]),
              ).catch(() => undefined);
              const query = song.title + " " + song.artist;
              const rows = (await search(query)).filter(
                (row) => "duration" in row,
              );
              const saavnMatch = await saavnPromise;
              let ranked = rankSongs(song, rows);
              const shorter =
                shortTitle(song.title) + " " + leadArtist(song.artist);
              if (!ranked.matched && shorter !== query) {
                signal.throwIfAborted();
                const more = await search(shorter).catch(() => []);
                const pool = new Map(rows.map((row) => [row.id, row]));
                for (const row of more)
                  if ("duration" in row) pool.set(row.id, row);
                ranked = rankSongs(song, [...pool.values()]);
              }
              const chosen = ranked.choices[0];
              if (chosen && saavnMatch) {
                void saveTrackMeta(
                  {
                    id: chosen.id,
                    saavnId: saavnMatch.saavnId,
                    year: saavnMatch.track.year ? Number(saavnMatch.track.year) : undefined,
                    tags: [],
                  },
                  song.title,
                  song.artist,
                  saavnMatch.track.duration || song.duration,
                );
              }
              return {
                credit: song,
                ...ranked,
                preferredSource: saavnMatch ? "saavn" : "youtube",
              };
            } catch {
              return { choices: [], matched: false, failed: true };
            }
          }),
        )),
      );
    }
    return results;
  } finally {
    pending--;
  }
}
