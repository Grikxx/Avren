import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { HttpError } from "./http-error";
const run = promisify(execFile);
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
async function resolveAudio(binary: string, id: string): Promise<Source[]> {
  if (pending >= 4)
    throw new HttpError(503, "Audio is busy. Try again shortly.");
  pending++;
  try {
    const { stdout } = await run(
      binary,
      [
        "--ignore-config",
        "--no-cache-dir",
        "--no-js-runtimes",
        "--no-remote-components",
        "--no-warnings",
        "--no-plugin-dirs",
        "--socket-timeout",
        "6",
        "--extractor-retries",
        "1",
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
        timeout: 14000,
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
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new HttpError(503, "The audio resolver is not installed.");
    throw new HttpError(502, "This song has no available audio stream.");
  } finally {
    pending--;
  }
}

function audioSources(binary: string, id: string, refresh = false) {
  if (refresh) urls.delete(id);
  const found = urls.get(id);
  if (found && found.until > Date.now()) {
    // Refresh insertion order for LRU retention.
    urls.delete(id);
    urls.set(id, found);
    return found.sources;
  }
  if (urls.size >= 160) urls.delete(urls.keys().next().value!);
  const sources = resolveAudio(binary, id).catch((err) => {
    if (urls.get(id)?.sources === sources) urls.delete(id);
    throw err;
  });
  urls.set(id, { sources, until: Date.now() + 20 * 60 * 1000 });
  return sources;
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

export async function deviceAudio(
  binary: string,
  id: string,
  quality: boolean,
  method: string,
  format: unknown,
  range: string | undefined,
  signal: AbortSignal,
  warm = false,
  flac = false,
  refresh = false,
): Promise<Response> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id) || !["GET", "HEAD"].includes(method))
    throw new HttpError(400, "Invalid track.");
  if (quality) {
    if (warm && pending >= 2 && !urls.has(id))
      throw new HttpError(503, "Audio is busy.");
    const list = await audioSources(binary, id, refresh).catch((e) => {
      if (flac) return [];
      throw e;
    });
    const rates = Object.fromEntries(
      (list.length ? ["saver", "normal", "high", "best"] : []).map((value) => {
        const { ext, rate } = selectSource(list, value);
        return [value, { ext, rate }];
      }),
    );
    return Response.json({ flac, rates });
  }
  if (range && !/^bytes=\d{1,12}-\d{0,12}$/.test(range))
    throw new HttpError(416, "Invalid audio range.");
  if (
    typeof format !== "string" ||
    !["auto", "webm", "m4a", "saver", "normal", "high", "best"].includes(format)
  )
    throw new HttpError(400, "Unknown streaming quality.");
  return withAudioRetry(async () => {
    const source = audioSources(binary, id, refresh);
    const { url, rate } = selectSource(await source, format);
    signal.throwIfAborted();
    try {
      const res = await openAudio(url, method, range, signal);
      const headers = new Headers({
        "Cache-Control": "private, no-store",
        "X-Avren-Kbps": String(rate),
      });
      for (const key of [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
      ]) {
        const value = res.headers.get(key);
        if (value) headers.set(key, value);
      }
      return new Response(res.body, { status: res.status, headers });
    } catch (error) {
      if (!signal.aborted && urls.get(id)?.sources === source) urls.delete(id);
      throw error;
    }
  }, signal);
}
