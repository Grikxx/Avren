import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { HttpError } from "./http-error";
import { buildSaavnSources, isTrustedSaavnUrl, matchSaavnTrack } from "./jiosaavn";
import { isTrustedAudiusUrl, matchAudiusTrack } from "./audius";
import { isTrustedArchiveUrl, matchArchiveTrack } from "./archive";
import { resolvePiped } from "./piped";
import { isSyntheticId } from "./search-mesh";
import { getFastPath, rememberFastPath, runHedgedRace, type MeshStage, type RaceContender } from "./mesh-router";
import { recordFailure, recordSuccess } from "./provider-health";

const run = promisify(execFile);
type Source = {
  ext: "m4a" | "webm" | "mp3" | "flac" | "ogg";
  rate: number;
  url: URL;
  source?: MeshStage;
  userAgent?: string;
};
export type TrackHint = { title?: string; artist?: string; duration?: number; skipSources?: string[]; encUrl?: string };

const urls = new Map<string, { until: number; sources: Promise<Source[]> }>();
const saavnIds = new Map<string, string>();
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
    return sorted.filter((item) => item.ext === "m4a" || item.ext === "mp3").at(-1) ?? best;
  return best;
}

function mediaURL(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !(
      url.hostname.endsWith(".googlevideo.com") ||
      isTrustedSaavnUrl(value) ||
      isTrustedAudiusUrl(value) ||
      isTrustedArchiveUrl(value) ||
      url.hostname.endsWith(".kavin.rocks") ||
      url.hostname.endsWith(".private.coffee") ||
      url.hostname.endsWith(".adminforge.de")
    )
  )
    throw new HttpError(502, "Invalid audio source.");
  return url;
}

async function resolveYtDlp(binary: string, id: string, direct: boolean, signal?: AbortSignal): Promise<Source[]> {
  if (pending >= 4)
    throw new HttpError(503, "Audio is busy. Try again shortly.");
  pending++;
  const t0 = Date.now();
  try {
    // The desktop app already ships a supported Node runtime. Use the
    // executable belonging to this process, without depending on PATH.
    const electron = !!process.versions.electron;
    const runtime = Number(process.versions.node.split(".")[0]) >= 22
      ? ["--js-runtimes", "node:" + process.execPath] : [];
    const { stdout } = await run(
      binary,
      [
        "--ignore-config",
        "--no-cache-dir",
        "--no-warnings",
        "--no-plugin-dirs",
        "--no-remote-components",
        ...runtime,
        // Only progressive HTTPS audio formats can serve the player's ranges.
        "--extractor-args",
        "youtube:skip=hls,dash",
        "--socket-timeout",
        "6",
        "--extractor-retries",
        "1",
        "--no-playlist",
        "--skip-download",
        "--format",
        "bestaudio",
        "--print",
        "%(formats.:.{vcodec,acodec,protocol,ext,abr,tbr,url,http_headers})j",
        "--",
        "https://www.youtube.com/watch?v=" + id,
      ],
      {
        encoding: "utf8",
        env: electron ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env,
        windowsHide: true,
        timeout: direct ? 30000 : 14000,
        maxBuffer: 2_000_000,
        signal,
      },
    );
    const sources: Source[] = [];
    for (const f of JSON.parse(stdout)) {
      if (
        f?.protocol !== "https" ||
        f.vcodec !== "none" ||
        !f.acodec ||
        f.acodec === "none" ||
        !["m4a", "webm"].includes(f.ext)
      )
        continue;
      const rate = Number(f.abr || f.tbr);
      if (!Number.isFinite(rate) || rate <= 0) continue;
      let url: URL;
      try { url = mediaURL(f.url); } catch { continue; }
      if (!url.hostname.endsWith(".googlevideo.com")) continue;
      const agent = f.http_headers?.["User-Agent"];
      sources.push({
        ext: f.ext,
        rate: Math.round(rate),
        url,
        userAgent: typeof agent === "string" && /^[ -~]{1,512}$/.test(agent) ? agent : undefined,
        source: "youtube",
      });
    }
    if (!sources.length) throw new Error();
    recordSuccess("youtube", Date.now() - t0);
    return sources;
  } catch (error) {
    if (!signal?.aborted) recordFailure("youtube");
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new HttpError(503, "The audio resolver is not installed.");
    throw new HttpError(502, "This song has no available audio stream.");
  } finally {
    pending--;
  }
}

// Architecture 4 Staggered Hedged Race (L2 fast-path -> L3 Saavn -> L4 Audius -> L7 Piped -> L9 yt-dlp -> L6 Archive).
async function resolveAudio(binary: string, id: string, format: unknown, hint?: TrackHint): Promise<Source[]> {
  const skip = new Set((hint?.skipSources ?? []).map((s) => s.toLowerCase()));
  const synthetic = isSyntheticId(id);
  const hasMeta = !!hint?.title?.trim() && !!hint?.artist?.trim();
  const wantStrictExt = format === "webm" || format === "flac";
  const last = getFastPath(id);

  // L3 Zero-Lookup Direct Decrypt: if Search/Recs/Import passed JioSaavn encrypted_media_url,
  // decrypt locally (~1ms) and hit the 320k CDN directly with ZERO search API call!
  if (!wantStrictExt && hint?.encUrl && !skip.has("saavn")) {
    try {
      const direct = buildSaavnSources(hint.encUrl);
      if (direct.length) {
        rememberFastPath(id, { winner: "saavn", latencyMs: 15 });
        return direct;
      }
    } catch { /* Fall through to L4 match */ }
  }

  const query = hasMeta
    ? { title: hint!.title!, artist: hint!.artist!, duration: hint!.duration }
    : undefined;

  const contenders: RaceContender<Source[]>[] = [];

  if (!wantStrictExt && query && !skip.has("saavn")) {
    contenders.push({
      stage: "saavn",
      delayMs: 0,
      run: async (sig) => {
        const hit = await matchSaavnTrack(query, sig).catch(() => undefined);
        if (!hit?.sources.length) return;
        if (saavnIds.size >= 512) saavnIds.delete(saavnIds.keys().next().value!);
        saavnIds.set(id, hit.saavnId);
        rememberFastPath(id, { winner: "saavn", saavnId: hit.saavnId, latencyMs: 250 });
        return hit.sources;
      },
    });
  }

  if (!wantStrictExt && query && !skip.has("audius")) {
    contenders.push({
      stage: "audius",
      delayMs: last?.winner === "audius" || synthetic ? 120 : 220,
      run: async (sig) => {
        const hit = await matchAudiusTrack(query, sig).catch(() => undefined);
        if (!hit?.sources.length) return;
        rememberFastPath(id, { winner: "audius", audiusId: hit.audiusId, latencyMs: 500 });
        return hit.sources;
      },
    });
  }

  if (!synthetic && !skip.has("piped")) {
    contenders.push({
      stage: "piped",
      delayMs: last?.winner === "piped" ? 0 : 320,
      run: async (sig) => {
        const piped = await resolvePiped(id, sig).catch(() => []);
        if (!piped.length) return;
        if (format === "webm" || format === "m4a") {
          if (!piped.some((s) => s.ext === format)) return;
        }
        return piped;
      },
    });
  }

  if (!synthetic && !skip.has("youtube")) {
    const direct = ["saavn", "audius", "archive", "piped"].every(stage => skip.has(stage));
    contenders.push({
      stage: "youtube",
      delayMs: direct || last?.winner === "youtube" || wantStrictExt || !hasMeta ? 0 : 550,
      run: async (sig) => resolveYtDlp(binary, id, direct, sig).catch(() => undefined),
    });
  }

  if (!wantStrictExt && query && !skip.has("archive")) {
    contenders.push({
      stage: "archive",
      delayMs: last?.winner === "archive" || synthetic ? 350 : 850,
      run: async (sig) => {
        const hit = await matchArchiveTrack(query, sig).catch(() => undefined);
        if (!hit?.sources.length) return;
        rememberFastPath(id, { winner: "archive", archiveId: hit.archiveId, latencyMs: 900 });
        return hit.sources;
      },
    });
  }

  const winner = await runHedgedRace(contenders);
  if (winner?.value?.length) {
    rememberFastPath(id, { winner: winner.stage, latencyMs: winner.latencyMs });
    return winner.value;
  }
  throw new HttpError(502, "This song has no available audio stream.");
}

export function getKnownSaavnId(videoId: string): string | undefined {
  return saavnIds.get(videoId) ?? getFastPath(videoId)?.saavnId;
}

function cacheKey(id: string, format: unknown, hint?: TrackHint): string {
  const skip = hint?.skipSources?.length ? [...new Set(hint.skipSources)].sort().join(",") : "";
  const wantWebm = format === "webm" ? "webm" : "";
  return `${id}|${wantWebm}|${skip}`;
}

function audioSources(binary: string, id: string, format: unknown, hint?: TrackHint, refresh = false) {
  const key = cacheKey(id, format, hint);
  if (refresh) urls.delete(key);
  const found = urls.get(key);
  if (found && found.until > Date.now()) {
    urls.delete(key);
    urls.set(key, found);
    return found.sources;
  }
  if (urls.size >= 240) urls.delete(urls.keys().next().value!);
  const sources = resolveAudio(binary, id, format, hint).catch((err) => {
    if (urls.get(key)?.sources === sources) urls.delete(key);
    throw err;
  });
  urls.set(key, { sources, until: Date.now() + 20 * 60 * 1000 });
  return sources;
}

// Follow only validated media redirects. A timeout covers initial headers,
// not the lifetime of a stream that the listener may pause or seek through.
// A decoder may reuse earlier bytes. Never hand it a different starting
// offset, even if the upstream labels the response as successful audio.
function matchesRange(requested: string | undefined, response: Response) {
  if (!requested) return response.status === 200;
  const range = /^bytes=(\d*)-(\d*)$/i.exec(requested);
  if (!range || (!range[1] && !range[2])) return false;
  if (response.status === 200) return requested === "bytes=0-";
  if (response.status !== 206) return false;
  const span = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(response.headers.get("content-range") ?? "");
  if (!span) return false;
  const first = Number(span[1]), last = Number(span[2]);
  const total = span[3] === "*" ? undefined : Number(span[3]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first ||
      (total !== undefined && (!Number.isSafeInteger(total) || last >= total))) return false;
  if (range[1]) {
    if (first !== Number(range[1]) || (range[2] && last > Number(range[2]))) return false;
  } else if (total === undefined || first !== Math.max(0, total - Number(range[2])) || last !== total - 1)
    return false;
  const size = response.headers.get("content-length");
  return size === null || Number(size) === last - first + 1;
}

export async function openAudio(
  source: URL,
  method: string,
  range: string | undefined,
  signal: AbortSignal,
  request = fetch,
  userAgent?: string,
) {
  let url = source;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 14000);
  const deadline = AbortSignal.any([signal, timeout.signal]);
  try {
    for (let i = 0; i < 4; i++) {
      const response = await request(url, {
        method: method === "HEAD" ? "HEAD" : "GET",
        headers: { ...(range ? { range } : {}), ...(userAgent ? { "User-Agent": userAgent } : {}) },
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
        response.ok && matchesRange(range, response) &&
        /^audio\/(mp4|webm|mpeg|flac|ogg)\b/i.test(response.headers.get("content-type") ?? "")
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
  hint?: TrackHint,
): Promise<Response> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id) || !["GET", "HEAD"].includes(method))
    throw new HttpError(400, "Invalid track.");
  if (quality) {
    const key = cacheKey(id, format, hint);
    if (warm && pending >= 2 && !urls.has(key))
      throw new HttpError(503, "Audio is busy.");
    const list = await audioSources(binary, id, format, hint, refresh).catch((e) => {
      if (flac) return [];
      throw e;
    });
    const rates = Object.fromEntries(
      (list.length ? ["saver", "normal", "high", "best"] : []).map((value) => {
        const { ext, rate } = selectSource(list, value);
        return [value, { ext, rate }];
      }),
    );
    const source = list[0]?.source ?? "youtube";
    return Response.json({ flac, rates, source });
  }
  if (range && !/^bytes=\d{1,12}-\d{0,12}$/.test(range))
    throw new HttpError(416, "Invalid audio range.");
  if (
    typeof format !== "string" ||
    !["auto", "webm", "m4a", "saver", "normal", "high", "best"].includes(format)
  )
    throw new HttpError(400, "Unknown streaming quality.");
  return withAudioRetry(async () => {
    const key = cacheKey(id, format, hint);
    // A decoder reuses refresh=1 on subsequent ranges of the same resource.
    const source = audioSources(binary, id, format, hint, refresh && (!range || range.startsWith("bytes=0-")));
    const chosen = selectSource(await source, format);
    signal.throwIfAborted();
    try {
      const res = await openAudio(chosen.url, method, range, signal, fetch, chosen.userAgent);
      const headers = new Headers({
        "Cache-Control": "private, no-store",
        "X-Avren-Kbps": String(chosen.rate),
        "X-Avren-Source": chosen.source ?? "youtube",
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
      if (!signal.aborted && urls.get(key)?.sources === source) urls.delete(key);
      throw error;
    }
  }, signal);
}
