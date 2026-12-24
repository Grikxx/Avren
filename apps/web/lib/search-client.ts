// HyperSearch client wrapper: SWR cache, single-flight coalescing, instant autocomplete,
// and artist name hint memory so ArtistMesh works seamlessly for sv_/dz_/UC... IDs.
import { api } from "./api";
import type { ReleaseKind, Track } from "./catalog";
import { normalizeQuery } from "./fuzzy-search";
import { deviceUnifiedSearch } from "./device-search";
import { getEntityRawId, hasLocalMetaBridge, rememberEntityRawId, saavnCall } from "./device-meta";
export { getEntityRawId, rememberEntityRawId };
import { decodeHtmlEntities } from "./canonical";

export type UnifiedRow = Track & {
  kind?: ReleaseKind | "artist" | "playlist";
  year?: string;
  source?: "youtube" | "saavn" | "deezer";
  entityKind?: string;
};

export type UnifiedSearchResponse = {
  query: string;
  topResult?: UnifiedRow;
  songs: UnifiedRow[];
  artists: UnifiedRow[];
  albums: UnifiedRow[];
  eps: UnifiedRow[];
  playlists: UnifiedRow[];
  podcasts: UnifiedRow[];
  suggestions: string[];
  sources: string[];
  degraded: boolean;
};

const ALL_TTL = 5 * 60_000;
const STALE_TTL = 30 * 60_000;
const allCache = new Map<string, { at: number; data: UnifiedSearchResponse }>();
const suggestCache = new Map<string, { at: number; items: string[] }>();
const inFlight = new Map<string, Promise<unknown>>();
const artistNameHints = new Map<string, string>();

const HINTS_STORAGE = "avren-artist-hints";
function loadArtistHints() {
  try {
    const raw = JSON.parse(localStorage.getItem(HINTS_STORAGE) || "{}") as Record<string, string>;
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "string" && v.trim()) artistNameHints.set(k, v.trim());
    }
  } catch { /* ignore */ }
}
let hintsLoaded = false;

export function rememberArtistNameHint(id: string, name: string) {
  if (!id || !name?.trim()) return;
  if (!hintsLoaded && typeof localStorage !== "undefined") {
    hintsLoaded = true;
    loadArtistHints();
  }
  if (artistNameHints.size >= 512) artistNameHints.delete(artistNameHints.keys().next().value!);
  artistNameHints.set(id, name.trim().slice(0, 120));
  try {
    localStorage.setItem(HINTS_STORAGE, JSON.stringify(Object.fromEntries(artistNameHints)));
  } catch { /* ignore quota */ }
}

export function getArtistNameHint(id: string): string | undefined {
  if (!hintsLoaded && typeof localStorage !== "undefined") {
    hintsLoaded = true;
    loadArtistHints();
  }
  return artistNameHints.get(id);
}

function canonicalKey(q: string): string {
  return normalizeQuery(q).split(" ").filter(Boolean).sort().join(" ");
}

function saveHintsFromRows(rows: UnifiedRow[]) {
  for (const r of rows) {
    if (r.id && r.title) rememberArtistNameHint(r.id, r.title);
  }
}

export function peekUnifiedSearch(query: string): UnifiedSearchResponse | undefined {
  const key = canonicalKey(query);
  if (!key) return;
  const hit = allCache.get(key);
  if (hit && Date.now() - hit.at < STALE_TTL) return hit.data;
  try {
    const raw = localStorage.getItem("avren-hs-" + key);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { at?: number; data?: UnifiedSearchResponse };
    if (parsed?.at && parsed.data && Date.now() - parsed.at < STALE_TTL) {
      allCache.set(key, { at: parsed.at, data: parsed.data });
      return parsed.data;
    }
  } catch { /* ignore */ }
}

export async function fetchUnifiedSearch(
  query: string,
  signal?: AbortSignal,
): Promise<UnifiedSearchResponse> {
  const trimmed = query.trim();
  const key = canonicalKey(trimmed);
  const hit = allCache.get(key);
  if (hit && Date.now() - hit.at < ALL_TTL) {
    return hit.data;
  }
  const existing = inFlight.get("all:" + key) as Promise<UnifiedSearchResponse> | undefined;
  if (existing) return existing;

  const work = (async () => {
    // On-device HyperSearch v4 first (<350ms, 0ms Render hop, $0 Render bandwidth!).
    if (hasLocalMetaBridge()) {
      const local = await deviceUnifiedSearch(trimmed, signal).catch(() => undefined);
      if (local) return local;
    }
    return api<UnifiedSearchResponse>("search/all", { query: trimmed }, signal);
  })()
    .then((data) => {
      saveHintsFromRows(data.artists ?? []);
      saveHintsFromRows(data.albums ?? []);
      saveHintsFromRows(data.playlists ?? []);
      if (data.topResult && (data.topResult.entityKind === "artist" || data.topResult.entityKind === "album" || data.topResult.entityKind === "playlist")) {
        rememberArtistNameHint(data.topResult.id, data.topResult.title);
      }
      const entry = { at: Date.now(), data };
      if (allCache.size >= 60) allCache.delete(allCache.keys().next().value!);
      allCache.set(key, entry);
      try {
        localStorage.setItem("avren-hs-" + key, JSON.stringify(entry));
      } catch { /* storage full */ }
      return data;
    })
    .finally(() => {
      inFlight.delete("all:" + key);
    });
  inFlight.set("all:" + key, work);
  return work;
}

export function clearSearchClientCache(query?: string) {
  if (query?.trim()) {
    const key = canonicalKey(query);
    allCache.delete(key);
    suggestCache.delete(key);
    try { localStorage.removeItem("avren-hs-" + key); } catch { /* ignore */ }
    return;
  }
  allCache.clear();
  suggestCache.clear();
}

export async function fetchSuggestions(query: string, signal?: AbortSignal): Promise<string[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const key = canonicalKey(trimmed);
  const hit = suggestCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.items;
  try {
    let items: string[] = [];
    // On-device autocomplete first (0 Render load, works while Render is asleep/offline).
    if (hasLocalMetaBridge()) {
      const auto = await saavnCall<{
        topquery?: { data?: { title?: string }[] };
        songs?: { data?: { title?: string }[] };
        artists?: { data?: { title?: string }[] };
        albums?: { data?: { title?: string }[] };
      }>({ __call: "autocomplete.get", cc: "in", query: trimmed.slice(0, 80) }, signal);
      if (auto) {
        const seen = new Set<string>();
        const push = (raw?: string) => {
          const clean = decodeHtmlEntities(raw || "").trim();
          const norm = normalizeQuery(clean);
          if (!clean || !norm || seen.has(norm)) return;
          seen.add(norm);
          items.push(clean);
        };
        for (const r of auto.topquery?.data ?? []) push(r.title);
        for (const r of auto.artists?.data ?? []) push(r.title);
        for (const r of auto.songs?.data ?? []) push(r.title);
        for (const r of auto.albums?.data ?? []) push(r.title);
        items = items.slice(0, 6);
      }
    }
    if (!items.length && !hasLocalMetaBridge()) {
      const res = await api<{ suggestions?: string[] }>(
        "search/suggest?q=" + encodeURIComponent(trimmed),
        undefined,
        signal,
      );
      items = Array.isArray(res?.suggestions) ? res.suggestions : [];
    }
    if (suggestCache.size >= 120) suggestCache.delete(suggestCache.keys().next().value!);
    suggestCache.set(key, { at: Date.now(), items });
    return items;
  } catch {
    return hit?.items ?? [];
  }
}

export const MOOD_TILES = [
  { id: "pop", label: "Pop", query: "pop hits", hue: "linear-gradient(135deg,#e11d48,#f97316)" },
  { id: "hiphop", label: "Hip-Hop", query: "hip hop rap hits", hue: "linear-gradient(135deg,#7c3aed,#2563eb)" },
  { id: "rnb", label: "R&B", query: "r&b soul chill", hue: "linear-gradient(135deg,#0f766e,#06b6d4)" },
  { id: "bollywood", label: "Bollywood", query: "bollywood trending hits", hue: "linear-gradient(135deg,#d97706,#dc2626)" },
  { id: "indie", label: "Indie", query: "indie alternative", hue: "linear-gradient(135deg,#15803d,#0d9488)" },
  { id: "electronic", label: "Electronic", query: "electronic house edm", hue: "linear-gradient(135deg,#4f46e5,#ec4899)" },
  { id: "rock", label: "Rock", query: "classic rock anthems", hue: "linear-gradient(135deg,#475569,#b91c1c)" },
  { id: "lofi", label: "Lo-Fi", query: "lofi chill beats", hue: "linear-gradient(135deg,#6d28d9,#0ea5e9)" },
  { id: "workout", label: "Workout", query: "workout gym energy", hue: "linear-gradient(135deg,#ea580c,#eab308)" },
  { id: "focus", label: "Focus", query: "deep focus instrumental", hue: "linear-gradient(135deg,#0369a1,#334155)" },
  { id: "chill", label: "Chill", query: "late night chill vibes", hue: "linear-gradient(135deg,#312e81,#7c3aed)" },
  { id: "classics", label: "Classics", query: "timeless classics hits", hue: "linear-gradient(135deg,#92400e,#ca8a04)" },
] as const;
