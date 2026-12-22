import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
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

// Accept a catalog identifier only. No shell, arbitrary URL, credentials,
// browser profiles, mixed-media fallback or remote executable components.
async function resolveAudio(id: string) {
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
        "bestaudio[ext=m4a]/bestaudio[ext=webm]",
        "--print",
        "urls",
        "--",
        "https://www.youtube.com/watch?v=" + id,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 20000, maxBuffer: 65536 },
    );
    const url = new URL(stdout.trim());
    if (
      url.protocol !== "https:" ||
      !url.hostname.endsWith(".googlevideo.com") ||
      url.port ||
      url.username ||
      url.password
    )
      throw new Error("Invalid source");
    return url;
  } catch {
    throw new HttpError(502, "This song has no available audio stream.");
  } finally {
    pending--;
  }
}

function audioSource(id: string) {
  const found = urls.get(id);
  if (found && found.until > Date.now()) return found.url;
  if (urls.size >= 100) urls.delete(urls.keys().next().value!);
  const url = resolveAudio(id).catch((err) => {
    urls.delete(id);
    throw err;
  });
  urls.set(id, { url, until: Date.now() + 20 * 60 * 1000 });
  return url;
}

export async function streamAudio(req: Request, res: Response) {
  const id = videoId.parse(req.params.id);
  const range = req.get("range");
  if (range && !/^bytes=\d{1,12}-\d{0,12}$/.test(range))
    throw new HttpError(416, "Invalid audio range.");
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  try {
    const url = await audioSource(id);
    if (abort.signal.aborted) return;
    const audio = await fetch(url, {
      method: req.method === "HEAD" ? "HEAD" : "GET",
      headers: range ? { range } : {},
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(120000)]),
      redirect: "error",
    });
    const type = audio.headers.get("content-type") ?? "";
    if (!audio.ok || !/^audio\/(mp4|webm)\b/i.test(type)) {
      urls.delete(id);
      await audio.body?.cancel();
      throw new HttpError(502, "This song is unavailable.");
    }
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
        const { done, value } = await reader.read();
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
