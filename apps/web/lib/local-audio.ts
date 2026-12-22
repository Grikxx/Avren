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
  saver: false,
  preload: true,
  crossfade: 0,
  normalize: false,
  balance: 0,
};
export type Sound = typeof defaults;

class Deck {
  readonly audio = new Audio();
  readonly analyser: AnalyserNode;
  readonly level: GainNode;
  readonly fade: GainNode;
  id = "";
  private url = "";
  private loadId = 0;
  private energy = 0;
  private readings = 0;
  private samples = new Float32Array(2048);
  constructor(ctx: AudioContext, output: AudioNode) {
    this.analyser = ctx.createAnalyser();
    this.level = ctx.createGain();
    this.fade = ctx.createGain();
    ctx
      .createMediaElementSource(this.audio)
      .connect(this.analyser)
      .connect(this.level)
      .connect(this.fade)
      .connect(output);
  }
  reset() {
    this.loadId++;
    this.id = "";
    this.audio.pause();
    if (this.audio.hasAttribute("src")) {
      this.audio.removeAttribute("src");
      this.audio.load();
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = "";
    this.energy = this.readings = 0;
    this.level.gain.cancelScheduledValues(0);
    this.level.gain.value = 1;
    this.fade.gain.cancelScheduledValues(0);
    this.fade.gain.value = 1;
  }
  async load(t: Track, owner: string, format: string, preload: boolean) {
    this.reset();
    const token = this.loadId;
    this.id = t.id;
    this.audio.preload = preload ? "auto" : "none";
    if (isLocal(t)) {
      const item = await files(owner, "get", t.id);
      if (this.loadId !== token) return;
      if (!item) throw new Error("Missing file");
      this.url = URL.createObjectURL(item.file);
      this.audio.src = this.url;
    } else
      this.audio.src =
        "/api/audio/" +
        encodeURIComponent(t.id) +
        (format ? "?format=" + format : "");
  }
  measure(normalize: boolean, skip: boolean) {
    if (!normalize && !skip) return false;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const sample of this.samples) sum += sample * sample;
    const power = sum / this.samples.length;
    if (normalize && power > 0.0001) {
      // Smooth the measured level per song. Ignore silent passages and limit boosts.
      this.energy += (power - this.energy) / Math.min(++this.readings, 100);
      if (this.readings >= 4) {
        const gain = Math.max(
          0.3,
          Math.min(1.6, 0.13 / Math.sqrt(this.energy)),
        );
        this.level.gain.setTargetAtTime(
          gain,
          this.level.context.currentTime,
          0.75,
        );
      }
    }
    return power < 0.000025;
  }
  ramp(from: number, to: number, duration: number) {
    const gain = this.fade.gain;
    const now = this.fade.context.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(from, now);
    gain.linearRampToValueAtTime(to, now + duration);
  }
}

export class AudioEngine {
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
  private active = new Deck(this.context, this.preamp);
  private spare = new Deck(this.context, this.preamp);
  private generation = 0;
  private quiet = 0;
  private speed = 1;
  private sound = defaults;
  private fading = false;
  private transition = 0;
  private wanted = false;
  private alt = false;
  private lastPosition = 0;
  private owner = "";
  private watchdog?: number;
  get audio() {
    return this.active.audio;
  }
  constructor(
    onProgress: (value: number, duration: number) => void,
    private onEnd: () => void,
    private onError: () => void,
    private buffering: (busy: boolean) => void,
  ) {
    const ctx = this.context;
    let node: AudioNode = this.preamp;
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
    for (const deck of [this.active, this.spare]) {
      const a = deck.audio;
      const current = () =>
        deck === this.active && !!deck.id && a.hasAttribute("src");
      a.ontimeupdate = () => {
        if (
          !current() ||
          !Number.isFinite(a.duration) ||
          a.error ||
          a.ended ||
          a.seeking
        )
          return;
        if (!a.paused) {
          this.quiet = deck.measure(this.sound.normalize, this.sound.skip)
            ? this.quiet + 1
            : 0;
          const speed = this.sound.skip && this.quiet >= 2 ? 4 : this.speed;
          if (a.playbackRate !== speed) a.playbackRate = speed;
        }
        this.lastPosition = a.currentTime;
        onProgress(a.currentTime, a.duration);
      };
      a.onended = () => {
        if (current() && a.ended && this.wanted) this.onEnd();
        else if (deck === this.spare && this.fading) this.endFade();
      };
      a.onwaiting = () => {
        if (current() && !a.paused) this.waiting(true);
      };
      a.onplaying = () => {
        if (current()) this.waiting(false);
      };
      a.onerror = () => {
        if (!current() || !a.error) return;
        this.recover();
      };
    }
  }
  private waiting(value: boolean) {
    clearTimeout(this.watchdog);
    if (value) this.watchdog = window.setTimeout(() => this.recover(), 35000);
    this.buffering(value);
  }
  private recover() {
    const deck = this.active;
    if (!deck.id) return;
    this.generation++;
    this.endFade();
    if (this.wanted && !deck.id.startsWith("file:") && !this.alt) {
      // Reload from a new byte range. A different container can recover decode errors.
      const id = deck.id;
      const position = deck.audio.currentTime || this.lastPosition;
      const webm = deck.audio.canPlayType('audio/webm; codecs="opus"');
      this.alt = true;
      this.waiting(true);
      deck.audio.src =
        "/api/audio/" +
        encodeURIComponent(id) +
        (webm ? "?format=webm" : "?format=auto");
      if (position > 0) deck.audio.currentTime = position;
      deck.audio.playbackRate = this.speed;
      const token = this.generation;
      void deck.audio.play().catch(() => {
        if (token === this.generation) this.recover();
      });
    } else {
      this.stop();
      this.onError();
    }
  }
  private endFade() {
    if (!this.fading) return;
    this.fading = false;
    this.spare.reset();
    this.active.fade.gain.cancelScheduledValues(0);
    this.active.fade.gain.value = 1;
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
    this.pan.pan.value = sound.balance / 100;
    for (const deck of [this.active, this.spare]) {
      deck.audio.preservesPitch = sound.lock;
      if (!sound.normalize)
        deck.level.gain.setTargetAtTime(1, this.context.currentTime, 0.05);
    }
    if (!sound.crossfade) this.endFade();
    if (!this.fading && (!sound.preload || this.sound.saver !== sound.saver))
      this.spare.reset();
    this.sound = sound;
    this.audio.playbackRate = this.speed;
  }
  prepare(next: Track | undefined) {
    if (this.fading || !this.wanted || !this.sound.preload || this.audio.paused)
      return;
    if (!next || next.id === this.active.id) {
      if (this.spare.id) this.spare.reset();
      return;
    }
    const remaining =
      (this.audio.duration - this.audio.currentTime) / this.audio.playbackRate;
    if (
      !Number.isFinite(remaining) ||
      remaining > Math.max(12, this.sound.crossfade + 7)
    )
      return;
    const spare = this.spare;
    if (spare.id !== next.id) {
      void spare
        .load(next, this.owner, this.sound.saver ? "saver" : "", true)
        .catch(() => {
          /* Retry when played. */
        });
      return;
    }
    if (
      !this.sound.crossfade ||
      spare.audio.readyState < 3 ||
      remaining <= 0 ||
      remaining > this.sound.crossfade ||
      remaining > spare.audio.duration / (2 * this.speed) ||
      remaining > this.audio.duration / (2 * this.speed)
    )
      return;
    this.transition = remaining;
    this.onEnd();
    this.transition = 0;
  }
  async command(state: Playback, change: Partial<Playback>, owner: string) {
    const task = ++this.generation;
    this.wanted = state.playing;
    this.owner = owner;
    if (state.playing) void this.context.resume();
    const id = state.track.id;
    const changed = id !== this.active.id || !this.audio.hasAttribute("src");
    if (
      changed ||
      !state.playing ||
      change.position !== undefined ||
      change.speed !== undefined
    )
      this.endFade();
    if (changed) {
      this.quiet = 0;
      this.alt = false;
      this.waiting(state.playing);
      if (
        id === this.spare.id &&
        this.spare.audio.readyState >= 2 &&
        !this.spare.audio.error
      ) {
        [this.active, this.spare] = [this.spare, this.active];
        if (this.transition) {
          this.fading = true;
          this.spare.ramp(1, 0, this.transition);
          this.active.ramp(0, 1, this.transition);
        } else this.spare.reset();
      } else {
        this.spare.reset();
        await this.active.load(
          state.track,
          owner,
          this.sound.saver ? "saver" : "",
          false,
        );
        if (task !== this.generation) return;
      }
    }
    const audio = this.audio;
    if (this.fading) this.spare.audio.volume = state.volume / 100;
    audio.volume = state.volume / 100;
    this.speed = audio.playbackRate = state.speed;
    if (change.position !== undefined || changed)
      audio.currentTime = this.lastPosition = state.position;
    if (!state.playing) {
      audio.pause();
      this.waiting(false);
      return;
    }
    try {
      await audio.play();
    } catch (e) {
      if (this.generation !== task) return;
      if (audio.error) return this.recover();
      this.stop();
      throw e;
    }
  }
  stop() {
    this.generation++;
    this.wanted = false;
    this.fading = false;
    this.waiting(false);
    this.active.reset();
    this.spare.reset();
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
