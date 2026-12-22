import type { Track } from "./catalog";
import type { Playback } from "./use-player";

export const isLocal = (track: Track) => track.id.startsWith("file:");
export const bands = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const presets = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  Bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  Voice: [-4, -3, -1, 0, 2, 4, 3, 2, 0, -1],
  Rock: [4, 3, 1, 0, -2, -1, 1, 3, 3, 4],
  Pop: [-1, 0, 1, 2, 3, 3, 2, 1, 2, 1],
  Electronic: [5, 4, 2, -1, -2, 0, 1, 2, 4, 4],
  Classical: [2, 2, 1, 0, -1, 0, 0, 1, 2, 3],
  Jazz: [3, 2, 1, 0, -1, 0, 2, 2, 3, 2],
  Acoustic: [1, 1, 0, -1, 1, 2, 3, 3, 2, 1],
  Treble: [-1, -1, 0, 0, 0, 1, 2, 4, 5, 5],
  Night: [-5, -3, -2, 0, 1, 2, 2, 0, -1, -3],
};
export const defaults = {
  eq: presets.Flat,
  preamp: 0,
  headroom: true,
  orbit: false,
  echo: false,
  compression: false,
  skip: false,
  lock: true,
};
export type Sound = typeof defaults;

export class AudioEngine {
  readonly audio = new Audio();
  readonly context = new AudioContext();
  readonly analyser = this.context.createAnalyser();
  private filters = bands.map((frequency, index) => {
    const filter = this.context.createBiquadFilter();
    filter.type =
      index === 0 ? "lowshelf" : index === 9 ? "highshelf" : "peaking";
    filter.frequency.value = frequency;
    return filter;
  });
  private preamp = this.context.createGain();
  private pan = this.context.createStereoPanner();
  private motion = this.context.createGain();
  private compressor = this.context.createDynamicsCompressor();
  private wet = this.context.createGain();
  private objectUrl = "";
  private generation = 0;
  private trackId = "";
  private quiet = 0;
  private skip = false;
  private speed = 1;
  constructor(
    onProgress: (value: number, duration: number) => void,
    onEnd: () => void,
    onError: () => void,
    private buffering: (busy: boolean) => void,
  ) {
    const ctx = this.context;
    const source = ctx.createMediaElementSource(this.audio);
    let node: AudioNode = source.connect(this.preamp);
    for (const filter of this.filters) node = node.connect(filter);
    node.connect(this.compressor).connect(this.pan);
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.18;
    this.compressor.connect(delay).connect(this.wet).connect(this.pan);
    const oscillator = ctx.createOscillator();
    oscillator.frequency.value = 0.09;
    oscillator.connect(this.motion).connect(this.pan.pan);
    oscillator.start();
    this.analyser.fftSize = 512;
    this.pan.connect(this.analyser).connect(ctx.destination);
    const samples = new Uint8Array(this.analyser.fftSize);
    this.audio.ontimeupdate = () => {
      const a = this.audio;
      if (!Number.isFinite(a.duration)) return;
      if (this.skip && !a.paused) {
        this.analyser.getByteTimeDomainData(samples);
        this.quiet = samples.every((n) => Math.abs(n - 128) < 2)
          ? this.quiet + 1
          : 0;
        a.playbackRate = this.quiet >= 2 ? 4 : this.speed;
      }
      onProgress(a.currentTime, a.duration);
    };
    this.audio.onended = onEnd;
    this.audio.preload = "none";
    this.audio.onwaiting = () => {
      if (!this.audio.paused) buffering(true);
    };
    this.audio.onplaying = this.audio.onpause = () => buffering(false);
    this.audio.onerror = () => {
      if (!this.trackId || !this.audio.error) return;
      this.trackId = "";
      buffering(false);
      onError();
    };
  }
  settings(sound: Sound) {
    const boost = sound.headroom ? Math.max(0, ...sound.eq) : 0;
    this.preamp.gain.setTargetAtTime(
      10 ** ((sound.preamp - boost) / 20),
      this.context.currentTime,
      0.02,
    );
    this.filters.forEach((f, i) => (f.gain.value = sound.eq[i] ?? 0));
    this.motion.gain.value = sound.orbit ? 0.87 : 0;
    this.wet.gain.value = sound.echo ? 0.25 : 0;
    this.compressor.threshold.value = -20;
    this.compressor.ratio.value = sound.compression ? 4 : 1;
    this.audio.preservesPitch = sound.lock;
    this.skip = sound.skip;
    this.audio.playbackRate = this.speed;
  }
  async command(state: Playback, change: Partial<Playback>, owner: string) {
    const id = state.track.id;
    const audio = this.audio;
    const task = ++this.generation;
    if (state.playing) void this.context.resume();
    const changed = id !== this.trackId;
    if (changed) {
      this.stop(false);
      if (state.playing) this.buffering(true);
      if (isLocal(state.track)) {
        const item = await files(owner, "get", id);
        if (task !== this.generation) return;
        if (!item?.file) throw new Error("This file is no longer available.");
        this.objectUrl = URL.createObjectURL(item.file);
        audio.src = this.objectUrl;
      } else {
        audio.src = "/api/audio/" + encodeURIComponent(id);
      }
      this.trackId = id;
    }
    audio.volume = state.volume / 100;
    this.speed = audio.playbackRate = state.speed;
    if (changed || change.position !== undefined)
      audio.currentTime = state.position;
    if (state.playing) await audio.play();
    else audio.pause();
  }
  stop(cancel = true) {
    if (cancel) this.generation++;
    this.audio.pause();
    this.buffering(false);
    this.trackId = "";
    this.quiet = 0;
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = "";
    }
    if (this.audio.hasAttribute("src")) {
      this.audio.removeAttribute("src");
      this.audio.load();
    }
  }
  destroy() {
    this.stop();
    void this.context.close();
  }
}

export type StoredTrack = { track: Track; file: File };
export function files(owner: string, action: "all"): Promise<StoredTrack[]>;
export function files(
  owner: string,
  action: "get",
  id: string,
): Promise<StoredTrack | undefined>;
export function files(
  owner: string,
  action: "remove" | "save",
  id: string,
  item?: StoredTrack,
): Promise<void>;
export function files(
  owner: string,
  action: "all" | "get" | "remove" | "save",
  id = "",
  item?: StoredTrack,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("avren-music-" + owner, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("audio");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(
        "audio",
        action === "all" || action === "get" ? "readonly" : "readwrite",
      );
      const store = tx.objectStore("audio");
      const op =
        action === "all"
          ? store.getAll()
          : action === "get"
            ? store.get(id)
            : action === "remove"
              ? store.delete(id)
              : store.put(item, id);
      tx.oncomplete = () => {
        resolve(op.result);
        db.close();
      };
      tx.onabort = () => {
        reject(tx.error);
        db.close();
      };
    };
  });
}
