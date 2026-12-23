// L4: Keyless Audius decentralized 320kbps MP3 resolver (verified HTTP 206).
import { matchesCandidate, type AudioSource } from "./jiosaavn";
import { isHealthy, recordFailure, recordSuccess } from "./provider-health";

export type AudiusSource = Omit<AudioSource, "ext" | "source"> & { ext: "mp3" | "m4a" | "webm"; source: "audius" };

type RawAudiusTrack = {
  id?: string;
  title?: string;
  duration?: number;
  is_streamable?: boolean;
  user?: { name?: string; handle?: string };
};

export function isTrustedAudiusUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.port || u.username || u.password) return false;
    return (
      u.hostname === "api.audius.co" ||
      u.hostname.endsWith(".audius.co") ||
      u.hostname.endsWith(".audius.org") ||
      u.hostname.endsWith(".audius-content.org") ||
      u.hostname.endsWith(".creatornode.audius.co")
    );
  } catch {
    return false;
  }
}

export async function matchAudiusTrack(
  query: { title: string; artist: string; duration?: number },
  signal?: AbortSignal,
): Promise<{ audiusId: string; sources: AudiusSource[] } | undefined> {
  if (!query.title.trim() || !isHealthy("audius")) return;
  const t0 = Date.now();
  const q = [query.title, query.artist].filter(Boolean).join(" ").slice(0, 120);
  const url = new URL("https://api.audius.co/v1/tracks/search");
  url.searchParams.set("query", q);
  url.searchParams.set("app_name", "avren");
  const deadline = AbortSignal.timeout(4000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Avren/2.1" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) {
      recordFailure("audius");
      return;
    }
    const data = (await res.json()) as { data?: RawAudiusTrack[] };
    recordSuccess("audius", Date.now() - t0);
    let best: { score: number; id: string } | undefined;
    for (const item of (data.data ?? []).slice(0, 8)) {
      if (!item?.id || !item.title || item.is_streamable === false) continue;
      if (!/^[A-Za-z0-9]{4,20}$/.test(item.id)) continue;
      const artist = item.user?.name || item.user?.handle || "";
      const duration = Math.max(0, Math.round(Number(item.duration) || 0));
      const score = matchesCandidate(query, { title: item.title, artist, duration });
      if (score > (best?.score ?? 0)) best = { score, id: item.id };
    }
    if (!best || best.score < 0.72) return;
    const streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(best.id)}/stream?app_name=avren`;
    if (!isTrustedAudiusUrl(streamUrl)) return;
    return {
      audiusId: best.id,
      sources: [{ ext: "mp3", rate: 320, url: new URL(streamUrl), source: "audius" }],
    };
  } catch {
    if (!signal?.aborted) recordFailure("audius");
    return;
  }
}
