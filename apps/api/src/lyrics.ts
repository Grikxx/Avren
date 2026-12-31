import { z } from "zod";
import { parseLyricRows } from "./lyric-format";
export { enhancedLyrics } from "./lyric-format";
import { setTimeout as delay } from "node:timers/promises";
import { HttpError } from "./db";

const query = z
  .object({
    title: z.string().trim().min(1).max(200),
    artist: z.string().trim().min(1).max(120),
  })
  .strict();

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
    return parseLyricRows(rows);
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
