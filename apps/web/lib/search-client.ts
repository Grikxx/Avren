import { catalogSignal, catalogStorageKey, onCatalogReset } from "./catalog-session";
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
  providerId?: string;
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
type Batch = (data: UnifiedSearchResponse) => void;
type SearchJob = {
  work: Promise<UnifiedSearchResponse>;
  controller: AbortController;
  listeners: Set<Batch>;
  latest?: UnifiedSearchResponse;
};
const inFlight = new Map<string, SearchJob>();

function subscribe(key: string, job: SearchJob, signal?: AbortSignal, onBatch?: Batch) {
  const listener: Batch = data => onBatch?.(data);
  job.listeners.add(listener);
  if (job.latest) listener(job.latest);
  return new Promise<UnifiedSearchResponse>((resolve, reject) => {
    function abort() {
      job.listeners.delete(listener);
      if (!job.listeners.size && inFlight.get(key) === job) {
        inFlight.delete(key);
        job.controller.abort();
      }
      reject(signal?.reason ?? new DOMException("Canceled", "AbortError"));
    }
    signal?.addEventListener("abort", abort, { once: true });
    job.work.then(resolve, reject).finally(() => {
      signal?.removeEventListener("abort", abort);
      job.listeners.delete(listener);
    });
  });
}
const artistNameHints = new Map<string, string>();

const HINTS_STORAGE = "avren-artist-hints";
function loadArtistHints() {
  try {
    const key = catalogStorageKey(HINTS_STORAGE);
    if (!key) return;
    const raw = JSON.parse(localStorage.getItem(key) || "{}") as Record<string, string>;
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "string" && v.trim()) artistNameHints.set(k, v.trim());
    }
  } catch { /* ignore */ }
}
let hintsLoaded = false;
let saveHints: ReturnType<typeof setTimeout> | undefined;
onCatalogReset(() => {
  clearSearchClientCache();
  artistNameHints.clear();
  hintsLoaded = false;
  clearTimeout(saveHints);
  saveHints = undefined;
});

export function rememberArtistNameHint(id: string, name: string) {
  if (!id || !name?.trim()) return;
  if (!hintsLoaded && typeof localStorage !== "undefined") {
    hintsLoaded = true;
    loadArtistHints();
  }
  if (artistNameHints.get(id) === name.trim()) return;
  if (artistNameHints.size >= 512) artistNameHints.delete(artistNameHints.keys().next().value!);
  artistNameHints.set(id, name.trim().slice(0, 120));
  const key = catalogStorageKey(HINTS_STORAGE);
  if (!key || saveHints) return;
  saveHints = setTimeout(() => {
    saveHints = undefined;
    try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(artistNameHints))); } catch { /* quota */ }
  }, 0);
}

export function getArtistNameHint(id: string): string | undefined {
  if (!hintsLoaded && typeof localStorage !== "undefined") {
    hintsLoaded = true;
    loadArtistHints();
  }
  return artistNameHints.get(id);
}

function canonicalKey(q: string): string {
  return q.trim().normalize("NFC").toLowerCase().replace(/\s+/g, " ");
}

function saveHintsFromRows(rows: UnifiedRow[]) {
  for (const r of rows) {
    if (r.providerId) rememberEntityRawId(r.id, r.providerId);
    if (r.id && r.title) rememberArtistNameHint(r.id, r.title);
  }
}

export function peekUnifiedSearch(query: string): UnifiedSearchResponse | undefined {
  const key = canonicalKey(query);
  if (!key) return;
  const hit = allCache.get(key);
  if (hit && Date.now() - hit.at < STALE_TTL) return hit.data;
  try {
    const storage = catalogStorageKey("avren-hs-" + key);
    if (!storage) return;
    const raw = localStorage.getItem(storage);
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
  subscriber?: AbortSignal,
  onBatch?: Batch,
): Promise<UnifiedSearchResponse> {
  subscriber?.throwIfAborted();
  const trimmed = query.trim();
  const key = canonicalKey(trimmed);
  const hit = allCache.get(key);
  if (hit && Date.now() - hit.at < ALL_TTL) {
    return hit.data;
  }
  const existing = inFlight.get(key);
  if (existing) return subscribe(key, existing, subscriber, onBatch);
  const controller = new AbortController();
  const signal = catalogSignal(controller.signal);
  const listeners = new Set<Batch>();
  const work = (async () => {
    // On-device HyperSearch v4 first (<350ms, 0ms Render hop, $0 Render bandwidth!).
    if (hasLocalMetaBridge()) {
      const local = await deviceUnifiedSearch(trimmed, signal, data => {
        if (signal.aborted) return;
        job.latest = data;
        listeners.forEach(listener => listener(data));
      }).catch(() => undefined);
      signal.throwIfAborted();
      if (local) return local;
    }
    return api<UnifiedSearchResponse>("search/all", { query: trimmed }, signal);
  })()
    .then((data) => {
      signal.throwIfAborted();
      if (!data.topResult && ![data.songs, data.artists, data.albums, data.eps, data.playlists, data.podcasts]
          .some(rows => rows?.length)) return data;
      saveHintsFromRows(data.artists ?? []);
      saveHintsFromRows(data.albums ?? []);
      saveHintsFromRows(data.eps ?? []);
      saveHintsFromRows(data.playlists ?? []);
      if (data.topResult && (data.topResult.entityKind === "artist" || data.topResult.entityKind === "album" || data.topResult.entityKind === "playlist")) {
        rememberArtistNameHint(data.topResult.id, data.topResult.title);
      }
      const entry = { at: Date.now(), data };
      if (allCache.size >= 60) allCache.delete(allCache.keys().next().value!);
      allCache.set(key, entry);
      try {
        const storage = catalogStorageKey("avren-hs-" + key);
        if (storage) localStorage.setItem(storage, JSON.stringify(entry));
      } catch { /* storage full */ }
      return data;
    })
    .finally(() => {
      if (inFlight.get(key)?.controller === controller) inFlight.delete(key);
    });
  const job: SearchJob = { work, controller, listeners };
  inFlight.set(key, job);
  return subscribe(key, job, subscriber, onBatch);
}

export function clearSearchClientCache(query?: string) {
  if (query?.trim()) {
    const key = canonicalKey(query);
    inFlight.get(key)?.controller.abort();
    inFlight.delete(key);
    allCache.delete(key);
    suggestCache.delete(key);
    const storage = catalogStorageKey("avren-hs-" + key);
    try { if (storage) localStorage.removeItem(storage); } catch { /* ignore */ }
    return;
  }
  for (const job of inFlight.values()) job.controller.abort();
  inFlight.clear();
  allCache.clear();
  suggestCache.clear();
}

export async function fetchSuggestions(query: string, signal?: AbortSignal): Promise<string[]> {
  signal = catalogSignal(signal);
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const key = canonicalKey(trimmed);
  const hit = suggestCache.get(key);
  if (hit && Date.now() - hit.at < (hit.items.length ? 10 * 60_000 : 10_000)) return hit.items;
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
      if (!auto || signal?.aborted) return [];
      {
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
    if (signal?.aborted) return [];
    if (suggestCache.size >= 120) suggestCache.delete(suggestCache.keys().next().value!);
    suggestCache.set(key, { at: Date.now(), items });
    return items;
  } catch {
    return hit?.items ?? [];
  }
}

export const MOOD_TILES = [
  { id: "happy", label: "Happy", query: "happy feel good pop", hue: "linear-gradient(135deg,#be6015,#e8a324)" },
  { id: "sad", label: "Sad", query: "sad emotional ballads", hue: "linear-gradient(135deg,#324c82,#638ecb)" },
  { id: "romantic", label: "Romantic", query: "romantic love songs", hue: "linear-gradient(135deg,#bd275c,#e87674)" },
  { id: "party", label: "Party", query: "party club hits", hue: "linear-gradient(135deg,#7a33ce,#de438b)" },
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
