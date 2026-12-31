import express, {
  type Request,
  type Response,
  type ErrorRequestHandler,
} from "express";
import { resolve } from "node:path";
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { z } from "zod";
import {
  initialize,
  production,
  query,
  one,
  random,
  digest,
  passwordHash,
  HttpError,
  name,
  library,
  playlistEdit,
  listenEdit,
  videoId,
} from "./db";
import { spotify, matchSongs } from "./spotify";
import { musicEndpoint } from "./music-routes";
import { lyrics } from "./lyrics";
import { qualities, streamAudio } from "./audio";
import { getKnownSaavnId } from "./device-audio";
import { matchSaavnTrack, saavnAlbumV1, saavnFindAlbumId, saavnFindPlaylistId, saavnPlaylistV1, saavnReco } from "./jiosaavn";
import { deezerRelatedArtists } from "./deezer";
import { getFastPath, rememberFastPath } from "./mesh-router";
import { enrichTrack, saveTrackMeta } from "./metadata-graph";
import { healthSnapshot } from "./provider-health";
import { computeReward, contextBucket, loadBrainState, recordTransitionEdge, resetBanditArms, updateBanditArm } from "./bandit";
import { broadcast, broadcastLibraryChange, broadcastEdit, connect, control, revoke, jam } from "./live";
import { challenges, comparisons, compare, changeMatch, invalidateStatsCache } from "./challenges";
import {
  changeFriend,
  friend,
  friends,
  linkShare,
  messages,
  readShare,
  searchFriend,
  sendMessage,
} from "./social";
import {
  artistPage,
  publicViews,
  discover,
  related,
  youtubeLyrics,
  byId,
  playlist,
  sourceId,
  search,
  searchSuggestions as ytSearchSuggestions,
  category,
} from "./youtube";
import { searchMesh, syntheticId } from "./search-mesh";
import { artistMesh, deezerAlbum, getAlbumHint } from "./artist-mesh";
import { searchSuggestions as hyperSuggest, unifiedSearch } from "./hypersearch";
import { generateNovaRecFeed } from "./novarec";

export const app = express();
const api = express.Router();
const day = 24 * 60 * 60 * 1000;
const maxAge = 21 * day;
const cookie = production ? "__Host-avren" : "avren";
const flags = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: production,
  path: "/",
};
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
// Ultra-lean health endpoint registered BEFORE helmet() so keepalive pings
// return ~120 B instead of 1,358 B of CSP/security headers (~91% less egress).
app.head("/hi", (_req, res) => res.status(204).end());
app.get("/hi", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Avren-Version", "1.0.4");
  res.json({ ok: true });
});
app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "connect-src": ["'self'", "http://127.0.0.1:47643"],
        "media-src": ["'self'", "blob:"],
        "img-src": [
          "'self'",
          "data:",
          "https://i.ytimg.com",
          "https://lh3.googleusercontent.com",
          "https://yt3.googleusercontent.com",
          "https://yt3.ggpht.com",
          "https://c.saavncdn.com",
          "https://c.sop.saavncdn.com",
          "https://cdn-images.dzcdn.net",
          "https://e-cdns-images.dzcdn.net",
          "https://is1-ssl.mzstatic.com",
        ],
        "frame-src": ["'none'"],
        "script-src": ["'self'", "'unsafe-inline'"],
        "frame-ancestors": ["'none'"],
        "object-src": ["'none'"],
        "base-uri": ["'self'"],
        "upgrade-insecure-requests": production ? [] : null,
      },
    },
  }),
);
const limit = (count: number) =>
  rateLimit({
    windowMs: 60000,
    limit: count,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests. Please wait a minute." },
  });
app.use("/api", api);
// Zero-dependency Brotli (q=4) / gzip compression for JSON responses > 1 KB
api.use((req, res, next) => {
  const accept = req.get("accept-encoding") ?? "";
  const useBr = accept.includes("br");
  const useGzip = !useBr && accept.includes("gzip");
  if (!useBr && !useGzip) return next();
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    const raw = JSON.stringify(body);
    if (!raw || raw.length < 1024 || res.headersSent) return origJson(body);
    const sendPlain = () => {
      if (!res.headersSent) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(raw);
      }
    };
    const buf = Buffer.from(raw);
    if (useBr) {
      brotliCompress(
        buf,
        { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } },
        (err, compressed) => {
          if (err || res.headersSent) return sendPlain();
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Content-Encoding", "br");
          res.setHeader("Vary", "Accept-Encoding");
          res.end(compressed);
        },
      );
    } else {
      gzip(buf, (err, compressed) => {
        if (err || res.headersSent) return sendPlain();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Vary", "Accept-Encoding");
        res.end(compressed);
      });
    }
    return res;
  }) as typeof res.json;
  next();
});
api.use(limit(500));
api.use((req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (
    req.get("Sec-Fetch-Site") === "cross-site" ||
    (req.method !== "GET" &&
      (req.get("X-Avren") !== "1" || !req.is("application/json")))
  ) {
    return next(new HttpError(403, "This request must come from Avren."));
  }
  next();
});
function rawCookie(req: Request) {
  const item = req.headers.cookie
    ?.split(/;\s*/)
    .find((value) => value.startsWith(cookie + "="));
  return item?.slice(cookie.length + 1) ?? "";
}
type CachedSession = {
  id: string;
  name: string;
  admin: boolean;
  token: string;
  expires: number;
  cachedUntil: number;
};
const sessionCache = new Map<string, CachedSession>();
const SESSION_CACHE_MS = 45_000;
function invalidateSession(token?: string, userId?: string) {
  if (token) sessionCache.delete(token);
  if (userId) {
    for (const [k, v] of sessionCache) if (v.id === userId) sessionCache.delete(k);
  }
}
async function session(req: Request) {
  const value = rawCookie(req);
  if (!/^[\w-]{43}$/.test(value)) return;
  const token = digest(value);
  const now = Date.now();
  const cached = sessionCache.get(token);
  const bypassCache = req.path.startsWith("/admin") || req.path === "/me";
  if (!bypassCache && cached && cached.cachedUntil > now && cached.expires > now) {
    sessionCache.delete(token);
    sessionCache.set(token, cached);
    return {
      id: cached.id,
      name: cached.name,
      admin: cached.admin,
      token: cached.token,
      expires: cached.expires,
    };
  }
  const lookup = () => one(
    "SELECT u.id,u.name,u.admin,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.digest=? AND s.expires>? AND u.disabled=0",
    token,
    Date.now(),
  );
  // A closed libSQL connection can fail the first read after a quiet period.
  // Retry only this read, never a mutation or an invalid session.
  const row = await lookup().catch(async (error) => {
    if (!(error instanceof TypeError && error.message === "fetch failed")) throw error;
    await new Promise(resolve => setTimeout(resolve, 180));
    return lookup();
  });
  if (row) {
    const entry: CachedSession = {
      id: String(row.id),
      name: String(row.name),
      admin: !!row.admin,
      token,
      expires: Number(row.expires),
      cachedUntil: now + SESSION_CACHE_MS,
    };
    if (sessionCache.size >= 512) sessionCache.delete(sessionCache.keys().next().value!);
    sessionCache.set(token, entry);
    return {
      id: entry.id,
      name: entry.name,
      admin: entry.admin,
      token: entry.token,
      expires: entry.expires,
    };
  }
  sessionCache.delete(token);
}
type User = NonNullable<Awaited<ReturnType<typeof session>>>;
type CachedSettings = { registration: boolean; notice: string; until: number };
let settingsCache: CachedSettings | undefined;
async function getSettings() {
  if (settingsCache && settingsCache.until > Date.now()) return settingsCache;
  const row = await one("SELECT registration,notice FROM settings");
  settingsCache = {
    registration: !!row.registration,
    notice: String(row.notice ?? ""),
    until: Date.now() + 60_000,
  };
  return settingsCache;
}
const libVersions = new Map<string, string>();
function bumpLibraryVersion(id: string) {
  if (libVersions.size >= 512) libVersions.delete(libVersions.keys().next().value!);
  libVersions.set(id, random().slice(0, 12));
}
async function account(
  id?: string,
  expires?: number,
  options: { lite?: boolean; ifNoneMatch?: string } = {},
) {
  const settings = await getSettings();
  const baseRow = id
    ? await one(
        `SELECT id,name,admin,(
          EXISTS(SELECT 1 FROM challenges WHERE recipient=users.id AND started IS NULL) OR
          EXISTS(SELECT 1 FROM comparisons WHERE recipient=users.id AND started IS NULL)
        ) AS invited FROM users WHERE id=? AND disabled=0`,
        id,
      )
    : undefined;
  if (options.lite) {
    return {
      notModified: false as const,
      etag: undefined,
      body: {
        expires: baseRow ? expires : undefined,
        user: baseRow ? { id: baseRow.id, name: baseRow.name, admin: !!baseRow.admin } : null,
        challengeInvite: !!baseRow?.invited,
        registration: settings.registration,
        notice: settings.notice,
      },
    };
  }
  const dayBucket = Math.floor((expires ?? 0) / day);
  const metaTag = `${baseRow ? baseRow.id : "anon"}:${baseRow?.invited ? 1 : 0}:${settings.registration ? 1 : 0}:${digest(settings.notice).slice(0, 6)}:${dayBucket}:${baseRow?.admin ? 1 : 0}:${digest(String(baseRow?.name ?? "")).slice(0, 6)}`;
  if (baseRow && options.ifNoneMatch) {
    const knownVer = libVersions.get(String(baseRow.id));
    if (knownVer && options.ifNoneMatch === `W/"${metaTag}:${knownVer}"`) {
      return { notModified: true as const, etag: options.ifNoneMatch, body: undefined };
    }
  }
  const libRow = baseRow
    ? await one("SELECT library FROM users WHERE id=?", String(baseRow.id))
    : undefined;
  const rawLib = libRow ? String(libRow.library) : "";
  const ver = baseRow
    ? libVersions.get(String(baseRow.id)) ?? digest(rawLib).slice(0, 12)
    : "empty";
  if (baseRow && !libVersions.has(String(baseRow.id))) {
    if (libVersions.size >= 512) libVersions.delete(libVersions.keys().next().value!);
    libVersions.set(String(baseRow.id), ver);
  }
  const etag = `W/"${metaTag}:${ver}"`;
  if (baseRow && options.ifNoneMatch && options.ifNoneMatch === etag) {
    return { notModified: true as const, etag, body: undefined };
  }
  return {
    notModified: false as const,
    etag,
    body: {
      expires: baseRow ? expires : undefined,
      user: baseRow ? { id: baseRow.id, name: baseRow.name, admin: !!baseRow.admin } : null,
      challengeInvite: !!baseRow?.invited,
      library: libRow
        ? JSON.parse(rawLib)
        : { likes: [], history: [], playlists: [] },
      registration: settings.registration,
      notice: settings.notice,
    },
  };
}
api.get("/me", async (req, res) => {
  const user = await session(req);
  if (user && user.expires - Date.now() < maxAge - day) {
    user.expires = Date.now() + maxAge;
    const renewed = await query(
      "UPDATE sessions SET expires=? WHERE digest=? AND expires>?",
      user.expires,
      user.token,
      Date.now(),
    );
    if (!renewed.rowsAffected) {
      const out = await account(undefined, undefined, { lite: req.query.lite === "1" });
      return res.json(out.body);
    }
    res.cookie(cookie, rawCookie(req), { ...flags, maxAge });
  }
  const out = await account(user?.id, user?.expires, {
    lite: req.query.lite === "1",
    ifNoneMatch: req.get("If-None-Match"),
  });
  if (out.etag) res.setHeader("ETag", out.etag);
  if (out.notModified) return res.status(304).end();
  res.json(out.body);
});
const loginLimit = limit(12);
const credentials = z.object({ name, password: z.string().min(10).max(128) });
let hashing = 0;
api.post(
  ["/register", "/login"],
  loginLimit,
  express.json({ limit: "4kb" }),
  async (req, res) => {
    const data = credentials.parse(req.body);
    const register = req.path === "/register";
    if (
      register &&
      !(await one("SELECT registration FROM settings")).registration
    )
      throw new HttpError(403, "Registration is closed.");
    const found = await one("SELECT * FROM users WHERE name=?", data.name);
    if (register && found) throw new HttpError(409, "Username unavailable.");
    if (hashing >= (process.env.RENDER ? 1 : 2))
      throw new HttpError(503, "Busy signing in. Try again shortly.");
    hashing++;
    let password;
    try {
      password = await passwordHash(
        data.password,
        found ? String(found.password) : undefined,
      );
    } finally {
      hashing--;
    }
    const id = register ? random() : String(found?.id);
    if (register)
      await query(
        "INSERT INTO users(id,name,password) VALUES(?,?,?)",
        id,
        data.name,
        password,
      );
    else if (!found || found.disabled)
      throw new HttpError(401, "Invalid username or password.");
    const old = await session(req);
    if (old) {
      await query("DELETE FROM sessions WHERE digest=?", old.token);
      invalidateSession(old.token);
      revoke(old.id, old.token);
    }
    const token = random();
    const expires = Date.now() + maxAge;
    await query(
      "INSERT INTO sessions(digest,user_id,expires) VALUES(?,?,?)",
      digest(token),
      id,
      expires,
    );
    res
      .cookie(cookie, token, { ...flags, maxAge })
      .json((await account(id, expires)).body);
  },
);
// Never start provider work or store recommendation feedback on the
// hosted service, including for older clients.
if (process.env.AVREN_API_ONLY === "1") {
  api.use(musicEndpoint, (_req, res) => {
    res.status(404).json({ error: "Music requests run on your device. Update Avren to continue." });
  });
}
// Everything except the session bootstrap and sign-in requires a valid account.
// Authenticate before parsing large libraries or starting provider processes.
api.use(async (req, res, next) => {
  const user = await session(req);
  if (!user) throw new HttpError(401, "Please sign in again.");
  res.locals.user = user;
  next();
});
const member = (res: Response): User => res.locals.user;
api.use(
  ["/library", "/validate-library", "/control", "/messages", "/shares", "/jam"],
  express.json({ limit: "24mb" }),
);
api.use(express.json({ limit: "768kb" }));
api.get("/views/:id", limit(45), async (req, res) => {
  res.setHeader("Cache-Control", "private, max-age=600");
  res.json(await publicViews(videoId.parse(req.params.id)));
});
const segmentCache = new Map<string, { expires: number; segments: { start: number; end: number; category: string }[] }>();
api.get("/segments/:id", limit(60), async (req, res) => {
  res.setHeader("Cache-Control", "private, max-age=86400");
  const id = videoId.parse(req.params.id);
  const cached = segmentCache.get(id);
  if (cached && cached.expires > Date.now()) {
    segmentCache.delete(id);
    segmentCache.set(id, cached);
    return res.json({ segments: cached.segments });
  }
  try {
    const url = new URL("https://sponsor.ajay.app/api/skipSegments");
    url.searchParams.set("videoID", id);
    url.searchParams.set("categories", JSON.stringify(["music_offtopic"]));
    const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
    const raw = response.ok ? await response.json() : [];
    const segments = Array.isArray(raw)
      ? raw.flatMap((item: { segment?: unknown; category?: unknown }) => {
          const pair = Array.isArray(item?.segment) ? item.segment : [];
          const start = Number(pair[0]);
          const end = Number(pair[1]);
          return Number.isFinite(start) && Number.isFinite(end) && end - start >= 1 && start >= 0
            ? [{ start, end, category: typeof item.category === "string" ? item.category : "music_offtopic" }]
            : [];
        })
      : [];
    if (segmentCache.size >= 512) segmentCache.delete(segmentCache.keys().next().value!);
    segmentCache.set(id, { expires: Date.now() + 24 * 60 * 60_000, segments });
    res.json({ segments });
  } catch {
    res.json({ segments: [] });
  }
});
// Only a self-hosted local installation resolves audio here. Cloud accounts
// never proxy a listener's media or launch an audio process.
if (process.env.AVREN_API_ONLY !== "1") {
  api.get("/quality/:id", limit(32), qualities);
  api.get("/audio/:id", limit(80), streamAudio);
}
api.get("/shares/:id", limit(45), async (req, res) =>
  res.json(await readShare(req.params.id, member(res).id)),
);
api.post("/validate-library", limit(10), (req, res) =>
  res.json(library.parse(req.body)),
);
api.post("/lyrics", limit(12), async (req, res) => {
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  res.json(await lyrics(req.body, abort.signal));
});
api.post("/lyrics/youtube", limit(12), async (req, res) => {
  res.json(await youtubeLyrics(videoId.parse(req.body?.id)));
});
api.post("/related", limit(30), async (req, res) => {
  res.json(await related(videoId.parse(req.body?.id)));
});
api.post("/discover", limit(24), async (req, res) => {
  res.json(await discover(videoId.parse(req.body?.id)));
});
api.post("/meta/enrich", limit(45), async (req, res) => {
  const input = z.object({
    id: videoId,
    title: z.string().trim().min(1).max(200),
    artist: z.string().trim().min(1).max(120),
    duration: z.number().nonnegative().optional(),
    bpm: z.number().min(40).max(240).optional(),
    camelot: z.string().regex(/^(?:[1-9]|1[0-2])[AB]$/).optional(),
    energy: z.number().min(0).max(1).optional(),
    loudness: z.number().min(-60).max(10).optional(),
  }).parse(req.body);
  if (input.bpm != null || input.camelot != null || input.energy != null || input.loudness != null) {
    await saveTrackMeta({
      id: input.id,
      bpm: input.bpm,
      camelot: input.camelot,
      energy: input.energy,
      loudness: input.loudness,
      tags: [],
    }, input.title, input.artist, input.duration ?? 0);
  }
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  res.json(await enrichTrack(input.id, input.title, input.artist, input.duration ?? 0, abort.signal));
});
api.post("/saavn/reco", limit(30), async (req, res) => {
  const input = z.object({
    id: videoId.optional(),
    title: z.string().trim().min(1).max(200),
    artist: z.string().trim().min(1).max(120),
    duration: z.number().nonnegative().optional(),
  }).parse(req.body);
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  let sid = input.id ? getKnownSaavnId(input.id) : undefined;
  if (!sid) {
    const matched = await matchSaavnTrack(
      { title: input.title, artist: input.artist, duration: input.duration },
      abort.signal,
    );
    sid = matched?.saavnId;
  }
  if (!sid) return res.json([]);
  const picks = await saavnReco(sid, abort.signal);
  res.json(picks.slice(0, 15).map((p) => ({
    saavnId: p.id,
    title: p.title,
    artist: p.artist,
    album: p.album,
    year: p.year,
    duration: p.duration,
    coverUrl: p.coverUrl,
  })));
});
api.get("/brain/state", limit(40), async (req, res) => {
  const user = member(res);
  const state = await loadBrainState(user.id);
  const bucket = contextBucket(Date.now(), typeof req.query.device === "string" ? req.query.device : "web");
  res.json({ ...state, bucket, providers: healthSnapshot() });
});
api.post("/brain/feedback", limit(90), async (req, res) => {
  const user = member(res);
  const input = z.object({
    artist: z.string().trim().min(1).max(120),
    tags: z.array(z.string().trim().min(1).max(32)).max(6).optional(),
    fromId: videoId.optional(),
    toId: videoId.optional(),
    device: z.enum(["web", "desktop", "android"]).optional(),
    feedback: z.enum(["skipped", "completed"]).optional(),
    seconds: z.number().nonnegative().optional(),
    duration: z.number().nonnegative().optional(),
    liked: z.boolean().optional(),
    replayed: z.boolean().optional(),
    hidden: z.boolean().optional(),
  }).parse(req.body);
  const reward = computeReward(input);
  const bucket = contextBucket(Date.now(), input.device);
  const tasks: Promise<unknown>[] = [
    updateBanditArm(user.id, "artist:" + input.artist, bucket, reward),
    updateBanditArm(user.id, "artist:" + input.artist, "global", reward),
  ];
  for (const tag of input.tags ?? []) {
    tasks.push(updateBanditArm(user.id, "tag:" + tag, bucket, reward * 0.7));
  }
  if (input.fromId && input.toId) {
    tasks.push(recordTransitionEdge(user.id, input.fromId, input.toId, reward));
  }
  await Promise.all(tasks);
  res.json({ ok: true, reward, bucket });
});
api.post("/brain/reset", limit(12), async (req, res) => {
  const user = member(res);
  const armKey = typeof req.body?.armKey === "string" ? req.body.armKey : undefined;
  await resetBanditArms(user.id, armKey);
  res.json({ ok: true });
});
api.post("/meta/fast-check", limit(45), async (req, res) => {
  const items = z.array(z.object({
    id: videoId,
    title: z.string().trim().min(1).max(200),
    artist: z.string().trim().min(1).max(120),
    duration: z.number().nonnegative().optional(),
  })).min(1).max(16).parse(req.body);
  const fastIds: string[] = [];
  const sources: Record<string, string> = {};
  const toProbe: typeof items = [];
  for (const item of items) {
    const cached = getFastPath(item.id);
    if (cached) {
      sources[item.id] = cached.winner;
      if (cached.winner !== "youtube") fastIds.push(item.id);
    } else if (toProbe.length < 6) {
      toProbe.push(item);
    }
  }
  // Quick non-blocking L3 JioSaavn probe for up to 6 uncached top candidates.
  const abort = AbortSignal.timeout(1800);
  await Promise.all(
    toProbe.map(async (item) => {
      const hit = await matchSaavnTrack(
        { title: item.title, artist: item.artist, duration: item.duration },
        abort,
      ).catch(() => undefined);
      if (hit) {
        rememberFastPath(item.id, { winner: "saavn", saavnId: hit.saavnId, latencyMs: 250 });
        sources[item.id] = "saavn";
        fastIds.push(item.id);
      }
    }),
  );
  res.json({ fastIds, sources });
});
api.post("/deezer/related", limit(30), async (req, res) => {
  const artist = z.string().trim().min(2).max(120).parse(req.body?.artist);
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  res.json(await deezerRelatedArtists(artist, abort.signal));
});
api.get("/search/suggest", limit(90), async (req, res) => {
  res.setHeader("Cache-Control", "private, max-age=300");
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
  if (q.length < 2) return res.json({ suggestions: [] });
  res.json({ suggestions: await hyperSuggest(q, ytSearchSuggestions) });
});
api.post("/search/all", limit(60), async (req, res) => {
  const data = z.object({ query: z.string().trim().min(2).max(256) }).parse(req.body);
  res.json(await unifiedSearch(data.query, search, { ytSuggest: ytSearchSuggestions }));
});
api.post("/meta/fast-batch", limit(60), async (req, res) => {
  const ids = z.array(videoId).min(1).max(40).parse(req.body?.ids ?? req.body);
  const meta: Record<string, { saavnId?: string; bpm?: number; camelot?: string; energy?: number; loudness?: number; tags?: string[]; fastSrc?: string }> = {};
  for (const id of ids) {
    const fp = getFastPath(id);
    if (fp) meta[id] = { saavnId: fp.saavnId, fastSrc: fp.winner };
  }
  const placeholders = ids.map(() => "?").join(",");
  const rows = await query(
    `SELECT id, saavn_id, bpm, camelot, energy, loudness, tags_json FROM track_meta WHERE id IN (${placeholders})`,
    ...ids,
  ).catch(() => ({ rows: [] as Record<string, unknown>[] }));
  for (const r of rows.rows) {
    const id = String(r.id);
    let tags: string[] | undefined;
    try {
      const parsed = JSON.parse(String(r.tags_json || "[]"));
      if (Array.isArray(parsed) && parsed.length) tags = parsed.filter((t): t is string => typeof t === "string").slice(0, 8);
    } catch { /* ignore */ }
    meta[id] = {
      ...meta[id],
      ...(r.saavn_id ? { saavnId: String(r.saavn_id) } : {}),
      ...(r.bpm != null ? { bpm: Number(r.bpm) } : {}),
      ...(r.camelot ? { camelot: String(r.camelot) } : {}),
      ...(r.energy != null ? { energy: Number(r.energy) } : {}),
      ...(r.loudness != null ? { loudness: Number(r.loudness) } : {}),
      ...(tags ? { tags } : {}),
    };
  }
  res.json({ meta });
});
api.post("/recommend/feed", limit(40), async (req, res) => {
  const user = member(res);
  const input = z.object({
    mode: z.enum(["for_you", "discovery_station", "daypart", "deep_cuts", "style"]).default("for_you"),
    seeds: z.array(z.object({
      id: videoId,
      title: z.string().trim().min(1).max(200),
      artist: z.string().trim().min(1).max(120),
      duration: z.number().nonnegative().optional(),
    })).max(8).default([]),
    seedArtists: z.array(z.string().trim().min(1).max(120)).max(8).default([]),
    excludeIds: z.array(videoId).max(200).default([]),
    mutedArtists: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
    preferredTags: z.array(z.string().trim().min(1).max(32)).max(8).optional(),
    novelty: z.number().min(0).max(1).optional(),
    energy: z.enum(["low", "mid", "high", "any"]).optional(),
    device: z.string().max(20).optional(),
    limit: z.number().int().min(8).max(36).optional(),
  }).parse(req.body);
  res.json(await generateNovaRecFeed({ ...input, userId: user.id }));
});
api.post("/search", limit(45), async (req, res) => {
  const data = z
    .object({
      query: z.string().trim().min(2).max(256),
      id: videoId.optional(),
      kind: category.optional(),
    })
    .parse(req.body);
  if (data.id) return res.json(await byId(data.id));
  return res.json(await searchMesh(data.query, data.kind ?? "song", search));
});
api.post("/artist", limit(45), async (req, res) => {
  const input = z.object({
    id: z.string().regex(/^(?:UC[\w-]{22}|(?:sv|au|dz)_[\w-]{8})$/),
    name: z.string().trim().min(1).max(120).optional(),
    providerId: z.string().regex(/^\d{1,20}$/).optional(),
  }).parse(req.body);
  res.json(await artistMesh(input.id, input.name, artistPage, { providerId: input.providerId }));
});
api.post("/playlist", limit(12), async (req, res) => {
  const body = z.object({
    source: z.string(),
    name: z.string().trim().min(1).max(180).optional(),
    providerId: z.string().regex(/^\d{1,20}$/).optional(),
    kind: z.enum(["album", "ep", "single", "playlist", "podcast"]).optional(),
  }).parse(req.body);
  const { source } = body;
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  if (source.startsWith("spotify:"))
    return res.json(await spotify(source, controller.signal));
  if (source.startsWith("dz_"))
    return res.json(await deezerAlbum(source, body.providerId, controller.signal));
  if (source.startsWith("sv_")) {
    const hint = getAlbumHint(source);
    const preferPlaylist = body.kind === "playlist" || hint?.kind === "playlist";
    let col = undefined;
    if (preferPlaylist) {
      const rawId = body.providerId || hint?.rawId || (body.name ? await saavnFindPlaylistId(body.name, controller.signal) : undefined);
      if (rawId) col = await saavnPlaylistV1(rawId, controller.signal);
    }
    if (!col?.tracks.length) {
      const rawId = body.providerId || hint?.rawId || (body.name ? await saavnFindAlbumId(body.name, controller.signal) : undefined);
      if (rawId) col = await saavnAlbumV1(rawId, controller.signal);
    }
    if (!col?.tracks.length && !preferPlaylist) {
      const rawId = body.providerId || hint?.rawId || (body.name ? await saavnFindPlaylistId(body.name, controller.signal) : undefined);
      if (rawId) col = await saavnPlaylistV1(rawId, controller.signal);
    }
    if (!col?.tracks.length) {
      throw new HttpError(404, (preferPlaylist ? "Playlist" : "Album") + " unavailable right now. Please try again.");
    }
    const tracks = col.tracks.map((t) => {
      const sid = syntheticId("sv", t.id);
      if (t.encryptedUrl) rememberFastPath(sid, { winner: "saavn", saavnId: t.id, latencyMs: 180 });
      return {
        id: sid,
        title: t.title.slice(0, 200),
        artist: t.artist.slice(0, 120),
        coverUrl: t.coverUrl,
        duration: t.duration,
        album: t.album || col!.title,
        year: t.year || col!.year,
        source: "saavn" as const,
      };
    });
    const outKind = preferPlaylist
      ? undefined
      : body.kind === "ep"
        ? "ep"
        : tracks.length <= 2
          ? "single"
          : tracks.length <= 6
            ? "ep"
            : "album";
    return res.json({
      id: source,
      name: col.title,
      source,
      ...(outKind ? { kind: outKind } : {}),
      tracks,
    });
  }
  const resolved = sourceId.parse(source);
  try {
    return res.json(await playlist(resolved, controller.signal));
  } catch (err) {
    // If YouTube Music returns no playable tracks for an MPRE album on the server, fall back to JioSaavn by title.
    if (resolved.startsWith("MPRE") && body.name && err instanceof HttpError && err.status === 404) {
      const rawId = await saavnFindAlbumId(body.name, controller.signal).catch(() => undefined);
      const col = rawId ? await saavnAlbumV1(rawId, controller.signal).catch(() => undefined) : undefined;
      if (col?.tracks.length) {
        const tracks = col.tracks.map((t) => {
          const sid = syntheticId("sv", t.id);
          if (t.encryptedUrl) rememberFastPath(sid, { winner: "saavn", saavnId: t.id, latencyMs: 180 });
          return {
            id: sid,
            title: t.title.slice(0, 200),
            artist: t.artist.slice(0, 120),
            coverUrl: t.coverUrl,
            duration: t.duration,
            album: t.album || col.title,
            year: t.year || col.year,
            source: "saavn" as const,
          };
        });
        const outKind = body.kind === "ep" ? "ep" : tracks.length <= 2 ? "single" : tracks.length <= 6 ? "ep" : "album";
        return res.json({ id: resolved, name: col.title, source: resolved, kind: outKind, tracks });
      }
    }
    throw err;
  }
});
api.post("/match", limit(40), async (req, res) => {
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  res.json(await matchSongs(req.body, abort.signal));
});
api.post("/logout", async (req, res) => {
  const user = member(res);
  const all = req.body.all === true;
  if (all) {
    await query("DELETE FROM sessions WHERE user_id=?", user.id);
    invalidateSession(undefined, user.id);
  } else {
    await query("DELETE FROM sessions WHERE digest=?", user.token);
    invalidateSession(user.token);
  }
  res.clearCookie(cookie, flags).json({ ok: true });
  revoke(user.id, all ? undefined : user.token);
});
api.post("/library", async (req, res) => {
  const { id } = member(res);
  const sender = z.string().regex(/^[a-z0-9-]{12,64}$/i).optional();
  const snapshot = async () => JSON.parse(String((await one("SELECT library FROM users WHERE id=?", id)).library));
  if (req.body?.listenEdit !== undefined) {
    const { listenEdit: edit, device } = z.object({ listenEdit, device: sender }).strict().parse(req.body);
    const { entry, track } = edit;
    // Absolute totals keyed by track and start time make retransmissions
    // idempotent. A pause changes one entry, including when it is no longer first.
    await query(
      `WITH existing AS (
        SELECT key AS idx FROM json_each((SELECT library FROM users WHERE id=?),'$.listens')
        WHERE json_extract(value,'$.id')=? AND json_extract(value,'$.at')=? LIMIT 1
      )
      UPDATE users SET library=CASE WHEN EXISTS (SELECT 1 FROM existing)
        THEN json_set(library,'$.listens['||(SELECT idx FROM existing)||']',json(?))
        ELSE json_set(library,'$.listens',(
          SELECT json_group_array(json(value)) FROM (
            SELECT ? AS value UNION ALL SELECT value FROM json_each(users.library,'$.listens')
          )
        ),'$.history',(
          SELECT json_group_array(json(value)) FROM (
            SELECT ? AS value UNION ALL SELECT value FROM json_each(users.library,'$.history')
            WHERE json_extract(value,'$.id')<>?
          )
        )) END WHERE id=?`,
      id, entry.id, entry.at, JSON.stringify(entry), JSON.stringify(entry), JSON.stringify(track), track.id, id);
    invalidateStatsCache();
    bumpLibraryVersion(id);
    await broadcastEdit(id, device, "listen-edit", edit, snapshot);
    res.json({ ok: true });
    return;
  }
  if (req.body?.playlistEdit !== undefined) {
    const { playlistEdit: edit, device } = z.object({ playlistEdit, device: sender }).strict().parse(req.body);
    const key = edit.type === "remove" ? edit.id : edit.item.id;
    // Resolve the array offset in the same statement as the edit. A concurrent
    // insert or delete on another device must never shift the target.
    const locate = "(SELECT key FROM json_each(users.library,'$.playlists') WHERE json_extract(value,'$.id')=? LIMIT 1)";
    const result = edit.type === "add"
      ? await query(
        `UPDATE users SET library=json_set(library,'$.playlists',(
          SELECT json_group_array(json(value)) FROM (
            SELECT ? AS value UNION ALL SELECT value FROM json_each(users.library,'$.playlists')
          )
        )) WHERE id=? AND ${locate} IS NULL`, JSON.stringify(edit.item), id, key)
      : edit.type === "remove"
        ? await query(
          `UPDATE users SET library=json_remove(library,'$.playlists['||${locate}||']')
           WHERE id=? AND ${locate} IS NOT NULL`, key, id, key)
        : await query(
          `UPDATE users SET library=json_set(library,'$.playlists['||${locate}||']',json(?))
           WHERE id=? AND ${locate} IS NOT NULL`, key, JSON.stringify(edit.item), id, key);
    if (!result.rowsAffected && edit.type !== "remove")
      throw new HttpError(409, "This playlist changed on another device. Refresh your library and try again.");
    bumpLibraryVersion(id);
    await broadcastEdit(id, device, "playlist-edit", edit, snapshot);
    res.json({ ok: true });
    return;
  }
  const change = library.partial().strict().parse(req.body);
  if (change.listens) invalidateStatsCache();
  const patchMode = req.get("X-Avren-Patch") === "1";
  if (patchMode) {
    await query(
      "UPDATE users SET library=json_patch(library,?) WHERE id=?",
      JSON.stringify(change),
      id,
    );
    bumpLibraryVersion(id);
    await broadcastLibraryChange(id, change, async () => {
      const row = await one("SELECT library FROM users WHERE id=?", id);
      return row ? JSON.parse(String(row.library)) : { likes: [], history: [], playlists: [] };
    });
    res.json({ ok: true, patch: change });
    return;
  }
  const result = await one(
    "UPDATE users SET library=json_patch(library,?) WHERE id=? RETURNING library",
    JSON.stringify(change),
    id,
  );
  bumpLibraryVersion(id);
  const saved = JSON.parse(String(result.library));
  await broadcastLibraryChange(id, change, async () => saved);
  res.json(saved);
});
api.get("/live", (req, res) => {
  const user = member(res);
  connect(user.id, user.token, user.expires, req.query, res);
});
api.post("/control", (req, res) => {
  const user = member(res);
  control(user.id, user.token, req.body);
  res.json({ ok: true });
});

api.get("/contacts", async (_req, res) =>
  res.json((await friends(member(res))).friends),
);
api.get("/friends", async (_req, res) => res.json(await friends(member(res))));
api.get("/challenges", limit(60), async (_req, res) =>
  res.json(await challenges(member(res).id)),
);
api.post("/challenges", limit(24), async (req, res) =>
  res.json(await changeMatch(member(res), req.body, "challenges")),
);
api.get("/comparisons", async (_req, res) =>
  res.json(await comparisons(member(res).id)),
);
api.get("/comparisons/:id", limit(60), async (req, res) =>
  res.json(await compare(member(res).id, req.params.id)),
);
api.post("/comparisons", limit(24), async (req, res) =>
  res.json(await changeMatch(member(res), req.body, "comparisons")),
);
api.get("/friends/search", limit(20), async (req, res) =>
  res.json(await searchFriend(member(res).id, req.query.name)),
);
api.post("/friends", limit(30), async (req, res) => {
  const result = await changeFriend(member(res), req.body);
  invalidateStatsCache();
  res.json(result);
});
api.get("/messages", async (req, res) =>
  res.json(await messages(member(res), req.query.with)),
);
api.post("/messages", limit(45), async (req, res) =>
  res.json(await sendMessage(member(res), req.body)),
);
api.post("/shares", limit(15), async (req, res) =>
  res.json(await linkShare(member(res).id, req.body)),
);
api.post("/jam", limit(120), async (req, res) => {
  const me = member(res);
  const peer = ["invite", "join", "decline"].includes(req.body?.type)
    ? await friend(me.id, req.body.username)
    : undefined;
  jam(me, req.body, peer);
  res.json({ ok: true });
});
api.use("/admin", (_req, res, next) => {
  if (!member(res).admin)
    throw new HttpError(403, "Administrator access required.");
  next();
});
api.get("/admin", async (_req, res) => {
  const users = (
    await query("SELECT id,name,disabled,admin FROM users ORDER BY name")
  ).rows;
  const settings = await one("SELECT registration,notice FROM settings");
  res.json({ users, ...settings });
});
api.post("/admin", async (req, res) => {
  if (req.body.id) {
    const input = z
      .object({ id: z.string(), disabled: z.boolean() })
      .parse(req.body);
    const result = await query(
      "UPDATE users SET disabled=? WHERE id=? AND admin=0",
      Number(input.disabled),
      input.id,
    );
    if (!result.rowsAffected)
      throw new HttpError(400, "Select a non-admin account.");
    if (input.disabled) {
      await query("DELETE FROM sessions WHERE user_id=?", input.id);
      invalidateSession(undefined, input.id);
      revoke(input.id);
    }
  } else {
    const input = z
      .object({ registration: z.boolean(), notice: z.string().trim().max(180) })
      .parse(req.body);
    await query(
      "UPDATE settings SET registration=?,notice=?",
      Number(input.registration),
      input.notice,
    );
    settingsCache = undefined;
  }
  res.json({ ok: true });
});
api.use((_req, res) => res.status(404).json({ error: "Route not found." }));
if (process.env.AVREN_API_ONLY !== "1")
  app.use(
    express.static(resolve(__dirname, "../../web/out"), {
      index: "index.html",
    }),
  );
const errors: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError)
    return res.status(error.status).json({ error: error.message });
  if (error.status === 413)
    return res.status(413).json({ error: "This upload is too large. Split it into smaller playlists and retry." });
  if (error instanceof z.ZodError) {
    const path = error.issues[0]?.path.join(".");
    return res.status(400).json({ error: path ? "Check the value of " + path + "." : "Check your input and try again." });
  }
  if (error.status === 400) return res.status(400).json({ error: "Invalid request data." });
  if (error.code === "SQLITE_CONSTRAINT_UNIQUE")
    return res.status(409).json({ error: "Already exists." });
  console.error(
    "Request failed",
    _req.method,
    _req.path,
    error.name,
    error.code,
    String(error?.message ?? "").slice(0, 200),
  );
  res.status(503).json({ error: "Service unavailable. Please try again." });
};
app.use(errors);
if (require.main === module) {
  const port = Number(process.env.AVREN_API_PORT || process.env.PORT || 5002);
  initialize().then(() =>
    app.listen(
      port,
      process.env.HOST || (production ? "0.0.0.0" : "127.0.0.1"),
      () => console.log("Avren API listening on port", port),
    ),
  );
}
