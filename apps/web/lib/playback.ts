import { validCover } from "./library-sync";
import type { Playback } from "./use-player";
import type { PlayOrigin, Track } from "./catalog";
import { isLocal } from "./local-audio";

export function uniqueTracks(list: Track[]) {
  return Array.from(new Map(list.map((t) => [t.id, t])).values());
}

// A queue's collection travels with it across restores and device transfers.
export function queueOrigin(origin?: PlayOrigin | null): PlayOrigin | null {
  if (!origin || typeof origin.id !== "string" || !origin.id.trim() || origin.id.length > 120 ||
      typeof origin.name !== "string" || !origin.name.trim() ||
      !["playlist", "album", "single", "ep", "podcast"].includes(origin.kind)) return null;
  return {
    id: origin.id, name: origin.name.trim().slice(0, 120), kind: origin.kind,
    coverUrl: validCover(origin.coverUrl) ? origin.coverUrl : undefined,
    source: typeof origin.source === "string" ? origin.source.slice(0, 120) : undefined,
  };
}

// Standard uses one unbiased Fisher-Yates permutation. Fewer repeats
// compares random orders on device, weighting recent songs near the front.
export function shuffled(queue: Track[], first?: string, recent: readonly Track[] = [], random = Math.random) {
  const ids = [...new Set(queue.map(t => t.id))];
  const fixed = first && ids.includes(first) ? [first] : [];
  const pool = fixed.length ? ids.filter(id => id !== first) : ids;
  const weights = new Map(recent.slice(0, 100).map((t, i) => [t.id, 1 / (1 + i / 8)]));
  let best = pool, penalty = Infinity;
  for (let pass = 0; pass < (weights.size ? 8 : 1); pass++) {
    const order = pool.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    let score = 0;
    for (let i = 0; i < Math.min(40, order.length); i++)
      score += (weights.get(order[i]!) ?? 0) / (i + 1);
    if (score < penalty) {
      best = order;
      penalty = score;
      if (!score) break;
    }
  }
  return [...fixed, ...best];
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

// Queue order tells us what to play next. Only actual track changes tell us
// where Previous should go, particularly after tapping a row or shuffling.
export type PlayTrail = { past: string[]; future: string[] };

export function playTrail(
  state: Playback,
  change: Partial<Playback>,
  direction = 0,
): PlayTrail {
  const current = state.track.id;
  let { past, future } = state.trail ?? { past: [], future: [] };
  if (change.track && change.track.id !== current && current) {
    if (direction < 0) {
      past = past.slice(0, -1);
      future = [...future, current];
    } else {
      past = [...past, current];
      future = direction > 0 ? future.slice(0, -1) : [];
    }
  }
  if (change.queue) {
    const ids = new Set(change.queue.map((t) => t.id));
    const retained: string[] = [];
    for (const id of past) {
      if (ids.has(id) && id !== retained.at(-1)) retained.push(id);
    }
    if (retained.at(-1) === (change.track?.id ?? current)) retained.pop();
    past = retained;
  }
  // A new play request, shuffle or explicit queue edit supersedes redo.
  if (change.queue || change.order || change.shuffle !== undefined) future = [];
  return { past, future };
}

export function adjacent(s: Playback, dir: number, ended = false) {
  if (ended && s.sleep === -1) return;
  if (ended && s.repeat === 2) return s.track;
  const visited = (dir < 0 ? s.trail?.past : s.trail?.future)?.at(-1);
  if (visited) {
    const song = s.queue.find((t) => t.id === visited);
    if (song) return song;
  }
  if (dir < 0) return s.track;
  const list = playOrder(s);
  const index = list.findIndex((t) => t.id === s.track.id);
  if (ended && !s.repeat && !s.station && index === list.length - 1) return;
  return list[(index + dir + list.length) % list.length] ?? s.track;
}

export function upcomingTracks(state: Playback) {
  if (state.loop || !state.track.id) return {};
  const next = adjacent(state, 1, true);
  if (!next || next.id === state.track.id) return {};
  const afterNextState = {
    ...state, track: next, trail: playTrail(state, {track: next}, 1),
  };
  const later = adjacent(afterNextState, 1, true);
  const validLater = later?.id !== state.track.id && later?.id !== next.id ? later : undefined;
  let third: Track | undefined;
  if (validLater) {
    const candidate = adjacent({
      ...afterNextState, track: validLater, trail: playTrail(afterNextState, {track: validLater}, 1),
    }, 1, true);
    if (candidate && candidate.id !== state.track.id && candidate.id !== next.id && candidate.id !== validLater.id)
      third = candidate;
  }
  return { next, later: validLater, third };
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
          !validCover(song.coverUrl)
        )
          return [];
        return [song];
      }),
    );
    const track = queue.find((t) => t.id === value.track);
    if (!track) return;
    const ids = new Set(queue.map((t) => t.id));
    const validTrail = (items: unknown) =>
      Array.isArray(items) ? items.filter((id) => ids.has(id)) : [];
    const within = (
      n: number,
      min: number,
      max: number,
      defaultValue: number,
    ) => (Number.isFinite(n) && n >= min && n <= max ? n : defaultValue);
    return {
      track,
      queue,
      origin: onDevice ? null : queueOrigin(value.origin),
      station: !onDevice && typeof value.station?.name === "string" &&
        value.station.name.trim() && value.station.name.length <= 120 &&
        (value.station.id === undefined || /^UC[\w-]{22}$/.test(value.station.id))
          ? {name: value.station.name, id: value.station.id} : null,
      mix: value.mix === "artist" || value.mix === "style" ? value.mix : null,
      trail: {
        past: validTrail(value.trail?.past),
        future: validTrail(value.trail?.future),
      },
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
