import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { deviceAudio } from "./device-audio";
export { openAudio, selectSource, withAudioRetry } from "./device-audio";
import { existsSync } from "node:fs";
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import type { Request, Response } from "express";
import { HttpError, videoId } from "./db";

const local = resolve(
  __dirname,
  "../.venv",
  process.platform === "win32" ? "Scripts/yt-dlp.exe" : "bin/yt-dlp",
);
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

const binary =
  process.env.AVREN_AUDIO_BIN || (existsSync(local) ? local : "yt-dlp");

function parseHint(req: Request) {
  const title = typeof req.query.title === "string" ? req.query.title.slice(0, 200) : undefined;
  const artist = typeof req.query.artist === "string" ? req.query.artist.slice(0, 120) : undefined;
  const duration = Number(req.query.duration);
  const skipSources = typeof req.query.skipSource === "string"
    ? req.query.skipSource.split(",").map((s) => s.trim()).filter((s) => ["saavn", "audius", "archive", "piped", "youtube"].includes(s))
    : undefined;
  return {
    title,
    artist,
    duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
    skipSources,
  };
}

export async function qualities(req: Request, res: Response) {
  const id = videoId.parse(req.params.id);
  const info = await deviceAudio(
    binary,
    id,
    true,
    req.method,
    "auto",
    undefined,
    new AbortController().signal,
    req.query.warm === "1",
    !!(await lossless(id)),
    req.query.refresh === "1",
    parseHint(req),
  );
  res.json(await info.json());
}
export async function streamAudio(req: Request, res: Response) {
  const id = videoId.parse(req.params.id);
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
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  try {
    const response = await deviceAudio(
      binary,
      id,
      false,
      req.method,
      format,
      req.get("range"),
      abort.signal,
      false,
      false,
      req.query.refresh === "1",
      parseHint(req),
    );
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body)
      await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>), res, {
        signal: abort.signal,
      });
    else res.end();
  } catch (error) {
    if (!abort.signal.aborted) throw error;
  }
}
