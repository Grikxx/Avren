// L6: Keyless Internet Archive audio resolver (rare, live, classical, public-domain).
import { cleanText, matchesCandidate } from "./jiosaavn";
import { isHealthy, recordFailure, recordSuccess } from "./provider-health";

export type ArchiveSource = { ext: "mp3" | "flac" | "ogg"; rate: number; url: URL; source: "archive" };

export function isTrustedArchiveUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      (u.hostname === "archive.org" || u.hostname.endsWith(".archive.org"))
    );
  } catch {
    return false;
  }
}

type ArchiveDoc = { identifier?: string; title?: string; creator?: string | string[] };
type ArchiveFile = { name?: string; format?: string; length?: string | number; bitrate?: string | number };

export async function matchArchiveTrack(
  query: { title: string; artist: string; duration?: number },
  signal?: AbortSignal,
): Promise<{ archiveId: string; sources: ArchiveSource[] } | undefined> {
  const ct = cleanText(query.title);
  const ca = cleanText(query.artist.split(",")[0] || query.artist);
  if (!ct || !isHealthy("archive")) return;
  const t0 = Date.now();
  const expr = ca
    ? `mediatype:audio AND title:(${ct.slice(0, 60)}) AND creator:(${ca.slice(0, 40)})`
    : `mediatype:audio AND title:(${ct.slice(0, 60)})`;
  const url = new URL("https://archive.org/advancedsearch.php");
  url.searchParams.set("q", expr);
  url.searchParams.set("fl[]", "identifier");
  url.searchParams.append("fl[]", "title");
  url.searchParams.append("fl[]", "creator");
  url.searchParams.set("rows", "4");
  url.searchParams.set("output", "json");
  const deadline = AbortSignal.timeout(4000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Avren/2.1" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) {
      recordFailure("archive");
      return;
    }
    const data = (await res.json()) as { response?: { docs?: ArchiveDoc[] } };
    recordSuccess("archive", Date.now() - t0);
    for (const doc of data.response?.docs ?? []) {
      const id = doc.identifier;
      const title = String(doc.title || "");
      const creator = Array.isArray(doc.creator) ? doc.creator.join(", ") : String(doc.creator || "");
      if (!id || !/^[A-Za-z0-9._-]+$/.test(id)) continue;
      if (matchesCandidate(query, { title, artist: creator, duration: 0 }) < 0.72) continue;

      const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(id)}/files`, {
        headers: { "User-Agent": "Avren/2.1" },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000),
      }).catch(() => undefined);
      if (!metaRes?.ok) continue;
      const filesData = (await metaRes.json()) as { result?: ArchiveFile[] };
      const sources: ArchiveSource[] = [];
      for (const f of filesData.result ?? []) {
        if (!f.name || f.name.includes("..")) continue;
        const lower = f.name.toLowerCase();
        const ext: ArchiveSource["ext"] | undefined = lower.endsWith(".flac")
          ? "flac"
          : lower.endsWith(".mp3")
            ? "mp3"
            : lower.endsWith(".ogg")
              ? "ogg"
              : undefined;
        if (!ext) continue;
        const dur = Number(f.length) || 0;
        if (query.duration && query.duration > 10 && dur > 10 && Math.abs(query.duration - dur) > 8) continue;
        const rate = Math.round(Number(f.bitrate) || (ext === "flac" ? 900 : 192));
        const href = `https://archive.org/download/${encodeURIComponent(id)}/${f.name.split("/").map(encodeURIComponent).join("/")}`;
        if (!isTrustedArchiveUrl(href)) continue;
        sources.push({ ext, rate: Math.max(64, rate), url: new URL(href), source: "archive" });
      }
      if (sources.length) {
        return { archiveId: id, sources: sources.sort((a, b) => a.rate - b.rate).slice(0, 4) };
      }
    }
    return;
  } catch {
    if (!signal?.aborted) recordFailure("archive");
    return;
  }
}
