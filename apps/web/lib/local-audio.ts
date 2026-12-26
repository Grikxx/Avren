import {
  audioURL,
  automatic,
  browserBridge,
  cachedAudio,
  dataSaver,
  fetchAudio,
  retain,
  type Quality,
} from "./audio-cache";
import { clientSyntheticId } from "./device-meta";
import { canonicalKey, getCanonicalFastPathByTrack } from "./canonical";
import { equalPowerCurve } from "./taste-brain";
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
  skipScript: true,
  equalPower: true,
  lock: true,
  quality: "auto" as Quality,
  downloadQuality: "best" as Quality,
  cache: true,
  preload: true,
  crossfade: 0,
  normalize: false,
  balance: 0,
};
export type Sound = typeof defaults;

function holdParam(param: AudioParam, now: number) {
  if (typeof param.cancelAndHoldAtTime === "function") {
    param.cancelAndHoldAtTime(now);
  } else {
    const val = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(val, now);
  }
}

export function hasNativePlayer(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("AvrenNative/");
}

function sendNative(cmd: Record<string, unknown>) {
  void fetch("/__avren/native", {
    cache: "no-store",
    headers: { "X-Avren-Native": encodeURIComponent(JSON.stringify(cmd)) },
  }).catch(() => {});
}

export function needsDsp(s: Sound): boolean {
  return (
    s.eq.some((g) => Math.abs(g) > 0.05) ||
    Math.abs(s.preamp) > 0.05 ||
    s.orbit ||
    s.echo ||
    s.compression ||
    s.normalize ||
    s.skip ||
    Math.abs(s.balance) > 0 ||
    s.crossfade > 0
  );
}

class Deck {
  readonly audio = new Audio();
  analyser?: AnalyserNode;
  level?: GainNode;
  fade?: GainNode;
  private source?: MediaElementAudioSourceNode;
  id = "";
  track?: Track;
  private url = "";
  private abort = new AbortController();
  format: Quality = "auto";
  cached = false;
  pending = false;
  private stored = false;
  private loadId = 0;
  private pendingSeek?: number;
  readyBlob?: Blob;
  private energy = 0;
  private readings = 0;
  private samples = new Float32Array(2048);
  constructor() {
    if (browserBridge()) this.audio.crossOrigin = "anonymous";
  }
  attach(ctx: AudioContext, output: AudioNode) {
    if (this.source) return;
    this.analyser = ctx.createAnalyser();
    this.level = ctx.createGain();
    this.fade = ctx.createGain();
    this.source = ctx.createMediaElementSource(this.audio);
    this.source
      .connect(this.analyser)
      .connect(this.level)
      .connect(this.fade)
      .connect(output);
  }
  reset() {
    this.loadId++;
    this.abort.abort();
    this.abort = new AbortController();
    this.cached = this.stored = this.pending = false;
    this.pendingSeek = undefined;
    this.readyBlob = undefined;
    this.id = "";
    this.track = undefined;
    this.audio.pause();
    if (this.audio.hasAttribute("src")) {
      this.audio.removeAttribute("src");
      this.audio.load();
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = "";
    this.energy = this.readings = 0;
    if (this.level) {
      const now = this.level.context.currentTime;
      holdParam(this.level.gain, now);
      this.level.gain.setTargetAtTime(1, now, 0.012);
    }
    if (this.fade) {
      const now = this.fade.context.currentTime;
      holdParam(this.fade.gain, now);
      this.fade.gain.setTargetAtTime(1, now, 0.012);
    }
  }
  // Switch a live HTTP stream to the already-downloaded full Blob so seeking
  // happens in RAM (~1ms) with zero network Range stalls on WebView/Electron.
  swapToReadyBlob(position: number) {
    if (!this.readyBlob || this.cached) return false;
    const blob = this.readyBlob;
    this.readyBlob = undefined;
    this.cached = true;
    this.pendingSeek = Math.max(0, position);
    const oldUrl = this.url;
    this.url = URL.createObjectURL(blob);
    this.audio.src = this.url;
    // Delay revocation slightly so any draining decoder read finishes cleanly without popping.
    if (oldUrl) window.setTimeout(() => URL.revokeObjectURL(oldUrl), 300);
    return true;
  }
  releaseBlob() {
    this.readyBlob = undefined;
    if (this.url) {
      URL.revokeObjectURL(this.url);
      this.url = "";
    }
    this.cached = false;
  }
  // Never assign currentTime before HAVE_METADATA: WebView/Chromium can drop
  // the seek to 0 or leave the element stalled waiting on an unready stream.
  seekTo(position: number) {
    const a = this.audio;
    if (!Number.isFinite(position)) return;
    const raw = Math.max(0, position);
    if (a.readyState >= HTMLMediaElement.HAVE_METADATA) {
      this.pendingSeek = undefined;
      const limit = Number.isFinite(a.duration) && a.duration > 0 ? Math.max(0, a.duration - 0.15) : raw;
      const target = Math.min(raw, limit);
      if (Math.abs(a.currentTime - target) > 0.05) a.currentTime = target;
    } else {
      this.pendingSeek = raw;
    }
  }
  applyPendingSeek() {
    if (this.pendingSeek === undefined) return;
    const target = this.pendingSeek;
    this.pendingSeek = undefined;
    this.seekTo(target);
  }
  async load(
    t: Track,
    owner: string,
    quality: Quality,
    preload: boolean,
    cache: boolean,
    forceStream = false,
  ) {
    this.reset();
    const token = this.loadId;
    const { signal } = this.abort;
    this.id = t.id;
    this.track = t;
    this.pending = true;
    this.audio.preload = preload ? "auto" : "none";
    this.format = quality === "auto" && !preload ? automatic() : quality;
    try {
      if (isLocal(t)) {
        const item = await files(owner, "get", t.id);
        if (signal.aborted) return;
        if (!item) throw new Error("Missing file");
        this.audio.src = this.url = URL.createObjectURL(item.file);
        return;
      }
      if (t.id.startsWith("lc_")) {
        const index = localIndex?.owner === owner && localIndex.ids.has(t.id)
          ? localIndex : await indexLocalTracks(owner).catch(() => undefined);
        const fileId = index?.ids.get(t.id);
        const item = fileId && await files(owner, "get", fileId).catch(() => undefined);
        if (signal.aborted) return;
        if (item) {
          this.cached = true;
          this.audio.src = this.url = URL.createObjectURL(item.file);
          return;
        }
        // A synced playlist can be opened on a device without this file.
        // Continue with the standard metadata resolver there.
      }
      const copy = await cachedAudio(
        owner,
        t.id,
        quality,
        cache && !preload,
        !navigator.onLine,
      ).catch(() => undefined);
      if (signal.aborted) return;
      if (
        copy &&
        (!forceStream || quality === "auto" || copy.info.quality === quality)
      ) {
        this.cached = true;
        this.format = copy.info.quality;
        this.audio.src = this.url = URL.createObjectURL(copy.file);
        return;
      }
      if (
        preload &&
        cache &&
        quality !== "saver" &&
        quality !== "flac" &&
        !dataSaver()
      ) {
        // A single full fetch supplies the warm deck and future replays.
        const { file, rate } = await fetchAudio(
          t.id,
          this.format,
          signal,
          true,
          { title: t.title, artist: t.artist, duration: t.duration },
        );
        if (signal.aborted) return;
        this.cached = true;
        this.audio.src = this.url = URL.createObjectURL(file);
        void retain(owner, t, this.format, file, rate, false).catch(() => {});
      } else this.audio.src = audioURL(t.id, this.format, false, {
        title: t.title,
        artist: t.artist,
        duration: t.duration,
      });
    } finally {
      if (this.loadId === token) this.pending = false;
    }
  }
  remember(owner: string, track: Track) {
    if (
      this.cached ||
      this.stored ||
      !this.audio.src ||
      this.pending ||
      dataSaver() ||
      this.format === "saver" ||
      this.format === "flac"
    )
      return;
    // Wait until the audio element has buffered ahead so the full-song cache
    // fetch never stalls the initial playback startup, while still caching the
    // complete track for instant scrubbing and replay.
    const a = this.audio;
    let bufferedAhead = 0;
    for (let i = 0; i < a.buffered.length; i++) {
      if (a.buffered.start(i) <= a.currentTime + 1 && a.buffered.end(i) >= a.currentTime) {
        bufferedAhead = a.buffered.end(i) - a.currentTime;
        break;
      }
    }
    const fullyBuffered = a.duration > 0 && a.buffered.length > 0 && a.buffered.end(a.buffered.length - 1) >= a.duration - 1;
    // Wait for a comfortable cushion so background full-song caching never starves
    // live streaming or causes mid-song underruns on Android WebView.
    if (!fullyBuffered && bufferedAhead < 4.0 && a.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)
      return;
    this.stored = true;
    const quality = this.format;
    const { signal } = this.abort;
    void fetchAudio(track.id, quality, signal, true, {
      title: track.title,
      artist: track.artist,
      duration: track.duration,
    })
      .then(({ file, rate }) => {
        if (!signal.aborted) {
          this.readyBlob = file;
          return retain(owner, track, quality, file, rate, false);
        }
      })
      .catch(() => {});
  }
  measure(normalize: boolean, skip: boolean) {
    if ((!normalize && !skip) || !this.analyser || !this.level) return false;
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
  ramp(from: number, to: number, duration: number, equalPower = true) {
    if (!this.fade) return;
    const gain = this.fade.gain;
    const now = this.fade.context.currentTime;
    holdParam(gain, now);
    if (equalPower && duration > 0.05) {
      gain.setValueCurveAtTime(
        equalPowerCurve(64, to > from ? "in" : "out") as Float32Array<ArrayBuffer>,
        now,
        duration,
      );
    } else {
      gain.setValueAtTime(from, now);
      gain.linearRampToValueAtTime(to, now + duration);
    }
  }
}

export class AudioEngine {
  private ctx?: AudioContext;
  private _analyser?: AnalyserNode;
  private filters: BiquadFilterNode[] = [];
  private preamp?: GainNode;
  private duckGain?: GainNode;
  private pan?: StereoPannerNode;
  private motion?: GainNode;
  private lfo?: OscillatorNode;
  private orbitConnected = false;
  private compressor?: DynamicsCompressorNode;
  private limiterActive = false;
  private delay?: DelayNode;
  private wet?: GainNode;
  private echoConnected = false;
  private eqOut?: AudioNode;
  private duckFactor = 1;
  private targetVolume = 0.76;
  private active = new Deck();
  private spare = new Deck();
  private preparing?: Promise<void>;
  private lookahead?: AbortController;
  private cancelLookahead() {
    this.lookahead?.abort();
    this.lookahead = undefined;
  }
  private generation = 0;
  private quiet = 0;
  private speed = 1;
  private sound = defaults;
  private privateMode = false;
  private upgraded = false;
  private pausedAt = 0;
  private nativeActive = false;
  private nativeId = "";
  private nativeTrack?: Track;
  private nativeDur = 0;
  private nativeHandler?: (event: Event) => void;
  get analyser(): AnalyserNode | undefined {
    return this._analyser;
  }
  resumeContext() {
    if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
  }
  // Attach the WebAudio DSP graph lazily only when EQ/effects/visualizer are used.
  // When flat/default, HTMLAudioElement plays directly via OS hardware audio (zero
  // MediaElementAudioSourceNode buffer underruns or Bluetooth A2DP crackling!).
  attachDsp(): AudioContext | undefined {
    if (this.ctx) return this.ctx;
    try {
      const ctx = new AudioContext({ latencyHint: "playback" });
      this.ctx = ctx;
      this.preamp = ctx.createGain();
      this.duckGain = ctx.createGain();
      this.duckGain.gain.value = this.duckFactor;
      this.filters = bands.map((frequency, index) => {
        const filter = ctx.createBiquadFilter();
        filter.type = index === 0 ? "lowshelf" : index === 9 ? "highshelf" : "peaking";
        filter.frequency.value = frequency;
        return filter;
      });
      this.compressor = ctx.createDynamicsCompressor();
      this.pan = ctx.createStereoPanner();
      this.motion = ctx.createGain();
      this.delay = ctx.createDelay(1);
      this.delay.delayTime.value = 0.18;
      this.wet = ctx.createGain();
      this.wet.gain.value = 0;
      this._analyser = ctx.createAnalyser();
      this._analyser.fftSize = 512;

      let node: AudioNode = this.preamp;
      for (const filter of this.filters) node = node.connect(filter);
      this.eqOut = node;
      // Start bypassed: wire compressor/echo/orbit ONLY when enabled so hot masters
      // never suffer unnecessary DynamicsCompressor lookahead/distortion or LFO modulation.
      node.connect(this.pan);
      this.lfo = ctx.createOscillator();
      this.lfo.frequency.value = 0.09;
      this.lfo.connect(this.motion);
      this.lfo.start();
      this.pan.connect(this.duckGain).connect(this._analyser).connect(ctx.destination);

      this.active.attach(ctx, this.preamp);
      this.spare.attach(ctx, this.preamp);
      this.applyDspParams(this.sound);
      return ctx;
    } catch {
      return undefined;
    }
  }
  setDuck(factor: number) {
    this.duckFactor = Math.max(0.1, Math.min(1, factor));
    if (this.nativeActive) {
      sendNative({ action: "duck", factor: this.duckFactor });
      return;
    }
    if (this.ctx && this.duckGain) {
      this.duckGain.gain.setTargetAtTime(this.duckFactor, this.ctx.currentTime, 0.06);
    } else {
      const nextVol = this.targetVolume * this.duckFactor;
      if (Math.abs(this.active.audio.volume - nextVol) > 0.001) this.active.audio.volume = nextVol;
      if (this.fading && Math.abs(this.spare.audio.volume - nextVol) > 0.001) this.spare.audio.volume = nextVol;
    }
  }
  private applyDspParams(sound: Sound) {
    const ctx = this.ctx;
    if (!ctx || !this.preamp || !this.eqOut || !this.compressor || !this.pan || !this.motion || !this.wet || !this.delay) return;
    const now = ctx.currentTime;
    const maxEq = Math.max(0, ...sound.eq);
    const boost = sound.headroom ? maxEq : 0;
    const effectivePreampDb = sound.preamp - boost;
    this.preamp.gain.setTargetAtTime(10 ** (effectivePreampDb / 20), now, 0.025);
    this.filters.forEach((f, i) => f.gain.setTargetAtTime(sound.eq[i] ?? 0, now, 0.025));

    // Only engage DynamicsCompressor when user enables Compression OR as a transparent
    // peak-clipping safety guard when EQ/preamp can push peaks past 0 dBFS.
    const needsLimiter = sound.compression || maxEq + effectivePreampDb > 0.25;
    if (needsLimiter && !this.limiterActive) {
      try { this.eqOut.disconnect(this.pan); } catch { /* ignore */ }
      this.eqOut.connect(this.compressor).connect(this.pan);
      this.limiterActive = true;
    } else if (!needsLimiter && this.limiterActive) {
      try {
        this.eqOut.disconnect(this.compressor);
        this.compressor.disconnect(this.pan);
      } catch { /* ignore */ }
      this.eqOut.connect(this.pan);
      this.limiterActive = false;
    }
    this.compressor.threshold.setTargetAtTime(sound.compression ? -20 : -1, now, 0.025);
    this.compressor.knee.setTargetAtTime(sound.compression ? 18 : 2, now, 0.025);
    this.compressor.ratio.setTargetAtTime(sound.compression ? 4 : 20, now, 0.025);

    this.pan.pan.setTargetAtTime(sound.balance / 100, now, 0.025);
    this.motion.gain.setTargetAtTime(sound.orbit ? 0.87 : 0, now, 0.04);
    if (sound.orbit && !this.orbitConnected) {
      this.motion.connect(this.pan.pan);
      this.orbitConnected = true;
    } else if (!sound.orbit && this.orbitConnected) {
      try { this.motion.disconnect(this.pan.pan); } catch { /* ignore */ }
      this.orbitConnected = false;
    }

    this.wet.gain.setTargetAtTime(sound.echo ? 0.25 : 0, now, 0.03);
    const echoSrc = this.limiterActive ? this.compressor : this.eqOut;
    if (sound.echo) {
      try { this.eqOut.disconnect(this.delay); } catch { /* ignore */ }
      try { this.compressor.disconnect(this.delay); } catch { /* ignore */ }
      echoSrc.connect(this.delay);
      if (!this.echoConnected) {
        this.delay.connect(this.wet).connect(this.pan);
        this.echoConnected = true;
      }
    } else if (this.echoConnected) {
      try { this.eqOut.disconnect(this.delay); } catch { /* ignore */ }
      try { this.compressor.disconnect(this.delay); } catch { /* ignore */ }
      try { this.wet.disconnect(this.pan); } catch { /* ignore */ }
      this.echoConnected = false;
    }
  }
  privacy(value: boolean) {
    if (value) this.cancelLookahead();
    if (value && !this.fading) this.spare.reset();
    this.privateMode = value;
  }
  remember(track: Track) {
    if (
      this.sound.cache &&
      !this.privateMode &&
      track.id === this.active.id &&
      !isLocal(track)
    )
      this.active.remember(this.owner, track);
  }
  private get cache() {
    return this.sound.cache && !this.privateMode;
  }
  private fading = false;
  private transition = 0;
  private wanted = false;
  private recoveryStep = 0;
  private lastPosition = 0;
  private lastRecoveryAt = 0;
  private owner = "";
  private watchdog?: number;
  private seekWatchdog?: number;
  private blobRecovery?: AbortController;
  get audio() {
    return this.active.audio;
  }
  constructor(
    onProgress: (value: number, duration: number) => void,
    private onEnd: () => void,
    private onError: () => void,
    private buffering: (busy: boolean) => void,
  ) {
    if (hasNativePlayer()) {
      this.nativeHandler = (event: Event) => {
        if (!this.nativeActive) return;
        const d = (event as CustomEvent<{
          type?: string;
          id?: string;
          position?: number;
          duration?: number;
          playing?: boolean;
          buffering?: boolean;
        }>).detail;
        if (!d || d.id !== this.nativeId) return;
        if (typeof d.duration === "number" && d.duration > 0) this.nativeDur = d.duration;
        if (typeof d.position === "number" && Number.isFinite(d.position)) this.lastPosition = d.position;
        if (d.type === "time") {
          if (this.nativeDur > 0) onProgress(this.lastPosition, this.nativeDur);
        } else if (d.type === "buffering") {
          this.waiting(true);
        } else if (d.type === "playing") {
          this.waiting(false);
          if (this.nativeDur > 0) onProgress(this.lastPosition, this.nativeDur);
        } else if (d.type === "paused") {
          this.waiting(false);
        } else if (d.type === "ended") {
          this.waiting(false);
          if (this.wanted) this.onEnd();
        } else if (d.type === "error") {
          this.waiting(false);
          if (this.wanted) {
            this.nativeActive = false;
            this.nativeId = "";
            this.onError();
          }
        }
      };
      window.addEventListener("avren-native", this.nativeHandler);
    }
    for (const deck of [this.active, this.spare]) {
      const a = deck.audio;
      const current = () =>
        deck === this.active && !!deck.id && a.hasAttribute("src");
      a.onloadedmetadata = () => {
        if (!current()) return;
        deck.applyPendingSeek();
      };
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
          if (this.watchdog !== undefined && a.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)
            this.waiting(false);
          if (this.recoveryStep && Math.abs(a.currentTime - this.lastPosition) > 0.25 && Date.now() - this.lastRecoveryAt > 1500)
            this.recoveryStep = 0;
          this.quiet = deck.measure(this.sound.normalize, this.sound.skip)
            ? this.quiet + 1
            : 0;
          const speed = this.sound.skip && this.quiet >= 3 ? 2 : this.speed;
          if (a.playbackRate !== speed) a.playbackRate = speed;
        }
        this.lastPosition = a.currentTime;
        onProgress(a.currentTime, a.duration);
      };
      a.onended = () => {
        if (current() && a.ended && this.wanted) this.onEnd();
        else if (deck === this.spare && this.fading) this.endFade();
      };
      a.onseeking = () => {
        if (!current() || !this.wanted) return;
        this.waiting(true);
        clearTimeout(this.seekWatchdog);
        // Fast seek-stall rescue: if an HTTP Range seek hangs >2.5s without firing
        // seeked, rescue it from RAM blob (or fetch full file into Blob) immediately!
        this.seekWatchdog = window.setTimeout(() => {
          if (!current() || !this.wanted || !a.seeking) return;
          void this.rescueSeek();
        }, 2500);
      };
      a.onseeked = () => {
        if (!current()) return;
        clearTimeout(this.seekWatchdog);
        this.seekWatchdog = undefined;
        if (this.wanted && a.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) this.waiting(false);
        // Chromium/WebView can leave the element paused or context suspended after seek.
        if (this.wanted) {
          this.resumeContext();
          if (a.paused && !a.ended && !a.error) {
            const token = this.generation;
            void a.play().catch(() => {
              if (token === this.generation && a.error) this.recover();
            });
          }
        }
      };
      a.oncanplay = () => {
        if (!current()) return;
        deck.applyPendingSeek();
        if (this.wanted && !a.seeking && a.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)
          this.waiting(false);
        if (this.wanted && a.paused && !a.ended && !a.error) {
          const token = this.generation;
          void a.play().catch(() => {
            if (token === this.generation && a.error) this.recover();
          });
        }
      };
      a.onwaiting = () => {
        if (current() && this.wanted && !a.paused) this.waiting(true);
      };
      a.onstalled = () => {
        if (current() && this.wanted && !a.paused && a.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)
          this.waiting(true);
      };
      a.onplaying = () => {
        if (!current()) return;
        clearTimeout(this.seekWatchdog);
        this.seekWatchdog = undefined;
        this.resumeContext();
        this.waiting(false);
      };
      a.onerror = () => {
        if (!current() || !a.error) return;
        this.recover();
      };
    }
  }
  private waiting(value: boolean) {
    // Repeated waiting events and container retries share one deadline.
    // Otherwise a server that never sends audio can reset the timer forever.
    if (!value) {
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
    } else if (this.watchdog === undefined) {
      this.watchdog = window.setTimeout(() => {
        if (this.wanted && this.active.id && !this.active.id.startsWith("file:") && this.sound.quality !== "flac") {
          this.recover();
        } else {
          this.stop();
          this.onError();
        }
      }, 9000);
    }
    this.buffering(value);
  }
  private async rescueSeek() {
    const deck = this.active;
    if (!deck.id || !this.wanted) return;
    const position = this.lastPosition;
    // 1. If the full file already finished downloading in RAM, swap instantaneously.
    if (deck.swapToReadyBlob(position)) {
      const token = this.generation;
      void deck.audio.play().catch(() => {
        if (token === this.generation && deck.audio.error) this.recover();
      });
      return;
    }
    // 2. Otherwise try downloading the full song into a local Blob (if non-local/non-flac).
    if (!deck.cached && !deck.id.startsWith("file:") && this.sound.quality !== "flac") {
      this.blobRecovery?.abort();
      const ctrl = this.blobRecovery = new AbortController();
      const token = this.generation;
      const track = deck.track;
      try {
        const format = deck.format === "auto" ? automatic() : deck.format;
        const { file } = await fetchAudio(deck.id, format, AbortSignal.any([ctrl.signal, AbortSignal.timeout(8000)]), true, {
          title: track?.title,
          artist: track?.artist,
          duration: track?.duration,
        });
        if (ctrl.signal.aborted || token !== this.generation || !this.wanted) return;
        deck.readyBlob = file;
        deck.swapToReadyBlob(this.lastPosition);
        void deck.audio.play().catch(() => {
          if (token === this.generation && deck.audio.error) this.recover();
        });
        return;
      } catch {
        if (ctrl.signal.aborted || token !== this.generation) return;
      }
    }
    this.recover();
  }
  private recover() {
    const deck = this.active;
    if (!deck.id) return;
    clearTimeout(this.seekWatchdog);
    this.seekWatchdog = undefined;
    this.blobRecovery?.abort();
    this.generation++;
    this.endFade();
    const id = deck.id;
    const position = deck.audio.seeking ? this.lastPosition : (deck.audio.currentTime || this.lastPosition);
    // Always try already-downloaded RAM blob first before hitting the network!
    if (this.wanted && deck.swapToReadyBlob(position)) {
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
      this.waiting(true);
      const token = this.generation;
      void deck.audio.play().catch(() => {
        if (token === this.generation && deck.audio.error) this.recover();
      });
      return;
    }
    const maxSteps = 2;
    if (
      this.wanted &&
      !id.startsWith("file:") &&
      this.recoveryStep < maxSteps &&
      this.sound.quality !== "flac"
    ) {
      // Step 1: reconnect on a fresh byte range / refreshed URL with the SAME
      // source so paused/dropped sockets recover cleanly for all tracks including sv_.
      // Step 2: fall back to the alternate provider (Audius / Piped / ytsearch1).
      const step = ++this.recoveryStep;
      this.lastRecoveryAt = Date.now();
      const webm = deck.audio.canPlayType('audio/webm; codecs="opus"');
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
      this.waiting(true);
      deck.releaseBlob();
      if (step === 1) {
        const format = deck.format === "auto" ? automatic() : deck.format;
        deck.audio.src = audioURL(id, format, true, {
          title: deck.track?.title,
          artist: deck.track?.artist,
          duration: deck.track?.duration,
        });
      } else {
        deck.format =
          webm && !["best", "normal"].includes(deck.format) ? "best" : "high";
        deck.audio.src = audioURL(id, deck.format === "best" ? "webm" : "m4a", true, {
          title: deck.track?.title,
          artist: deck.track?.artist,
          duration: deck.track?.duration,
          skipSource: "saavn",
        });
      }
      if (position > 0) deck.seekTo(position);
      deck.audio.playbackRate = this.speed;
      // Do NOT call deck.audio.load() here — assigning src already initiates load,
      // and load() cancels pending seek state on some Blink/WebView builds.
      const token = this.generation;
      void deck.audio.play().catch(() => {
        if (token === this.generation && deck.audio.error) this.recover();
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
    if (this.active.fade) {
      const now = this.active.fade.context.currentTime;
      holdParam(this.active.fade.gain, now);
      this.active.fade.gain.setTargetAtTime(1, now, 0.012);
    }
  }
  settings(sound: Sound) {
    const prevDsp = needsDsp(this.sound);
    const nextDsp = needsDsp(sound);
    if (nextDsp && !this.ctx) {
      this.attachDsp();
    } else if (this.ctx) {
      this.applyDspParams(sound);
    }
    // Seamless handoff if user enables EQ/effects while NativePlayer is playing.
    if (this.nativeActive && nextDsp && !prevDsp && this.nativeTrack) {
      const handoffTrack = this.nativeTrack;
      const handoffPos = this.lastPosition;
      const handoffVol = Math.round(this.targetVolume * 100);
      const handoffPlaying = this.wanted;
      const handoffSpeed = this.speed;
      this.nativeActive = false;
      this.nativeId = "";
      sendNative({ action: "stop" });
      this.sound = sound;
      void this.command(
        {
          track: handoffTrack,
          queue: [handoffTrack],
          position: handoffPos,
          playing: handoffPlaying,
          volume: handoffVol,
          speed: handoffSpeed,
          sleep: 0,
          suggestions: false,
          shuffle: false,
          repeat: 0,
        },
        { position: handoffPos },
        this.owner,
      ).catch(() => {});
      return;
    }
    for (const deck of [this.active, this.spare]) {
      deck.audio.preservesPitch = sound.lock;
      if (!sound.normalize && deck.level)
        deck.level.gain.setTargetAtTime(1, deck.level.context.currentTime, 0.05);
    }
    if (!sound.crossfade) this.endFade();
    if (
      !this.fading &&
      (!sound.preload ||
        this.sound.quality !== sound.quality ||
        this.sound.cache !== sound.cache)
    ) {
      this.cancelLookahead();
      this.spare.reset();
    }
    this.sound = sound;
    this.audio.playbackRate = this.speed;
  }
  // On a slower connection Automatic can start on a small stream, then
  // switch once the higher rate is buffered. The original keeps playing if
  // preparing or seeking the replacement fails.
  upgrade(track: Track) {
    // Skip dual-decoder mid-song bitrate swaps on Android WebView: running two
    // misaligned audio decoders simultaneously causes phaser/crackling artifacts.
    const isAndroid = typeof navigator !== "undefined" && navigator.userAgent.includes("AvrenLocal/") && navigator.userAgent.includes("Android");
    if (
      isAndroid ||
      this.upgraded ||
      this.fading ||
      this.sound.quality !== "auto" ||
      this.active.cached ||
      this.active.format !== "normal" ||
      !this.sound.preload ||
      !this.wanted ||
      isLocal(track) ||
      this.audio.currentTime < 1 ||
      this.audio.duration - this.audio.currentTime < 35 ||
      dataSaver()
    )
      return;
    this.upgraded = true;
    const next = this.spare;
    const original = this.active;
    void next
      .load(track, this.owner, "auto", true, this.cache, true)
      .then(() => {
        const target = next.audio;
        if (next.id !== track.id || original !== this.active || !this.wanted)
          return;
        const switchOver = async () => {
          if (
            next.id !== track.id ||
            original !== this.active ||
            !this.wanted ||
            this.audio.paused
          )
            return;
          target.currentTime = original.audio.currentTime;
          target.volume = 0;
          target.playbackRate = this.speed;
          await target.play();
          if (
            next.id !== track.id ||
            original !== this.active ||
            !this.wanted ||
            this.audio.paused
          ) {
            if (next === this.spare) next.reset();
            return;
          }
          if (Math.abs(target.currentTime - original.audio.currentTime) > 0.12)
            target.currentTime = original.audio.currentTime;
          // Smooth 240ms crossfade instead of hard volume snap (eliminates mid-song pop!).
          const endVol = original.audio.volume;
          this.active = next;
          this.spare = original;
          let step = 0;
          const steps = 8;
          const fadeTimer = window.setInterval(() => {
            step++;
            const t = Math.min(1, step / steps);
            if (this.active === next) next.audio.volume = endVol * t;
            original.audio.volume = endVol * (1 - t);
            if (step >= steps) {
              window.clearInterval(fadeTimer);
              original.reset();
            }
          }, 30);
        };
        if (target.readyState >= 3) void switchOver().catch(() => {});
        else
          target.addEventListener(
            "canplay",
            () => void switchOver().catch(() => {}),
            { once: true },
          );
      })
      .catch(() => {});
  }
  // On a stable stream, keep the next track in the second decoder and
  // sequentially cache the following couple of songs for instant skips.
  prepare(next: Track | undefined, following = false, later?: Track, third?: Track) {
    if (
      this.fading ||
      !this.wanted ||
      !this.sound.preload ||
      this.audio.paused ||
      (next && !isLocal(next) && (this.privateMode || dataSaver()))
    )
      return;
    if (
      (this.spare.id === this.active.id && this.audio.duration - this.audio.currentTime > 24) ||
      (this.active.format === "normal" && this.sound.quality === "auto" &&
        !this.active.cached && !this.upgraded && this.audio.duration - this.audio.currentTime > 35)
    )
      return;
    if (!next || next.id === this.active.id) {
      this.cancelLookahead();
      if (this.spare.id) this.spare.reset();
      return;
    }
    const remaining =
      (this.audio.duration - this.audio.currentTime) / this.audio.playbackRate;
    const spare = this.spare;
    if (spare.id !== next.id) {
      this.cancelLookahead();
      const quality = this.sound.quality;
      if ((quality === "saver" || quality === "flac" || automatic() === "saver") &&
          remaining > Math.max(5, this.sound.crossfade + 7)) return;
      const owner = this.owner;
      const controller = this.lookahead = new AbortController();
      // Sequential lookahead runs on DeviceAudio's isolated low-priority warmPool so
      // active playback is never starved while preserving the full four-song cache.
      const queueAhead = [later, third].filter((t): t is Track => !!t && !isLocal(t));
      this.preparing = spare
        .load(next, owner, quality, true, this.cache)
        .then(() => {
          if (controller.signal.aborted || !queueAhead.length || !this.cache ||
              quality === "saver" || quality === "flac" ||
              automatic() !== "auto" || !navigator.onLine) return;
          const timer = setTimeout(async () => {
            const { signal } = controller;
            for (const song of queueAhead) {
              if (signal.aborted || this.audio.paused || this.audio.readyState < 3) return;
              try {
                if (await cachedAudio(owner, song.id, quality, false) || signal.aborted) continue;
                const { file, rate } = await fetchAudio(song.id, quality, signal, true, {
                  title: song.title,
                  artist: song.artist,
                  duration: song.duration,
                });
                if (!signal.aborted) await retain(owner, song, quality, file, rate, false);
              } catch { /* Optional ahead-of-queue cache. Play normally on a miss. */ }
            }
          }, 500);
          controller.signal.addEventListener("abort", () => clearTimeout(timer), {once:true});
        })
        .catch(() => {
          /* Retry when played. */
        });
      return;
    }
    if (
      following ||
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
  async command(
    state: Playback,
    change: Partial<Playback>,
    owner: string,
    force = false,
  ) {
    const task = ++this.generation;
    this.wanted = state.playing;
    this.owner = owner;
    const id = state.track.id;
    this.targetVolume = Math.max(0, Math.min(1, state.volume / 100));
    const useNative =
      hasNativePlayer() &&
      !needsDsp(this.sound) &&
      !isLocal(state.track) &&
      !id.startsWith("lc_") &&
      this.sound.quality !== "flac" &&
      navigator.onLine;
    if (useNative) {
      const switchingFromDeck = !this.nativeActive;
      const changed = force || switchingFromDeck || id !== this.nativeId;
      if (switchingFromDeck) {
        this.active.reset();
        this.spare.reset();
      }
      this.nativeActive = true;
      this.nativeTrack = state.track;
      this.nativeId = id;
      this.speed = state.speed;
      if (changed) {
        this.pausedAt = 0;
        this.cancelLookahead();
        this.nativeDur = state.track.duration || 0;
        this.lastPosition = state.position;
        clearTimeout(this.watchdog);
        this.watchdog = undefined;
        this.waiting(state.playing);
        const enc = getCanonicalFastPathByTrack(state.track.title, state.track.artist)?.encUrl || "";
        const format = this.sound.quality === "auto" ? automatic() : this.sound.quality;
        sendNative({
          action: "load",
          id,
          title: state.track.title.slice(0, 200),
          artist: state.track.artist.slice(0, 120),
          duration: state.track.duration || 0,
          enc,
          format,
          position: state.position,
          playing: state.playing,
          volume: this.targetVolume,
          speed: state.speed,
        });
      } else {
        if (change.volume !== undefined) sendNative({ action: "volume", volume: this.targetVolume });
        if (change.speed !== undefined) sendNative({ action: "speed", speed: state.speed });
        if (change.position !== undefined) {
          this.lastPosition = state.position;
          sendNative({ action: "seek", position: state.position });
        }
        if (change.playing !== undefined) {
          if (state.playing) {
            this.pausedAt = 0;
            sendNative({ action: "play" });
          } else {
            if (!this.pausedAt) this.pausedAt = Date.now();
            this.waiting(false);
            sendNative({ action: "pause" });
          }
        }
      }
      return;
    }
    if (this.nativeActive) {
      this.nativeActive = false;
      this.nativeId = "";
      this.nativeTrack = undefined;
      sendNative({ action: "stop" });
      if (change.position === undefined && this.lastPosition > 0) {
        change = { ...change, position: this.lastPosition };
      }
    }
    if (state.playing) this.resumeContext();
    const changed =
      force || id !== this.active.id || !this.audio.hasAttribute("src");
    if (
      changed ||
      !state.playing ||
      change.position !== undefined ||
      change.speed !== undefined
    )
      this.endFade();
    if (changed) {
      this.pausedAt = 0;
      this.cancelLookahead();
      this.upgraded = false;
      this.quiet = 0;
      this.recoveryStep = 0;
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
      this.waiting(state.playing);
      if (
        !force &&
        id === this.spare.id &&
        !this.spare.pending &&
        this.spare.audio.hasAttribute("src") &&
        !this.spare.audio.error
      ) {
        [this.active, this.spare] = [this.spare, this.active];
        if (this.transition) {
          this.fading = true;
          this.spare.ramp(1, 0, this.transition, this.sound.equalPower);
          this.active.ramp(0, 1, this.transition, this.sound.equalPower);
        } else this.spare.reset();
      } else {
        this.spare.reset();
        await this.active.load(
          state.track,
          owner,
          this.sound.quality,
          false,
          this.cache,
          force,
        );
        if (task !== this.generation) return;
      }
    }
    const audio = this.audio;
    this.targetVolume = Math.max(0, Math.min(1, state.volume / 100));
    const appliedVol = this.ctx ? this.targetVolume : this.targetVolume * this.duckFactor;
    if (this.fading && Math.abs(this.spare.audio.volume - appliedVol) > 0.001)
      this.spare.audio.volume = appliedVol;
    if (Math.abs(audio.volume - appliedVol) > 0.001)
      audio.volume = appliedVol;
    this.speed = state.speed;
    if (audio.playbackRate !== state.speed)
      audio.playbackRate = state.speed;
    if (change.position !== undefined || changed) {
      if (!changed) {
        this.recoveryStep = 0;
        clearTimeout(this.seekWatchdog);
        this.seekWatchdog = undefined;
      }
      this.lastPosition = state.position;
      // Instant RAM seek when the full song blob is ready!
      if (!changed && this.active.swapToReadyBlob(state.position)) {
        if (state.playing) this.waiting(true);
      } else {
        this.active.seekTo(state.position);
      }
    }
    if (!state.playing) {
      if (!this.pausedAt) this.pausedAt = Date.now();
      audio.pause();
      this.waiting(false);
      return;
    }
    // Proactively rescue stale/dropped HTTP sockets when resuming after a pause (>12s)
    // or when the element already errored / reset while paused.
    const stalePause = !changed && !isLocal(state.track) && (
      !!audio.error ||
      audio.readyState === 0 ||
      (this.pausedAt > 0 && Date.now() - this.pausedAt > 12_000)
    );
    this.pausedAt = 0;
    if (stalePause) {
      const resumePos = state.position || audio.currentTime || this.lastPosition;
      if (this.active.swapToReadyBlob(resumePos)) {
        this.waiting(true);
      } else if (this.sound.quality !== "flac") {
        const format = this.active.format === "auto" ? automatic() : this.active.format;
        this.active.releaseBlob();
        audio.src = audioURL(state.track.id, format, true, {
          title: state.track.title,
          artist: state.track.artist,
          duration: state.track.duration,
        });
        if (resumePos > 0) this.active.seekTo(resumePos);
        this.waiting(true);
      }
    }
    if (audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) this.waiting(true);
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
    this.pausedAt = 0;
    this.cancelLookahead();
    this.blobRecovery?.abort();
    clearTimeout(this.seekWatchdog);
    this.seekWatchdog = undefined;
    this.generation++;
    this.wanted = false;
    this.fading = false;
    if (this.nativeActive) {
      this.nativeActive = false;
      this.nativeId = "";
      this.nativeTrack = undefined;
      sendNative({ action: "stop" });
    }
    this.waiting(false);
    this.active.reset();
    this.spare.reset();
  }
  destroy() {
    this.stop();
    if (this.nativeHandler) {
      window.removeEventListener("avren-native", this.nativeHandler);
      this.nativeHandler = undefined;
    }
    if (this.ctx) void this.ctx.close();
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

// Playlist IDs must be portable. Keep filenames, file handles and embedded
// artwork in this device's per-owner store, out of the library sync payload.
let localIndex: { owner: string; ids: Map<string, string> } | undefined;
export async function indexLocalTracks(owner: string) {
  const ids = new Map<string, string>();
  const tracks = (await files(owner, "all")).map(({ track }) => {
    const id = clientSyntheticId("lc", canonicalKey(track.title, track.artist) + "|" + track.duration);
    ids.set(id, track.id);
    return {
      id, title: track.title.slice(0, 200), artist: track.artist.slice(0, 120),
      duration: track.duration, album: track.album?.slice(0, 200), coverUrl: "/art/records.jpg",
    };
  });
  localIndex = { owner, ids };
  return { ...localIndex, tracks };
}
