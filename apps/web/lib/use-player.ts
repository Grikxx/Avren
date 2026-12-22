"use client";
import { useState, useEffect, useRef } from "react";
import { type Track } from "./catalog";
import { readRecord, writeRecord } from "./storage";
import {
  adjacent,
  playOrder,
  restore,
  shuffled,
  snapshot,
  uniqueTracks,
} from "./playback";
import {
  AudioEngine,
  isLocal,
  files,
  defaults,
  type Sound,
} from "./local-audio";
import { api, message, type Device } from "./api";

export type Playback = {
  order?: string[];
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
const empty: Live = { devices: [], active: "", playback: null };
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
  const client = ua.includes("Electron")
    ? "Avren"
    : ua.includes("Firefox")
      ? "Firefox"
      : ua.includes("Chrome")
        ? "Chrome"
        : "Browser";
  return type + " · " + client + " " + id.slice(0, 4);
}

type Options = {
  userId?: string;
  fileOwner: string;
  ready: boolean;
  incognito: boolean;
  remember: (track: Track) => void;
  feedback: (track: Track, value: "skipped" | "completed") => void;
  notify: (s: string) => void;
  findMusic: () => void;
  receive: (event: string, data: unknown) => void;
};

export function usePlayer({
  userId,
  fileOwner,
  ready,
  incognito,
  remember,
  feedback,
  notify,
  findMusic,
  receive,
}: Options) {
  const [state, render] = useState(initial);
  const [live, updateLive] = useState(empty);
  const [device, setDevice] = useState("");
  const [buffering, setBuffering] = useState(false);
  const [expanded, expand] = useState(false);
  const current = useRef(initial);
  const room = useRef(empty);
  const localId = useRef("");
  const engine = useRef<AudioEngine | null>(null);
  const [sound, setSound] = useState(defaults);
  const remote = !!live.active && device !== live.active;
  const lastReport = useRef(0);
  const sending = useRef(Promise.resolve());
  const [problem, setProblem] = useState("");
  const lastSave = useRef(0);
  const owner = useRef("");
  const savedQueue = useRef<Track[]>([]);
  const reported = useRef<Playback | null>(null);
  const { track, playing, queue } = state;
  const position = state.position;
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
          order: next.order,
        }),
      );
    } catch {
      /* Playback still works without persistent storage. */
    }
  }

  function settings(value: Sound) {
    engine.current?.settings(value);
    setSound(value);
    localStorage.setItem("avren-sound", JSON.stringify(value));
  }
  useEffect(() => {
    const value = localStorage.getItem("avren-sound");
    if (value)
      try {
        setSound({ ...defaults, ...JSON.parse(value) });
      } catch {
        /* Use default settings */
      }
    return () => engine.current?.destroy();
  }, []);
  function send(payload: object) {
    const body = { ...payload, device: localId.current };
    sending.current = sending.current.then(async () => {
      try {
        await api("control", body);
      } catch (e) {
        notify(message(e));
      }
    });
  }
  function isRemote() {
    return !!room.current.active && room.current.active !== localId.current;
  }
  function commit(next: Playback, report = true) {
    current.current = next;
    render(next);
    save(next, report);
    if (report) lastReport.current = Date.now();
    if (
      report &&
      !isLocal(next.track) &&
      !isRemote() &&
      room.current.devices.length &&
      next.track.id
    ) {
      if (
        room.current.active === localId.current &&
        reported.current?.queue === next.queue &&
        reported.current?.order === next.order
      ) {
        const state: Partial<Playback> = { ...next };
        delete state.queue;
        delete state.order;
        send({ type: "progress", state });
      } else send({ type: "report", state: next });
      reported.current = next;
    }
  }
  function execute(change: Partial<Playback>) {
    const before = current.current;
    const next = { ...before, ...change };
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
    if (!engine.current) {
      engine.current = new AudioEngine(
        (pos, duration) => callbacks.current.sample(pos, duration),
        () => callbacks.current.step(1, true),
        () =>
          callbacks.current.failure(
            isLocal(current.current.track)
              ? "Unsupported or unavailable audio file."
              : "Audio unavailable for this song. Try another track.",
          ),
        setBuffering,
      );
      engine.current.settings(sound);
    }
    void engine.current.command(next, change, fileOwner).catch((e) => {
      if (e.name !== "AbortError" && current.current.track.id === next.track.id)
        callbacks.current.failure(
          e.name === "NotAllowedError"
            ? "Press play on this device to allow audio."
            : isLocal(next.track)
              ? "Check this file’s format or add it again."
              : "Audio unavailable for this song. Try another track.",
        );
    });
  }
  function apply(change: Partial<Playback>) {
    if (change.shuffle && !change.order)
      change = {
        ...change,
        order: shuffled(current.current.queue, current.current.track.id),
      };
    if (isRemote() && change.track && isLocal(change.track))
      return notify("Move playback here before opening a local file.");
    if (isRemote()) send({ type: "control", change });
    else execute(change);
  }
  function play(
    t: Track,
    list: Track[] = [t],
    isSuggestion = false,
    mix = state.shuffle,
  ) {
    let items = uniqueTracks(list);
    if (!items.some((i) => i.id === t.id)) items = [t, ...items];
    apply({
      suggestions: isSuggestion,
      track: t,
      playing: true,
      position: 0,
      queue: items,
      counted: false,
      loop: null,
      shuffle: mix,
      order: mix ? shuffled(items, t.id) : [],
    });
  }
  function toggle() {
    apply({ playing: !playing });
  }
  function step(dir: number, ended = false) {
    const s = current.current;
    if (!s.track.id) return findMusic();
    if (dir < 0 && s.position > 4) return apply({ position: 0, loop: null });
    const song = adjacent(s, dir, ended);
    if (s.counted && !isLocal(s.track) && !incognito) {
      if (ended) feedback(s.track, "completed");
      else if (
        dir > 0 &&
        s.playing &&
        s.position > 0 &&
        s.position < Math.min(30, s.track.duration * 0.45) &&
        song?.id !== s.track.id
      )
        feedback(s.track, "skipped");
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
    send({ type: "transfer", target, state });
  }
  function sample(value: number, duration: number) {
    if (isRemote() || !Number.isFinite(duration)) return;
    const old = current.current;
    if (old.playing && old.loop && value >= old.loop[1]) {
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
      remember(next.track);
    }
    commit(
      next,
      Date.now() - lastReport.current >= 3500 || next.counted !== old.counted,
    );
    if (old.playing && duration - value <= 40)
      engine.current?.prepare(old.loop ? undefined : adjacent(next, 1, true));
  }
  function failure(msg: string) {
    if (isRemote()) return;
    setBuffering(false);
    setProblem(msg);
    commit({ ...current.current, playing: false });
  }

  useEffect(() => {
    if (!track.id || remote || !navigator.mediaSession) return;
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      artwork: [{ src: track.coverUrl }],
    });
    session.setActionHandler("play", () =>
      callbacks.current.execute({ playing: true }),
    );
    session.setActionHandler("pause", () =>
      callbacks.current.execute({ playing: false }),
    );
    session.setActionHandler("nexttrack", () => callbacks.current.step(1));
    session.setActionHandler("previoustrack", () => callbacks.current.step(-1));
    try {
      session.setActionHandler("seekto", ({ seekTime }) => {
        if (seekTime !== undefined)
          callbacks.current.execute({ position: seekTime });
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
  }, [track.id, track.title, track.artist, track.coverUrl, remote]);
  useEffect(() => {
    if (!track.id || remote || !navigator.mediaSession) return;
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    if (track.duration > 0 && position <= track.duration)
      navigator.mediaSession.setPositionState?.({
        duration: track.duration,
        position,
        playbackRate: state.speed,
      });
  }, [track.id, track.duration, remote, playing, position, state.speed]);
  const callbacks = useRef({
    save,
    execute,
    step,
    sample,
    failure,
    receive,
    commit,
  });
  useEffect(() => {
    callbacks.current = {
      save,
      execute,
      step,
      sample,
      failure,
      receive,
      commit,
    };
  });
  useEffect(() => {
    if (!ready) return;
    owner.current = fileOwner;
    if (engine.current) engine.current.stop();
    current.current = initial;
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
        if (saved && !cancelled && !isRemote() && current.current === initial) {
          current.current = saved;
          render(saved);
        }
      } catch {
        /* Ignore incomplete snapshots. */
      }
    }
    void resume();
    const flush = () => callbacks.current.save(current.current, true);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [ready, fileOwner]);
  useEffect(() => {
    if (!userId) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    localId.current = id;
    setDevice(id);
    const stream = new EventSource(
      "/api/live?" + new URLSearchParams({ device: id, label: deviceName(id) }),
    );
    stream.addEventListener("live", (event) => {
      const value: Live = JSON.parse(event.data);
      const hadRemote = isRemote();
      room.current = value;
      updateLive(value);
      if (isRemote() && value.playback) {
        if (!hadRemote) {
          engine.current?.stop();
          setProblem("");
          reported.current = null;
        }
        callbacks.current.commit(value.playback, false);
      } else if (!value.active && hadRemote) {
        callbacks.current.commit({ ...current.current, playing: false }, false);
      } else if (!value.active && current.current.playing)
        callbacks.current.commit(current.current);
    });
    stream.addEventListener("progress", (event) => {
      const old = room.current;
      if (!old.playback || !isRemote()) return;
      const playback = { ...old.playback, ...JSON.parse(event.data) };
      room.current = { ...old, playback };
      updateLive(room.current);
      callbacks.current.commit(playback, false);
    });
    stream.addEventListener("command", (event) =>
      callbacks.current.execute(JSON.parse(event.data)),
    );
    stream.addEventListener("revoked", () => {
      stream.close();
      location.reload();
    });
    for (const type of ["library", "message"]) {
      stream.addEventListener(type, (event) =>
        callbacks.current.receive(
          type,
          JSON.parse((event as MessageEvent).data),
        ),
      );
    }
    stream.onerror = () => {
      if (stream.readyState === EventSource.CLOSED)
        callbacks.current.receive("expired", null);
      if (isRemote())
        callbacks.current.commit({ ...current.current, playing: false }, false);
      room.current = empty;
      updateLive(empty);
    };
    return () => {
      stream.close();
      room.current = empty;
    };
  }, [userId]);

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
        else apply({ position: Math.min(track.duration, position + 10) });
      }
      if (e.code === "ArrowLeft") {
        if (e.shiftKey) step(-1);
        else apply({ position: Math.max(0, position - 10) });
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return {
    engine,
    sound,
    settings,
    state,
    apply,
    play,
    toggle,
    step,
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
