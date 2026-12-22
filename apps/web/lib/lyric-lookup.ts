import { api, message } from "./api";
import type { Track } from "./catalog";
import { lyricQuery, matchLyrics, rankLyrics, type Match } from "./lyrics";

export type LyricSheet = {
  text: string;
  source?: string;
  notice?: string;
  alternatives?: Match[];
};

type Cached = {
  id: string;
  duration: number;
  text: string;
  source: string;
  expires: number;
};

// This small, per-listener cache is separate from permanent manual overrides.
function recent(key: string): Cached[] {
  try {
    const rows: Cached[] = JSON.parse(localStorage.getItem(key) || "[]");
    return rows.filter(
      (r) => typeof r.text === "string" && r.expires > Date.now(),
    );
  } catch {
    return [];
  }
}

export async function loadLyrics(
  track: Pick<Track, "id" | "artist" | "title" | "duration">,
  owner: string,
  incognito: boolean,
  signal: AbortSignal,
): Promise<LyricSheet> {
  if (!/^[\w-]{11}$/.test(track.id)) return { text: "" };
  signal.throwIfAborted();
  const key = "avren-lyric-cache-" + owner;
  const cached = recent(key).find(
    (r) =>
      r.id === track.id &&
      (!track.duration ||
        !r.duration ||
        Math.abs(r.duration - track.duration) <= 4),
  );
  if (cached) return cached;
  function keep(
    { text, source }: { text: string; source: string },
    duration = track.duration,
  ) {
    signal.throwIfAborted();
    if (!incognito) {
      try {
        const row = {
          id: track.id,
          duration,
          text,
          source,
          expires: Date.now() + 7 * 86400000,
        };
        const rows = [
          row,
          ...recent(key).filter((r) => r.id !== track.id),
        ].slice(0, 24);
        let size = 0;
        localStorage.setItem(
          key,
          JSON.stringify(rows.filter((r) => (size += r.text.length) <= 120000)),
        );
      } catch {
        // Storage is optional. Keep showing the retrieved lyrics.
      }
    }
    return { text, source };
  }
  let matches: Match[] = [];
  let notice = "No lyrics found for this recording.";
  try {
    matches = await api<Match[]>("lyrics", lyricQuery(track), signal);
    const exact = matchLyrics(matches, track);
    if (exact?.instrumental)
      return { text: "", source: "LRCLIB", notice: "Instrumental" };
    if (exact)
      return keep(
        { text: exact.text, source: "LRCLIB" },
        exact.duration || track.duration,
      );
    if (matches.length) notice = "Choose a version to match this recording.";
  } catch (error) {
    signal.throwIfAborted();
    notice = message(error);
  }
  // The exact song ID can still have plain lyrics when timings are unavailable.
  try {
    signal.throwIfAborted();
    return keep(
      await api<{ text: string; source: string }>(
        "lyrics/youtube",
        { id: track.id },
        signal,
      ),
    );
  } catch {
    signal.throwIfAborted();
    return {
      text: "",
      notice,
      alternatives: rankLyrics(matches, track.duration),
    };
  }
}
