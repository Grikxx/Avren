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
import { nativeSession } from "./android-session";
import { clientSyntheticId, hasLocalMetaBridge } from "./device-meta";
import { playbackVideo } from "./device-import";
import { canonicalKey } from "./canonical";
import { directVideo, rankSources, sourcesOf } from "./recordings";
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

class Deck {
  readonly audio = new Audio();
  readonly analyser: AnalyserNode;
  readonly level: GainNode;
  readonly fade: GainNode;
  id = "";
  track?: Track;
  // The row retains the library ID while the audio request can use a faster copy.
  private streamTrack?: Track;
  private remaining: Track[] = [];
  startedAt = 0;
  // The queue, library and local cache always use id. Only the media
  // requests for a replacement upload use its separate video ID.
  videoId?: string;
  videoLookup?: Promise<string | undefined>;
  private url = "";
  private abort = new AbortController();
  format: Quality = "auto";
  private skipSource?: string;
  private refreshed = false;
  cached = false;
  pending = false;
  private stored = false;
  private loadId = 0;
  pendingSeek?: number;
  readyBlob?: Blob;
  private energy = 0;
  private readings = 0;
  private samples = new Float32Array(2048);
  constructor(ctx: AudioContext, output: AudioNode) {
    if (browserBridge()) this.audio.crossOrigin = "anonymous";
    this.analyser = ctx.createAnalyser();
    this.level = ctx.createGain();
    this.fade = ctx.createGain();
    this.fade.connect(output);
  }
  // WebView can use its buffered media renderer until a DSP feature is
  // enabled. A media element can only be attached to Web Audio once.
  private source?: MediaElementAudioSourceNode;
  attach(ctx: AudioContext) {
    if (this.source) return;
    this.source = ctx.createMediaElementSource(this.audio);
    this.source
      .connect(this.analyser)
      .connect(this.level)
      .connect(this.fade);
  }
  reset() {
    this.loadId++;
    this.abort.abort();
    this.abort = new AbortController();
    this.cached = this.stored = this.pending = false;
    this.pendingSeek = undefined;
    this.readyBlob = undefined;
    this.skipSource = undefined;
    this.refreshed = false;
    this.id = "";
    this.videoId = undefined;
    this.videoLookup = undefined;
    this.track = this.streamTrack = undefined;
    this.remaining = [];
    this.startedAt = 0;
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
  // Switch a live HTTP stream to the already-downloaded full Blob so seeking
  // happens in RAM (~1ms) with zero network Range stalls on WebView/Electron.
  swapToReadyBlob(position: number) {
    if (!this.readyBlob || this.cached) return false;
    const blob = this.readyBlob;
    this.readyBlob = undefined;
    this.cached = true;
    this.pendingSeek = Math.max(0, position);
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.audio.src = this.url;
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
  get mediaId() { return this.videoId ?? this.streamTrack?.id ?? this.id; }
  tryAnotherSource() {
    const next = this.remaining.shift();
    if (!next) return false;
    this.streamTrack = next;
    this.videoId = undefined;
    this.videoLookup = undefined;
    this.releaseBlob();
    this.stream(this.format, false, next.id.startsWith("sv_") ? undefined : "saavn");
    return true;
  }
  stream(format: string, refresh: boolean, skipSource?: string) {
    if (this.stored) {
      this.abort.abort();
      this.abort = new AbortController();
      this.stored = false;
    }
    this.skipSource = this.track?.requestedVideo ? directVideo : skipSource;
    this.refreshed = refresh;
    this.startedAt = performance.now();
    this.audio.src = audioURL(this.mediaId, format, refresh, this.hint());
  }
  lookForVideo() {
    const track = this.track;
    if (this.videoLookup || !track || track.requestedVideo || !navigator.onLine ||
        !(hasLocalMetaBridge() || browserBridge())) return;
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(17000)]);
    // The device metadata bridge can time out independently of playback.
    // Share one deadline across both attempts. A valid empty result is final.
    this.videoLookup = playbackVideo(track, signal).catch(() => {
      if (!signal.aborted && navigator.onLine)
        return playbackVideo(track, signal).catch(() => undefined);
    });
  }
  hint() {
    return {
      title: this.streamTrack?.title ?? this.track?.title,
      artist: this.streamTrack?.artist ?? this.track?.artist,
      duration: this.streamTrack?.duration ?? this.track?.duration,
      skipSource: this.track?.requestedVideo ? directVideo : this.skipSource,
      // The background copy should reuse the resolved source. Do not
      // reintroduce the stale URL or force another lookup for that copy.
      encUrl: this.refreshed ? "" : undefined,
    };
  }
  async load(
    t: Track,
    owner: string,
    quality: Quality,
    preload: boolean,
    cache: boolean,
    forceStream = false,
    fresh = false,
    starts?: ReadonlyMap<string, number>,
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
      const choices = rankSources(sourcesOf(t), { starts });
      const ordered = choices.filter(copy => !isLocal(copy));
      for (const local of choices.filter(isLocal)) {
        const item = await files(owner, "get", local.id).catch(() => undefined);
        if (signal.aborted) return;
        if (!item) continue;
        this.cached = true;
        this.streamTrack = local;
        this.remaining = ordered;
        this.audio.src = this.url = URL.createObjectURL(item.file);
        return;
      }
      if (!ordered.length) throw new Error("Missing file");
      // A generic cache entry for this ID may contain a different provider.
      // An explicit video request must resolve the selected upload itself.
      if (t.requestedVideo) {
        this.streamTrack = t;
        this.stream(this.format, fresh, directVideo);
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
        ordered[0]!.id,
        quality,
        cache && !preload,
        !navigator.onLine,
        ordered.slice(1).map(item => item.id),
      ).catch(() => undefined);
      if (signal.aborted) return;
      if (
        copy &&
        (!forceStream || quality === "auto" || copy.info.quality === quality)
      ) {
        this.cached = true;
        this.streamTrack = copy.info.track;
        this.remaining = ordered.filter(item => item.id !== copy.info.track.id);
        this.format = copy.info.quality;
        this.audio.src = this.url = URL.createObjectURL(copy.file);
        return;
      }
      this.streamTrack = ordered[0];
      this.remaining = ordered.slice(1);
      if (
        preload &&
        cache &&
        quality !== "saver" &&
        quality !== "flac" &&
        !dataSaver()
      ) {
        // A single full fetch supplies the warm deck and future replays.
        const { file, rate } = await fetchAudio(
          owner,
          this.mediaId,
          this.format,
          signal,
          true,
          this.hint(),
        );
        if (signal.aborted) return;
        this.cached = true;
        this.audio.src = this.url = URL.createObjectURL(file);
        void retain(owner, t, this.format, file, rate, false).catch(() => {});
      } else this.stream(this.format, fresh);
    } finally {
      if (this.loadId === token) this.pending = false;
    }
  }
  bufferedSeconds() {
    const a = this.audio;
    for (let i = 0; i < a.buffered.length; i++)
      if (a.buffered.start(i) <= a.currentTime && a.buffered.end(i) >= a.currentTime)
        return a.buffered.end(i) - a.currentTime;
    return 0;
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
    const ahead = this.bufferedSeconds();
    if (ahead < Math.min(12, a.duration - a.currentTime - 0.1)) return;
    this.stored = true;
    const quality = this.format;
    const { signal } = this.abort;
    void fetchAudio(owner, this.mediaId, quality, signal, true, this.hint())
      .then(({ file, rate }) => {
        if (!signal.aborted) {
          this.readyBlob = file;
          return retain(owner, track, quality, file, rate, false);
        }
      })
      .catch(() => {});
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
  ramp(from: number, to: number, duration: number, equalPower = true) {
    const gain = this.fade.gain;
    const now = this.fade.context.currentTime;
    gain.cancelScheduledValues(now);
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
  readonly context = new AudioContext({ latencyHint: "playback" });
  private routed = false;
  get usingEffects() { return this.routed; }
  resumeContext() {
    if (this.routed && this.context.state !== "running") void this.context.resume().catch(() => {});
  }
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
  private preparing?: Promise<void>;
  private starts = new Map<string, number>();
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
  privacy(value: boolean) {
    if (value) {
      this.starts.clear();
      this.cancelLookahead();
    }
    if (value && !this.fading) this.spare.reset();
    this.privateMode = value;
  }
  remember(track: Track) {
    if (
      this.sound.cache &&
      !track.requestedVideo &&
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
  private pausedAt = 0;
  private recoveryStep = 0;
  private lastPosition = 0;
  private lastRecoveryAt = 0;
  private owner = "";
  private watchdog?: number;
  private seekWatchdog?: number;
  private progressCheck?: number;
  private progressEpoch = 0;
  private progressCount = 0;
  private advancedAt = -Infinity;
  private retryTimer?: number;
  private offlineWait?: AbortController;
  private blobRecovery?: AbortController;
  get audio() {
    return this.active.audio;
  }
  private canAdvance() {
    const a = this.audio;
    return this.wanted && !a.paused && !a.seeking && !a.ended && !a.error &&
      a.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && this.active.pendingSeek === undefined &&
      (!this.routed || this.context.state === "running");
  }
  // A seek, focus event or resolved play() must never renew the service's
  // playback lease. Only samples from the advancing decoder increment this.
  get playbackSample() {
    return {
      progress: this.progressCount,
      advancing: this.canAdvance() && performance.now() - this.advancedAt < 2200,
      position: this.audio.currentTime,
    };
  }
  constructor(
    onProgress: (value: number, duration: number) => void,
    private onEnd: () => void,
    private onError: () => void,
    private buffering: (busy: boolean) => void,
    private interrupted: () => void,
  ) {
    const ctx = this.context;
    if (nativeSession()) void ctx.suspend();
    let node: AudioNode = this.preamp;
    for (const filter of this.filters) node = node.connect(filter);
    node.connect(this.compressor).connect(this.pan);
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.18;
    this.compressor.connect(delay).connect(this.wet).connect(this.pan);
    const oscillator = ctx.createOscillator();
    oscillator.frequency.value = 0.09;
    oscillator.connect(this.motion).connect(this.pan.pan);
    this.motion.gain.value = this.wet.gain.value = 0;
    oscillator.start();
    this.analyser.fftSize = 512;
    this.pan.connect(this.analyser).connect(ctx.destination);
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
          a.seeking ||
          deck.pendingSeek !== undefined
        )
          return;
        if (!this.canAdvance() || a.currentTime <= this.lastPosition + .001) return;
        this.checkProgress();
        this.advancing(deck);
        if (this.recoveryStep && Date.now() - this.lastRecoveryAt > 3000)
          this.recoveryStep = 0;
        this.quiet = deck.measure(this.sound.normalize, this.sound.skip)
          ? this.quiet + 1
          : 0;
        const speed = this.sound.skip && this.quiet >= 2 ? 4 : this.speed;
        if (a.playbackRate !== speed) a.playbackRate = speed;
        this.lastPosition = a.currentTime;
        onProgress(a.currentTime, a.duration);
      };
      a.onended = () => {
        if (current() && a.ended && this.wanted) this.onEnd();
        else if (deck === this.spare && this.fading) this.endFade();
      };
      a.onseeking = () => {
        if (!current() || !this.wanted) return;
        clearTimeout(this.progressCheck);
        this.progressCheck = undefined;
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
        this.blobRecovery?.abort();
        clearTimeout(this.seekWatchdog);
        this.seekWatchdog = undefined;
        if (this.wanted) this.lastPosition = a.currentTime;
        // Chromium/WebView can leave the element paused or context suspended after seek.
        if (this.wanted) {
          this.resumeContext();
          this.checkProgress();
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
        if (this.wanted && a.paused && !a.ended && !a.error) {
          const token = this.generation;
          void a.play().catch(() => {
            if (token === this.generation && a.error) this.recover();
          });
        }
      };
      a.onwaiting = () => {
        if (current() && this.wanted && (!a.paused || a.readyState < 2)) this.waiting(true);
      };
      a.onstalled = () => {
        if (current() && this.wanted && !a.paused && a.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)
          this.waiting(true);
      };
      a.onplaying = () => {
        if (!current() || !this.wanted || a.paused) return;
        clearTimeout(this.seekWatchdog);
        this.seekWatchdog = undefined;
        this.cancelRetry();
        this.resumeContext();
        // A WebView can emit playing with a frozen clock on wake. Check
        // promptly instead of waiting for the next coarse timeupdate.
        const before = a.currentTime;
        const source = a.src;
        const epoch = this.progressEpoch;
        window.setTimeout(() => {
          if (epoch === this.progressEpoch && current() && this.canAdvance() &&
              source === a.src && a.currentTime > before + .001) this.advancing(deck);
        }, 60);
        this.checkProgress();
      };
      a.onpause = () => {
        // Android can pause the element for a call or another audio app.
        // Do not turn a source change, seek or normal track end into a pause.
        if (!current() || !this.wanted || !a.paused || a.error || a.ended || a.seeking) return;
        if (a.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) this.waiting(true);
        else if (nativeSession()) this.interrupted();
      };
      a.onerror = () => {
        if (current() && a.error && this.wanted) this.recover();
      };
    }
  }
  private advancing(deck: Deck) {
    this.progressCount++;
    this.advancedAt = performance.now();
    if (deck.startedAt && !deck.cached && !this.privateMode) {
      if (this.starts.size >= 128) this.starts.delete(this.starts.keys().next().value!);
      this.starts.set(deck.mediaId, performance.now() - deck.startedAt);
    }
    deck.startedAt = 0;
    if (this.watchdog !== undefined) this.waiting(false);
  }
  // Some WebViews freeze the playback clock without raising an error, even
  // after play() resolves. Check only a started track and never fight a pause.
  private checkProgress(resuming = false) {
    if (this.progressCheck !== undefined || !this.wanted) return;
    const deck = this.active;
    const audio = deck.audio;
    const source = audio.src;
    const before = audio.currentTime;
    this.progressCheck = window.setTimeout(() => {
      this.progressCheck = undefined;
      if (!this.wanted || this.active !== deck || audio.src !== source ||
          audio.ended || audio.seeking || audio.error || deck.pending) return;
      if ((audio.currentTime - before < .03 || !this.canAdvance()) &&
          (resuming || !audio.paused || audio.readyState < 2)) {
        this.resumeContext();
        // A background play() can stay pending even with a full buffer.
        // There may be no playing, waiting or error event in this case.
        if (resuming && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
          if (deck.cached || deck.id.startsWith("file:")) {
            // Reset a stuck decoder in place, keeping the same local URL.
            // Invalidate the pending play() before load() aborts it.
            const token = ++this.generation;
            deck.pendingSeek = this.lastPosition;
            audio.load();
            audio.playbackRate = this.speed;
            void audio.play().catch(() => {
              if (token === this.generation && audio.error) this.recover();
            });
          } else return this.recover();
        }
        this.waiting(true);
        if (deck.readyBlob && !deck.cached) this.recover();
      } else if (!audio.paused) {
        if (audio.currentTime > before) this.advancing(deck);
        this.checkProgress();
      }
    }, 2200);
  }
  private cancelRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.offlineWait?.abort();
    this.offlineWait = undefined;
  }
  private waiting(value: boolean, timeoutMs?: number) {
    if (value || !this.wanted) {
      this.progressEpoch++;
      this.advancedAt = -Infinity;
    }
    // Repeated waiting events and container retries share one deadline.
    // Otherwise a server that never sends audio can reset the timer forever.
    if (!value) {
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
    } else if (this.watchdog === undefined) {
      this.watchdog = window.setTimeout(() => {
        this.watchdog = undefined;
        if (!this.wanted) return;
        if (this.active.id && !this.active.id.startsWith("file:") && this.sound.quality !== "flac") {
          this.recover();
        } else {
          this.stop();
          this.onError();
        }
      }, timeoutMs ?? (this.lastPosition > .3 && this.audio.readyState >= 1 && !this.audio.seeking
        ? (this.active.readyBlob ? 350 : 4800) : 19000));
    }
    this.buffering(value);
  }
  private async rescueSeek(fallback = () => this.recover()) {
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
      try {
        const format = deck.format === "auto" ? automatic() : deck.format;
        const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(16000)]);
        const { file } = await fetchAudio(this.owner, deck.mediaId, format, signal, true, deck.hint(), true);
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
    fallback();
  }
  private recover() {
    const deck = this.active;
    if (!deck.id || !this.wanted || this.retryTimer !== undefined) return;
    clearTimeout(this.progressCheck);
    this.progressCheck = undefined;
    clearTimeout(this.seekWatchdog);
    this.seekWatchdog = undefined;
    this.blobRecovery?.abort();
    this.generation++;
    this.endFade();
    const id = deck.id;
    const inSong = this.lastPosition > .3;
    if (!inSong && !this.privateMode && navigator.onLine) {
      if (this.starts.size >= 128) this.starts.delete(this.starts.keys().next().value!);
      this.starts.set(deck.mediaId, Infinity);
    }
    if (!inSong && navigator.onLine && this.sound.quality !== "flac" && deck.tryAnotherSource()) {
      this.waiting(true);
      const token = this.generation;
      void deck.audio.play().catch(() => {
        if (this.generation === token && this.wanted && deck.audio.error) this.recover();
      });
      return;
    }
    const isSynthetic = /^(?:sv|au|dz|lc|ar)_/.test(deck.mediaId);
    const maxSteps = deck.track?.requestedVideo ? 1 : !isSynthetic || inSong ? 3 : 1;
    // A network transition can fail every immediate retry. Keep the play
    // intent and seek position for one bounded offline window.
    if (inSong && !navigator.onLine && !deck.readyBlob && !id.startsWith("file:") &&
        this.sound.quality !== "flac" && !this.offlineWait) {
      this.waiting(true);
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
      const offline = this.offlineWait = new AbortController();
      const retry = () => {
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        offline.abort();
        if (this.wanted && deck === this.active && deck.id === id) this.recover();
      };
      window.addEventListener("online", retry, { once:true, signal:offline.signal });
      this.retryTimer = window.setTimeout(retry, 45000);
      return;
    }
    if (
      this.wanted &&
      !id.startsWith("file:") &&
      this.recoveryStep < maxSteps &&
      this.sound.quality !== "flac"
    ) {
      // Step 1: reconnect on a fresh byte range / refreshed URL with the SAME
      // source so seeks recover cleanly for JioSaavn and synthetic IDs too.
      // Step 2 (non-synthetic only): fall back to the alternate container/source.
      const step = ++this.recoveryStep;
      this.lastRecoveryAt = Date.now();
      const position = this.lastPosition || deck.audio.currentTime || 0;
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
      this.waiting(true);
      if (deck.swapToReadyBlob(position)) {
        this.recoveryStep--;
        const token = this.generation;
        void deck.audio.play().catch(() => {
          if (this.generation === token && this.wanted) this.recover();
        });
        return;
      }
      const reconnect = () => this.reconnect(deck, position, step, isSynthetic);
      // A receiving device can fail a mid-song range request immediately,
      // before the seek watchdog fires. After one fresh stream, try a single
      // complete read and seek locally, keeping the requested timestamp.
      if (inSong && step === 2 && !deck.cached && navigator.onLine && !dataSaver()) {
        void this.rescueSeek(reconnect);
        return;
      }
      if (inSong && step > 1) {
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = undefined;
          if (this.wanted && deck === this.active && deck.id === id) reconnect();
        }, step === 2 ? 800 : 2200);
      } else reconnect();
    } else {
      this.stop();
      this.onError();
    }
  }
  private async reconnect(deck: Deck, position: number, step: number, isSynthetic: boolean) {
    // Look up an artist upload alongside the normal refresh. Only switch
    // after the refresh fails. Pausing or changing tracks cancels the switch.
    if (step === 2 && deck.videoLookup && !deck.videoId) {
      const token = this.generation;
      const replacement = await deck.videoLookup;
      if (token !== this.generation || !this.wanted || deck !== this.active) return;
      deck.videoLookup = undefined;
      if (replacement) {
        deck.videoId = replacement;
        // If this upload also fails, retain both original recovery attempts.
        this.recoveryStep--;
      }
    } else if (step > 1) deck.videoId = undefined;
    deck.releaseBlob();
    if (deck.videoId || (step === 3 && !isSynthetic)) {
      // Skip previous metadata winners and mirrors for this exact upload.
      // Keep the original ID as the final attempt if the replacement fails.
      deck.format = this.sound.quality === "auto" ? automatic() : this.sound.quality;
      deck.stream(deck.format, true, "saavn,audius,archive,piped");
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
      // The device has 30s to resolve the upload. Allow time for the first bytes too.
      this.waiting(true, 40000);
    } else if (step === 1 || isSynthetic) {
      // Start a new resource before changing bitrate. A Range request
      // for the old encoding must never receive different encoded bytes.
      const lowerRate = nativeSession() && ["high", "auto", "best"].includes(deck.format);
      const format = lowerRate ? "normal" : deck.format === "auto" ? automatic() : deck.format;
      deck.format = format;
      deck.stream(format, true);
      if (!isSynthetic) deck.lookForVideo();
    } else {
      const webm = deck.audio.canPlayType('audio/webm; codecs="opus"');
      deck.format =
        webm && !["best", "normal"].includes(deck.format) ? "best" : "high";
      deck.stream(deck.format === "best" ? "webm" : "m4a", true, "saavn");
    }
    deck.seekTo(position);
    deck.audio.playbackRate = this.speed;
    // Do NOT call deck.audio.load() here — assigning src already initiates load,
    // and load() cancels pending seek state on some Blink/WebView builds.
    const token = this.generation;
    void deck.audio.play().catch(() => {
      if (token === this.generation && deck.audio.error) this.recover();
    });
  }
  volume(value: number) {
    this.active.audio.volume = value;
    if (this.fading) this.spare.audio.volume = value;
  }
  private endFade() {
    if (!this.fading) return;
    this.fading = false;
    this.spare.reset();
    const gain = this.active.fade.gain;
    const now = this.context.currentTime;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
    else gain.cancelScheduledValues(now);
    gain.linearRampToValueAtTime(1, now + 0.01);
  }
  settings(sound: Sound) {
    if (!this.routed && (!nativeSession() || sound.eq.some(Boolean) || sound.preamp ||
        sound.orbit || sound.echo || sound.compression || sound.balance || sound.crossfade ||
        sound.normalize || sound.skip)) {
      this.active.attach(this.context);
      this.spare.attach(this.context);
      this.routed = true;
      if (this.wanted) this.resumeContext();
    }
    // Leave room for positive preamp, overlapping decks and the delayed wet signal.
    const boost = sound.headroom
      ? Math.max(0, sound.preamp) + Math.max(0, ...sound.eq) +
        (sound.echo ? 20 * Math.log10(1.25) : 0) +
        (sound.crossfade && sound.equalPower ? 10 * Math.log10(2) : 0)
      : 0;
    this.preamp.gain.setTargetAtTime(
      10 ** ((sound.preamp - boost) / 20),
      this.context.currentTime,
      0.02,
    );
    const smooth = (param: AudioParam, value: number) => {
      const now = this.context.currentTime;
      param.cancelScheduledValues(now);
      param.setTargetAtTime(value, now, 0.025);
    };
    this.filters.forEach((f, i) => smooth(f.gain, sound.eq[i] ?? 0));
    smooth(this.motion.gain, sound.orbit ? 0.87 : 0);
    smooth(this.wet.gain, sound.echo ? 0.25 : 0);
    this.compressor.threshold.value = -20;
    smooth(this.compressor.ratio, sound.compression ? 4 : 1);
    smooth(this.pan.pan, sound.balance / 100);
    for (const deck of [this.active, this.spare]) {
      deck.audio.preservesPitch = sound.lock;
      if (!sound.normalize)
        deck.level.gain.setTargetAtTime(1, this.context.currentTime, 0.05);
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
    if (
      nativeSession() ||
      this.upgraded ||
      this.fading ||
      this.sound.quality !== "auto" ||
      this.active.cached ||
      this.active.videoId ||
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
          target.volume = original.audio.volume;
          this.active = next;
          this.spare = original;
          original.reset();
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
      (!nativeSession() && this.active.format === "normal" && this.sound.quality === "auto" &&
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
      if (!this.active.cached && remaining > this.sound.crossfade + 6 &&
          this.active.bufferedSeconds() < Math.min(8, remaining - 0.1)) return;
      this.cancelLookahead();
      const quality = this.sound.quality;
      if ((quality === "saver" || quality === "flac" || automatic() === "saver") &&
          remaining > Math.max(5, this.sound.crossfade + 7)) return;
      const owner = this.owner;
      const controller = this.lookahead = new AbortController();
      const queueAhead = [later, third].filter((t): t is Track => !!t && !isLocal(t) && !t.requestedVideo);
      this.preparing = spare
        .load(next, owner, quality, true, this.cache, false, false, this.starts)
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
                const { file, rate } = await fetchAudio(owner, song.id, quality, signal, true, {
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
    const resuming = state.playing && !this.wanted;
    const idle = resuming && this.pausedAt > 0 && Date.now() - this.pausedAt >= 60000;
    if (resuming) this.recoveryStep = 0;
    if (!state.playing && this.wanted) this.pausedAt = Date.now();
    if (state.playing) this.pausedAt = 0;
    this.wanted = state.playing;
    if (this.owner !== owner) this.starts.clear();
    this.owner = owner;
    if (state.playing) this.resumeContext();
    if (!state.playing || change.position !== undefined || change.track || force) {
      this.cancelRetry();
      clearTimeout(this.progressCheck);
      this.progressCheck = undefined;
      this.blobRecovery?.abort();
      clearTimeout(this.seekWatchdog);
      this.seekWatchdog = undefined;
    }
    const id = state.track.id;
    // Keep complete files and buffered audio. After a long pause do not
    // depend on an idle HTTP connection for the next byte.
    const staleStream = idle && id === this.active.id && !this.active.cached &&
      !this.active.readyBlob && !isLocal(state.track) && navigator.onLine &&
      this.active.bufferedSeconds() < 1;
    const pinChanged = !!state.track.requestedVideo !== !!this.active.track?.requestedVideo;
    const changed = force || pinChanged || staleStream || id !== this.active.id || !this.audio.hasAttribute("src");
    if (
      changed ||
      !state.playing ||
      change.position !== undefined ||
      change.speed !== undefined
    )
      this.endFade();
    if (changed) {
      this.lastPosition = state.position;
      this.cancelLookahead();
      this.upgraded = false;
      this.quiet = 0;
      this.recoveryStep = 0;
      clearTimeout(this.watchdog);
      this.watchdog = undefined;
      this.waiting(state.playing);
      const matchesSpare = !!state.track.requestedVideo === !!this.spare.track?.requestedVideo &&
        (id === this.spare.id || sourcesOf(state.track).some(t => t.id === this.spare.id));
      if (!force && matchesSpare && this.spare.pending && this.preparing) {
        // Promote the existing read. A slow preload must not start a second
        // request for byte zero. Pause and a later selection still supersede it.
        this.active.reset();
        if (!state.playing) {
          this.spare.reset();
          return;
        }
        let timeout: number | undefined;
        await Promise.race([this.preparing, new Promise<void>(resolve => {
          timeout = window.setTimeout(resolve, 6000);
        })]);
        clearTimeout(timeout);
        if (task !== this.generation) return;
        if (this.spare.pending) {
          this.stop();
          throw new Error("Timed out preparing this song.");
        }
      }
      if (
        !force &&
        matchesSpare &&
        !this.spare.pending &&
        this.spare.audio.hasAttribute("src") &&
        !this.spare.audio.error
      ) {
        [this.active, this.spare] = [this.spare, this.active];
        this.active.id = id;
        this.active.track = state.track;
        this.active.startedAt = 0;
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
          // A restored queue has no live resource. On a cache miss resolve
          // from saved metadata, without a possibly expired provider URL.
          staleStream || (resuming && !change.track && !force),
          this.starts,
        );
        if (task !== this.generation) return;
      }
    }
    const audio = this.audio;
    this.volume(state.volume / 100);
    this.speed = audio.playbackRate = state.speed;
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
      audio.pause();
      this.waiting(false);
      return;
    }
    if (audio.error) {
      this.lastPosition = state.position;
      this.recoveryStep = 0;
      return this.recover();
    }
    if (!changed && resuming) {
      // pause() can stop between timeupdate events. That last fraction of a
      // second belongs to the old play, not evidence of a successful resume.
      if (!audio.seeking && this.active.pendingSeek === undefined && audio.readyState >= 1)
        this.lastPosition = audio.currentTime;
      if (idle || audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)
        this.active.swapToReadyBlob(this.lastPosition);
    }
    if (resuming || audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) this.waiting(true);
    if (!changed && resuming) this.checkProgress(true);
    try {
      await audio.play();
    } catch (e) {
      if (this.generation !== task) return;
      if (audio.error || (e instanceof DOMException && e.name === "AbortError"))
        return this.recover();
      this.stop();
      throw e;
    }
  }
  stop() {
    this.cancelRetry();
    clearTimeout(this.progressCheck);
    this.progressCheck = undefined;
    this.cancelLookahead();
    this.blobRecovery?.abort();
    clearTimeout(this.seekWatchdog);
    this.seekWatchdog = undefined;
    this.generation++;
    this.wanted = false;
    this.pausedAt = 0;
    this.fading = false;
    this.waiting(false);
    this.active.reset();
    this.spare.reset();
  }
  destroy() {
    this.stop();
    void this.context.close().catch(() => {});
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
