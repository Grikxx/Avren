import { z } from "zod";
import { HttpError, name, one, query, random, track, playlistCover } from "./db";
import { broadcast, separate } from "./live";

type Listener = { id: string; name: string };
async function lookup(me: string, username: unknown): Promise<Listener> {
  const row = await one(
    "SELECT id,name FROM users WHERE name=? AND disabled=0 AND id<>?",
    name.parse(username),
    me,
  );
  if (!row) throw new HttpError(404, "No listener found with that username.");
  return { id: String(row.id), name: String(row.name) };
}
export async function searchFriend(me: string, username: unknown) {
  const peer = await lookup(me, username);
  return { name: peer.name };
}

const pair = "((sender=? AND recipient=?) OR (sender=? AND recipient=?))";
async function requireFriends(me: string, peer: string) {
  if (
    !(await one(
      "SELECT 1 FROM friendships WHERE accepted=1 AND " + pair,
      me,
      peer,
      peer,
      me,
    ))
  )
    throw new HttpError(403, "Add each other as friends first.");
}
export async function friend(me: string, username: unknown) {
  const peer = await lookup(me, username);
  await requireFriends(me, peer.id);
  return peer;
}

export async function friends(me: Listener) {
  const { rows } = await query(
    `SELECT u.name,f.accepted,f.sender,
    (SELECT MAX(m.id) FROM messages m WHERE
    (m.author=? AND m.recipient=u.name) OR (m.author=u.name AND m.recipient=?)) AS last
    FROM friendships f JOIN users u ON u.id=CASE WHEN f.sender=? THEN f.recipient ELSE f.sender END
    WHERE u.disabled=0 AND (f.sender=? OR f.recipient=?) ORDER BY last DESC,u.name`,
    me.name,
    me.name,
    me.id,
    me.id,
    me.id,
  );
  const lists: { friends: string[]; received: string[]; sent: string[] } = {
    friends: [],
    received: [],
    sent: [],
  };
  for (const row of rows)
    lists[
      row.accepted ? "friends" : row.sender === me.id ? "sent" : "received"
    ].push(String(row.name));
  return lists;
}

export async function changeFriend(me: Listener, input: unknown) {
  const { action, username } = z
    .object({
      username: name,
      action: z.enum(["request", "accept", "decline", "cancel", "remove"]),
    })
    .parse(input);
  const peer = await lookup(me.id, username);
  const result =
    action === "request"
      ? await query(
          "INSERT OR IGNORE INTO friendships(sender,recipient) VALUES(?,?)",
          me.id,
          peer.id,
        )
      : action === "accept"
        ? await query(
            "UPDATE friendships SET accepted=1 WHERE sender=? AND recipient=? AND accepted=0",
            peer.id,
            me.id,
          )
        : action === "remove"
          ? await query(
              "DELETE FROM friendships WHERE accepted=1 AND " + pair,
              me.id,
              peer.id,
              peer.id,
              me.id,
            )
          : await query(
              "DELETE FROM friendships WHERE sender=? AND recipient=? AND accepted=0",
              ...(action === "cancel" ? [me.id, peer.id] : [peer.id, me.id]),
            );
  if (!result.rowsAffected)
    throw new HttpError(409, "That friendship or request has already changed.");
  if (action === "remove") separate(me.id, peer.id);
  broadcast(me.id, "friends", {});
  broadcast(peer.id, "friends", {
    request: action === "request" ? me.name : undefined,
  });
  return friends(me);
}

const music = z.object({
  kind: z.enum(["playlist", "album", "artist", "queue", "mix", "ep", "single", "podcast"]),
  title: z.string().trim().min(1).max(200),
  source: z
    .string()
    .regex(/^(?:(?:MPRE|MPSPPL)[\w-]{6,86}|UC[\w-]{22}|(?:sv|dz|au)_[\w-]{8}|spotify:album:[A-Za-z0-9]{22})$/)
    .optional(),
  cover: playlistCover.optional(),
  tracks: z.array(track).min(1),
});
async function storeShare(
  author: string,
  recipient: string | null,
  data: z.infer<typeof music>,
) {
  const id = random();
  const expires = recipient ? null : Date.now() + 7 * 86400000;
  if (!recipient)
    await query("DELETE FROM shares WHERE expires<=?", Date.now());
  await query(
    "INSERT INTO shares(id,author,recipient,expires,music) VALUES(?,?,?,?,?)",
    id,
    author,
    recipient,
    expires,
    JSON.stringify(data),
  );
  return {
    id,
    kind: data.kind,
    title: data.title,
    count: data.tracks.length,
    coverUrl: data.cover ?? data.tracks[0].coverUrl,
    expires,
  };
}
export function linkShare(author: string, input: unknown) {
  return storeShare(author, null, music.parse(input));
}
export async function readShare(id: unknown, viewer: string) {
  const row = await one(
    `SELECT s.* FROM shares s JOIN users u ON u.id=s.author WHERE s.id=? AND u.disabled=0 AND
    (s.expires>? OR (s.recipient IS NOT NULL AND (s.author=? OR s.recipient=?)))`,
    z
      .string()
      .regex(/^[\w-]{43}$/)
      .parse(id),
    Date.now(),
    viewer,
    viewer,
  );
  if (!row)
    throw new HttpError(404, "This share is unavailable or has expired.");
  if (row.recipient)
    await requireFriends(String(row.author), String(row.recipient));
  return JSON.parse(String(row.music));
}

function toMessage(row: Record<string, unknown>) {
  return {
    ...row,
    track: row.track ? JSON.parse(String(row.track)) : undefined,
    attachment: row.attachment ? JSON.parse(String(row.attachment)) : undefined,
  };
}
export async function messages(me: Listener, username: unknown) {
  const peer = await friend(me.id, username);
  const rows = await query(
    "SELECT * FROM messages WHERE (author=? AND recipient=?) OR (recipient=? AND author=?) ORDER BY id DESC LIMIT 100",
    me.name,
    peer.name,
    me.name,
    peer.name,
  );
  return rows.rows.reverse().map(toMessage);
}
const outgoing = z.object({
  recipient: name,
  text: z.string().trim().max(2000),
  track: track.optional(),
  music: music.optional(),
  sticker: z.enum(["vinyl", "fire", "encore", "love"]).optional(),
});
export async function sendMessage(me: Listener, input: unknown) {
  const data = outgoing.parse(input);
  if (!data.text && !data.track && !data.music && !data.sticker)
    throw new HttpError(400, "Write a message or attach music.");
  const peer = await friend(me.id, data.recipient);
  const attachment = data.music
    ? await storeShare(me.id, peer.id, data.music)
    : null;
  const row = await one(
    "INSERT INTO messages (author,recipient,sent,text,track,sticker,attachment) SELECT ?,?,?,?,?,?,? FROM friendships WHERE accepted=1 AND " +
      pair +
      " RETURNING *",
    me.name,
    peer.name,
    Date.now(),
    data.text,
    data.track ? JSON.stringify(data.track) : null,
    data.sticker ?? null,
    attachment ? JSON.stringify(attachment) : null,
    me.id,
    peer.id,
    peer.id,
    me.id,
  );
  if (!row) {
    if (attachment) await query("DELETE FROM shares WHERE id=?", attachment.id);
    throw new HttpError(403, "You’re no longer friends.");
  }
  const sent = toMessage(row);
  broadcast(me.id, "message", sent);
  broadcast(peer.id, "message", sent);
  return sent;
}
