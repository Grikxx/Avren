"use client";
import { useCallback, useState, useEffect, useRef, useSyncExternalStore } from "react";
import type { ArtistCredit, Library, Listen, PlayOrigin, Track } from "./catalog";
import { buildMix, nearby, extendStation, stationCandidates, type MixRequest } from "./mixes";
import { readRecord, writeRecord } from "./storage";
import { trackCoverUrl } from "./cover";
import {
  adjacent,
  atTime,
  reconcile,
  type Playhead,
  playOrder,
  playTrail,
  type PlayTrail,
  queueOrigin,
  restore,
  shuffled,
  snapshot,
  upcomingTracks,
  uniqueTracks,
} from "./playback";
import {
  AudioEngine,
  isLocal,
  files,
  defaults,
  type Sound,
} from "./local-audio";
import { automatic, copies, type AudioInfo } from "./audio-cache";
import { directVideo, groupSongs, sourcesOf, reattachSources, withoutExcluded } from "./recordings";
import { portableTrack } from "./library-sync";
import { api, ApiError, message, playbackCommand, transientError, type Device, type Jam } from "./api";
import { liveEvents } from "./live-events";
import { nativeSession, publishSession } from "./android-session";

export type Playback = {
  origin?: PlayOrigin | null;
  station?: ArtistCredit | null;
  mix?: "artist" | "style" | null;
  trail?: PlayTrail;
  order?: string[];
  buffering?: boolean;
  counted?: boolean;
  loop?: [number, number] | null;
  sleep: number;
  speed: number;
  suggestions: boolean;
  track: Track;
  queue: Track[];
  playing: boolean;
  position: number;
  volume: number;
  shuffle: boolean;
  repeat: 0 | 1 | 2;
};
export type Live = {
  devices: Device[];
  active: string;
  playback: Playback | null;
};
const noJam: Jam = { session: null, invitations: [] };
const empty: Live = { devices: [], active: "", playback: null };

function portablePlayback(state: Playback) {
  return { ...state, track: portableTrack(state.track), queue: state.queue.map(portableTrack) };
}

// Only clocks, scrubbers and timed lyrics need every audio sample. Updating
// StudioProvider here used to reconcile the entire library on every tick.
function playbackClock() {
  let seconds = 0;
  const listeners = new Set<() => void>();
  return {
    read: () => seconds,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next: number) {
      if (next === seconds) return;
      seconds = next;
      listeners.forEach(listener => listener());
    },
  };
}

export function usePosition({ clock }: { clock: ReturnType<typeof playbackClock> }) {
  return useSyncExternalStore(clock.subscribe, clock.read, clock.read);
}

const initial: Playback = {
  track: {
    title: "Nothing playing",
    artist: "Avren",
    coverUrl: "/avren.svg",
    duration: 0,
    id: "",
  },
  speed: 1,
  sleep: 0,
  suggestions: false,
  queue: [],
  playing: false,
  position: 0,
  volume: 76,
  shuffle: false,
  repeat: 0,
};
function deviceName(id: string) {
  const ua = navigator.userAgent;
  const type = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Win/.test(ua)
        ? "Windows"
        : /Mac/.test(ua)
          ? "Mac"
          : "Linux";
  const client =
    ua.includes("Electron") || ua.includes("AvrenLocal/")
      ? "Avren"
      : ua.includes("Firefox")
        ? "Firefox"
        : ua.includes("Chrome")
          ? "Chrome"
          : "Browser";
  return type + " · " + client + " " + id.slice(0, 4);
}

type Options = {
  library: Library;
  candidates: Track[];
  userId?: string;
  username?: string;
  fileOwner: string;
  ready: boolean;
  incognito: boolean;
  remember: (track: Track, data: Pick<Listen, "seconds" | "source" | "jam" | "feedback" | "origin">) => void;
  notify: (s: string) => void;
  findMusic: () => void;
  receive: (event: string, data: unknown) => void;
};

function mutedArtists(owner: string) {
  try {
    const names: string[] = JSON.parse(localStorage.getItem("avren-muted-artists-" + owner) ?? "[]");
    return new Set(names.map(name => name.trim().toLowerCase()));
  } catch { return new Set<string>(); }
}

const QUARANTINE_MS = 2 * 60_000;
export function readQuarantine(owner: string): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem("avren-fail-quarantine-" + owner) || "{}") as Record<string, number>;
    const now = Date.now();
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "number" && v > now) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}
function quarantineTrack(owner: string, id: string, clear = false) {
  if (!id || id.startsWith("file:")) return;
  try {
    const map = readQuarantine(owner);
    if (clear) {
      if (!map[id]) return;
      delete map[id];
    } else map[id] = Date.now() + QUARANTINE_MS;
    const entries = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 100);
    localStorage.setItem("avren-fail-quarantine-" + owner, JSON.stringify(Object.fromEntries(entries)));
    window.dispatchEvent(new Event("avren-quarantine"));
  } catch { /* ignore */ }
}

export function usePlayer({
  library,
  candidates,
  userId,
  username,
  fileOwner,
  ready,
  incognito,
  remember,
  notify,
  findMusic,
  receive,
}: Options) {
  const [state, render] = useState(initial);
  const [clock] = useState(playbackClock);
  const [live, updateLive] = useState(empty);
  const [jam, setJam] = useState(noJam);
  const together = useRef(noJam);
  const pausePending = useRef(0);
  const remoteClock = useRef<Playhead | undefined>(undefined);
  const hostClock = useRef<Playhead | undefined>(undefined);
  const seekGuard = useRef<{ track: string; position: number; until: number } | undefined>(undefined);
  const volumeGuard = useRef<{ value: number; until: number } | undefined>(undefined);
  const volumePending = useRef<{ value: number; mode: "control" | "report" } | undefined>(undefined);
  const volumeInFlight = useRef(false);
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function staleSeek(trackId: string, pos: number) {
    const guard = seekGuard.current;
    if (!guard) return false;
    if (guard.track !== trackId || performance.now() >= guard.until) {
      seekGuard.current = undefined;
      return false;
    }
    if (Math.abs(pos - guard.position) <= 1.5) {
      seekGuard.current = undefined;
      return false;
    }
    return true;
  }
  const [device, setDevice] = useState("");
  const [buffering, setBuffering] = useState(false);
  const [expanded, expand] = useState(false);
  const current = useRef(initial);
  const room = useRef(empty);
  const localId = useRef("");
  const engine = useRef<AudioEngine | null>(null);
  const [sound, setSound] = useState(defaults);
  const [fewerRepeats, setFewerRepeats] = useState(true);
  useEffect(() => {
    setFewerRepeats(localStorage.getItem("avren-shuffle") !== "standard");
  }, []);
  function shuffleSettings(enabled: boolean) {
    setFewerRepeats(enabled);
    localStorage.setItem("avren-shuffle", enabled ? "fresh" : "standard");
  }
  const recent = fewerRepeats && !incognito ? library.history : [];
  const remote = !!live.active && device !== live.active;
  const lastReport = useRef(0);
  const lastSession = useRef(0);
  const transportId = useRef(0);
  const sending = useRef(Promise.resolve());
  const guestCommands = useRef(Promise.resolve());
  const [problem, setProblem] = useState("");
  const [mixPending, setMixPending] = useState("");
  const mixing = useRef<AbortController | null>(null);
  const elapsed = useRef(0);
  const measuredAt = useRef(0);
  const lastSave = useRef(0);
  const owner = useRef("");
  const savedQueue = useRef<Track[]>([]);
  const reported = useRef<Playback | null>(null);
  const segmentsRef = useRef<{ id: string; items: { start: number; end: number; category: string }[]; skipped: Set<number> }>({ id: "", items: [], skipped: new Set() });
  const segmentCache = useRef(new Map<string, { start: number; end: number; category: string }[]>());
  const { track, playing, queue } = state;
  function save(next: Playback, force = false) {
    if (
      !ready ||
      owner.current !== fileOwner ||
      !next.track.id ||
      incognito ||
      isRemote() ||
      (!force && Date.now() - lastSave.current < 4000)
    )
      return;
    lastSave.current = Date.now();
    const key = "avren-player-" + fileOwner;
    try {
      if (savedQueue.current !== next.queue) {
        savedQueue.current = next.queue;
        void writeRecord(key, snapshot(next)).catch(() => {
          savedQueue.current = [];
          notify("Couldn’t save the queue on this device.");
        });
      }
      localStorage.setItem(
        key + "-progress",
        JSON.stringify({
          track: next.track.id,
          position: next.position,
          volume: next.volume,
          speed: next.speed,
          shuffle: next.shuffle,
          repeat: next.repeat,
          counted: next.counted,
          station: next.station,
          mix: next.mix,
          order: next.order,
          trail: next.trail,
        }),
      );
    } catch {
      /* Playback still works without persistent storage. */
    }
  }

  const warmTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const warmed = useRef(new Map<string, number>());
  const warm = useCallback(
    (track?: Track, delay = 240) => {
      clearTimeout(warmTimer.current);
      if (
        !track ||
        !ready ||
        remote ||
        incognito ||
        !sound.preload ||
        ["flac", "saver"].includes(sound.quality) ||
        automatic() !== "auto" ||
        isLocal(track) ||
        !navigator.onLine
      )
        return;
      const id = sourcesOf(track)[0]!.id;
      warmTimer.current = setTimeout(() => {
        const now = Date.now();
        for (const [song, time] of warmed.current)
          if (now - time > 15 * 60000) warmed.current.delete(song);
        if (
          warmed.current.has(id) ||
          [...warmed.current.values()].filter((t) => now - t < 60000).length >=
            12
        )
          return;
        warmed.current.set(id, now);
        if (current.current.buffering || current.current.track.id === id) {
          warmed.current.delete(id);
          return;
        }
        const params = new URLSearchParams({ warm: "1" });
        if (track.requestedVideo) params.set("skipSource", directVideo);
        if (track.title) params.set("title", track.title.slice(0, 200));
        if (track.artist) params.set("artist", track.artist.slice(0, 120));
        if (track.duration > 0) params.set("duration", String(Math.round(track.duration)));
        void api<AudioInfo>("quality/" + id + "?" + params.toString()).catch(() => {
          warmed.current.delete(id);
        });
      }, delay);
    },
    [incognito, ready, remote, sound.preload, sound.quality],
  );
  useEffect(() => {
    engine.current?.privacy(incognito);
    elapsed.current = 0;
    return () => clearTimeout(warmTimer.current);
  }, [incognito, fileOwner, warm]);
  const upcoming = useRef<ReturnType<typeof upcomingTracks>>({});
  useEffect(() => {
    const id = track.id;
    if (incognito || !ready || !id || /^(sv|au|dz|ar|lc)_/.test(id) || isLocal(track) || !sound.skipScript || remote || !navigator.onLine) {
      segmentsRef.current = { id: "", items: [], skipped: new Set() };
      return;
    }
    const cached = segmentCache.current.get(id);
    if (cached) {
      segmentsRef.current = { id, items: cached, skipped: new Set() };
      return;
    }
    segmentsRef.current = { id, items: [], skipped: new Set() };
    const controller = new AbortController();
    void api<{ segments?: { start: number; end: number; category: string }[] }>(
      "segments/" + id,
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        const items = Array.isArray(res?.segments) ? res.segments : [];
        if (segmentCache.current.size >= 256)
          segmentCache.current.delete(segmentCache.current.keys().next().value!);
        segmentCache.current.set(id, items);
        if (current.current.track.id === id)
          segmentsRef.current = { id, items, skipped: new Set() };
      })
      .catch(() => {});
    return () => controller.abort();
  }, [track, ready, sound.skipScript, remote, incognito]);
  useEffect(() => {
    const s = current.current;
    upcoming.current = !remote && sound.preload ? upcomingTracks(s) : {};
  }, [track.id, remote, queue, state.order, state.trail, state.shuffle,
      state.repeat, state.sleep, state.loop, sound.preload]);
  function settings(value: Sound, reload = false) {
    engine.current?.settings(value);
    if (
      engine.current &&
      (reload || sound.quality !== value.quality) &&
      !isRemote() &&
      !isLocal(current.current.track) &&
      current.current.track.id
    ) {
      const state = current.current;
      setProblem("");
      void engine.current
        .command(state, { position: state.position }, fileOwner, true)
        .catch(() => callbacks.current.failure("Unable to play this quality."));
    }
    setSound(value);
    localStorage.setItem("avren-sound", JSON.stringify(value));
  }
  useEffect(() => {
    const value = localStorage.getItem("avren-sound");
    if (value)
      try {
        const saved = JSON.parse(value);
        setSound({
          ...defaults,
          ...saved,
          quality: saved.quality ?? (saved.saver ? "saver" : "auto"),
        });
      } catch {
        /* Use default settings */
      }
    return () => engine.current?.destroy();
  }, []);
  function guest() {
    const session = together.current.session;
    return (
      !!session &&
      session.host !== username &&
      session.device === localId.current
    );
  }
  function receiveJam(next: Jam) {
    const wasGuest = guest();
    const invite = next.invitations.find(n => !together.current.invitations.includes(n));
    together.current = next;
    setJam(next);
    if (invite) notify("@" + invite + " invited you to a Jam. Open Chat to join.");
    if (wasGuest && !guest()) {
      pausePending.current = 0;
      hostClock.current = undefined;
      seekGuard.current = undefined;
      execute({ playing: false, station: null, mix: null });
    }
  }
  function exitJam() {
    if (together.current.session)
      receiveJam({ ...together.current, session: null });
  }
  function jamAction(
    type: "start" | "invite" | "join" | "leave" | "decline",
    username?: string,
  ) {
    if (type === "join") player().resumeContext();
    // A restored queue is local until its first playback command.
    if (type === "start" && !room.current.active && current.current.track.id)
      execute({ playing: true });
    send({ type, username }, "jam");
    if (type === "leave" && guest()) exitJam();
  }
  function send(payload: { type: string; [key: string]: unknown }, path: "control" | "jam" = "control") {
    const body = { ...payload, device: localId.current };
    const reporting = path === "control" &&
      (payload.type === "report" || payload.type === "progress" || payload.type === "release");
    // Don't queue a guest's Pause or Leave behind slow local progress reports.
    // Host start still follows the initial playback report.
    const channel = path === "jam" && guest() ? guestCommands : sending;
    const session = together.current.session;
    channel.current = channel.current.then(async () => {
      if (!userId || !body.device || localId.current !== body.device || (reporting && isRemote())) return;
      try {
        await playbackCommand(path, body, userId, AbortSignal.timeout(8000));
        // An old response must not close a Jam joined in the meantime.
        if (path === "jam" && payload.type === "leave" && localId.current === body.device &&
            together.current.session === session)
          callbacks.current.exitJam();
      } catch (e) {
        if (localId.current !== body.device) return;
        const reconnect = e instanceof ApiError && e.status === 409 && e.message.startsWith("Reconnect");
        if (reporting) reported.current = null;
        if (path === "jam" && (payload.type === "control" || payload.type === "leave") &&
            e instanceof ApiError && e.status === 409) {
          if (together.current.session === session) callbacks.current.exitJam();
          window.dispatchEvent(new Event("avren-sync"));
          if (payload.type !== "leave") notify("Jam disconnected. Playback paused.");
          return;
        }
        if (reconnect || ((reporting || path === "jam") && transientError(e)))
          window.dispatchEvent(new Event("avren-sync"));
        // These reports mirror local playback. A later full report repairs
        // the mirror. Keep actionable errors for user-initiated remote commands.
        if (!reporting || (!reconnect && !transientError(e))) notify(message(e));
      }
    });
  }
  function flushVolume() {
    clearTimeout(volumeTimer.current);
    volumeTimer.current = undefined;
    if (volumeInFlight.current) return;
    const job = volumePending.current;
    if (!job || !userId || !localId.current) return;
    volumePending.current = undefined;
    const dev = localId.current;
    volumeInFlight.current = true;
    const body = job.mode === "control"
      ? { type: "control", device: dev, change: { volume: job.value } }
      : {
          type: "progress",
          device: dev,
          state: (() => {
            const s: Partial<Playback> = { ...current.current, volume: job.value, track: portableTrack(current.current.track) };
            delete s.queue;
            delete s.order;
            delete s.origin;
            return s;
          })(),
        };
    void playbackCommand("control", body, userId, AbortSignal.timeout(5000))
      .catch(() => {})
      .finally(() => {
        volumeInFlight.current = false;
        if (volumePending.current) flushVolume();
      });
  }
  function queueVolume(value: number, mode: "control" | "report") {
    volumePending.current = { value, mode };
    if (value === 0 || value === 100 || !volumeTimer.current) {
      flushVolume();
      if (value !== 0 && value !== 100) {
        volumeTimer.current = setTimeout(() => {
          volumeTimer.current = undefined;
          if (volumePending.current) flushVolume();
        }, 45);
      }
    }
  }
  function isRemote() {
    return !!room.current.active && room.current.active !== localId.current;
  }
  function commit(next: Playback, report = true, tick = false) {
    current.current = next;
    clock.set(next.position);
    if (!tick) render(next);
    save(next, report && !tick);
    if (report) lastReport.current = Date.now();
    if (
      report &&
      !isLocal(next.track) &&
      !isRemote() &&
      room.current.devices.length &&
      next.track.id
    ) {
      const hasPeers = room.current.devices.length >= 2 || !!together.current.session;
      if (
        room.current.active === localId.current &&
        reported.current?.queue === next.queue &&
        reported.current?.order === next.order
      ) {
        // Only send periodic progress updates when another device or Jam is actually listening!
        // Discrete state changes (play/pause/track/seek) always report immediately.
        if (hasPeers || !tick) {
          const state: Partial<Playback> = { ...next, track: portableTrack(next.track) };
          delete state.queue;
          delete state.order;
          delete state.origin;
          if (reported.current.trail === next.trail) delete state.trail;
          send({ type: "progress", state });
          reported.current = next;
        }
      } else {
        send({ type: "report", state: portablePlayback(next) });
        reported.current = next;
      }
    }
  }
  function player() {
    if (!engine.current) {
      engine.current = new AudioEngine(
        (pos, duration) => callbacks.current.sample(pos, duration),
        () => {
          if (!callbacks.current.guest()) callbacks.current.step(1, true);
        },
        () =>
          callbacks.current.failure(
            isLocal(current.current.track)
              ? "Unsupported or unavailable audio file."
              : "Audio unavailable for this song. Try another track.",
          ),
        (busy) => callbacks.current.waiting(busy),
        () => callbacks.current.execute({ playing: false }),
      );
      engine.current.settings(sound);
      engine.current.privacy(incognito);
    }
    return engine.current;
  }
  function waiting(busy: boolean) {
    if (isRemote()) return;
    setBuffering(busy);
    const state = current.current;
    if (state.track.id && state.playing && !!state.buffering !== busy) {
      if (!busy && !incognito) quarantineTrack(fileOwner, state.track.id, true);
      commit({ ...state, buffering: busy });
      const host = hostClock.current;
      if (!busy && guest() && host && host.state.track.id === state.track.id) {
        const target = atTime(host, performance.now());
        if (Math.abs(target - (engine.current?.audio.currentTime ?? 0)) > 0.4)
          execute({ position: target });
      }
    }
  }
  function follow(change: Partial<Playback>) {
    if (!guest()) return;
    const old = current.current;
    const targetTrack = change.track?.id ?? old.track.id;
    const song = targetTrack !== old.track.id;
    // The host can have a progress update in flight when a guest taps Pause.
    if (change.playing === false || song) pausePending.current = 0;
    if (change.playing && performance.now() < pausePending.current) return;
    if (change.position !== undefined && !song && staleSeek(targetTrack, change.position)) {
      change = { ...change, position: seekGuard.current!.position };
    }
    if (song && old.counted && old.track.duration && old.position >= old.track.duration - 1)
      flushTime("completed");
    const state = {
      ...old,
      ...change,
      // A Jam follows the host's commands, never their private play trail.
      trail: hostClock.current ? playTrail(old, change) : { past: [], future: [] },
      origin: null,
      volume: old.volume,
      suggestions: false,
      sleep: 0,
      counted: song ? false : old.counted,
      playing: (change.playing ?? old.playing) && !change.buffering,
      buffering: false,
    };
    hostClock.current = reconcile(state, performance.now());
    const delta = Math.abs(
      (engine.current?.audio.currentTime ?? old.position) - state.position,
    );
    const seek =
      song || (!state.playing ? delta > 0.08 : !old.buffering && delta > 0.48);
    if (
      !song &&
      !seek &&
      state.playing === old.playing &&
      old.speed === state.speed &&
      !change.queue &&
      state.station?.name === old.station?.name &&
      old.shuffle === state.shuffle &&
      old.repeat === state.repeat &&
      JSON.stringify(old.loop) === JSON.stringify(state.loop)
    )
      return;
    const update: Partial<Playback> = { ...state };
    if (!seek) delete update.position;
    execute(update);
  }
  function execute(change: Partial<Playback>) {
    // Fast path for volume-only updates: apply to the audio element immediately
    // without canceling in-flight seeks/retries or queuing 50 progress POSTs.
    if (Object.keys(change).length === 1 && change.volume !== undefined) {
      const value = Math.max(0, Math.min(100, change.volume));
      const next = { ...current.current, volume: value };
      current.current = next;
      render(next);
      save(next, false);
      engine.current?.volume(value / 100);
      if (
        !isLocal(next.track) &&
        !isRemote() &&
        room.current.active === localId.current &&
        room.current.devices.length >= 2 &&
        next.track.id
      ) {
        queueVolume(value, "report");
      }
      return;
    }
    clearTimeout(warmTimer.current);
    const before = current.current;
    const next = { ...before, ...change };
    if (change.counted === false || change.playing === false || next.track.id !== before.track.id)
      flushTime();
    if (change.position !== undefined || change.playing !== undefined)
      measuredAt.current = performance.now();
    if (change.position !== undefined && next.track.id)
      seekGuard.current = { track: next.track.id, position: change.position, until: performance.now() + 3000 };
    else if (change.track && change.track.id !== before.track.id)
      seekGuard.current = undefined;
    if (!change.trail && (change.track || change.queue || change.order || change.shuffle !== undefined)) {
      next.trail = playTrail(before, change);
    }
    next.buffering =
      next.playing &&
      (!before.playing || before.track.id !== next.track.id ||
        !engine.current?.audio.hasAttribute("src") ||
        !!before.buffering);
    if (change.playing || change.track) setProblem("");
    if (!next.track.id && next.playing) return findMusic();
    if (
      isLocal(next.track) &&
      !isLocal(before.track) &&
      room.current.active === localId.current &&
      localId.current
    )
      send({ type: "release" });
    commit(next);
    if (!next.track.id || (!next.playing && !engine.current)) return;
    void player()
      .command(next, change, fileOwner)
      .catch((e) => {
        if (
          e.name !== "AbortError" &&
          current.current.track.id === next.track.id
        )
          callbacks.current.failure(
            e.name === "NotAllowedError"
              ? "Press play on this device to allow audio."
              : isLocal(next.track)
                ? "Check this file’s format or add it again."
                : "Audio unavailable for this song. Try another track.",
            e.name === "NotAllowedError",
          );
      });
  }
  function apply(change: Partial<Playback>) {
    if (change.shuffle && !change.order)
      change = {
        ...change,
        order: shuffled(change.queue ?? current.current.queue, current.current.track.id, recent),
      };
    if (isRemote() && change.track && isLocal(change.track))
      return notify("Move playback here before opening a local file.");
    if (together.current.session && change.track && isLocal(change.track))
      return notify("Leave the Jam before playing local files.");
    if (guest()) {
      if (change.volume !== undefined)
        return execute({ volume: change.volume });
      if (change.sleep !== undefined)
        return notify("Leave the Jam to set a sleep timer.");
      if (change.station) delete change.station;
      if (change.playing === false) {
        pausePending.current = performance.now() + 8000;
        execute({ playing: false });
      } else if (change.playing) pausePending.current = 0;
      if (change.position !== undefined && current.current.track.id) {
        const next = { ...current.current, position: change.position };
        seekGuard.current = { track: next.track.id, position: change.position, until: performance.now() + 3000 };
        hostClock.current = reconcile(next, performance.now());
        commit(next, false);
      }
      send({ type: "control", change }, "jam");
      return;
    }
    if (isRemote()) {
      if (change.volume !== undefined && Object.keys(change).length === 1) {
        const value = Math.max(0, Math.min(100, change.volume));
        const next = { ...current.current, volume: value };
        volumeGuard.current = { value, until: performance.now() + 1500 };
        current.current = next;
        if (remoteClock.current)
          remoteClock.current = { ...remoteClock.current, state: { ...remoteClock.current.state, volume: value } };
        render(next);
        queueVolume(value, "control");
        return;
      }
      if (change.position !== undefined && current.current.track.id) {
        const next = { ...current.current, position: change.position };
        seekGuard.current = { track: next.track.id, position: change.position, until: performance.now() + 3000 };
        remoteClock.current = reconcile(next, performance.now());
        commit(next, false);
      }
      send({ type: "control", change });
    }
    else execute(change);
  }
  function play(
    t: Track,
    list: Track[] = [t],
    isSuggestion = false,
    mix = state.shuffle,
    context?: MixRequest,
    origin?: PlayOrigin,
    order?: string[],
  ) {
    cancelMix();
    let items = uniqueTracks(list);
    if (!items.some((i) => i.id === t.id)) items = [t, ...items];
    if (isSuggestion || context) {
      items = groupSongs(items, {}, [t]);
      t = items.find(item => item.id === t.id) ?? t;
    }
    apply({
      origin: queueOrigin(origin ?? (list === state.queue ? state.origin : null)),
      station: context?.mode === "station" ? context.artist : list === state.queue ? state.station : null,
      mix: context && context.mode !== "station" ? context.mode : list === state.queue ? state.mix : null,
      ...(context ? { repeat: 0 as const } : {}),
      suggestions: isSuggestion,
      track: t,
      playing: true,
      position: 0,
      queue: items,
      counted: false,
      loop: null,
      shuffle: mix,
      order: mix ? order ?? shuffled(items, t.id, recent) : [],
    });
  }
  function shufflePlay(list: Track[], origin?: PlayOrigin) {
    const order = shuffled(list, undefined, recent);
    const first = list.find(t => t.id === order[0]);
    if (first) play(first, list, false, true, undefined, origin, order);
  }
  function cancelMix() {
    mixing.current?.abort();
    mixing.current = null;
    setMixPending("");
  }
  async function startMix(request: MixRequest) {
    if (request.mode === "station" && jam.session && jam.session.host !== username) {
      notify("Only the Jam host can start an artist station.");
      return false;
    }
    cancelMix();
    const controller = new AbortController();
    mixing.current = controller;
    setMixPending(request.mode === "station" ? request.artist.name : request.mode);
    if (!isRemote()) void player().context.resume();
    try {
      const songs = await buildMix(request, library, candidates,
        AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]));
      if (controller.signal.aborted) return false;
      if (request.mode === "station" && songs.length < 2) {
        notify("Couldn’t find enough songs for this station. Try another artist.");
        return false;
      }
      if (!songs.length) {
        notify("No other matching songs available. Try a different mix.");
        return false;
      }
      play(songs[0]!, songs, false, false, request);
      return true;
    } catch (e) {
      if (!controller.signal.aborted) notify(message(e));
      return false;
    } finally {
      if (mixing.current === controller) cancelMix();
    }
  }
  function toggle() {
    apply({ playing: !current.current.playing });
  }
  function step(dir: number, ended = false, failed = false) {
    const s = current.current;
    if (!s.track.id) return findMusic();
    // The player that owns the queue also owns its navigation history.
    if (isRemote() || guest())
      return send({ type: "control", change: { step: dir } }, guest() ? "jam" : "control");
    let song = adjacent(s, dir, ended);
    if (failed) {
      const order = playOrder(s);
      const currentIndex = order.findIndex(item => item.id === s.track.id);
      const unavailable: Record<string, number> = incognito ? {} : readQuarantine(fileOwner);
      song = s.sleep === -1 ? undefined : [...order.slice(currentIndex + 1), ...order.slice(0, currentIndex)]
        .find(item => !unavailable[item.id] && item.id !== s.track.id);
    }
    let nextOrder: string[] | undefined;
    if (!failed && song && dir > 0 && s.shuffle && !s.trail?.future.length && song.id !== s.track.id &&
        s.queue.length > 1 && s.order?.at(-1) === s.track.id) {
      nextOrder = shuffled(s.queue, undefined, recent);
      if (nextOrder[0] === s.track.id)
        [nextOrder[0], nextOrder[1]] = [nextOrder[1]!, nextOrder[0]!];
      song = s.queue.find(t => t.id === nextOrder![0]);
    }
    if (dir < 0 && song?.id === s.track.id)
      return apply({ position: 0, loop: null });
    if (
      !isRemote() &&
      !guest() &&
      s.counted &&
      !isLocal(s.track) &&
      !incognito
    ) {
      if (!failed && ended) flushTime("completed");
      else if (
        !failed && dir > 0 &&
        s.playing &&
        s.position > 0 &&
        s.position < Math.min(30, s.track.duration * 0.45) &&
        song?.id !== s.track.id
      )
        flushTime("skipped");
    }
    if (!song)
      return apply({
        playing: false,
        suggestions: false,
        position: 0,
        sleep: 0,
        counted: false,
        loop: null,
      });
    apply({
      track: song,
      ...(nextOrder ? { order: nextOrder } : {}),
      trail: playTrail(s, { track: song }, dir),
      position: 0,
      playing: true,
      counted: false,
      loop: null,
    });
  }
  function addMany(items: Track[], next = false) {
    if (!items.length) return;
    if (
      (track.id && isLocal(track) !== isLocal(items[0]!)) ||
      items.some((t) => isLocal(t) !== isLocal(items[0]!))
    )
      return notify("Local files have their own queue.");
    const group = uniqueTracks(items).filter((t) => t.id !== track.id);
    const ids = new Set(group.map((t) => t.id));
    function insert(list: Track[]) {
      if (!next) return uniqueTracks([...list, ...group]);
      const out = list.filter((t) => !ids.has(t.id));
      out.splice(out.findIndex((t) => t.id === track.id) + 1, 0, ...group);
      return out;
    }
    const updated = insert(queue);
    if (!group.length || (!next && updated.length === queue.length))
      return notify("Already in the queue");
    apply({
      queue: updated,
      order: state.shuffle ? insert(playOrder(state)).map((t) => t.id) : [],
      ...(!track.id ? { track: updated[0] } : {}),
    });
    notify(next ? "Playing next" : "Added to queue");
  }
  function enqueue(t: Track) {
    addMany([t]);
  }
  function playNext(t: Track) {
    addMany([t], true);
  }
  function transfer(target: string) {
    if (isLocal(track)) return notify("Local files stay on this device.");
    if (!track.id) return notify("Play a song before moving playback.");
    if (target === room.current.active) return;
    // Resume in the tap handler, before waiting for the server's command.
    if (target === localId.current && current.current.playing) player().resumeContext();
    flushTime();
    send({ type: "transfer", target, state: portablePlayback(current.current) });
  }
  // Accumulate playback time locally. A seek changes position immediately,
  // but cannot contribute more than the wall time between audio samples.
  function flushTime(feedback?: Listen["feedback"]) {
    const s = current.current;
    const seconds = elapsed.current;
    elapsed.current = 0;
    if (s.counted && !incognito && !isRemote() && !isLocal(s.track) && (seconds || feedback)) {
      remember(s.track, { seconds, feedback });
    }
  }
  function sample(value: number, duration: number) {
    if (isRemote() || !Number.isFinite(duration)) return;
    const old = current.current;
    if (staleSeek(old.track.id, value)) return;
    if (old.playing && value > 3) autoSkipStreak.current = 0;
    if (
      !guest() &&
      old.playing &&
      sound.skipScript &&
      !isLocal(old.track) &&
      segmentsRef.current.id === old.track.id &&
      segmentsRef.current.items.length
    ) {
      const hit = segmentsRef.current.items.findIndex(
        (seg, idx) =>
          !segmentsRef.current.skipped.has(idx) &&
          value >= seg.start &&
          value < seg.end - 0.5 &&
          seg.end < duration - 0.5,
      );
      if (hit >= 0) {
        const seg = segmentsRef.current.items[hit]!;
        segmentsRef.current.skipped.add(hit);
        notify("Skipped non-music part");
        execute({ position: seg.end });
        return;
      }
    }
    if (!guest() && old.playing && old.loop && value >= old.loop[1]) {
      execute({ position: old.loop[0] });
      return;
    }
    const seconds = Math.round(duration);
    const next = {
      ...old,
      position: value,
      track:
        seconds === old.track.duration
          ? old.track
          : { ...old.track, duration: seconds },
    };
    if (
      old.playing &&
      value > 0 &&
      !incognito &&
      !isLocal(old.track) &&
      !old.counted
    ) {
      next.counted = true;
      remember(next.track, {
        seconds: 0,
        jam: !!together.current.session,
        source: old.station ? "station" : old.mix ?? (old.suggestions ? "suggestions" : "queue"),
        origin: old.origin ?? undefined,
      });
    }
    const now = performance.now();
    if (old.playing && next.counted && !incognito && !isLocal(old.track)) {
      const delta = (value - old.position) / (engine.current?.audio.playbackRate || old.speed);
      elapsed.current += Math.max(0, Math.min(delta, (now - measuredAt.current) / 1000));
      if (elapsed.current >= 60) flushTime();
    }
    measuredAt.current = now;
    if (old.playing && now - lastSession.current > 1500 && nativeSession()) {
      lastSession.current = now;
      publishSession(next, transportId.current, engine.current?.playbackSample);
    }
    commit(
      next,
      Date.now() - lastReport.current >= 5000 || next.counted !== old.counted,
      next.track === old.track && next.counted === old.counted,
    );
    if (
      old.playing &&
      !old.buffering && sound.preload && !incognito &&
      value >= Math.min(0.6, duration * 0.1) && automatic() === "auto"
    )
      engine.current?.remember(old.track);
    if (old.playing && !guest()) engine.current?.upgrade(old.track);
    if (old.playing && !old.buffering && value > 0)
      engine.current?.prepare(upcoming.current.next, guest(), upcoming.current.later, upcoming.current.third);
  }
  const autoSkipStreak = useRef(0);
  function failure(msg: string, needsGesture = false) {
    if (isRemote()) return;
    flushTime();
    const failing = current.current.track;
    const isRecQueue = !!(current.current.suggestions || current.current.station || current.current.mix);
    if (!needsGesture && isRecQueue && !isLocal(failing) && sound.quality !== "flac" && current.current.queue.length > 1) {
      if (!incognito && navigator.onLine) quarantineTrack(fileOwner, failing.id);
      if (autoSkipStreak.current < 2) {
        autoSkipStreak.current += 1;
        setProblem("");
        notify(`Skipped unavailable track "${failing.title.slice(0, 32)}"`);
        callbacks.current.step(1, true, true);
        return;
      }
    }
    autoSkipStreak.current = 0;
    setBuffering(false);
    setProblem(
      !needsGesture && sound.quality === "flac" && !isLocal(current.current.track)
        ? "Original FLAC unavailable. Choose another quality in Sound settings."
        : msg,
    );
    commit({ ...current.current, playing: false, buffering: false });
  }

  useEffect(() => {
    if (!nativeSession()) return;
    const sendState = () => {
      lastSession.current = performance.now();
      publishSession(ready && !remote ? current.current : null, transportId.current, engine.current?.playbackSample);
    };
    sendState();
    const control = (event: Event) => {
      if (isRemote() || !ready || !current.current.track.id) return;
      const { action, position, commandId, trackId, progress } = (event as CustomEvent).detail ?? {};
      if (trackId !== undefined && trackId !== current.current.track.id) return;
      if (commandId !== undefined) {
        if (!Number.isSafeInteger(commandId) || commandId < 1) return;
        if (commandId <= transportId.current) {
          event.preventDefault();
          return;
        }
      }
      const commands = callbacks.current;
      if (action === "next") commands.step(1);
      else if (action === "previous") commands.step(-1);
      else if (action === "toggle") commands.apply({ playing: !current.current.playing });
      else if (action === "play" || action === "pause")
        commands.apply({ playing: action === "play" });
      else if (action === "seek" && Number.isFinite(position))
        commands.apply({ position: Math.min(current.current.track.duration, Math.max(0, position)) });
      else if (action === "timeout" && commandId !== undefined) {
        // Never stop a newer play or forward an engine failure to a Jam host.
        if (current.current.playing && engine.current?.playbackSample.progress === progress) {
          commands.execute({ playing: false });
          setProblem("Playback stalled. Press play to retry.");
        }
      }
      else return;
      // Acknowledge delivery to the Android notification service. The
      // session remains buffering until the engine observes playback.
      event.preventDefault();
      if (commandId !== undefined) {
        transportId.current = commandId;
        sendState();
      }
    };
    window.addEventListener("avren-transport", control);
    window.addEventListener("focus", sendState);
    return () => {
      window.removeEventListener("avren-transport", control);
      window.removeEventListener("focus", sendState);
    };
  }, [ready, remote, state]);
  useEffect(() => {
    if (!track.id || remote || !navigator.mediaSession) return;
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      artwork: [{ src: trackCoverUrl(track, 512) }],
    });
    session.setActionHandler("play", () =>
      callbacks.current.apply({ playing: true }),
    );
    session.setActionHandler("pause", () =>
      callbacks.current.apply({ playing: false }),
    );
    session.setActionHandler("nexttrack", () => callbacks.current.step(1));
    session.setActionHandler("previoustrack", () => callbacks.current.step(-1));
    try {
      session.setActionHandler("seekto", ({ seekTime }) => {
        if (seekTime !== undefined)
          callbacks.current.apply({ position: seekTime });
      });
    } catch {
      /* Optional Media Session action. */
    }
    return () => {
      try {
        session.setActionHandler("seekto", null);
      } catch {
        /* Optional action */
      }
      for (const action of [
        "play",
        "pause",
        "nexttrack",
        "previoustrack",
      ] as const)
        session.setActionHandler(action, null);
      session.metadata = null;
    };
  }, [track, remote]);
  useEffect(() => {
    if (!track.id || remote || !navigator.mediaSession) return;
    navigator.mediaSession.playbackState = playing && !buffering ? "playing" : "paused";
    const position = current.current.position;
    if (track.duration > 0 && position <= track.duration)
      navigator.mediaSession.setPositionState?.({
        duration: track.duration,
        position,
        playbackRate: state.speed,
      });
  }, [track.id, track.duration, remote, playing, state.position, state.speed, buffering]);
  const callbacks = useRef({
    receiveJam,
    exitJam,
    flushTime,
    library,
    save,
    apply,
    guest,
    waiting,
    follow,
    execute,
    step,
    sample,
    failure,
    receive,
    commit,
  });
  useEffect(() => {
    callbacks.current = {
      receiveJam,
      exitJam,
      flushTime,
      library,
      save,
      apply,
      guest,
      waiting,
      follow,
      execute,
      step,
      sample,
      failure,
      receive,
      commit,
    };
  });
  // Only the active player replenishes a station. Its normal queue report
  // carries the same ordering to remote devices and to every Jam guest.
  const refillAt = useRef(0);
  const listener = !!jam.session && jam.session.host !== username;
  useEffect(() => {
    const station = state.station;
    const mix = state.mix;
    if ((!station && !mix) || !playing || remote || listener || state.trail?.future.length) return;
    const order = playOrder(current.current);
    const index = order.findIndex(t => t.id === track.id);
    if (index < 0 || index < order.length - (station ? 4 : 2)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
      if (station) {
        const pool = await stationCandidates(station, order[index]!, signal);
        const s = current.current;
        if (controller.signal.aborted || !s.playing || s.queue !== queue ||
            s.track.id !== track.id || !s.station || isRemote() || callbacks.current.guest()) return;
        refillAt.current = Date.now() + 15000;
        const allowed = withoutExcluded(groupSongs(pool), [], mutedArtists(fileOwner));
        const next = extendStation(station, order, track.id, allowed, callbacks.current.library);
        if (next) callbacks.current.commit({
          ...s, queue: next, order: s.shuffle ? next.map(t => t.id) : [],
          trail: playTrail(s, {queue: next}),
        });
      } else if (mix && !isLocal(order[index]!)) {
        const related = await nearby(order[index]!, signal);
        const s = current.current;
        if (controller.signal.aborted || !s.playing || s.queue !== queue ||
            s.track.id !== track.id || !s.mix || isRemote() || callbacks.current.guest()) return;
        refillAt.current = Date.now() + 15000;
        const additions = withoutExcluded(groupSongs(related),
          [...order, ...(callbacks.current.library.hidden ?? [])], mutedArtists(fileOwner)).slice(0, 12);
        if (!additions.length) return;
        const retained = order.slice(Math.max(0, index - 24));
        const next = [...retained, ...additions];
        callbacks.current.commit({
          ...s, queue: next, order: s.shuffle ? next.map(t => t.id) : [],
          trail: playTrail(s, { queue: next }),
        });
      }
    }, Math.max(0, refillAt.current - Date.now()));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [state.station, state.mix, playing, remote, listener, state.order, state.shuffle, state.trail, track.id, queue, fileOwner]);
  useEffect(() => {
    if (!ready) return;
    owner.current = fileOwner;
    elapsed.current = 0;
    setMixPending("");
    setJam(noJam);
    together.current = noJam;
    pausePending.current = 0;
    remoteClock.current = hostClock.current = undefined;
    seekGuard.current = undefined;
    updateLive(empty);
    reported.current = null;
    setBuffering(false);
    if (engine.current) engine.current.stop();
    current.current = initial;
    clock.set(0);
    render(initial);
    setProblem("");
    let cancelled = false;
    async function resume() {
      try {
        const key = "avren-player-" + fileOwner;
        const raw = await readRecord(key);
        if (
          !raw ||
          localStorage.getItem("avren-private-" + fileOwner) === "true"
        )
          return;
        const stored = JSON.parse(raw);
        const progress = JSON.parse(
          localStorage.getItem(key + "-progress") || "{}",
        );
        const local = String(stored.track).startsWith("file:")
          ? (await files(fileOwner, "all")).map((item) => item.track)
          : [];
        const saved = restore(
          JSON.stringify({ ...stored, ...progress, queue: stored.queue }),
          local,
        );
        if (saved && !cancelled && !local.length) {
          const available = await copies(fileOwner).catch(() => []);
          const library = callbacks.current.library;
          reattachSources(saved.queue, [
            ...available.map(entry => entry.track), ...library.likes, ...library.history,
            ...library.playlists.flatMap(p => p.tracks),
          ]);
        }
        if (saved && !cancelled && !isRemote() && current.current === initial) {
          current.current = saved;
          clock.set(saved.position);
          render(saved);
        }
      } catch {
        /* Ignore incomplete snapshots. */
      }
    }
    void resume();
    const flush = () => {
      callbacks.current.flushTime();
      callbacks.current.save(current.current, true);
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      cancelled = true;
      mixing.current?.abort();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [ready, fileOwner, clock]);
  useEffect(() => {
    if (!userId) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    localId.current = id;
    setDevice(id);
    const url = "/api/live?" + new URLSearchParams({ device: id, label: deviceName(id), patch: "2" });
    const mirror = (value: Playback) => {
      const vol = volumeGuard.current;
      if (vol && performance.now() < vol.until) {
        if (value.volume === vol.value) volumeGuard.current = undefined;
        else value = { ...value, volume: vol.value };
      } else if (vol) {
        volumeGuard.current = undefined;
      }
      if (staleSeek(value.track.id, value.position)) {
        const held = { ...value, position: seekGuard.current!.position };
        remoteClock.current = reconcile(held, performance.now(), remoteClock.current);
        callbacks.current.commit(held, false);
        return;
      }
      remoteClock.current = reconcile(
        value,
        performance.now(),
        remoteClock.current,
      );
      callbacks.current.commit(
        { ...value, position: atTime(remoteClock.current, performance.now()) },
        false,
      );
    };
    const tick = setInterval(() => {
      const clock = remoteClock.current;
      if (!isRemote() || !clock?.state.playing || clock.state.buffering) return;
      const position = atTime(clock, performance.now());
      if (current.current.position !== position)
        callbacks.current.commit({ ...clock.state, position }, false, true);
    }, 150);
    function listen(stream: EventSource) {
      stream.addEventListener("live", (event) => {
        const value: Live = JSON.parse(event.data);
        const hadRemote = isRemote();
        const firstPeer = room.current.devices.length < 2 && value.devices.length >= 2;
        room.current = value;
        updateLive(value);
        if (isRemote() && value.playback) {
          if (!hadRemote) {
            engine.current?.stop();
            setBuffering(false);
            remoteClock.current = undefined;
            setProblem("");
            reported.current = null;
          }
          mirror(value.playback);
        } else if (!value.active && hadRemote) {
          callbacks.current.commit({ ...current.current, playing: false }, false);
        } else if ((!value.active || (firstPeer && value.active === id)) && current.current.playing)
          callbacks.current.commit(current.current);
      });
      stream.addEventListener("progress", (event) => {
        const old = room.current;
        if (!old.playback || !isRemote()) return;
        const playback = { ...old.playback, ...JSON.parse(event.data) };
        room.current = { ...old, playback };
        updateLive(room.current);
        mirror(playback);
      });
      stream.addEventListener("jam", (event) =>
        callbacks.current.receiveJam(JSON.parse(event.data)),
      );
      stream.addEventListener("beat", (event) =>
        callbacks.current.follow(JSON.parse(event.data)),
      );
      stream.addEventListener("command", (event) => {
        const change = JSON.parse(event.data);
        if (change.step === -1 || change.step === 1) callbacks.current.step(change.step);
        else if (callbacks.current.guest()) callbacks.current.apply(change);
        else callbacks.current.execute(change);
      });
      stream.addEventListener("revoked", () => {
        stop();
        localStorage.removeItem("avren-local-owner");
        location.reload();
      });
      for (const type of ["library", "library-patch", "playlist-edit", "listen-edit", "message", "friends"]) {
        stream.addEventListener(type, (event) =>
          callbacks.current.receive(
            type,
            JSON.parse((event as MessageEvent).data),
          ),
        );
      }
    }
    const stop = liveEvents(url, listen,
      (reconnected) => {
        callbacks.current.receive(reconnected ? "reconnected" : "connected", null);
      },
      (closed) => {
        callbacks.current.receiveJam(noJam);
        if (closed) callbacks.current.receive("expired", null);
        if (isRemote())
          callbacks.current.commit({ ...current.current, playing: false }, false);
        room.current = empty;
        updateLive(empty);
      },
      () => {
        const active = engine.current;
        if (!isRemote() && current.current.playing) active?.resumeContext();
      });
    return () => {
      stop();
      clearInterval(tick);
      clearTimeout(volumeTimer.current);
      volumeTimer.current = undefined;
      volumePending.current = undefined;
      volumeGuard.current = undefined;
      localId.current = "";
      room.current = empty;
    };
  }, [userId, notify]);

  useEffect(() => {
    if (remote || state.sleep <= 0) return;
    const timer = window.setTimeout(
      () => {
        callbacks.current.execute({ sleep: 0, playing: false });
        notify("Sleep timer ended");
      },
      Math.max(0, state.sleep - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [remote, state.sleep, notify]);
  useEffect(() => {
    if (!ready) return;
    function key(e: KeyboardEvent) {
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        document.querySelector("dialog[open]") ||
        (e.target instanceof Element &&
          e.target.closest("input,textarea,select,button,[contenteditable]"))
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        toggle();
      }
      if (e.code === "ArrowRight") {
        if (e.shiftKey) step(1);
        else apply({ position: Math.min(track.duration, clock.read() + 10) });
      }
      if (e.code === "ArrowLeft") {
        if (e.shiftKey) step(-1);
        else apply({ position: Math.max(0, clock.read() - 10) });
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function dismiss() {
    cancelMix();
    flushTime();
    engine.current?.stop();
    setBuffering(false);
    setProblem("");
    expand(false);
    if (ready && owner.current === fileOwner && !incognito) {
      try { const key = "avren-player-" + fileOwner;
        localStorage.removeItem(key);
        localStorage.removeItem(key + "-progress");
        savedQueue.current = []; } catch { /* ignore */ }
    }
    if (room.current.active === localId.current) send({ type: "release" });
    if (nativeSession()) publishSession(null);
    commit({ ...initial, volume: current.current.volume, speed: current.current.speed });
  }
  return {
    clock,
    engine,
    startMix,
    mixPending,
    cancelMix,
    jam,
    jamAction,
    warm,
    sound,
    settings,
    shufflePlay,
    fewerRepeats,
    shuffleSettings,
    state,
    apply,
    play,
    toggle,
    step,
    dismiss,
    enqueue,
    addMany,
    problem,
    dismissProblem: () => setProblem(""),
    playNext,
    buffering,
    remote,
    live,
    device,
    transfer,
    expanded,
    expand,
  };
}
