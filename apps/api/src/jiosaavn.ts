// Pure TypeScript DES-ECB + JioSaavn L1 resolver (zero native/OpenSSL legacy deps).
// Works identically on Node 20/22/24/26+, Electron, and Render.
import { HttpError } from "./http-error";
import { isHealthy, recordFailure, recordSuccess } from "./provider-health";

export type AudioSource = { ext: "m4a" | "webm"; rate: number; url: URL; source: "saavn" | "piped" | "youtube" };

export type SaavnTrack = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  year?: string;
  duration: number;
  coverUrl: string;
  encryptedUrl?: string;
  playCount?: number;
  language?: string;
};

// Standard FIPS 46-3 DES tables
const IP = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
const FP = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
const E = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
const P = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
const PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
const PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
const SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
const SBOX = [
  [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
  [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
  [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
  [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
  [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
  [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
  [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
  [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11],
];

function getBit(buf: Uint8Array, pos: number): number {
  const i = pos - 1;
  return (buf[i >> 3]! >> (7 - (i & 7))) & 1;
}
function setBit(buf: Uint8Array, pos: number, val: number) {
  const i = pos - 1;
  if (val) buf[i >> 3]! |= 1 << (7 - (i & 7));
}
function permute(input: Uint8Array, table: number[], outBytes: number): Uint8Array {
  const out = new Uint8Array(outBytes);
  for (let i = 0; i < table.length; i++) setBit(out, i + 1, getBit(input, table[i]!));
  return out;
}
function rotLeft28(val: number, shift: number): number {
  return ((val << shift) | (val >>> (28 - shift))) & 0x0fffffff;
}
function buildSubkeys(key: Uint8Array): Uint8Array[] {
  const k56 = permute(key, PC1, 7);
  let c = 0;
  let d = 0;
  for (let i = 1; i <= 28; i++) c = (c << 1) | getBit(k56, i);
  for (let i = 29; i <= 56; i++) d = (d << 1) | getBit(k56, i);
  const cd = new Uint8Array(7);
  const keys: Uint8Array[] = [];
  for (let r = 0; r < 16; r++) {
    c = rotLeft28(c, SHIFTS[r]!);
    d = rotLeft28(d, SHIFTS[r]!);
    cd.fill(0);
    for (let i = 0; i < 28; i++) {
      setBit(cd, i + 1, (c >>> (27 - i)) & 1);
      setBit(cd, i + 29, (d >>> (27 - i)) & 1);
    }
    keys.push(permute(cd, PC2, 6));
  }
  return keys;
}
function feistel(r: Uint8Array, subkey: Uint8Array): Uint8Array {
  const exp = permute(r, E, 6);
  for (let i = 0; i < 6; i++) exp[i]! ^= subkey[i]!;
  const sOut = new Uint8Array(4);
  for (let b = 0; b < 8; b++) {
    const off = b * 6 + 1;
    const row = (getBit(exp, off) << 1) | getBit(exp, off + 5);
    const col = (getBit(exp, off + 1) << 3) | (getBit(exp, off + 2) << 2) | (getBit(exp, off + 3) << 1) | getBit(exp, off + 4);
    const val = SBOX[b]![row * 16 + col]!;
    if (b % 2 === 0) sOut[b >> 1]! |= val << 4;
    else sOut[b >> 1]! |= val;
  }
  return permute(sOut, P, 4);
}

const SAAVN_KEY = new TextEncoder().encode("38346591");
const SAAVN_DEC_KEYS = buildSubkeys(SAAVN_KEY).reverse();

export function decryptMediaUrl(encryptedBase64: string): string {
  const data = Buffer.from(encryptedBase64.trim(), "base64");
  if (!data.length || data.length % 8 !== 0 || data.length > 1024)
    throw new HttpError(502, "Invalid media token.");
  const out = new Uint8Array(data.length);
  for (let off = 0; off < data.length; off += 8) {
    const block = permute(data.subarray(off, off + 8), IP, 8);
    let left = block.slice(0, 4);
    let right = block.slice(4, 8);
    for (let r = 0; r < 16; r++) {
      const f = feistel(right, SAAVN_DEC_KEYS[r]!);
      const nextRight = new Uint8Array(4);
      for (let i = 0; i < 4; i++) nextRight[i] = left[i]! ^ f[i]!;
      left = right;
      right = nextRight;
    }
    const merged = new Uint8Array(8);
    merged.set(right, 0);
    merged.set(left, 4);
    out.set(permute(merged, FP, 8), off);
  }
  // PKCS#5/7 unpad
  const pad = out[out.length - 1]!;
  if (pad < 1 || pad > 8 || pad > out.length) throw new HttpError(502, "Invalid media padding.");
  for (let i = out.length - pad; i < out.length; i++) {
    if (out[i] !== pad) throw new HttpError(502, "Invalid media padding.");
  }
  return new TextDecoder().decode(out.subarray(0, out.length - pad));
}

export function isTrustedSaavnUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname.endsWith(".saavncdn.com") && !u.port && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function decodeHtml(input = ""): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

const QUALIFIERS = ["live", "remix", "cover", "karaoke", "instrumental", "slowed", "reverb", "sped up", "8d", "acoustic", "lofi", "demo", "unplugged", "mashup"];

export function cleanText(value: string): string {
  return decodeHtml(value)
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .toLowerCase()
    .replace(/\s*(?:\[|\()\s*(?:official\s+)?(?:music\s+)?(?:video|audio|lyric(?:s)?|visualizer|hd|4k|hq|mv|full\s+song|from\s+[^)\]]*)\s*(?:\]|\))/gi, " ")
    .replace(/\s*(?:feat\.?|ft\.?|featuring)\s+.*$/i, " ")
    .replace(/\s*-\s*(?:topic|vevo)\s*$/i, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function qualifiersOf(value: string): Set<string> {
  const lower = decodeHtml(value).toLowerCase();
  const found = new Set<string>();
  for (const q of QUALIFIERS) {
    if (new RegExp("\\b" + q.replace(" ", "\\s+") + "\\b", "i").test(lower)) found.add(q);
  }
  return found;
}

function leadArtist(artist: string): string {
  return cleanText(artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*/i)[0] || artist);
}

function tokenOverlap(a: string, b: string): number {
  const sa = new Set(a.split(" ").filter(Boolean));
  const sb = new Set(b.split(" ").filter(Boolean));
  if (!sa.size || !sb.size) return 0;
  let common = 0;
  for (const tok of sa) if (sb.has(tok)) common++;
  return common / Math.max(sa.size, sb.size);
}

// Strict anti-mismatch check: avoids playing covers, live edits, or wrong songs.
export function matchesCandidate(
  query: { title: string; artist: string; duration?: number },
  candidate: { title: string; artist: string; duration: number },
): number {
  const qt = cleanText(query.title);
  const ct = cleanText(candidate.title);
  if (!qt || !ct) return 0;

  const qQual = qualifiersOf(query.title);
  const cQual = qualifiersOf(candidate.title);
  for (const q of QUALIFIERS) {
    if (qQual.has(q) !== cQual.has(q)) return 0;
  }

  const titleScore = qt === ct ? 1 : tokenOverlap(qt, ct);
  if (titleScore < 0.72) return 0;

  const qa = leadArtist(query.artist);
  const ca = leadArtist(candidate.artist);
  const artistScore = !qa || !ca ? 0.5 : ca.includes(qa) || qa.includes(ca) ? 1 : tokenOverlap(qa, ca);
  if (qa && ca && artistScore < 0.6) return 0;

  let durScore = 0.7;
  if (query.duration && query.duration > 10 && candidate.duration > 10) {
    const diff = Math.abs(query.duration - candidate.duration);
    if (diff > 6) return 0;
    durScore = 1 - diff / 10;
  }

  return titleScore * 0.5 + artistScore * 0.35 + durScore * 0.15;
}

type RawSaavnItem = {
  id?: string;
  title?: string;
  song?: string;
  primary_artists?: string;
  singers?: string;
  album?: string;
  duration?: string | number;
  encrypted_media_url?: string;
  play_count?: string | number;
  language?: string;
  year?: string;
  image?: string;
  more_info?: {
    duration?: string | number;
    album?: string;
    encrypted_media_url?: string;
    artistMap?: { primary_artists?: { name?: string }[] };
  };
};

export function upgradeSaavnArt(raw = ""): string {
  const s = raw
    .trim()
    .replace(/^http:\/\//i, "https://")
    .replace(/(?:50x50|150x150)(?=\.(?:jpg|jpeg|png|webp))/i, "500x500");
  return s.startsWith("https://c.saavncdn.com/") || s.startsWith("https://c.sop.saavncdn.com/")
    ? s
    : "/art/records.jpg";
}

function parseItem(raw: RawSaavnItem): SaavnTrack | undefined {
  const titleRaw = raw?.title || raw?.song || "";
  if (!raw?.id || !titleRaw) return;
  const seenA = new Set<string>();
  const v4Artists = (raw.more_info?.artistMap?.primary_artists ?? [])
    .map((a) => decodeHtml(a?.name || "").trim())
    .filter((name) => {
      const k = name.toLowerCase().replace(/[^a-z0-9]+/g, "");
      if (!k || seenA.has(k)) return false;
      seenA.add(k);
      return true;
    });
  const artist =
    v4Artists.join(", ") ||
    decodeHtml(raw.primary_artists || raw.singers || "").trim() ||
    "Unknown";
  const duration = Math.max(0, Math.round(Number(raw.more_info?.duration ?? raw.duration) || 0));
  const albumRaw = raw.more_info?.album || raw.album;
  const enc = raw.more_info?.encrypted_media_url || raw.encrypted_media_url;
  const pc = Number(raw.play_count);
  return {
    id: String(raw.id),
    title: decodeHtml(titleRaw).trim(),
    artist,
    album: albumRaw ? decodeHtml(albumRaw).trim() : undefined,
    year: raw.year ? String(raw.year) : undefined,
    duration,
    coverUrl: upgradeSaavnArt(String(raw.image || "")),
    encryptedUrl: enc || undefined,
    playCount: Number.isFinite(pc) && pc > 0 ? pc : undefined,
    language: raw.language ? String(raw.language).toLowerCase() : undefined,
  };
}

export async function searchSaavn(query: string, signal?: AbortSignal, limit = 6): Promise<SaavnTrack[]> {
  if (!query.trim() || !isHealthy("saavn")) return [];
  const t0 = Date.now();
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "search.getResults");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("api_version", "4");
  url.searchParams.set("ctx", "web64");
  url.searchParams.set("q", query.trim().slice(0, 140));
  url.searchParams.set("p", "1");
  url.searchParams.set("n", String(Math.min(10, Math.max(1, limit))));
  const deadline = AbortSignal.timeout(4000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) throw new Error("Saavn HTTP " + res.status);
    const data = (await res.json()) as { results?: RawSaavnItem[] };
    recordSuccess("saavn", Date.now() - t0);
    return (data.results ?? []).flatMap((r) => {
      const parsed = parseItem(r);
      return parsed ? [parsed] : [];
    });
  } catch {
    if (!signal?.aborted) recordFailure("saavn");
    return [];
  }
}

export function buildSaavnSources(encryptedUrl: string): AudioSource[] {
  const base = decryptMediaUrl(encryptedUrl);
  if (!isTrustedSaavnUrl(base)) return [];
  const variants: [number, string][] = [
    [96, "_96.mp4"],
    [160, "_160.mp4"],
    [320, "_320.mp4"],
  ];
  const out: AudioSource[] = [];
  for (const [rate, suffix] of variants) {
    const candidate = base.replace(/_(?:96|160|320)\.(?:mp4|m4a)$/, suffix);
    if (isTrustedSaavnUrl(candidate)) {
      out.push({ ext: "m4a", rate, url: new URL(candidate), source: "saavn" });
    }
  }
  return out;
}

export async function matchSaavnTrack(
  query: { title: string; artist: string; duration?: number },
  signal?: AbortSignal,
): Promise<{ saavnId: string; track: SaavnTrack; sources: AudioSource[] } | undefined> {
  const cleanedTitle = cleanText(query.title);
  const cleanedArtist = leadArtist(query.artist);
  if (!cleanedTitle) return;
  const searchQuery = [cleanedTitle, cleanedArtist].filter(Boolean).join(" ");
  const items = await searchSaavn(searchQuery, signal, 6);
  let best: { score: number; item: SaavnTrack } | undefined;
  for (const item of items) {
    if (!item.encryptedUrl) continue;
    const score = matchesCandidate(query, item);
    if (score > (best?.score ?? 0)) best = { score, item };
  }
  if (!best || best.score < 0.72) return;
  try {
    const sources = buildSaavnSources(best.item.encryptedUrl!);
    if (!sources.length) return;
    return { saavnId: best.item.id, track: best.item, sources };
  } catch {
    return;
  }
}

// Fixed v1 reco.getreco unwrap: JioSaavn returns { [pid]: RawSaavnItem[] }.
export async function saavnReco(saavnId: string, signal?: AbortSignal): Promise<SaavnTrack[]> {
  if (!saavnId || !isHealthy("saavn")) return [];
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "reco.getreco");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("pid", saavnId);
  const deadline = AbortSignal.timeout(3500);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    let list: RawSaavnItem[] = [];
    if (Array.isArray(data)) {
      list = data as RawSaavnItem[];
    } else if (typeof data === "object" && data) {
      const obj = data as Record<string, unknown>;
      const nested = obj[saavnId];
      if (Array.isArray(nested)) {
        list = nested as RawSaavnItem[];
      } else {
        for (const val of Object.values(obj)) {
          if (Array.isArray(val)) list.push(...(val as RawSaavnItem[]));
          else if (typeof val === "object" && val !== null && "id" in val) list.push(val as RawSaavnItem);
        }
      }
    }
    return list.flatMap((r) => {
      const parsed = parseItem(r);
      return parsed ? [parsed] : [];
    });
  } catch {
    return [];
  }
}

// Live-verified JioSaavn WebRadio station: returns 20 cohesive 320k tracks in < 250ms.
export async function saavnWebRadio(
  seedSaavnIds: string[],
  count = 20,
  signal?: AbortSignal,
): Promise<SaavnTrack[]> {
  const cleanIds = seedSaavnIds.filter(Boolean).slice(0, 4);
  if (!cleanIds.length || !isHealthy("saavn")) return [];
  const deadline = AbortSignal.timeout(4000);
  const sig = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const createUrl = new URL("https://www.jiosaavn.com/api.php");
    createUrl.searchParams.set("__call", "webradio.createEntityStation");
    createUrl.searchParams.set("entity_id", JSON.stringify(cleanIds));
    createUrl.searchParams.set("entity_type", "queue");
    createUrl.searchParams.set("freemium", "0");
    createUrl.searchParams.set("ctx", "web64");
    createUrl.searchParams.set("api_version", "4");
    createUrl.searchParams.set("_format", "json");
    createUrl.searchParams.set("_marker", "0");
    const cRes = await fetch(createUrl, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: sig,
    });
    if (!cRes.ok) return [];
    const created = (await cRes.json()) as { stationid?: string };
    if (!created?.stationid) return [];

    const songsUrl = new URL("https://www.jiosaavn.com/api.php");
    songsUrl.searchParams.set("__call", "webradio.getSong");
    songsUrl.searchParams.set("stationid", created.stationid);
    songsUrl.searchParams.set("k", String(Math.min(30, Math.max(5, count))));
    songsUrl.searchParams.set("next", "1");
    songsUrl.searchParams.set("_format", "json");
    songsUrl.searchParams.set("_marker", "0");
    songsUrl.searchParams.set("ctx", "web64");
    songsUrl.searchParams.set("api_version", "4");
    const sRes = await fetch(songsUrl, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: sig,
    });
    if (!sRes.ok) return [];
    const payload = (await sRes.json()) as Record<string, { song?: RawSaavnItem }>;
    return Object.values(payload ?? {}).flatMap((entry) => {
      if (!entry || typeof entry !== "object" || !entry.song) return [];
      const parsed = parseItem(entry.song);
      return parsed ? [parsed] : [];
    });
  } catch {
    return [];
  }
}

export type SaavnArtistV1 = {
  id: string;
  name: string;
  coverUrl: string;
  followerCount: number;
  bio?: string;
  topSongs: SaavnTrack[];
  topAlbums: { id: string; title: string; year?: string; coverUrl: string; kind: "album" | "ep" | "single" }[];
  similarArtists: { id: string; name: string; coverUrl: string }[];
};

// Fixed v1 artist.getArtistPageDetails (WITHOUT api_version=4, which drops topSongs/topAlbums!).
export async function saavnArtistV1(artistId: string, signal?: AbortSignal): Promise<SaavnArtistV1 | undefined> {
  if (!artistId || !isHealthy("saavn")) return;
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "artist.getArtistPageDetails");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("artistId", artistId);
  url.searchParams.set("n_song", "20");
  url.searchParams.set("n_album", "16");
  const deadline = AbortSignal.timeout(3500);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      artistId?: string;
      name?: string;
      image?: string;
      follower_count?: string | number;
      bio?: string;
      topSongs?: RawSaavnItem[] | { songs?: RawSaavnItem[] };
      topAlbums?: { albumid?: string; id?: string; title?: string; album?: string; name?: string; year?: string; image?: string; imageUrl?: string; numSongs?: number | string; songs?: unknown[] }[] | { albums?: { albumid?: string; id?: string; title?: string; album?: string; name?: string; year?: string; image?: string; imageUrl?: string; numSongs?: number | string }[] };
      similarArtists?: { id?: string; name?: string; image_url?: string; image?: string }[];
    };
    const rawSongs = Array.isArray(data.topSongs) ? data.topSongs : data.topSongs?.songs ?? [];
    const rawAlbums = Array.isArray(data.topAlbums) ? data.topAlbums : data.topAlbums?.albums ?? [];
    let bio: string | undefined;
    if (typeof data.bio === "string" && data.bio.trim()) {
      try {
        const parsed = JSON.parse(data.bio) as { text?: string }[];
        if (Array.isArray(parsed)) bio = parsed.map((p) => p?.text || "").join("\n").trim().slice(0, 600) || undefined;
      } catch {
        bio = data.bio.trim().slice(0, 600);
      }
    }
    return {
      id: String(data.artistId || artistId),
      name: decodeHtml(data.name || "").trim(),
      coverUrl: upgradeSaavnArt(String(data.image || "")),
      followerCount: Number(data.follower_count) || 0,
      bio,
      topSongs: rawSongs.flatMap((s) => {
        const p = parseItem(s);
        return p ? [p] : [];
      }),
      topAlbums: rawAlbums.flatMap((a) => {
        const id = a.albumid || a.id;
        const title = a.title || a.album || a.name;
        if (!id || !title) return [];
        const count = Number(a.numSongs);
        const kind: "album" | "ep" | "single" =
          Number.isFinite(count) && count > 0
            ? count <= 2
              ? "single"
              : count <= 6
                ? "ep"
                : "album"
            : "album";
        return [{
          id: String(id),
          title: decodeHtml(title).trim(),
          year: a.year ? String(a.year) : undefined,
          coverUrl: upgradeSaavnArt(String(a.imageUrl || a.image || "")),
          kind,
        }];
      }),
      similarArtists: (data.similarArtists ?? []).flatMap((a) => {
        if (!a?.id || !a?.name) return [];
        return [{
          id: String(a.id),
          name: decodeHtml(a.name).trim(),
          coverUrl: upgradeSaavnArt(String(a.image_url || a.image || "")),
        }];
      }),
    };
  } catch {
    return;
  }
}

export type SaavnAutoItem = {
  id: string;
  title: string;
  subtitle?: string;
  type?: string;
  year?: string;
  coverUrl: string;
  duration?: number;
  ctr?: number;
};

export type SaavnAutocompleteResult = {
  topQuery: SaavnAutoItem[];
  songs: SaavnAutoItem[];
  albums: SaavnAutoItem[];
  artists: SaavnAutoItem[];
  playlists: SaavnAutoItem[];
};

const EMPTY_AUTO: SaavnAutocompleteResult = {
  topQuery: [],
  songs: [],
  albums: [],
  artists: [],
  playlists: [],
};

function parseAutoItem(raw: {
  id?: string;
  title?: string;
  description?: string;
  type?: string;
  image?: string;
  ctr?: number;
  more_info?: { primary_artists?: string; singers?: string; year?: string; duration?: string | number; username?: string };
}): SaavnAutoItem | undefined {
  if (!raw?.id || !raw?.title) return;
  return {
    id: String(raw.id),
    title: decodeHtml(raw.title).trim(),
    subtitle: decodeHtml(raw.more_info?.primary_artists || raw.more_info?.singers || raw.more_info?.username || raw.description || "").trim() || undefined,
    type: raw.type,
    year: raw.more_info?.year ? String(raw.more_info.year) : undefined,
    coverUrl: upgradeSaavnArt(String(raw.image || "")),
    duration: raw.more_info?.duration ? Math.max(0, Math.round(Number(raw.more_info.duration) || 0)) : undefined,
    ctr: Number.isFinite(Number(raw.ctr)) ? Number(raw.ctr) : undefined,
  };
}

// Single-shot unified search returning topQuery + songs + albums + artists + playlists in ~250ms.
export async function saavnAutocomplete(query: string, signal?: AbortSignal): Promise<SaavnAutocompleteResult> {
  if (!query.trim() || !isHealthy("saavn")) return EMPTY_AUTO;
  const t0 = Date.now();
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "autocomplete.get");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("cc", "in");
  url.searchParams.set("includeMetaTags", "1");
  url.searchParams.set("query", query.trim().slice(0, 120));
  const deadline = AbortSignal.timeout(3000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) throw new Error("Saavn autocomplete HTTP " + res.status);
    const data = (await res.json()) as {
      topquery?: { data?: Parameters<typeof parseAutoItem>[0][] };
      topQuery?: { data?: Parameters<typeof parseAutoItem>[0][] };
      songs?: { data?: Parameters<typeof parseAutoItem>[0][] };
      albums?: { data?: Parameters<typeof parseAutoItem>[0][] };
      artists?: { data?: Parameters<typeof parseAutoItem>[0][] };
      playlists?: { data?: Parameters<typeof parseAutoItem>[0][] };
    };
    recordSuccess("saavn", Date.now() - t0);
    const mapList = (arr?: Parameters<typeof parseAutoItem>[0][]) =>
      (arr ?? []).flatMap((x) => {
        const p = parseAutoItem(x);
        return p ? [p] : [];
      });
    return {
      topQuery: mapList(data.topquery?.data ?? data.topQuery?.data),
      songs: mapList(data.songs?.data),
      albums: mapList(data.albums?.data),
      artists: mapList(data.artists?.data),
      playlists: mapList(data.playlists?.data),
    };
  } catch {
    if (!signal?.aborted) recordFailure("saavn");
    return EMPTY_AUTO;
  }
}

// Strict exact-match JioSaavn artist lookup. Checks autocomplete topQuery + artists
// (JioSaavn puts the exact #1 artist in topQuery, NOT artists.data!) then search.getArtistResults.
// Never falls back to index 0, so "Maan panu" never opens "Mankirat Pannu".
export async function saavnFindArtistId(artistName: string, signal?: AbortSignal): Promise<string | undefined> {
  const norm = cleanText(artistName);
  if (!norm || !isHealthy("saavn")) return;
  const auto = await saavnAutocomplete(artistName, signal).catch(() => EMPTY_AUTO);
  for (const item of [...auto.topQuery.filter((x) => x.type === "artist"), ...auto.artists]) {
    if (item.id && cleanText(decodeHtml(item.title || "")) === norm) return String(item.id);
  }
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "search.getArtistResults");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("api_version", "4");
  url.searchParams.set("ctx", "web64");
  url.searchParams.set("p", "1");
  url.searchParams.set("n", "8");
  url.searchParams.set("q", artistName.trim().slice(0, 120));
  const deadline = AbortSignal.timeout(3000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return;
    const data = (await res.json()) as { results?: { id?: string; name?: string }[] };
    const hit = (data.results ?? []).find((a) => a?.id && cleanText(decodeHtml(a.name || "")) === norm);
    return hit?.id ? String(hit.id) : undefined;
  } catch {
    return;
  }
}

export async function saavnFindAlbumId(albumTitle: string, signal?: AbortSignal): Promise<string | undefined> {
  const stripped = albumTitle.replace(/\s+\balbum\b$/i, "").trim() || albumTitle.trim();
  const norm = cleanText(stripped);
  if (!norm || !isHealthy("saavn")) return;
  const auto = await saavnAutocomplete(stripped, signal).catch(() => EMPTY_AUTO);
  for (const item of [...auto.topQuery.filter((x) => x.type === "album"), ...auto.albums]) {
    if (item.id && cleanText(decodeHtml(item.title || "")) === norm) return String(item.id);
  }
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "search.getAlbumResults");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("api_version", "4");
  url.searchParams.set("ctx", "web64");
  url.searchParams.set("p", "1");
  url.searchParams.set("n", "8");
  url.searchParams.set("q", stripped.slice(0, 120));
  const deadline = AbortSignal.timeout(3000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return;
    const data = (await res.json()) as { results?: { id?: string; title?: string }[] };
    const hit = (data.results ?? []).find((a) => a?.id && cleanText(decodeHtml(a.title || "")) === norm);
    return hit?.id ? String(hit.id) : undefined;
  } catch {
    return;
  }
}

export type SaavnAlbumV1 = {
  id: string;
  title: string;
  coverUrl: string;
  year?: string;
  tracks: SaavnTrack[];
};

export async function saavnAlbumV1(albumId: string, signal?: AbortSignal): Promise<SaavnAlbumV1 | undefined> {
  if (!albumId || !/^\d{1,20}$/.test(albumId) || !isHealthy("saavn")) return;
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "content.getAlbumDetails");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("albumid", albumId);
  const deadline = AbortSignal.timeout(3500);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      albumid?: string;
      title?: string;
      name?: string;
      image?: string;
      year?: string;
      songs?: RawSaavnItem[];
      list?: RawSaavnItem[];
    };
    const rawSongs = Array.isArray(data.songs) ? data.songs : Array.isArray(data.list) ? data.list : [];
    const tracks = rawSongs.flatMap((s) => {
      const p = parseItem(s);
      return p ? [p] : [];
    });
    const title = decodeHtml(data.title || data.name || "").trim();
    if (!title && !tracks.length) return;
    return {
      id: String(data.albumid || albumId),
      title: title || "Album",
      coverUrl: upgradeSaavnArt(String(data.image || "")),
      year: data.year ? String(data.year) : undefined,
      tracks,
    };
  } catch {
    return;
  }
}

export async function saavnFindPlaylistId(title: string, signal?: AbortSignal): Promise<string | undefined> {
  const norm = cleanText(title);
  if (!norm || !isHealthy("saavn")) return;
  const auto = await saavnAutocomplete(title, signal).catch(() => EMPTY_AUTO);
  for (const item of [...auto.topQuery.filter((x) => x.type === "playlist"), ...auto.playlists]) {
    if (item.id && cleanText(decodeHtml(item.title || "")) === norm) return String(item.id);
  }
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "search.getPlaylistResults");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("api_version", "4");
  url.searchParams.set("ctx", "web64");
  url.searchParams.set("p", "1");
  url.searchParams.set("n", "8");
  url.searchParams.set("q", title.trim().slice(0, 120));
  const deadline = AbortSignal.timeout(3000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return;
    const data = (await res.json()) as { results?: { id?: string; title?: string }[] };
    const hit = (data.results ?? []).find((p) => p?.id && cleanText(decodeHtml(p.title || "")) === norm);
    return hit?.id ? String(hit.id) : undefined;
  } catch {
    return;
  }
}

export async function saavnPlaylistV1(listId: string, signal?: AbortSignal): Promise<SaavnAlbumV1 | undefined> {
  if (!listId || !/^\d{1,20}$/.test(listId) || !isHealthy("saavn")) return;
  const url = new URL("https://www.jiosaavn.com/api.php");
  url.searchParams.set("__call", "playlist.getDetails");
  url.searchParams.set("_format", "json");
  url.searchParams.set("_marker", "0");
  url.searchParams.set("listid", listId);
  const deadline = AbortSignal.timeout(3500);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      listid?: string;
      listname?: string;
      title?: string;
      image?: string;
      songs?: RawSaavnItem[];
      list?: RawSaavnItem[];
    };
    const rawSongs = Array.isArray(data.songs) ? data.songs : Array.isArray(data.list) ? data.list : [];
    const tracks = rawSongs.flatMap((s) => {
      const p = parseItem(s);
      return p ? [p] : [];
    });
    const title = decodeHtml(data.listname || data.title || "").trim();
    if (!title && !tracks.length) return;
    return {
      id: String(data.listid || listId),
      title: title || "Playlist",
      coverUrl: upgradeSaavnArt(String(data.image || "")),
      tracks,
    };
  } catch {
    return;
  }
}
