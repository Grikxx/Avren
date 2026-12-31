import { z } from "zod";
import { parse } from "yaml";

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

export function parseLyricRows(rows: unknown[]) {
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
}
