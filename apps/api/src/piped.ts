import type { AudioSource } from "./jiosaavn";
import { rankProviders, recordFailure, recordSuccess } from "./provider-health";

const DEFAULT_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://api.piped.private.coffee",
  "https://pipedapi.adminforge.de",
];

function pipedInstances(): string[] {
  const env = process.env.AVREN_PIPED_INSTANCES?.trim();
  if (!env) return DEFAULT_INSTANCES;
  return env
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter((s) => {
      try {
        const u = new URL(s);
        return u.protocol === "https:" && !u.username && !u.password;
      } catch {
        return false;
      }
    });
}

function isAllowedPipedMedia(value: string): URL | undefined {
  try {
    const u = new URL(value);
    if (
      u.protocol !== "https:" ||
      u.port ||
      u.username ||
      u.password ||
      !(
        u.hostname.endsWith(".googlevideo.com") ||
        u.hostname.endsWith(".kavin.rocks") ||
        u.hostname.endsWith(".private.coffee") ||
        u.hostname.endsWith(".adminforge.de")
      )
    )
      return;
    return u;
  } catch {
    return;
  }
}

type PipedStream = {
  url?: string;
  mimeType?: string;
  bitrate?: number;
  videoOnly?: boolean;
};

export async function resolvePiped(id: string, signal?: AbortSignal): Promise<AudioSource[]> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return [];
  const pool = rankProviders(pipedInstances());
  for (const base of pool.slice(0, 2)) {
    const t0 = Date.now();
    const deadline = AbortSignal.timeout(3000);
    try {
      const res = await fetch(`${base}/streams/${id}`, {
        headers: { "User-Agent": "Avren/2.0" },
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
      if (!res.ok) {
        recordFailure(base);
        continue;
      }
      const data = (await res.json()) as { audioStreams?: PipedStream[] };
      const sources: AudioSource[] = [];
      for (const s of data.audioStreams ?? []) {
        if (s.videoOnly || !s.url || !s.mimeType) continue;
        const ext: "m4a" | "webm" | undefined = s.mimeType.startsWith("audio/mp4")
          ? "m4a"
          : s.mimeType.startsWith("audio/webm")
            ? "webm"
            : undefined;
        if (!ext) continue;
        const safe = isAllowedPipedMedia(s.url);
        if (!safe) continue;
        const rate = Math.round((Number(s.bitrate) || 0) / 1000);
        if (rate <= 0) continue;
        sources.push({ ext, rate, url: safe, source: "piped" });
      }
      if (sources.length) {
        recordSuccess(base, Date.now() - t0);
        return sources;
      }
      recordFailure(base);
    } catch {
      if (signal?.aborted) return [];
      recordFailure(base);
    }
  }
  return [];
}
