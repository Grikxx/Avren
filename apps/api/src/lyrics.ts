import { z } from "zod";
import { parse } from "yaml";
import { setTimeout as delay } from "node:timers/promises";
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
  // Bad optional timing data must not discard usable plain or line-synced lyrics.
  hasWordSync: z.boolean().catch(false),
  lyricsfile: z.string().max(400_000).optional().catch(undefined),
});

const timestamp = z.int().min(0).max(86_400_000);
const timedText = z.object({
  text: z.string().max(4000),
  start_ms: timestamp,
  end_ms: timestamp.nullish(),
});
const lyricsfile = z.object({
  lines: z
    .array(
      timedText.extend({
        words: z.array(timedText).max(500).nullish(),
      }),
    )
    .max(2000),
});

// Convert verified word timings into enhanced LRC so the editor, export and
// playback all keep the same timings. Fall back to regular LRC on draft variants.
export function enhancedLyrics(raw: string) {
  if (raw.length > 400_000) return;
  const stamp = (ms: number) =>
    String(Math.floor(ms / 60000)).padStart(2, "0") +
    ":" +
    String(Math.floor(ms / 1000) % 60).padStart(2, "0") +
    "." +
    String(ms % 1000).padStart(3, "0");
  try {
    const { lines } = lyricsfile.parse(
      parse(raw, { maxAliasCount: 0, logLevel: "silent" }),
    );
    let hasWords = false;
    const enhanced = lines
      .map(({ text, start_ms, words }) => {
        const at = "[" + stamp(start_ms) + "]";
        if (
          !words?.length ||
          words
            .map((w) => w.text)
            .join("")
            .trim() !== text.trim() ||
          words.some(
            (w, i) => w.start_ms < (words[i - 1]?.start_ms ?? start_ms),
          )
        )
          return at + text;
        hasWords = true;
        const end = words.at(-1)?.end_ms;
        return (
          at +
          words.map((w) => "<" + stamp(w.start_ms) + ">" + w.text).join("") +
          (end && end > words.at(-1)!.start_ms ? "<" + stamp(end) + ">" : "")
        );
      })
      .join("\n");
    if (hasWords && enhanced.length <= 40000) return enhanced;
  } catch {
    // A malformed optional Lyricsfile must not discard the provider's plain text.
  }
}

let retryAt = 0;
let waiting = 0;
let previous = Promise.resolve();
export async function lyrics(input: unknown, signal?: AbortSignal) {
  const { artist, title } = query.parse(input);
  if (waiting >= 4 || Date.now() < retryAt)
    throw new HttpError(
      429,
      "Lyrics search is busy. Please wait and try again.",
    );
  const url = new URL("https://lrclib.net/api/search");
  url.searchParams.set("track_name", title);
  url.searchParams.set("artist_name", artist);
  // Serialize lookups, including quick song changes and simultaneous listeners.
  const prior = previous;
  let release!: () => void;
  previous = new Promise<void>((resolve) => {
    release = resolve;
  });
  waiting++;
  const deadline = AbortSignal.timeout(9000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    await prior;
    stop.throwIfAborted();
    if (Date.now() < retryAt)
      throw new HttpError(429, "LRCLIB is busy. Try again later.");
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Avren v0.1.0 (https://github.com/Grikxx/Avren)",
      },
      signal: stop,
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
      const { syncedLyrics, plainLyrics, hasWordSync, lyricsfile, ...meta } =
        parsed.data;
      const timed =
        hasWordSync && lyricsfile ? enhancedLyrics(lyricsfile) : undefined;
      const synced = timed || syncedLyrics?.trim();
      const text = synced || plainLyrics?.trim();
      return text || meta.instrumental
        ? [{ ...meta, text: text || "", synced: !!synced, wordSync: !!timed }]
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
    waiting--;
    void delay(250).then(release);
  }
}
