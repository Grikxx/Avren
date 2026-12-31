import { mediaPath } from "./music-runtime";
import { catalogSignal } from "./catalog-session";
export { browserBridge, mediaPath } from "./music-runtime";
import { getCanonicalFastPathByTrack } from "./canonical";
import type { Track } from "./catalog";
import { directVideo, usableCopy } from "./recordings";

export const qualities = {
  auto: "Automatic",
  saver: "Data saver",
  normal: "Normal",
  high: "High · AAC",
  best: "Highest available",
  flac: "Lossless · FLAC",
} as const;
export type Quality = keyof typeof qualities;
export type AudioInfo = {
  flac: boolean;
  rates: Partial<Record<Quality, { rate: number; ext: string }>>;
};
export type AudioCopy = {
  track: Track;
  quality: Quality;
  pinned: boolean;
  size: number;
  rate: number;
  hits: number;
  used: number;
};
export const cacheLimit = 128 * 1024 * 1024;
export type AudioHint = { title?: string; artist?: string; duration?: number; skipSource?: string; encUrl?: string };
export const audioURL = (id: string, format: string, refresh = false, hint?: AudioHint) => {
  const params = new URLSearchParams();
  if (format !== "auto") params.set("format", format);
  if (refresh) params.set("refresh", "1");
  if (hint?.title) params.set("title", hint.title.slice(0, 200));
  if (hint?.artist) params.set("artist", hint.artist.slice(0, 120));
  if (hint?.duration && hint.duration > 0) params.set("duration", String(Math.round(hint.duration)));
  if (hint?.skipSource) params.set("skipSource", hint.skipSource);
  // L3 Zero-Lookup Play: pass cached JioSaavn encrypted_media_url so the player
  // decrypts locally (~15ms) and hits the 320k CDN with ZERO search API call!
  if (!refresh && !hint?.skipSource?.includes("saavn")) {
    const enc = hint?.encUrl ?? (hint?.title && hint?.artist ? getCanonicalFastPathByTrack(hint.title, hint.artist)?.encUrl : undefined);
    if (enc) params.set("enc", enc);
  }
  const query = params.toString();
  return mediaPath("audio/") + encodeURIComponent(id) + (query ? "?" + query : "");
};
export function dataSaver() {
  return (
    (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection?.saveData === true
  );
}
export function automatic() {
  const network = (
    navigator as Navigator & { connection?: { effectiveType?: string } }
  ).connection;
  if (dataSaver() || network?.effectiveType?.includes("2g")) return "saver";
  return network?.effectiveType === "3g" ? "normal" : "auto";
}
export const sizeLabel = (bytes: number) =>
  (bytes / (1024 * 1024)).toFixed(1) + " MB";

// Keep the list cheap to read even when the user has hundreds of full albums.
function store<T>(
  owner: string,
  write: boolean,
  run: (
    meta: IDBObjectStore,
    bytes: IDBObjectStore,
    done: (value: T) => void,
  ) => void,
) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open("avren-copies-" + owner, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("metadata");
      open.result.createObjectStore("audio");
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(
        ["metadata", "audio"],
        write ? "readwrite" : "readonly",
      );
      let result: T;
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
      run(tx.objectStore("metadata"), tx.objectStore("audio"), (value) => {
        result = value;
      });
    };
  });
}
export function copies(owner: string) {
  return store<AudioCopy[]>(owner, false, (meta, _bytes, done) => {
    const req = meta.getAll();
    req.onsuccess = () => done(req.result);
  });
}
export function cachedAudio(
  owner: string,
  id: string,
  quality: Quality,
  touch: boolean,
  allowAny = false,
  aliases: readonly string[] = [],
) {
  return store<{ file: Blob; info: AudioCopy } | undefined>(
    owner,
    touch,
    (meta, bytes, done) => {
      // Resolve all matching IDs in one transaction. Read bytes only for a usable copy.
      const ids = [id, ...aliases];
      function read(index: number) {
        const key = ids[index];
        if (!key) return;
        const req = meta.get(key);
        req.onsuccess = () => {
          const info: AudioCopy | undefined = req.result;
          if (!info || !usableCopy(info, quality, allowAny)) return read(index + 1);
          const media = bytes.get(key);
          media.onsuccess = () => {
            if (!media.result?.size) return read(index + 1);
            if (touch) {
              info.hits++;
              info.used = Date.now();
              meta.put(info, key);
            }
            done({ file: media.result, info });
          };
        };
      }
      read(0);
    },
  );
}
export function discard(owner: string, id?: string) {
  return store<void>(owner, true, (meta, bytes) => {
    const req = meta.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (id ? cursor.key === id : !cursor.value.pinned) {
        bytes.delete(cursor.key);
        cursor.delete();
      }
      cursor.continue();
    };
  });
}

export function evictable(rows: AudioCopy[], extra: number, now: number) {
  const cache = rows.filter((row) => !row.pinned);
  let total = cache.reduce((sum, r) => sum + r.size, extra);
  const evict: string[] = [];
  // A replay buys one day of preference, decaying with time since last use.
  const score = (r: AudioCopy) =>
    Math.min(r.hits, 10) - (now - r.used) / 86400000;
  for (const row of cache.sort((a, b) => score(a) - score(b))) {
    if (total <= cacheLimit) break;
    evict.push(row.track.id);
    total -= row.size;
  }
  return evict;
}
export function retain(
  owner: string,
  track: Track,
  quality: Quality,
  file: Blob,
  rate: number,
  pinned: boolean,
) {
  if (!pinned && file.size > cacheLimit) return Promise.resolve();
  return store<void>(owner, true, (meta, bytes) => {
    const req = meta.getAll();
    req.onsuccess = () => {
      const rows: AudioCopy[] = req.result;
      const previous = rows.find((r) => r.track.id === track.id);
      if (previous?.pinned && !pinned) return;
      const used = Date.now();
      const info: AudioCopy = {
        track,
        quality,
        pinned,
        rate,
        size: file.size,
        used,
        hits: (previous?.hits ?? 0) + 1,
      };
      if (!pinned)
        for (const id of evictable(
          rows.filter((r) => r.track.id !== track.id),
          file.size,
          used,
        )) {
          meta.delete(id);
          bytes.delete(id);
        }
      meta.put(info, track.id);
      bytes.put(file, track.id);
    };
  });
}

type AudioFile = { file: Blob; rate: number };
type Read = {
  controller: AbortController;
  subscribers: number;
  downloads: number;
  result: Promise<AudioFile>;
};
const reads = new Map<string, Read>();

async function readFile(url: string, quality: Quality, job: Read): Promise<AudioFile> {
  const response = await fetch(url, {
    signal: job.controller.signal,
    headers: { Range: "bytes=0-" },
  });
  if (
    (response.status !== 200 && response.status !== 206) ||
    !/^audio\//i.test(response.headers.get("content-type") ?? "")
  ) {
    await response.body?.cancel();
    throw new Error(
      quality === "flac"
        ? "No original FLAC available for this song."
        : "Audio unavailable. Try a different quality.",
    );
  }
  const range = response.headers.get("content-range");
  const size = Number(response.headers.get("content-length"));
  if (!job.downloads && size > cacheLimit) {
    await response.body?.cancel();
    throw new Error("Too large to cache");
  }
  const file = await response.blob();
  if (
    !file.size ||
    (size && size !== file.size) ||
    (response.status === 206
      ? range !== "bytes 0-" + (file.size - 1) + "/" + file.size
      : range !== null)
  )
    throw new Error("Incomplete download. Try again.");
  return { file, rate: Number(response.headers.get("X-Avren-Kbps")) || 0 };
}

// Share only simultaneous, identical complete reads. The URL distinguishes
// quality, refreshes, exact provider choices and different resolver hints.
// A subscriber owns neither the other subscribers nor the underlying fetch.
export async function fetchAudio(
  owner: string,
  id: string,
  quality: Quality,
  signal: AbortSignal,
  automatic = false,
  hint?: AudioHint,
  refresh = false,
) {
  const lifetime = catalogSignal(signal);
  lifetime.throwIfAborted();
  const url = audioURL(id, quality, refresh, hint);
  const key = JSON.stringify([owner, url]);
  const existing = reads.get(key);
  const job: Read = existing ?? {
    controller: new AbortController(), subscribers: 0, downloads: 0,
    result: Promise.resolve().then(() => readFile(url, quality, job)).finally(() => {
      if (reads.get(key) === job) reads.delete(key);
    }),
  };
  if (!existing) reads.set(key, job);
  job.subscribers++;
  if (!automatic) job.downloads++;
  return new Promise<AudioFile>((resolve, reject) => {
    function abort() {
      if (!automatic) job.downloads--;
      if (--job.subscribers === 0 && reads.get(key) === job) {
        reads.delete(key);
        job.controller.abort();
      }
      reject(lifetime.reason);
    }
    lifetime.addEventListener("abort", abort, { once: true });
    job.result.then(result => {
      if (automatic && result.file.size > cacheLimit) reject(new Error("Too large to cache"));
      else resolve(result);
    }, reject).finally(() => lifetime.removeEventListener("abort", abort));
  });
}

export async function download(
  owner: string,
  track: Track,
  quality: Quality,
  signal: AbortSignal,
) {
  signal = catalogSignal(signal);
  const cached = await cachedAudio(owner, track.id, quality, false);
  signal.throwIfAborted();
  if (!track.requestedVideo && cached?.info.quality === quality) {
    if (cached.info.pinned) return;
    return retain(owner, track, quality, cached.file, cached.info.rate, true);
  }
  const { file, rate } = await fetchAudio(owner, track.id, quality, signal, false, {
    title: track.title,
    artist: track.artist,
    duration: track.duration,
    skipSource: track.requestedVideo ? directVideo : undefined,
  });
  signal.throwIfAborted();
  return retain(owner, track, quality, file, rate, true);
}
