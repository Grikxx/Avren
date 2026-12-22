export type Match = {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  synced: boolean;
  instrumental: boolean;
  text: string;
};

export function rankLyrics(matches: Match[], seconds: number) {
  const distance = (m: Match) =>
    seconds && m.duration ? Math.abs(seconds - m.duration) : Infinity;
  return [...matches].sort(
    (a, b) =>
      Number(distance(a) > 3) - Number(distance(b) > 3) ||
      Number(b.synced) - Number(a.synced) ||
      distance(a) - distance(b),
  );
}

type Word = { at: number; text: string };
type Line = Word & { words?: Word[] };
export function parseLyrics(text: string): Line[] {
  const rows: Line[] = [];
  const offset =
    Number(text.match(/^\[offset:\s*([+-]?\d+)\]/im)?.[1] || 0) / 1000;
  function seconds(minutes: string, sec: string) {
    return Math.max(0, Number(minutes) * 60 + Number(sec) - offset);
  }
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (
      !line ||
      /^\[(?:ar|al|ti|au|by|offset|length|re|ve|tool|la):.*\]$/i.test(line)
    )
      continue;
    const times: number[] = [];
    line = line.replace(
      /^(?:\[\d{1,4}:[0-5]\d(?:\.\d{1,3})?\]\s*)+/,
      (stamps) => {
        for (const m of stamps.matchAll(/\[(\d+):([\d.]+)\]/g))
          times.push(seconds(m[1]!, m[2]!));
        return "";
      },
    );
    if (!times.length) {
      rows.push({ at: -1, text: line });
      continue;
    }
    const words: Word[] = [];
    let from = 0;
    let at = times[0]!;
    for (const match of line.matchAll(/<(\d{1,4}):([0-5]\d(?:\.\d{1,3})?)>/g)) {
      if (match.index > from)
        words.push({ at, text: line.slice(from, match.index) });
      at = seconds(match[1]!, match[2]!);
      from = match.index + match[0].length;
    }
    if (from) words.push({ at, text: line.slice(from) });
    for (const stamp of times) {
      rows.push({
        at: stamp,
        text: words.length ? words.map((w) => w.text).join("") : line,
        words: words.length
          ? words.map((w) => ({ ...w, at: w.at + stamp - times[0]! }))
          : undefined,
      });
    }
  }
  return rows.every((r) => r.at >= 0) ? rows.sort((a, b) => a.at - b.at) : rows;
}

export function stamp(position: number) {
  const ticks = Math.round(position * 100);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    pad(Math.floor(ticks / 6000)) +
    ":" +
    pad(Math.floor(ticks / 100) % 60) +
    "." +
    pad(ticks % 100)
  );
}
