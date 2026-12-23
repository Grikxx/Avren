import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { existsSync } from "node:fs";
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import type { Request, Response } from "express";
import { hostedAudio } from "./audio-worker";
import { HttpError, videoId } from "./db";

const run = promisify(execFile);
const local = resolve(
  __dirname,
  "../.venv",
  process.platform === "win32" ? "Scripts/yt-dlp.exe" : "bin/yt-dlp",
);
type Source = { ext: "m4a" | "webm"; rate: number; url: URL };
const urls = new Map<string, { until: number; sources: Promise<Source[]> }>();
let pending = 0;
export function selectSource(list: Source[], format: unknown) {
  const sorted = [...list].sort((a, b) => a.rate - b.rate);
  const best = sorted.at(-1);
  if (!best)
    throw new HttpError(502, "This song has no available audio stream.");
  if (format === "webm" || format === "m4a") {
    const match = sorted.filter((item) => item.ext === format).at(-1);
    if (!match) throw new HttpError(502, "That audio format is unavailable.");
    return match;
  }
  if (format === "saver") return sorted[0]!;
  if (format === "normal")
    return sorted.filter((item) => item.rate <= 98).at(-1) ?? sorted[0]!;
  if (format === "high" || format === "auto")
    return sorted.filter((item) => item.ext === "m4a").at(-1) ?? best;
  return best;
}

async function lossless(id: string) {
  const dir = process.env.AVREN_LOSSLESS_DIR;
  if (!dir) return;
  const path = resolve(dir, id + ".flac");
  const file = await open(path, "r").catch(() => undefined);
  if (!file) return;
  try {
    const signature = Buffer.alloc(4);
    await file.read(signature, 0, 4, 0);
    if (signature.toString() === "fLaC") return path;
  } finally {
    await file.close();
  }
}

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
async function resolveAudio(id: string): Promise<Source[]> {
  if (pending >= (process.env.RENDER ? 2 : 4))
    throw new HttpError(503, "Audio is busy. Try again shortly.");
  pending++;
  try {
    const { stdout } =
      process.env.RENDER && !process.env.AVREN_AUDIO_BIN
        ? { stdout: await hostedAudio(id) }
        : await run(
            process.env.AVREN_AUDIO_BIN ||
              (existsSync(local) ? local : "yt-dlp"),
            [
              "--ignore-config",
              "--no-cache-dir",
              "--no-js-runtimes",
              "--no-remote-components",
              "--no-warnings",
              "--no-playlist",
              "--skip-download",
              "--format",
              "bestaudio",
              "--print",
              "%(formats.:.{vcodec,acodec,protocol,ext,abr,tbr,url})j",
              "--",
              "https://www.youtube.com/watch?v=" + id,
            ],
            {
              encoding: "utf8",
              windowsHide: true,
              timeout: 20000,
              maxBuffer: 2_000_000,
            },
          );
    const sources: Source[] = [];
    for (const f of JSON.parse(stdout)) {
      if (
        f.protocol !== "https" ||
        f.vcodec !== "none" ||
        !f.acodec ||
        f.acodec === "none" ||
        !["m4a", "webm"].includes(f.ext)
      )
        continue;
      const rate = Number(f.abr || f.tbr);
      if (!Number.isFinite(rate) || rate <= 0) continue;
      sources.push({
        ext: f.ext,
        rate: Math.round(rate),
        url: mediaURL(f.url),
      });
    }
    if (!sources.length) throw new Error();
    return sources;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new HttpError(503, "The audio resolver is not installed.");
    throw new HttpError(502, "This song has no available audio stream.");
  } finally {
    pending--;
  }
}

function audioSources(id: string) {
  const found = urls.get(id);
  if (found && found.until > Date.now()) return found.sources;
  if (urls.size >= 100) urls.delete(urls.keys().next().value!);
  const sources = resolveAudio(id).catch((err) => {
    if (urls.get(id)?.sources === sources) urls.delete(id);
    throw err;
  });
  urls.set(id, { sources, until: Date.now() + 20 * 60 * 1000 });
  return sources;
}

export async function qualities(req: Request, res: Response) {
  const id = videoId.parse(req.params.id);
  if (
    req.query.warm === "1" &&
    pending >= (process.env.RENDER ? 1 : 2) &&
    !urls.has(id)
  )
    throw new HttpError(503, "Try again when audio is available.");
  const flac = !!(await lossless(id));
  const sources = await audioSources(id).catch((e) => {
    if (flac) return [];
    throw e;
  });
  const rates = Object.fromEntries(
    (sources.length ? ["saver", "normal", "high", "best"] : []).map(
      (format) => {
        const { ext, rate } = selectSource(sources, format);
        return [format, { rate, ext }];
      },
    ),
  );
  res.json({ flac, rates });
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
    const format = req.query.format ?? "auto";
    if (format === "flac") {
      const path = await lossless(id);
      if (!path)
        throw new HttpError(
          404,
          "An original FLAC is unavailable for this song.",
        );
      res.type("audio/flac").sendFile(path, { cacheControl: false });
      return;
    }
    if (
      typeof format !== "string" ||
      !["auto", "webm", "m4a", "saver", "normal", "high", "best"].includes(
        format,
      )
    )
      throw new HttpError(400, "Unknown streaming quality.");
    const audio = await withAudioRetry(async () => {
      const source = audioSources(id);
      try {
        const { url, rate } = selectSource(await source, format);
        abort.signal.throwIfAborted();
        res.setHeader("X-Avren-Kbps", rate);
        return await openAudio(url, req.method, range, abort.signal);
      } catch (error) {
        if (!abort.signal.aborted && urls.get(id)?.sources === source)
          urls.delete(id);
        throw error;
      }
    }, abort.signal);
    res.setHeader("Cache-Control", "private, no-store");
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
