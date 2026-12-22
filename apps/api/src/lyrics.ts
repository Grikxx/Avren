import { z } from "zod";
import { HttpError } from "./db";

const query = z
  .object({
    title: z.string().trim().min(1).max(200),
    artist: z.string().trim().min(1).max(120),
  })
  .strict();

const result = z.object({
  id: z.int().positive(),
  trackName: z.string().max(500),
  artistName: z.string().max(500),
  albumName: z.string().max(500).nullish(),
  duration: z.number().nonnegative().nullish(),
  instrumental: z.boolean(),
  syncedLyrics: z.string().max(40000).nullish(),
  plainLyrics: z.string().max(40000).nullish(),
});

let retryAt = 0;
let busy = false;
export async function lyrics(input: unknown, signal?: AbortSignal) {
  const { artist, title } = query.parse(input);
  if (busy || Date.now() < retryAt)
    throw new HttpError(
      429,
      "Lyrics search is busy. Please wait and try again.",
    );
  const url = new URL("https://lrclib.net/api/search");
  url.searchParams.set("track_name", title);
  url.searchParams.set("artist_name", artist);
  busy = true;
  const deadline = AbortSignal.timeout(8500);
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Avren v0.1.0 (https://github.com/Grikxx/Avren)",
      },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      redirect: "error",
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After")) || 60;
      retryAt = Date.now() + seconds * 1000 * (1 + Math.random() * 0.2);
      throw new HttpError(429, "LRCLIB is busy. Try again later.");
    }
    if (!response.ok) throw new Error();
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) throw new Error();
    return rows.slice(0, 20).flatMap((row) => {
      const parsed = result.safeParse(row);
      if (!parsed.success) return [];
      const { syncedLyrics, plainLyrics, ...meta } = parsed.data;
      const text = syncedLyrics?.trim() || plainLyrics?.trim();
      return text || meta.instrumental
        ? [{ ...meta, text: text || "", synced: !!syncedLyrics?.trim() }]
        : [];
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      deadline.aborted ? 504 : 502,
      deadline.aborted
        ? "Lyrics search timed out. Try again."
        : "Couldn’t reach LRCLIB. Try again later.",
    );
  } finally {
    busy = false;
    retryAt = Math.max(retryAt, Date.now() + 250);
  }
}
