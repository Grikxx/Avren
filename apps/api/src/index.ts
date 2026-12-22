import express, {
  type Request,
  type Response,
  type ErrorRequestHandler,
} from "express";
import { resolve } from "node:path";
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
  track,
  videoId,
} from "./db";
import { spotify, matchSongs } from "./spotify";
import { lyrics } from "./lyrics";
import { streamAudio } from "./audio";
import { broadcast, connect, control, revoke } from "./live";
import {
  artistPage,
  discover,
  related,
  youtubeLyrics,
  byId,
  playlist,
  sourceId,
  search,
  category,
} from "./youtube";

export const app = express();
const api = express.Router();
const maxAge = 14 * 24 * 60 * 60 * 1000;
const cookie = production ? "__Host-avren" : "avren";
const flags = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: production,
  path: "/",
};
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "media-src": ["'self'", "blob:"],
        "img-src": [
          "'self'",
          "data:",
          "https://i.ytimg.com",
          "https://lh3.googleusercontent.com",
          "https://yt3.googleusercontent.com",
          "https://yt3.ggpht.com",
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
app.get("/hi", (_req, res) =>
  res.json({ status: "ok", timestamp: new Date() }),
);
app.use("/api", api);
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
api.use(
  ["/library", "/validate-library", "/control"],
  express.json({ limit: "24mb" }),
);
api.use(express.json({ limit: "768kb" }));

function sessionId(req: Request) {
  const item = req.headers.cookie
    ?.split(/;\s*/)
    .find((value) => value.startsWith(cookie + "="));
  return item ? digest(item.slice(cookie.length + 1)) : "";
}
async function session(req: Request) {
  const token = sessionId(req);
  if (!token) return;
  const row = await one(
    "SELECT u.id,u.name,u.admin,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.digest=? AND s.expires>? AND u.disabled=0",
    token,
    Date.now(),
  );
  if (row)
    return {
      id: String(row.id),
      name: String(row.name),
      admin: !!row.admin,
      token,
      expires: Number(row.expires),
    };
}
type User = NonNullable<Awaited<ReturnType<typeof session>>>;
async function account(id?: string) {
  const row = id
    ? await one(
        "SELECT id,name,admin,library FROM users WHERE id=? AND disabled=0",
        id,
      )
    : undefined;
  const settings = await one("SELECT * FROM settings");
  return {
    user: row ? { id: row.id, name: row.name, admin: !!row.admin } : null,
    library: row
      ? JSON.parse(String(row.library))
      : { likes: [], history: [], playlists: [] },
    registration: !!settings.registration,
    notice: settings.notice,
  };
}
api.get("/me", async (req, res) =>
  res.json(await account((await session(req))?.id)),
);
const loginLimit = limit(12);
const credentials = z.object({ name, password: z.string().min(10).max(128) });
let hashing = 0;
api.post(["/register", "/login"], loginLimit, async (req, res) => {
  const data = credentials.parse(req.body);
  const register = req.path === "/register";
  if (
    register &&
    !(await one("SELECT registration FROM settings")).registration
  )
    throw new HttpError(403, "Registration is closed.");
  const found = await one("SELECT * FROM users WHERE name=?", data.name);
  if (register && found) throw new HttpError(409, "Username unavailable.");
  if (hashing >= 2)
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
    revoke(old.id, old.token);
  }
  const token = random();
  await query(
    "INSERT INTO sessions(digest,user_id,expires) VALUES(?,?,?)",
    digest(token),
    id,
    Date.now() + maxAge,
  );
  res.cookie(cookie, token, { ...flags, maxAge }).json(await account(id));
});
api.get("/audio/:id", limit(80), streamAudio);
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
api.post("/search", limit(45), async (req, res) => {
  const data = z
    .object({
      query: z.string().trim().min(2).max(256),
      id: videoId.optional(),
      kind: category.optional(),
    })
    .parse(req.body);
  if (data.id) return res.json(await byId(data.id));
  return res.json(await search(data.query, data.kind));
});
api.post("/artist", limit(20), async (req, res) => {
  res.json(
    await artistPage(
      z
        .string()
        .regex(/^UC[\w-]{22}$/)
        .parse(req.body.id),
    ),
  );
});
api.post("/playlist", limit(12), async (req, res) => {
  const source = z.string().parse(req.body.source);
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  if (source.startsWith("spotify:"))
    return res.json(await spotify(source, controller.signal));
  return res.json(await playlist(sourceId.parse(source), controller.signal));
});
api.post("/match", limit(40), async (req, res) => {
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  res.json(await matchSongs(req.body, abort.signal));
});
api.use(async (req, res, next) => {
  const user = await session(req);
  if (!user) throw new HttpError(401, "Please sign in again.");
  res.locals.user = user;
  next();
});
const member = (res: Response): User => res.locals.user;
api.post("/logout", async (req, res) => {
  const user = member(res);
  const all = req.body.all === true;
  if (all) await query("DELETE FROM sessions WHERE user_id=?", user.id);
  else await query("DELETE FROM sessions WHERE digest=?", user.token);
  res.clearCookie(cookie, flags).json({ ok: true });
  revoke(user.id, all ? undefined : user.token);
});
api.post("/library", async (req, res) => {
  const { id } = member(res);
  const change = library.partial().strict().parse(req.body);
  const result = await one(
    "UPDATE users SET library=json_patch(library,?) WHERE id=? RETURNING library",
    JSON.stringify(change),
    id,
  );
  const saved = JSON.parse(String(result.library));
  broadcast(id, "library", saved);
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

api.get("/contacts", async (_req, res) => {
  const me = member(res).name;
  const rows = await query(
    `SELECT name, (SELECT MAX(id) FROM messages
    WHERE (recipient=users.name AND author=?) OR (author=users.name AND recipient=?)) AS last
    FROM users WHERE disabled=0 AND name<>? ORDER BY last DESC,name LIMIT 200`,
    me,
    me,
    me,
  );
  res.json(rows.rows.map((row) => row.name));
});
function toMessage(row: Record<string, unknown>) {
  return {
    ...row,
    track: row.track ? JSON.parse(String(row.track)) : undefined,
  };
}
api.get("/messages", async (req, res) => {
  const peer = name.parse(req.query.with);
  const me = member(res).name;
  const rows = await query(
    "SELECT * FROM messages WHERE (author=? AND recipient=?) OR (recipient=? AND author=?) ORDER BY id DESC LIMIT 100",
    me,
    peer,
    me,
    peer,
  );
  res.json(rows.rows.reverse().map(toMessage));
});
const outgoing = z.object({
  recipient: name,
  text: z.string().trim().max(2000),
  track: track.optional(),
  sticker: z.enum(["vinyl", "fire", "encore", "love"]).optional(),
});
api.post("/messages", limit(45), async (req, res) => {
  const me = member(res);
  const data = outgoing.parse(req.body);
  if (!data.text && !data.track && !data.sticker)
    throw new HttpError(400, "Write a message or attach a song.");
  const peer = await one(
    "SELECT name,id FROM users WHERE name=? AND disabled=0",
    data.recipient,
  );
  if (!peer || peer.id === me.id)
    throw new HttpError(404, "Choose another listener.");
  const row = await one(
    "INSERT INTO messages (author,recipient,sent,text,track,sticker) VALUES(?,?,?,?,?,?) RETURNING *",
    me.name,
    peer.name,
    Date.now(),
    data.text,
    data.track ? JSON.stringify(data.track) : null,
    data.sticker ?? null,
  );
  const dataOut = toMessage(row);
  broadcast(me.id, "message", dataOut);
  broadcast(String(peer.id), "message", dataOut);
  res.json(dataOut);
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
  }
  res.json({ ok: true });
});
api.use((_req, res) => res.status(404).json({ error: "Route not found." }));
app.use(
  express.static(resolve(__dirname, "../../web/out"), { index: "index.html" }),
);
const errors: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError)
    return res.status(error.status).json({ error: error.message });
  if (
    error instanceof z.ZodError ||
    error.status === 400 ||
    error.status === 413
  )
    return res
      .status(400)
      .json({ error: "Invalid input or size limit exceeded." });
  if (error.code === "SQLITE_CONSTRAINT_UNIQUE")
    return res.status(409).json({ error: "Already exists." });
  console.error("Request failed", error.name, error.code);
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
