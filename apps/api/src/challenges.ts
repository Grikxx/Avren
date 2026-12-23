import { z } from "zod";
import { HttpError, name, one, query, random } from "./db";
import { broadcast } from "./live";
import { friend } from "./social";

const week = 7 * 86400000;
const challengeId = z.string().regex(/^[\w-]{43}$/);
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), username: name, metric: z.enum(["songs","completed","time"]).optional() }),
  z.object({ action: z.literal("accept"), id: challengeId }),
  z.object({ action: z.literal("leave"), id: challengeId }),
]);

// Compute just the mutually agreed aggregate in SQL. Pending invitations
// never read listening events. Plays starting outside the window don't count.
function score(who: "me" | "peer") {
  return `CASE WHEN c.started IS NOT NULL THEN (
    SELECT CASE c.metric
      WHEN 'songs' THEN count(DISTINCT json_extract(e.value,'$.id'))
      WHEN 'completed' THEN count(CASE WHEN json_extract(e.value,'$.feedback')='completed' THEN 1 END)
      WHEN 'time' THEN round(coalesce(sum(min(coalesce(json_extract(e.value,'$.seconds'),0),
        (c.started + ${week} - json_extract(e.value,'$.at'))/1000.0)),0))
    END
    FROM json_each(${who}.library,'$.listens') e
    WHERE json_extract(e.value,'$.at') >= c.started
      AND json_extract(e.value,'$.at') < c.started + ${week}
      AND json_extract(e.value,'$.at') <= ?
  ) END`;
}

const challengeCache = new Map<string, { at: number; data: unknown }>();
const compareCache = new Map<string, { at: number; data: unknown }>();
const STATS_CACHE_MS = 60_000;
export function invalidateStatsCache() {
  challengeCache.clear();
  compareCache.clear();
}

export async function challenges(user: string) {
  const cached = challengeCache.get(user);
  if (cached && Date.now() - cached.at < STATS_CACHE_MS) return cached.data;
  const now = Date.now();
  const result = await query(
    `SELECT c.id, c.metric, c.started, c.sender=me.id AS sent, peer.name,
        ${score("me")} AS mine, ${score("peer")} AS theirs
     FROM challenges c JOIN users me ON me.id=?
     JOIN users peer ON peer.id=CASE WHEN c.sender=me.id THEN c.recipient ELSE c.sender END
     WHERE (c.sender=me.id OR c.recipient=me.id) AND peer.disabled=0
     ORDER BY c.started IS NULL DESC,sent,c.started DESC`, now, now, user,
  );
  const data = result.rows.map(row => {
    const ends = row.started == null ? null : Number(row.started) + week;
    return {
      id: row.id, name: row.name, metric: row.metric, ends,
      status: ends == null ? (row.sent ? "sent" : "received") : now < ends ? "active" : "finished",
      mine: row.mine, theirs: row.theirs,
    };
  });
  if (challengeCache.size >= 256) challengeCache.delete(challengeCache.keys().next().value!);
  challengeCache.set(user, { at: now, data });
  return data;
}

export async function comparisons(user: string) {
  const result = await query(
    `SELECT c.id,peer.name,CASE WHEN c.started IS NOT NULL THEN 'active'
       WHEN c.sender=? THEN 'sent' ELSE 'received' END AS status
     FROM comparisons c JOIN users peer ON peer.id=CASE WHEN c.sender=? THEN c.recipient ELSE c.sender END
     WHERE (c.sender=? OR c.recipient=?) AND peer.disabled=0 ORDER BY c.started,peer.name`,
    user,user,user,user,
  );
  return result.rows;
}

// A separate agreement exposes rolling totals, never event-level data.
// Use UTC calendar days so the two columns cover the exact same interval.
export async function compare(user: string, id: unknown) {
  const parsedId = challengeId.parse(id);
  const cacheKey = user + ":" + parsedId;
  const cached = compareCache.get(cacheKey);
  if (cached && Date.now() - cached.at < STATS_CACHE_MS) return cached.data;
  const day = 86400000;
  const now = Date.now();
  const from = (Math.floor(now / day) - 29) * day;
  const result = await query(
    `SELECT u.id=? AS mine,
       count(e.value) AS plays, count(DISTINCT json_extract(e.value,'$.id')) AS songs,
       count(DISTINCT cast(json_extract(e.value,'$.at')/86400000 AS INTEGER)) AS days,
       count(json_extract(e.value,'$.seconds')) AS timed,
       coalesce(sum(json_extract(e.value,'$.seconds')),0) AS seconds,
       count(CASE WHEN json_extract(e.value,'$.feedback')='completed' THEN 1 END) AS completed,
       count(CASE WHEN json_extract(e.value,'$.feedback')='skipped' THEN 1 END) AS skipped
     FROM comparisons c JOIN users u ON (u.id=c.sender OR u.id=c.recipient)
     LEFT JOIN json_each(u.library,'$.listens') e ON json_extract(e.value,'$.at') BETWEEN ? AND ?
     WHERE c.id=? AND c.started IS NOT NULL AND (c.recipient=? OR c.sender=?) AND u.disabled=0
     GROUP BY u.id ORDER BY mine DESC`,
    user,from,now,parsedId,user,user,
  );
  if (result.rows.length !== 2) throw new HttpError(404, "Comparison unavailable.");
  const data = { from, to: now, totals: result.rows.map(({ plays, songs, days, timed, seconds, completed, skipped }) =>
    ({ plays, songs, days, timed, seconds, completed, skipped })) };
  if (compareCache.size >= 256) compareCache.delete(compareCache.keys().next().value!);
  compareCache.set(cacheKey, { at: now, data });
  return data;
}

export async function changeMatch(me: {id: string; name: string}, input: unknown, table: "challenges" | "comparisons") {
  const data = command.parse(input);
  const comparing = table === "comparisons";
  let peerId: string;
  if (data.action === "invite") {
    const peer = await friend(me.id, data.username);
    peerId = peer.id;
    // Recheck the friendship in the write in case it changed during lookup.
    if (!comparing && !data.metric) throw new HttpError(400, "Choose a challenge goal.");
    const result = comparing ? await query(
      `INSERT OR IGNORE INTO comparisons(id,sender,recipient)
       SELECT ?,?,? FROM friendships WHERE accepted=1 AND
         ((sender=? AND recipient=?) OR (sender=? AND recipient=?))`,
      random(),me.id,peerId,me.id,peerId,peerId,me.id,
    ) : await query(
      `INSERT INTO challenges(id,sender,recipient,metric)
       SELECT ?,?,?,? FROM friendships WHERE accepted=1 AND
         ((sender=? AND recipient=?) OR (sender=? AND recipient=?))
       ON CONFLICT DO UPDATE SET id=excluded.id,sender=excluded.sender,
         recipient=excluded.recipient,metric=excluded.metric,started=NULL
       WHERE challenges.started <= ?`,
      random(), me.id, peerId, data.metric!, me.id, peerId, peerId, me.id, Date.now() - week,
    );
    if (!result.rowsAffected) throw new HttpError(409, "An invitation is already open or this friendship changed.");
  } else {
    const row = data.action === "accept"
      ? await one(
        `UPDATE ${table} SET started=? WHERE id=? AND recipient=? AND started IS NULL RETURNING sender,recipient`,
        Date.now(), data.id, me.id,
      )
      : await one(
        `DELETE FROM ${table} WHERE id=? AND (recipient=? OR sender=?) RETURNING sender,recipient`,
        data.id, me.id, me.id,
      );
    if (!row) throw new HttpError(404, "This invitation is no longer available.");
    peerId = String(row.sender === me.id ? row.recipient : row.sender);
  }
  invalidateStatsCache();
  broadcast(me.id, "friends", {});
  broadcast(peerId, "friends", { challenge: data.action === "invite" ? me.name : undefined, comparing });
  return { ok: true };
}
