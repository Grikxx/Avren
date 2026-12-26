import { HttpError } from "./http-error";
export { HttpError } from "./http-error";
import { createClient, type InValue } from "@libsql/client";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const envFile = resolve(__dirname, "../.env");
if (process.env.NODE_ENV !== "test" && existsSync(envFile))
  process.loadEnvFile(envFile);
export const production = process.env.NODE_ENV === "production";
const directory = resolve(
  process.env.AVREN_DATA_DIR || resolve(__dirname, "../.avren"),
);
if (process.env.RENDER && (!process.env.TURSO_DATABASE_URL?.startsWith("libsql://") || !process.env.TURSO_AUTH_TOKEN)) {
  throw new Error("Render requires a persistent Turso database and database token.");
}
if (!process.env.TURSO_DATABASE_URL) mkdirSync(directory, { recursive: true, mode: 0o700 });
export const db = createClient({
  url:
    process.env.TURSO_DATABASE_URL || "file:" + resolve(directory, "avren.db"),
  authToken: process.env.TURSO_AUTH_TOKEN,
});
export const query = (sql: string, ...args: InValue[]) =>
  db.execute({ sql, args });
export const one = async (sql: string, ...args: InValue[]) =>
  (await query(sql, ...args)).rows[0];

export async function initialize() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users(
      id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL,
      admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0,
      library TEXT NOT NULL DEFAULT '{"likes":[],"history":[],"playlists":[]}'
    );
    CREATE TABLE IF NOT EXISTS sessions(
      digest TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_owner ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS settings(
      id INTEGER PRIMARY KEY CHECK(id=1), registration INTEGER DEFAULT 1, notice TEXT DEFAULT ''
    );
    INSERT OR IGNORE INTO settings(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS friendships(
      sender TEXT NOT NULL REFERENCES users(id), recipient TEXT NOT NULL REFERENCES users(id),
      accepted INTEGER NOT NULL DEFAULT 0, CHECK(sender <> recipient),
      PRIMARY KEY(sender,recipient)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS friend_pair ON friendships(min(sender,recipient),max(sender,recipient));
    CREATE INDEX IF NOT EXISTS requests ON friendships(recipient);
    CREATE TABLE IF NOT EXISTS challenges(
      id TEXT PRIMARY KEY, sender TEXT NOT NULL REFERENCES users(id), recipient TEXT NOT NULL REFERENCES users(id),
      metric TEXT NOT NULL CHECK(metric IN ('songs','completed','time')), started INTEGER, CHECK(sender <> recipient)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS challenge_pair ON challenges(min(sender,recipient),max(sender,recipient));
    CREATE INDEX IF NOT EXISTS challenge_sender ON challenges(sender);
    CREATE INDEX IF NOT EXISTS challenge_recipient ON challenges(recipient);
    CREATE TABLE IF NOT EXISTS comparisons(
      id TEXT PRIMARY KEY, sender TEXT NOT NULL REFERENCES users(id), recipient TEXT NOT NULL REFERENCES users(id),
      started INTEGER, CHECK(sender <> recipient)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS comparison_pair ON comparisons(min(sender,recipient),max(sender,recipient));
    CREATE INDEX IF NOT EXISTS comparison_sender ON comparisons(sender);
    CREATE INDEX IF NOT EXISTS comparison_recipient ON comparisons(recipient);
    CREATE TRIGGER IF NOT EXISTS remove_comparison AFTER DELETE ON friendships
    BEGIN
      DELETE FROM comparisons WHERE (sender=OLD.sender AND recipient=OLD.recipient)
        OR (sender=OLD.recipient AND recipient=OLD.sender);
    END;
    CREATE TRIGGER IF NOT EXISTS remove_challenge AFTER DELETE ON friendships
    BEGIN
      DELETE FROM challenges WHERE (sender=OLD.sender AND recipient=OLD.recipient)
        OR (sender=OLD.recipient AND recipient=OLD.sender);
    END;
    CREATE TABLE IF NOT EXISTS shares(
      id TEXT PRIMARY KEY, author TEXT NOT NULL REFERENCES users(id),
      recipient TEXT REFERENCES users(id), expires INTEGER, music TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS share_expiration ON shares(expires);
    CREATE TABLE IF NOT EXISTS messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT, author TEXT NOT NULL, recipient TEXT NOT NULL,
      sent INTEGER NOT NULL, text TEXT NOT NULL, track TEXT, sticker TEXT
    );
    CREATE INDEX IF NOT EXISTS conversation ON messages(author,recipient,id);
    CREATE INDEX IF NOT EXISTS inbox ON messages(recipient,id);
    CREATE TABLE IF NOT EXISTS track_meta(
      id TEXT PRIMARY KEY,
      isrc TEXT, mbid TEXT, saavn_id TEXT,
      title_norm TEXT, artist_norm TEXT,
      duration INTEGER, year INTEGER,
      bpm REAL, camelot TEXT, energy REAL, brightness REAL, loudness REAL,
      tags_json TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS track_meta_saavn ON track_meta(saavn_id);
    CREATE TABLE IF NOT EXISTS provider_health(
      provider TEXT PRIMARY KEY,
      ok_count INTEGER NOT NULL DEFAULT 0,
      fail_count INTEGER NOT NULL DEFAULT 0,
      ewma_ms REAL NOT NULL DEFAULT 500,
      open_until INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS user_bandits(
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      arm_key TEXT NOT NULL,
      context_bucket TEXT NOT NULL,
      alpha REAL NOT NULL DEFAULT 2,
      beta REAL NOT NULL DEFAULT 2,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(user_id, arm_key, context_bucket)
    );
    CREATE TABLE IF NOT EXISTS user_transitions(
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      from_id TEXT NOT NULL,
      to_id TEXT NOT NULL,
      weight REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(user_id, from_id, to_id)
    );
  `);
  const messages = await query("PRAGMA table_info(messages)");
  if (!messages.rows.some((row) => row.name === "attachment"))
    await query("ALTER TABLE messages ADD COLUMN attachment TEXT");
  await query("DELETE FROM shares WHERE expires <= ?", Date.now());
  // Remove the retired credential field from databases created by the early preview.
  const columns = await query("PRAGMA table_info(users)");
  if (columns.rows.some((row) => row.name === "api_key")) {
    await db.executeMultiple(
      "PRAGMA secure_delete=ON; ALTER TABLE users DROP COLUMN api_key;",
    );
  }
  await query("DELETE FROM sessions WHERE expires <= ?", Date.now());
}

export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const random = () => randomBytes(32).toString("base64url");
export async function passwordHash(value: string, existing?: string) {
  const salt = existing?.split(".")[0] || randomBytes(16).toString("hex");
  const hash = await new Promise<Buffer>((resolve, reject) =>
    scrypt(
      value,
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
  const record = salt + "." + hash.toString("hex");
  if (existing && !timingSafeEqual(Buffer.from(existing), Buffer.from(record)))
    throw new HttpError(401, "Invalid username or password.");
  return record;
}
export const name = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_]{3,24}$/);
export const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
export const artworkUrl = z.string().max(2048).regex(
 /^(?:\/art\/[a-z0-9-]{1,40}\.jpg|https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/(?:hq|mq|sd|maxres)default\.jpg|https:\/\/(?:lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com|c\.saavncdn\.com|c\.sop\.saavncdn\.com|cdn-images\.dzcdn\.net|e-cdns-images\.dzcdn\.net|is1-ssl\.mzstatic\.com)\/[A-Za-z0-9_.~%=&?+/(),!:@-]+)$/,
);
export const playlistCover = z.string().max(240000).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/);
const channelId = z.string().regex(/^(?:UC[\w-]{22}|(?:sv|dz|au)_[\w-]{8})$/);
export const track = z.object({
  id: videoId,
  playCount: z.string().regex(/^[\d.,]+[KMBT]? (?:plays?|views?)$/i).max(32).optional(),
  album: z.string().max(200).optional(),
  albumId: z
    .string()
    .regex(/^(?:MPRE[\w-]{6,86}|(?:sv|dz|au)_[\w-]{8})$/)
    .optional(),
  artistId: channelId.optional(),
  artists: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    id: channelId.optional(),
  })).optional(),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().min(1).max(120),
  coverUrl: artworkUrl,
  duration: z.number().min(0).max(864000),
});
export const library = z.object({
  hidden: z.array(track).optional(),
  artists: z.array(z.string().max(200)).optional(),
  artistProfiles: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    id: track.shape.artistId,
    coverUrl: artworkUrl.optional(),
  })).optional(),
  listens: z
    .array(
      track.pick({ id: true, artist: true, title: true }).extend({
        at: z.int().min(0).max(8640000000000000),
        feedback: z.enum(["skipped", "completed"]).optional(),
        seconds: z.number().nonnegative().optional(),
        source: z.enum(["queue", "suggestions", "artist", "style", "station"]).optional(),
        jam: z.boolean().optional(),
        origin: z.object({
          id: z.string().trim().min(1).max(120),
          name: z.string().trim().min(1).max(120),
          kind: z.enum(["playlist", "album", "ep", "single", "podcast"]),
          coverUrl: artworkUrl.optional(),
          source: z.string().max(120).optional(),
        }).optional(),
      }),
    )
    .optional(),
  likes: z.array(track),
  history: z.array(track),
  playlists: z
    .array(
      z.object({
        id: z.string().regex(/^list-\d{10,16}$/),
        name: z.string().trim().min(1).max(120),
        cover: playlistCover.optional(),
        kind: z.enum(["album","ep","podcast","single"]).optional(),
        folder: z.string().trim().max(40).optional(),
        pinned: z.boolean().optional(),
        source: z
          .string()
          .regex(
            /^(?:[\w-]{10,90}|spotify:(?:playlist|album):[A-Za-z0-9]{22})$/,
          )
          .optional(),
        tracks: z.array(track),
        unmatched: z
          .array(
            z.object({
              index: z.int().nonnegative(),
              title: z.string().trim().min(1).max(150),
              artist: z.string().trim().min(1).max(100),
              duration: z.number().nonnegative(),
              spotifyTrack: z
                .string()
                .regex(/^[a-zA-Z0-9]{22}$/)
                .optional(),
            }),
          )
          .optional(),
      }),
    ),
});
export const listenEdit = z.object({
  track,
  entry: library.shape.listens.unwrap().element,
}).refine(edit => edit.track.id === edit.entry.id, "Listening entry must match its track");
const playlistItem = library.shape.playlists.element;
export const playlistEdit = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), item: playlistItem }),
  z.object({ type: z.literal("replace"), item: playlistItem }),
  z.object({ type: z.literal("remove"), id: playlistItem.shape.id }),
]);
export const playback = z.object({
  origin: library.shape.listens.unwrap().element.shape.origin.nullable(),
  station: z.object({ name: z.string().trim().min(1).max(120), id: channelId.optional() }).nullable().optional(),
  mix: z.enum(["artist", "style"]).nullable().optional(),
  trail: z.object({ past: z.array(videoId), future: z.array(videoId) }).optional(),
  buffering: z.boolean().optional(),
  counted: z.boolean().optional(),
  order: z.array(videoId).optional(),
  loop: z
    .tuple([z.number().nonnegative(), z.number().nonnegative()])
    .nullable()
    .optional(),
  speed: z.number().min(0.25).max(2),
  sleep: z.number().min(-1).max(9999999999999),
  track,
  queue: z.array(track).min(1),
  position: z.number().min(0).max(864000),
  volume: z.number().min(0).max(100),
  playing: z.boolean(),
  repeat: z.int().min(0).max(2),
  shuffle: z.boolean(),
  suggestions: z.boolean(),
});
