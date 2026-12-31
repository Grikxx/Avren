import { catalogStorageKey, onCatalogReset } from "./catalog-session";
// Avren v4 Canonical Track, Studio Title Cleaner, Fast-Path Table & Single-Thumbnail Registry.
// Law: One Song = One Canonical Key = One Official Studio Cover Across Every Platform Screen.

const QUALIFIERS = [
  "live", "remix", "cover", "karaoke", "instrumental", "slowed",
  "reverb", "sped up", "8d", "acoustic", "lofi", "demo", "unplugged", "mashup",
] as const;

export function decodeHtmlEntities(input = ""): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

// Removes YouTube video junk while preserving real edition qualifiers (Remix, Acoustic, Live, etc.).
export function cleanStudioTitle(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\s*(?:\[|\()\s*(?:official\s+)?(?:music\s+)?(?:video|audio|lyric(?:s)?(?:\s+video)?|visualizer|hd|4k|hq|mv|full\s+(?:song|video|audio)|out\s+now|from\s+[^)\]]*|original\s+motion\s+picture[^)\]]*|video\s+song|lyrical|jukebox)\s*(?:\]|\))/gi, " ")
    .replace(/\s*\|\s*(?:t-series|sony\s+music|zee\s+music|yrf|saregama|tips|speed\s+records|white\s+hill|geet\s+mp3|desi\s+melodies|official|latest\s+.*|new\s+.*|full\s+.*|punjabi\s+.*|hindi\s+.*).*$/i, " ")
    .replace(/\s*(?:feat\.?|ft\.?|featuring)\s+[^)\]]*/gi, " ")
    .replace(/#[a-z0-9_]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanArtistName(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\s*-\s*(?:topic|vevo|official)\s*$/i, "")
    .replace(/\s*vevo\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeText(raw: string): string {
  return cleanStudioTitle(raw)
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function leadArtistNorm(artist: string): string {
  const first = cleanArtistName(artist).split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b|\/)\s*/i)[0] || artist;
  return normalizeText(first);
}

export function editionQualifiers(raw: string): Set<string> {
  const lower = decodeHtmlEntities(raw).toLowerCase();
  const out = new Set<string>();
  for (const q of QUALIFIERS) {
    if (new RegExp("\\b" + q.replace(" ", "\\s+") + "\\b", "i").test(lower)) out.add(q);
  }
  return out;
}

export function canonicalKey(title: string, artist: string): string {
  const t = normalizeText(title);
  const a = leadArtistNorm(artist);
  if (!t) return "";
  return `${t}|${a}`;
}

export function matchesEdition(aTitle: string, bTitle: string): boolean {
  const qa = editionQualifiers(aTitle);
  const qb = editionQualifiers(bTitle);
  for (const q of QUALIFIERS) {
    if (qa.has(q) !== qb.has(q)) return false;
  }
  return true;
}

// Cover tiers: 1 = Apple Music / iTunes 600x600 studio cover (locked forever once resolved!)
//              2 = JioSaavn 500x500 official square cover
//              3 = Artist portrait (stored separately under "artist:<norm>")
export type CoverTier = 1 | 2 | 3;

export type CanonicalEntry = {
  coverUrl?: string;
  coverTier?: CoverTier;
  saavnId?: string;
  encUrl?: string;
  lang?: string;
  playCount?: number;
  updatedAt: number;
};

const STORE_KEY = "avren-canon-v4";
const MAX_ENTRIES = 800;
const memory = new Map<string, CanonicalEntry>();
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

onCatalogReset(() => {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  memory.clear();
  loaded = false;
});

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  if (typeof localStorage === "undefined") return;
  try {
    const key = catalogStorageKey(STORE_KEY);
    if (!key) return;
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const obj = JSON.parse(raw) as Record<string, CanonicalEntry>;
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === "object") memory.set(k, v);
    }
  } catch { /* ignore corrupt cache */ }
}

function scheduleSave() {
  const key = catalogStorageKey(STORE_KEY);
  if (!key || typeof localStorage === "undefined" || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      const sorted = [...memory.entries()]
        .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
        .slice(0, MAX_ENTRIES);
      localStorage.setItem(key, JSON.stringify(Object.fromEntries(sorted)));
    } catch { /* storage full */ }
  }, 600);
}

export function isTrustedStudioCover(url?: string): boolean {
  if (!url) return false;
  return /^https:\/\/(?:is1-ssl\.mzstatic\.com|c\.saavncdn\.com|c\.sop\.saavncdn\.com|cdn-images\.dzcdn\.net|e-cdns-images\.dzcdn\.net)\//.test(url);
}

export function upgradeAppleArt(url: string, size: 300 | 600 | 1000 = 600): string {
  return url.replace(/\/\d+x\d+(?:bb|bf)?\.(jpg|jpeg|png|webp)$/i, `/${size}x${size}bb.$1`);
}

export function registerCanonicalCover(
  title: string,
  artist: string,
  url: string | undefined,
  tier: CoverTier,
  meta?: { saavnId?: string; encUrl?: string; lang?: string; playCount?: number },
) {
  ensureLoaded();
  const key = canonicalKey(title, artist);
  if (!key) return;
  const prev = memory.get(key);
  const validUrl = url && isTrustedStudioCover(url) ? url : undefined;
  // Lock-in rule: NEVER downgrade a Tier 1 Apple Music studio cover to a lower tier!
  const shouldUpdateCover =
    !!validUrl && (!prev?.coverUrl || !prev.coverTier || tier <= prev.coverTier);
  const next: CanonicalEntry = {
    coverUrl: shouldUpdateCover ? validUrl : prev?.coverUrl,
    coverTier: shouldUpdateCover ? tier : prev?.coverTier,
    saavnId: meta?.saavnId ?? prev?.saavnId,
    encUrl: meta?.encUrl ?? prev?.encUrl,
    lang: meta?.lang ?? prev?.lang,
    playCount: meta?.playCount ?? prev?.playCount,
    updatedAt: Date.now(),
  };
  memory.delete(key);
  memory.set(key, next);
  if (memory.size > MAX_ENTRIES) memory.delete(memory.keys().next().value!);
  scheduleSave();
}

export function registerArtistPortrait(name: string, url?: string) {
  ensureLoaded();
  const key = "artist:" + normalizeText(name);
  if (!key || key === "artist:" || !url || !isTrustedStudioCover(url)) return;
  memory.set(key, { coverUrl: url, coverTier: 3, updatedAt: Date.now() });
  scheduleSave();
}

export function getCanonicalEntry(title: string, artist: string): CanonicalEntry | undefined {
  ensureLoaded();
  const key = canonicalKey(title, artist);
  return key ? memory.get(key) : undefined;
}

export function getCanonicalCover(
  track: { title?: string; artist?: string; coverUrl?: string },
): string {
  ensureLoaded();
  if (track.title && track.artist) {
    const entry = memory.get(canonicalKey(track.title, track.artist));
    if (entry?.coverUrl) return entry.coverUrl;
  }
  const fallback = track.coverUrl || "/art/records.jpg";
  if (/^https:\/\/c(?:\.sop)?\.saavncdn\.com\//.test(fallback)) {
    return fallback.replace(/(?:50x50|150x150)(?=\.(?:jpg|jpeg|png|webp))/i, "500x500");
  }
  return fallback;
}

export function getArtistPortrait(name: string, fallback?: string): string {
  ensureLoaded();
  const hit = memory.get("artist:" + normalizeText(name))?.coverUrl;
  return hit || fallback || "/art/records.jpg";
}

export function getCanonicalFastPathByTrack(title: string, artist: string) {
  const entry = getCanonicalEntry(title, artist);
  if (!entry?.saavnId && !entry?.encUrl) return;
  return { saavnId: entry.saavnId, encUrl: entry.encUrl };
}

export function clearCanonicalRegistry() {
  memory.clear();
  try { const key = catalogStorageKey(STORE_KEY); if (key) localStorage.removeItem(key); } catch { /* ignore */ }
}
