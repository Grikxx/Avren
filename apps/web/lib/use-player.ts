"use client";
import { useState, useEffect, useRef } from "react";
import { type Track } from "./catalog";
import { AudioEngine, isLocal, defaults, type Sound } from "./local-audio";
import { api, message, type Device } from "./api";

export type Playback = {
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
  remember: (track: Track) => void;
  notify: (s: string) => void;
  findMusic: () => void;
  receive: (event: string, data: unknown) => void;
};

export function usePlayer({
  userId,
  fileOwner,
  remember,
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
  const remembered = useRef("");
  const { track, position, playing, queue, repeat, shuffle, suggestions } =
    state;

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
    if (
      report &&
      !isLocal(next.track) &&
      !isRemote() &&
      room.current.devices.length &&
      next.track.id
    ) {
      lastReport.current = Date.now();
      send({ type: "report", state: next });
    }
  }
  function execute(change: Partial<Playback>) {
    const before = current.current;
    const next = { ...before, ...change };
    if (!next.track.id && next.playing) return findMusic();
    if (
      isLocal(next.track) &&
      !isLocal(before.track) &&
      room.current.active === localId.current &&
      localId.current
    )
      send({ type: "release" });
    commit(next);
    if (!next.track.id) return;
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
    if (isRemote() && change.track && isLocal(change.track))
      return notify("Move playback here before opening a local file.");
    if (isRemote()) send({ type: "control", change });
    else execute(change);
  }
  function play(t: Track, list: Track[] = [t], isSuggestion = false) {
    apply({
      suggestions: isSuggestion,
      track: t,
      playing: true,
      position: 0,
      queue: list.some((i) => i.id === t.id)
        ? list.slice(0, 500)
        : [t, ...list].slice(0, 500),
    });
  }
  function toggle() {
    apply({ playing: !playing });
  }
  function step(dir: number, ended = false) {
    if (!track.id) return findMusic();
    const index = queue.findIndex((t) => t.id === track.id);
    if (dir < 0 && position > 4) return apply({ position: 0 });
    if (ended) remembered.current = "";
    if (ended && state.sleep === -1)
      return apply({ playing: false, position: 0, sleep: 0 });
    if (ended && repeat === 2) return play(track, queue, suggestions);
    if (ended && !repeat && !shuffle && index === queue.length - 1)
      return apply({ playing: false, suggestions: false, position: 0 });
    const offset =
      shuffle && queue.length > 1
        ? 1 + Math.floor(Math.random() * (queue.length - 1))
        : dir;
    play(
      queue[(index + offset + queue.length) % queue.length] ?? track,
      queue,
      suggestions,
    );
  }
  function enqueue(t: Track) {
    if (isLocal(track))
      return notify("Start a YouTube track before adding to this queue.");
    if (queue.some((item) => item.id === t.id))
      return notify("Already in the queue");
    if (queue.length >= 500) return notify("Queue is full");
    apply(queue.length ? { queue: [...queue, t] } : { track: t, queue: [t] });
    notify("Added to queue");
  }
  function playNext(t: Track) {
    if (isLocal(track)) return notify("Local files have their own queue.");
    if (!track.id) return enqueue(t);
    if (track.id === t.id) return notify("Already playing");
    const next = queue.filter((i) => i.id !== t.id);
    if (next.length >= 500) return notify("Queue is full");
    next.splice(next.findIndex((i) => i.id === track.id) + 1, 0, t);
    apply({ queue: next });
    notify("Playing next");
  }
  function transfer(target: string) {
    if (isLocal(track)) return notify("Local files stay on this device.");
    if (!track.id) return notify("Play a song before moving playback.");
    send({ type: "transfer", target, state });
  }
  function sample(value: number, duration: number) {
    if (isRemote() || !Number.isFinite(duration)) return;
    const old = current.current;
    const seconds = Math.floor(duration);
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
      !isLocal(old.track) &&
      remembered.current !== old.track.id
    ) {
      remembered.current = old.track.id;
      remember(next.track);
    }
    commit(next, Date.now() - lastReport.current >= 3500);
  }
  function failure(msg: string) {
    if (isRemote()) return;
    setBuffering(false);
    commit({ ...current.current, playing: false });
    notify(msg);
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
    return () => {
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
  const callbacks = useRef({ execute, step, sample, failure, receive, commit });
  useEffect(() => {
    callbacks.current = { execute, step, sample, failure, receive, commit };
  });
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
        if (!hadRemote) engine.current?.stop();
        callbacks.current.commit(value.playback, false);
      } else if (!value.active && hadRemote) {
        callbacks.current.commit({ ...current.current, playing: false }, false);
      } else if (!value.active && current.current.playing)
        callbacks.current.commit(current.current);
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
