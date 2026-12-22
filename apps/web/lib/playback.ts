import type { Playback } from "./use-player";
import type { Track } from "./catalog";
import { isLocal } from "./local-audio";

export function uniqueTracks(list: Track[]) {
  return Array.from(new Map(list.map((t) => [t.id, t])).values());
}

export function shuffled(queue: Track[], first?: string) {
  const ids = queue.filter((t) => t.id !== first).map((t) => t.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  return first ? [first, ...ids] : ids;
}
export function playOrder(s: Playback) {
  if (!s.shuffle || !s.order) return s.queue;
  const left = new Map(s.queue.map((t) => [t.id, t]));
  const result: Track[] = [];
  for (const id of s.order) {
    const t = left.get(id);
    if (t) {
      result.push(t);
      left.delete(id);
    }
  }
  return [...result, ...left.values()];
}
export function adjacent(s: Playback, dir: number, ended = false) {
  if (ended && s.sleep === -1) return;
  if (ended && s.repeat === 2) return s.track;
  const list = playOrder(s);
  const index = list.findIndex((t) => t.id === s.track.id);
  if (ended && !s.repeat && index === list.length - 1) return;
  return list[(index + dir + list.length) % list.length] ?? s.track;
}

export function snapshot(state: Playback) {
  // Keep artwork and file bytes in IndexedDB. Only the device's file IDs are needed.
  return JSON.stringify({
    ...state,
    track: state.track.id,
    queue: isLocal(state.track) ? state.queue.map((t) => t.id) : state.queue,
    playing: false,
    suggestions: false,
    sleep: 0,
    loop: undefined,
  });
}

export function restore(
  raw: string,
  local: Track[] = [],
): Playback | undefined {
  try {
    const value = JSON.parse(raw);
    if (
      !value ||
      typeof value.track !== "string" ||
      !Array.isArray(value.queue) ||
      !value.queue.length
    )
      return;
    const onDevice = value.track.startsWith("file:");
    const files = new Map(local.map((t) => [t.id, t]));
    const queue = uniqueTracks(
      value.queue.flatMap((item: unknown) => {
        if (onDevice)
          return typeof item === "string" && files.has(item)
            ? [files.get(item)!]
            : [];
        const song = item as Track;
        if (
          !song ||
          !/^[\w-]{11}$/.test(song.id) ||
          typeof song.title !== "string" ||
          typeof song.artist !== "string" ||
          !Number.isFinite(song.duration) ||
          song.duration < 0 ||
          !/^(?:\/art\/[\w-]+\.jpg|https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/hqdefault\.jpg)$/.test(
            song.coverUrl,
          )
        )
          return [];
        return [song];
      }),
    );
    const track = queue.find((t) => t.id === value.track);
    if (!track) return;
    const within = (
      n: number,
      min: number,
      max: number,
      defaultValue: number,
    ) => (Number.isFinite(n) && n >= min && n <= max ? n : defaultValue);
    return {
      track,
      queue,
      playing: false,
      position: within(value.position, 0, track.duration || 864000, 0),
      volume: within(value.volume, 0, 100, 76),
      speed: within(value.speed, 0.25, 2, 1),
      repeat: value.repeat === 1 || value.repeat === 2 ? value.repeat : 0,
      shuffle: value.shuffle === true,
      order: Array.isArray(value.order)
        ? value.order.filter((i: unknown) => typeof i === "string")
        : [],
      counted: value.counted === true,
      suggestions: false,
      sleep: 0,
    };
  } catch {
    return;
  }
}

// Use a monotonic clock so devices need no shared wall clock. Small network
// variations are absorbed over the next second. Explicit seeks snap immediately.
export type Playhead = {
  state: Playback;
  received: number;
  correction: number;
};
export function atTime(anchor: Playhead, now: number) {
  const { state, received, correction } = anchor;
  if (!state.playing || state.buffering) return state.position;
  const elapsed = Math.max(0, Math.min(8, (now - received) / 1000));
  return Math.min(
    state.track.duration || 864000,
    Math.max(
      0,
      state.position +
        elapsed * state.speed +
        correction * Math.max(0, 1 - elapsed),
    ),
  );
}
export function reconcile(
  state: Playback,
  now: number,
  previous?: Playhead,
): Playhead {
  const drift =
    previous &&
    previous.state.track.id === state.track.id &&
    previous.state.playing &&
    !previous.state.buffering
      ? atTime(previous, now) - state.position
      : 0;
  return {
    state,
    received: now,
    correction: Math.abs(drift) < 0.55 ? drift : 0,
  };
}
