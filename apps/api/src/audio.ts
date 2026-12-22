import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Request, Response } from "express";
import { HttpError, videoId } from "./db";

const run = promisify(execFile);
const local = resolve(
  __dirname,
  "../.venv",
  process.platform === "win32" ? "Scripts/yt-dlp.exe" : "bin/yt-dlp",
);
const urls = new Map<string, { until: number; url: Promise<URL> }>();
let pending = 0;
const formats = {
  auto: "bestaudio[ext=m4a]/bestaudio[ext=webm]",
  webm: "bestaudio[ext=webm]",
  saver: "worstaudio[ext=m4a]/worstaudio[ext=webm]",
};
type Format = keyof typeof formats;

function mediaURL(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".googlevideo.com") ||
    url.port ||
    url.username ||
    url.password
  )
    throw new HttpError(502, "Invalid audio source.");
  return url;
}

// Accept a catalog identifier only. No shell, arbitrary URL, credentials,
// browser profiles, mixed-media fallback or remote executable components.
async function resolveAudio(id: string, format: Format) {
  if (pending >= 4)
    throw new HttpError(503, "Audio is busy. Try again shortly.");
  pending++;
  try {
    const { stdout } = await run(
      process.env.AVREN_AUDIO_BIN || (existsSync(local) ? local : "yt-dlp"),
      [
        "--ignore-config",
        "--no-cache-dir",
        "--no-js-runtimes",
        "--no-remote-components",
        "--no-warnings",
        "--no-playlist",
        "--skip-download",
        "--format",
        formats[format],
        "--print",
        "urls",
        "--",
        "https://www.youtube.com/watch?v=" + id,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 20000, maxBuffer: 65536 },
    );
    return mediaURL(stdout.trim());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new HttpError(503, "The audio resolver is not installed.");
    throw new HttpError(502, "This song has no available audio stream.");
  } finally {
    pending--;
  }
}

function audioSource(id: string, format: Format, key: string) {
  const found = urls.get(key);
  if (found && found.until > Date.now()) return found.url;
  if (urls.size >= 100) urls.delete(urls.keys().next().value!);
  const url = resolveAudio(id, format).catch((err) => {
    if (urls.get(key)?.url === url) urls.delete(key);
    throw err;
  });
  urls.set(key, { url, until: Date.now() + 20 * 60 * 1000 });
  return url;
}

// Follow only validated media redirects. A timeout covers initial headers,
// not the lifetime of a stream that the listener may pause or seek through.
export async function openAudio(
  source: URL,
  method: string,
  range: string | undefined,
  signal: AbortSignal,
  request = fetch,
) {
  let url = source;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 14000);
  const deadline = AbortSignal.any([signal, timeout.signal]);
  try {
    for (let i = 0; i < 4; i++) {
      const response = await request(url, {
        method: method === "HEAD" ? "HEAD" : "GET",
        headers: range ? { range } : {},
        signal: deadline,
        redirect: "manual",
      });
      const location = response.headers.get("location");
      if (location && [301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        url = mediaURL(new URL(location, url).href);
        continue;
      }
      if (
        response.ok &&
        /^audio\/(mp4|webm)\b/i.test(response.headers.get("content-type") ?? "")
      )
        return response;
      await response.body?.cancel();
      if (response.status === 416)
        throw new HttpError(416, "Invalid audio range.");
      if (response.status === 429)
        throw new HttpError(429, "Audio is busy. Please try again later.");
      throw new HttpError(502, "This stream is no longer available.");
    }
    throw new HttpError(502, "Audio redirect limit reached.");
  } finally {
    clearTimeout(timer);
  }
}

export async function withAudioRetry<T>(
  request: () => Promise<T>,
  signal: AbortSignal,
) {
  try {
    return await request();
  } catch (error) {
    if (signal.aborted || (error instanceof HttpError && error.status !== 502))
      throw error;
    await wait(350, undefined, { signal });
    return request();
  }
}

export async function streamAudio(req: Request, res: Response) {
  const id = videoId.parse(req.params.id);
  const range = req.get("range");
  if (range && !/^bytes=\d{1,12}-\d{0,12}$/.test(range))
    throw new HttpError(416, "Invalid audio range.");
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  try {
    const format =
      req.query.format === "webm" || req.query.format === "saver"
        ? req.query.format
        : "auto";
    const key = id + ":" + format;
    const audio = await withAudioRetry(async () => {
      const source = audioSource(id, format, key);
      try {
        const url = await source;
        abort.signal.throwIfAborted();
        return await openAudio(url, req.method, range, abort.signal);
      } catch (error) {
        if (!abort.signal.aborted && urls.get(key)?.url === source)
          urls.delete(key);
        throw error;
      }
    }, abort.signal);
    res.status(audio.status);
    for (const name of [
      "content-type",
      "content-length",
      "content-range",
      "accept-ranges",
    ]) {
      const value = audio.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    if (audio.body) {
      const reader = audio.body.getReader();
      while (!abort.signal.aborted) {
        const timeout = setTimeout(() => res.destroy(), 30000);
        const { done, value } = await reader
          .read()
          .finally(() => clearTimeout(timeout));
        if (done) break;
        if (!res.write(value))
          await once(res, "drain", { signal: abort.signal });
      }
    }
    res.end();
  } catch (error) {
    // Seeking and switching songs close an in-flight byte range.
    if (abort.signal.aborted) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    throw error;
  }
}
